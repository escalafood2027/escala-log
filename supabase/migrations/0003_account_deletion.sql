-- =====================================================================
-- ESCALA LOG — Exclusão de conta (LGPD + exigência das lojas)
--
-- Como funciona (ponta a ponta):
--   1. O app chama a Edge Function `delete-account` com o JWT do
--      próprio usuário + senha + confirmação digitada ("EXCLUIR").
--   2. A função valida o JWT e a senha, e chama
--      prepare_account_deletion(uid) com a service role. O uid vem
--      SEMPRE do JWT validado — nunca do corpo da requisição.
--   3. Esta função, numa única transação:
--        - bloqueia se houver operação em andamento (corrida ativa,
--          entrega ativa da loja, saldo/repasse pendente do entregador);
--        - ANONIMIZA o histórico que precisa ser retido (entregas
--          concluídas/canceladas, valores financeiros, repasses),
--          removendo o vínculo e os dados pessoais;
--        - apaga/anomiza o cadastro (perfil, entregador, loja) para
--          nenhum dado pessoal restar mesmo se o passo 4 falhar;
--        - devolve os caminhos de arquivos (documentos/fotos) para a
--          Edge Function remover do Storage.
--   4. A Edge Function remove os arquivos do Storage e apaga o
--      usuário do Supabase Auth (auth.admin.deleteUser), o que cascateia
--      profiles/drivers/driver_documents/delivery_offers.
--      Se algo falhar no meio, repetir o processo é seguro
--      (idempotente): os dados já estão anonimizados.
--
-- Segurança: prepare_account_deletion só pode ser executada pela
-- service_role (Edge Function). anon/authenticated NÃO têm grant —
-- um usuário logado não consegue chamá-la direto pela API, nem para
-- si nem para terceiros. Nenhuma política de RLS é alterada.
--
-- Como usar: Supabase → SQL Editor → cole este arquivo inteiro → Run.
-- (Depois faça deploy da Edge Function: supabase functions deploy
--  delete-account — ver docs/app-lojas.md.)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Colunas que precisam aceitar NULL para o histórico anonimizado
-- sobreviver à exclusão do cadastro (antes eram NOT NULL e a FK
-- bloquearia o delete do usuário, ou apagaria o registro financeiro).
-- ---------------------------------------------------------------------
alter table businesses          alter column owner_id    drop not null;
alter table wallet_transactions alter column driver_id   drop not null;
alter table payout_requests     alter column driver_id   drop not null;
alter table occurrences         alter column reporter_id drop not null;

create or replace function prepare_account_deletion(p_user_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_profile profiles;
  v_balance numeric;
  v_doc_paths text[] := '{}';
  v_photo_paths text[] := '{}';
begin
  select * into v_profile from profiles where id = p_user_id for update;
  if v_profile.id is null then
    raise exception 'Conta não encontrada';
  end if;

  -- Conta de administrador é da equipe: não se autoexclui pelo app
  -- (evita travar a plataforma sem admin). Remoção é manual, por
  -- outro administrador, no Supabase.
  if v_profile.role = 'admin' then
    raise exception 'Contas de administrador não podem ser excluídas pelo aplicativo';
  end if;

  -- ------------------------------------------------------------------
  -- Bloqueios operacionais (temporários, com mensagem acionável)
  -- ------------------------------------------------------------------
  if v_profile.role = 'driver' then
    if exists (select 1 from deliveries
                where driver_id = p_user_id
                  and status not in ('delivered', 'canceled')) then
      raise exception 'Você tem uma corrida em andamento. Conclua ou aguarde o cancelamento antes de excluir a conta.';
    end if;
    if exists (select 1 from payout_requests
                where driver_id = p_user_id and status = 'requested') then
      raise exception 'Você tem um repasse Pix aguardando processamento. Aguarde a conclusão antes de excluir a conta.';
    end if;
    select coalesce(sum(amount), 0) into v_balance
      from wallet_transactions
     where driver_id = p_user_id and status <> 'canceled';
    if v_balance > 0 then
      raise exception 'Você ainda tem saldo na carteira (R$ %). Solicite o repasse e aguarde o pagamento antes de excluir a conta.',
        to_char(v_balance, 'FM999G990D00');
    end if;
  elsif v_profile.role = 'business' then
    if exists (select 1 from deliveries d
                 join businesses b on b.id = d.business_id
                where b.owner_id = p_user_id
                  and d.status not in ('delivered', 'canceled')) then
      raise exception 'Seu estabelecimento tem entregas em andamento. Conclua ou cancele antes de excluir a conta.';
    end if;
  end if;

  -- Caminhos de arquivos para a Edge Function apagar do Storage
  -- (documentos do entregador e fotos de ocorrências).
  select coalesce(array_agg(storage_path), '{}') into v_doc_paths
    from driver_documents where driver_id = p_user_id;
  select coalesce(array_agg(photo_path), '{}') into v_photo_paths
    from occurrences where reporter_id = p_user_id and photo_path is not null;

  -- ------------------------------------------------------------------
  -- Anonimização do histórico retido
  -- ------------------------------------------------------------------
  if v_profile.role = 'driver' then
    -- Posição registrada nos eventos das corridas é dado pessoal de
    -- localização: some. O evento (etapa + horário) fica, sem autor.
    update delivery_events
       set lat = null, lng = null, actor_id = null
     where actor_id = p_user_id;
    -- Entregas concluídas/canceladas ficam para o histórico da loja e
    -- para fins fiscais/contábeis, sem vínculo com o entregador.
    update deliveries
       set driver_id = null, driver_rating = null
     where driver_id = p_user_id;
    update deliveries
       set current_offer_driver_id = null
     where current_offer_driver_id = p_user_id;
    -- Financeiro: valores e datas ficam (obrigação fiscal/contábil),
    -- sem vínculo e sem chave Pix.
    update wallet_transactions set driver_id = null where driver_id = p_user_id;
    update payout_requests
       set driver_id = null, pix_key = 'removida'
     where driver_id = p_user_id;
    -- Ocorrências relatadas: fica o registro operacional da entrega,
    -- sem autor, descrição nem foto.
    update occurrences
       set reporter_id = null, description = null, photo_path = null
     where reporter_id = p_user_id;
    delete from delivery_offers where driver_id = p_user_id;
    delete from driver_documents where driver_id = p_user_id;

    -- Cadastro do entregador anonimizado já aqui (o delete do Auth
    -- cascateia a linha depois; se ele falhar, nada pessoal resta e
    -- a conta fica bloqueada/offline).
    update drivers set
      cpf = 'excluido:' || md5(random()::text || clock_timestamp()::text),
      birth_date = date '1900-01-01',
      city = '—', address = '[removido]', vehicle = 'a_pe', plate = null,
      pix_key = 'removida', rejection_note = null,
      status = 'blocked', is_online = false,
      last_lat = null, last_lng = null, last_seen_at = null,
      location_consent = false, location_consent_at = null
     where id = p_user_id;
  end if;

  if v_profile.role = 'business' then
    -- Entregas da loja: valores/datas ficam (fiscal/contábil), mas os
    -- dados do cliente final e o link público de rastreamento somem.
    delete from customer_notifications
     where delivery_id in (select d.id from deliveries d
                             join businesses b on b.id = d.business_id
                            where b.owner_id = p_user_id);
    delete from delivery_secrets
     where delivery_id in (select d.id from deliveries d
                             join businesses b on b.id = d.business_id
                            where b.owner_id = p_user_id);
    update deliveries d set
      customer_name = 'Cliente removido',
      customer_phone = null,
      dropoff_address = '[removido]',
      dropoff_lat = 0, dropoff_lng = 0,
      notes = null, payment_note = null,
      tracking_token = encode(gen_random_bytes(12), 'hex')
     from businesses b
     where b.id = d.business_id and b.owner_id = p_user_id;
    update delivery_events
       set actor_id = null
     where actor_id = p_user_id;

    -- Loja anonimizada e desvinculada do dono (a linha sobrevive só
    -- como referência histórica das entregas; status 'blocked' tira
    -- a loja de qualquer listagem de entregadores — ver RLS biz_read).
    update businesses set
      owner_id = null,
      name = 'Estabelecimento excluído',
      cnpj = null, phone = null,
      address = '[removido]', city = '—', state = '--',
      lat = 0, lng = 0, status = 'blocked'
     where owner_id = p_user_id;
  end if;

  -- Leads da landing com o mesmo e-mail da conta também somem.
  if v_profile.email is not null then
    delete from leads where lower(email) = lower(v_profile.email);
  end if;

  -- Perfil anonimizado (o delete do Auth cascateia a linha depois).
  update profiles set
    full_name = 'Usuário excluído', email = null, phone = null,
    avatar_url = null
   where id = p_user_id;

  return jsonb_build_object(
    'role', v_profile.role,
    'driverDocPaths', to_jsonb(v_doc_paths),
    'occurrencePhotoPaths', to_jsonb(v_photo_paths)
  );
end $$;

-- Só a service role (Edge Function) executa. Nunca anon/authenticated.
-- (No Supabase a role já existe; o bloco só cria em ambiente de teste.)
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end $$;
revoke all on function prepare_account_deletion(uuid) from public, anon, authenticated;
grant execute on function prepare_account_deletion(uuid) to service_role;
