// Escala Log — delete-account
// Exclusão da própria conta pelo usuário logado (exigência Apple/Google
// + direito de eliminação da LGPD). Fluxo:
//   1. Valida o JWT (Authorization: Bearer ...) — o uid e o e-mail vêm
//      do token validado, NUNCA do corpo da requisição. Um "id" no
//      corpo é simplesmente ignorado: ninguém apaga conta de terceiro.
//   2. Exige confirmação forte: { password, confirmation: "EXCLUIR" }
//      e confere a senha com signInWithPassword (sessão descartada).
//   3. Chama a RPC prepare_account_deletion(uid) com a service role
//      (migration 0003): bloqueia operação em andamento, anonimiza o
//      histórico retido e o cadastro, devolve caminhos de arquivos.
//   4. Remove os arquivos do Storage (documentos, avatar, fotos de
//      ocorrências) — pastas `${uid}/...` nos buckets driver-docs e
//      avatars, mais os caminhos devolvidos pela RPC.
//   5. Apaga o usuário do Supabase Auth (auth.admin.deleteUser), o que
//      cascateia profiles/drivers/driver_documents/delivery_offers.
// Se algo falhar depois do passo 3, repetir é seguro: os dados já
// estão anonimizados e a RPC é idempotente.
//
// Secrets (injetados pelo Supabase; nenhum vai para o frontend):
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
// Deploy: supabase functions deploy delete-account
// (verify_jwt pode ficar ligado — o app chama com a sessão do usuário.)

import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...cors },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json({ error: "configuração do servidor ausente" }, 500);
  }

  // 1) Quem está pedindo: só o JWT diz. Corpo não carrega identidade.
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ error: "unauthorized" }, 401);
  }
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user?.email) return json({ error: "unauthorized" }, 401);
  const uid = user.id;

  // 2) Confirmação forte: palavra digitada + senha atual.
  let password = "";
  let confirmation = "";
  try {
    const body = await req.json();
    password = typeof body?.password === "string" ? body.password : "";
    confirmation = typeof body?.confirmation === "string"
      ? body.confirmation.trim().toUpperCase()
      : "";
  } catch {
    return json({ error: "JSON inválido" }, 400);
  }
  if (confirmation !== "EXCLUIR") {
    return json({ error: 'Digite EXCLUIR para confirmar a exclusão.' }, 400);
  }
  if (!password) return json({ error: "Informe sua senha para confirmar." }, 400);

  const anonClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false },
  });
  const { error: passwordError } = await anonClient.auth.signInWithPassword({
    email: user.email,
    password,
  });
  if (passwordError) {
    return json({ error: "Senha incorreta. A conta não foi excluída." }, 401);
  }
  // Descarta só a sessão criada para conferir a senha (não derruba as
  // sessões do usuário caso um bloqueio impeça a exclusão).
  await anonClient.auth.signOut({ scope: "local" }).catch(() => {});

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  // 3) Anonimiza/bloqueia no banco (transação única, migration 0003).
  const { data: prepared, error: rpcError } = await admin.rpc(
    "prepare_account_deletion",
    { p_user_id: uid },
  );
  if (rpcError) {
    const msg = rpcError.message ?? "";
    // Mensagens de bloqueio da RPC são acionáveis e vão para o usuário.
    if (/administrador/i.test(msg)) return json({ error: msg }, 403);
    if (
      /em andamento|aguardando processamento|saldo na carteira|não encontrada/i
        .test(msg)
    ) {
      return json({ error: msg }, 409);
    }
    console.error("prepare_account_deletion falhou", uid, msg);
    return json(
      { error: "Não foi possível excluir a conta agora. Tente de novo." },
      500,
    );
  }

  // 4) Arquivos do Storage: documentos, avatar e fotos de ocorrências.
  //    Falha aqui interrompe antes de apagar o Auth, para o usuário
  //    poder repetir e nenhum documento sensível ficar para trás.
  const extraPaths: Record<string, string[]> = {
    "driver-docs": Array.isArray(prepared?.driverDocPaths)
      ? prepared.driverDocPaths
      : [],
    // Fotos de ocorrência não têm bucket dedicado hoje; tentamos nos
    // dois buckets existentes (caminho inexistente é ignorado).
    "avatars": Array.isArray(prepared?.occurrencePhotoPaths)
      ? prepared.occurrencePhotoPaths
      : [],
  };
  for (const bucket of ["driver-docs", "avatars"]) {
    const paths = new Set<string>(extraPaths[bucket] ?? []);
    const { data: files, error: listError } = await admin.storage
      .from(bucket)
      .list(uid, { limit: 1000 });
    if (listError) {
      console.error("storage list falhou", bucket, uid, listError.message);
      return json(
        { error: "Não foi possível remover seus arquivos agora. Tente de novo." },
        500,
      );
    }
    for (const f of files ?? []) {
      if (f.name) paths.add(`${uid}/${f.name}`);
    }
    if (paths.size) {
      const { error: removeError } = await admin.storage
        .from(bucket)
        .remove([...paths]);
      if (removeError) {
        console.error("storage remove falhou", bucket, uid, removeError.message);
        return json(
          { error: "Não foi possível remover seus arquivos agora. Tente de novo." },
          500,
        );
      }
    }
  }

  // 5) Apaga o usuário do Auth (cascateia perfil/cadastro/documentos).
  const { error: deleteError } = await admin.auth.admin.deleteUser(uid);
  if (deleteError) {
    console.error("deleteUser falhou", uid, deleteError.message);
    return json(
      { error: "Não foi possível concluir a exclusão agora. Tente de novo." },
      500,
    );
  }

  return json({ deleted: true, role: prepared?.role ?? null });
});
