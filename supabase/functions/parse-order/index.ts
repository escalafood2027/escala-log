// Escala Log — parse-order
// Extrai os campos de um pedido colado como texto (WhatsApp da loja):
// { customerName, customerPhone, address, complement, notes }.
// Exige usuário autenticado. Com AI_API_KEY definida, usa um endpoint
// OpenAI-compatible (chat completions) no servidor; sem chave — ou se
// a IA falhar — cai para um parser determinístico por regex.
// Nunca inventa dado: campo não encontrado volta null e entra em
// `missing` (só os obrigatórios: nome, telefone e endereço).
//
// Secrets (supabase secrets set ... / Dashboard → Edge Functions):
//   SUPABASE_URL, SUPABASE_ANON_KEY  (injetados pelo Supabase)
//   AI_API_KEY     (opcional; sem ela, só o parser)
//   AI_API_URL     (opcional; padrão https://api.openai.com/v1/chat/completions)
//   AI_MODEL       (opcional; padrão gpt-4o-mini)
//   AI_COST_PER_PARSE (opcional; custo estimado por chamada, devolvido
//                      em `cost` para a loja registrar em deliveries.ai_cost)
// A chave da IA nunca vai para o frontend (nada de VITE_*).

import { createClient } from "jsr:@supabase/supabase-js@2";

type Fields = {
  customerName: string | null;
  customerPhone: string | null;
  address: string | null;
  complement: string | null;
  notes: string | null;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const clean = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t && !/^(null|n\/a|-|—)$/i.test(t) ? t : null;
};

function finalize(f: Fields, source: "ai" | "parser", cost: number) {
  const missing: string[] = [];
  if (!f.customerName) missing.push("customerName");
  if (!f.customerPhone) missing.push("customerPhone");
  if (!f.address) missing.push("address");
  return { fields: f, missing, source, cost };
}

// ---------------------------------------------------------------------
// Parser determinístico (fallback sem IA)
// ---------------------------------------------------------------------
const PHONE_RE =
  /(?:\+?55[\s.-]?)?(?:\(?\d{2}\)?[\s.-]?)(?:9[\s.-]?)?\d{4}[\s.-]?\d{4}/;
const ADDRESS_RE =
  /\b(?:rua|r\.|avenida|av\.?|travessa|tv\.?|alameda|al\.?|estrada|rodovia|rod\.?|praça|pça\.?|quadra|qd\.?|lote|lt\.?|via)\s+[^\n;]+/i;
const COMPLEMENT_RE =
  /\b(?:apto\.?|apartamento|bloco|bl\.?|casa|fundos|sala|andar|torre)\s*[a-z0-9-]*\b/i;

function parseWithRegex(text: string): Fields {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const labeled = (re: RegExp): string | null => {
    for (const line of lines) {
      const m = line.match(re);
      if (m) return clean(m[1]);
    }
    return null;
  };

  const phoneMatch = text.match(PHONE_RE);
  const customerPhone = phoneMatch
    ? phoneMatch[0].replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "")
    : null;

  let customerName = labeled(/^(?:nome|cliente)\s*[:\-]\s*(.+)$/i);
  if (!customerName) {
    // Primeira linha curta, sem dígitos e sem cara de endereço/rótulo.
    const first = lines[0];
    if (
      first && first.length <= 40 && !/\d/.test(first) &&
      !ADDRESS_RE.test(first) && !/^(obs|endereço|endereco|tel|fone|pedido)\b/i.test(first)
    ) {
      customerName = clean(first.replace(/^(?:entregar para|para)\s+/i, ""));
    }
  }

  let address = labeled(/^(?:endereço|endereco|entrega|local)\s*[:\-]\s*(.+)$/i);
  if (!address) {
    const m = text.match(ADDRESS_RE);
    address = m ? clean(m[0]) : null;
  }

  let complement = labeled(/^(?:complemento|comp\.?)\s*[:\-]\s*(.+)$/i);
  if (!complement && address) {
    const m = address.match(COMPLEMENT_RE);
    if (m) {
      complement = clean(address.slice(m.index));
      address = clean(address.slice(0, m.index).replace(/[,\s-]+$/, ""));
    }
  }
  if (!complement) {
    const m = text.match(COMPLEMENT_RE);
    complement = m ? clean(m[0]) : null;
  }

  let notes = labeled(/^(?:obs\.?|observa[cç][aã]o|refer[eê]ncia|ref\.?)\s*[:\-]\s*(.+)$/i);
  if (!notes) {
    const hint = lines.find((l) =>
      /\b(sem\s|troco|portaria|interfone|entregar na|deixar na|ponto de refer)/i.test(l) &&
      !ADDRESS_RE.test(l)
    );
    notes = hint ? clean(hint) : null;
  }

  return { customerName, customerPhone, address, complement, notes };
}

// ---------------------------------------------------------------------
// IA (OpenAI-compatible), só no servidor
// ---------------------------------------------------------------------
async function parseWithAi(text: string): Promise<Fields> {
  const apiKey = Deno.env.get("AI_API_KEY")!;
  const apiUrl = Deno.env.get("AI_API_URL") ??
    "https://api.openai.com/v1/chat/completions";
  const model = Deno.env.get("AI_MODEL") ?? "gpt-4o-mini";

  const res = await fetch(apiUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "Você extrai dados de entrega de pedidos em português brasileiro. " +
            "Responda SOMENTE com JSON válido no formato " +
            '{"customerName":null,"customerPhone":null,"address":null,"complement":null,"notes":null}. ' +
            "Use null para qualquer campo ausente. NUNCA invente ou complete dados que não estejam no texto. " +
            "customerPhone: só dígitos com DDD. address: rua/avenida e número, sem complemento. " +
            "complement: apartamento, bloco, casa etc. notes: observações e referência.",
        },
        { role: "user", content: text },
      ],
    }),
  });
  if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("AI sem conteúdo");
  const parsed = JSON.parse(content.replace(/^```(?:json)?|```$/g, "").trim());
  const phone = clean(parsed.customerPhone)?.replace(/\D/g, "") ?? null;
  return {
    customerName: clean(parsed.customerName),
    customerPhone: phone && phone.length >= 10 ? phone.replace(/^55(?=\d{10,11}$)/, "") : null,
    address: clean(parsed.address),
    complement: clean(parsed.complement),
    notes: clean(parsed.notes),
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) {
    return json({ error: "SUPABASE_URL/SUPABASE_ANON_KEY ausentes" }, 500);
  }
  const authHeader = req.headers.get("Authorization") ?? "";
  const supabase = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return json({ error: "unauthorized" }, 401);

  let text = "";
  try {
    const body = await req.json();
    text = typeof body?.text === "string" ? body.text.slice(0, 4000) : "";
  } catch {
    return json({ error: "JSON inválido" }, 400);
  }
  if (!text.trim()) return json({ error: "campo text vazio" }, 400);

  if (Deno.env.get("AI_API_KEY")) {
    try {
      const fields = await parseWithAi(text);
      const cost = Number(Deno.env.get("AI_COST_PER_PARSE") ?? 0) || 0;
      return json(finalize(fields, "ai", cost));
    } catch (e) {
      console.error("parse-order AI falhou, usando parser:", e);
    }
  }
  return json(finalize(parseWithRegex(text), "parser", 0));
});
