-- =====================================================================
-- ESCALA LOG — 0002: inteligência logística (dispatch direcionado,
-- ETA dinâmico, notificações ao cliente, alertas e custos por entrega)
--
-- Aditiva e idempotente-ish: pode rodar depois da 0001 (e de novo)
-- sem quebrar o que já existe. Como usar: Supabase → SQL Editor →
-- cole este arquivo inteiro → Run (depois da 0001).
--
-- pg_cron (OPCIONAL, não é criado aqui para a migração nunca falhar
-- onde a extensão não está disponível). Para expirar ofertas e
-- re-despachar automaticamente a cada minuto, no SQL Editor:
--   create extension if not exists pg_cron;
--   select cron.schedule('escala-expire-offers', '* * * * *',
--                        $$select public.expire_offers()$$);
-- E para disparar as notificações enfileiradas, agende (Supabase →
-- Edge Functions → notify-customer → Schedule, ou um cron externo)
-- um POST para a função notify-customer a cada minuto, com o header
-- x-cron-secret igual ao secret CRON_SECRET da função.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Novas colunas
-- ---------------------------------------------------------------------
alter table deliveries
  add column if not exists offered_at            timestamptz,
  add column if not exists arrived_pickup_at     timestamptz,
  add column if not exists arrived_dropoff_at    timestamptz,
  add column if not exists eta_earliest_at       timestamptz,
  add column if not exists eta_latest_at         timestamptz,
  add column if not exists promised_at           timestamptz,
  add column if not exists at_risk               boolean not null default false,
  add column if not exists delay_minutes         int not null default 0,
  add column if not exists current_offer_driver_id uuid references drivers(id),
  add column if not exists offer_expires_at      timestamptz,
  add column if not exists offer_score           numeric,
  add column if not exists message_cost          numeric(10,4) not null default 0,
  add column if not exists maps_cost             numeric(10,4) not null default 0,
  add column if not exists ai_cost               numeric(10,4) not null default 0;
create index if not exists deliveries_current_offer_idx on deliveries(current_offer_driver_id);

alter table delivery_events
  add column if not exists kind text not null default 'stage'
    check (kind in ('offered','stage','eta','notification','alert')),
  add column if not exists note text;

alter table delivery_offers
  add column if not exists score        numeric,
  add column if not exists offered_at   timestamptz not null default now(),
  add column if not exists responded_at timestamptz;
create index if not exists delivery_offers_open_expiry_idx
  on delivery_offers(expires_at) where status = 'open';

-- Estende o check de status das ofertas com 'superseded' (oferta trocada
-- pelo dispatch antes de expirar). O nome da constraint original é
-- descoberto no catálogo; derrubar/recriar é seguro e repetível.
do $$
declare v_name text;
begin
  select conname into v_name from pg_constraint
   where conrelid = 'delivery_offers'::regclass and contype = 'c'
     and pg_get_constraintdef(oid) like '%open%';
  if v_name is not null then
    execute format('alter table delivery_offers drop constraint %I', v_name);
  end if;
  alter table delivery_offers add constraint delivery_offers_status_check
    check (status in ('open','accepted','declined','expired','lost','superseded'));
end $$;

alter table drivers
  add column if not exists location_consent    boolean not null default false,
  add column if not exists location_consent_at timestamptz;

alter table platform_settings
  add column if not exists message_cost_per_send numeric(10,4) not null default 0,
  add column if not exists maps_cost_per_delivery numeric(10,4) not null default 0,
  add column if not exists ai_cost_per_parse      numeric(10,4) not null default 0,
  add column if not exists public_base_url        text not null default '';

-- ---------------------------------------------------------------------
-- Notificações ao cliente (fila; envio é da Edge Function notify-customer)
-- unique(delivery_id, kind): cada tipo é enfileirado no máximo 1x por
-- entrega — inclusive 'delay', que de propósito NÃO se repete.
-- ---------------------------------------------------------------------
create table if not exists customer_notifications (
  id                  uuid primary key default gen_random_uuid(),
  delivery_id         uuid not null references deliveries(id) on delete cascade,
  kind                text not null check (kind in ('to_store','out_for_delivery','delay','arriving','delivered')),
  channel             text not null default 'whatsapp',
  recipient           text,
  body                text not null,
  status              text not null default 'queued' check (status in ('queued','sent','test','failed','skipped')),
  provider_message_id text,
  cost                numeric(10,4) not null default 0,
  created_at          timestamptz not null default now(),
  sent_at             timestamptz,
  unique (delivery_id, kind)
);
create index if not exists customer_notifications_queue_idx
  on customer_notifications(status, created_at);

-- Alertas operacionais (ex.: nenhum entregador elegível)
create table if not exists admin_alerts (
  id          uuid primary key default gen_random_uuid(),
  delivery_id uuid references deliveries(id) on delete cascade,
  kind        text not null,
  message     text not null,
  resolved    boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists admin_alerts_open_idx on admin_alerts(resolved, created_at);

-- ---------------------------------------------------------------------
-- Helpers internos
-- Convenção de autorização das RPCs novas: auth.uid() nulo = chamada
-- de serviço (service_role / pg_cron / SQL direto), pois anon não tem
-- grant de execução e authenticated sempre tem uid.
-- ---------------------------------------------------------------------
create or replace function vehicle_speed_kmh(p_vehicle vehicle_type)
returns numeric language sql immutable as $$
  select case p_vehicle when 'moto' then 30 when 'bike' then 15
                        when 'carro' then 25 else 5 end::numeric;
$$;

create or replace function vehicle_penalty(p_vehicle vehicle_type)
returns numeric language sql immutable as $$
  select case p_vehicle when 'moto' then 0 when 'carro' then 2
                        when 'bike' then 4 else 10 end::numeric;
$$;

-- Quem pode agir sobre uma entrega nas RPCs novas (admin, loja dona,
-- entregador atribuído ou serviço).
create or replace function can_act_on_delivery(p_delivery_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is null or is_admin() or exists (
    select 1 from deliveries d join businesses b on b.id = d.business_id
     where d.id = p_delivery_id
       and (b.owner_id = auth.uid() or d.driver_id = auth.uid()));
$$;

-- ---------------------------------------------------------------------
-- Fila de notificação ao cliente (texto pt-BR montado no servidor)
-- ---------------------------------------------------------------------
create or replace function queue_customer_notification(p_delivery_id uuid, p_kind text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  d deliveries;
  s platform_settings;
  v_biz text;
  v_link text;
  v_eta text;
  v_body text;
  v_id uuid;
  v_cost numeric(10,4);
begin
  if p_kind not in ('to_store','out_for_delivery','delay','arriving','delivered') then
    raise exception 'Tipo de notificação inválido';
  end if;
  if not can_act_on_delivery(p_delivery_id) then raise exception 'Acesso negado'; end if;
  select * into d from deliveries where id = p_delivery_id;
  if d.id is null then return; end if;
  select * into s from platform_settings where id = 1;
  select name into v_biz from businesses where id = d.business_id;

  v_link := rtrim(coalesce(s.public_base_url, ''), '/') || '/rastreio/' || d.tracking_token;
  v_eta := case
    when d.eta_earliest_at is not null and d.eta_latest_at is not null then
      ' Previsão: entre ' || to_char(d.eta_earliest_at at time zone 'America/Sao_Paulo', 'HH24:MI')
      || ' e ' || to_char(d.eta_latest_at at time zone 'America/Sao_Paulo', 'HH24:MI') || '.'
    when d.promised_at is not null then
      ' Previsão: até ' || to_char(d.promised_at at time zone 'America/Sao_Paulo', 'HH24:MI') || '.'
    else '' end;

  v_body := case p_kind
    when 'to_store'         then 'Olá, ' || d.customer_name || '! Seu pedido da ' || v_biz
                                 || ' já tem entregador a caminho da loja.' || v_eta
                                 || ' Acompanhe: ' || v_link
    when 'out_for_delivery' then 'Olá, ' || d.customer_name || '! Seu pedido da ' || v_biz
                                 || ' saiu para entrega.' || v_eta
                                 || ' Acompanhe: ' || v_link
    when 'delay'            then 'Olá, ' || d.customer_name || ', seu pedido da ' || v_biz
                                 || ' pode atrasar um pouco.' || v_eta
                                 || ' Acompanhe: ' || v_link
    when 'arriving'         then 'Olá, ' || d.customer_name || '! O entregador da ' || v_biz
                                 || ' está chegando. Tenha o código de segurança em mãos.'
                                 || ' Acompanhe: ' || v_link
    when 'delivered'        then 'Pedido da ' || v_biz || ' entregue. Obrigado, '
                                 || d.customer_name || '!'
  end;

  -- Sem telefone do cliente: registra como 'skipped', sem custo.
  v_cost := case when nullif(trim(coalesce(d.customer_phone, '')), '') is null
                 then 0 else coalesce(s.message_cost_per_send, 0) end;
  insert into customer_notifications (delivery_id, kind, recipient, body, status, cost)
  values (p_delivery_id, p_kind, nullif(trim(coalesce(d.customer_phone, '')), ''), v_body,
          case when v_cost = 0 and nullif(trim(coalesce(d.customer_phone, '')), '') is null
               then 'skipped' else 'queued' end,
          v_cost)
  on conflict (delivery_id, kind) do nothing
  returning id into v_id;

  if v_id is not null then
    if v_cost > 0 then
      update deliveries set message_cost = message_cost + v_cost where id = p_delivery_id;
    end if;
    insert into delivery_events (delivery_id, status, actor_id, kind, note)
    values (p_delivery_id, d.status, auth.uid(), 'notification', p_kind);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Dispatch direcionado: escolhe UM entregador por vez (menor score).
-- score = minutos até a loja + 8 × entregas ativas + penalidade do
-- veículo; sem localização conhecida, +15 no lugar dos minutos.
-- Só entram: online + aprovado + com consentimento de localização e
-- que ainda não recusaram/expiraram nesta entrega.
-- A versão _internal não checa autorização (é chamada por create/
-- decline/expire, cujos atores nem sempre são a loja) e não tem grant
-- para ninguém; a pública dispatch_delivery faz a checagem.
-- ---------------------------------------------------------------------
create or replace function dispatch_delivery_internal(p_delivery_id uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  d deliveries;
  b businesses;
  s platform_settings;
  v_driver uuid;
  v_score numeric;
  v_expires timestamptz;
begin
  select * into d from deliveries where id = p_delivery_id for update;
  if d.id is null or d.status <> 'searching' then return null; end if;
  select * into b from businesses where id = d.business_id;
  select * into s from platform_settings where id = 1;

  -- Oferta atual ainda válida e entregador continua elegível: mantém
  -- (dispatch repetido é idempotente, não rouba a oferta de ninguém).
  if d.current_offer_driver_id is not null
     and d.offer_expires_at is not null and d.offer_expires_at > now()
     and exists (select 1 from drivers dr
                  where dr.id = d.current_offer_driver_id
                    and dr.is_online and dr.status = 'approved' and dr.location_consent)
     and not exists (select 1 from delivery_offers o
                      where o.delivery_id = d.id and o.driver_id = d.current_offer_driver_id
                        and o.status in ('declined','expired')) then
    return d.current_offer_driver_id;
  end if;

  select cand.id, cand.score into v_driver, v_score
  from (
    select dr.id,
           (case when dr.last_lat is null or dr.last_lng is null then 15
                 else route_km(dr.last_lat, dr.last_lng, b.lat, b.lng)
                      / vehicle_speed_kmh(dr.vehicle) * 60 end)
           + 8 * (select count(*) from deliveries a
                   where a.driver_id = dr.id and a.status not in ('delivered','canceled'))
           + vehicle_penalty(dr.vehicle) as score
      from drivers dr
     where dr.is_online and dr.status = 'approved' and dr.location_consent
       and not exists (select 1 from delivery_offers o
                        where o.delivery_id = d.id and o.driver_id = dr.id
                          and o.status in ('declined','expired'))
  ) cand
  order by cand.score asc, cand.id
  limit 1;

  if v_driver is null then
    update deliveries set current_offer_driver_id = null, offer_expires_at = null,
                          offer_score = null
     where id = d.id;
    -- Alerta sem repetir: no máximo 1 não resolvido por entrega+tipo
    -- a cada 10 minutos.
    if not exists (select 1 from admin_alerts
                    where delivery_id = d.id and kind = 'no_driver' and not resolved
                      and created_at > now() - interval '10 minutes') then
      insert into admin_alerts (delivery_id, kind, message)
      values (d.id, 'no_driver',
              'Nenhum entregador elegível para a entrega #' || d.code);
      insert into delivery_events (delivery_id, status, kind, note)
      values (d.id, 'searching', 'alert', 'no_driver');
    end if;
    return null;
  end if;

  v_expires := now() + make_interval(secs => coalesce(s.offer_timeout_seconds, 30));

  -- Ofertas abertas de outros entregadores foram substituídas.
  update delivery_offers set status = 'superseded', responded_at = now()
   where delivery_id = d.id and status = 'open' and driver_id <> v_driver;

  insert into delivery_offers (delivery_id, driver_id, status, expires_at, score, offered_at, responded_at)
  values (d.id, v_driver, 'open', v_expires, v_score, now(), null)
  on conflict (delivery_id, driver_id) do update
    set status = 'open', expires_at = excluded.expires_at, score = excluded.score,
        offered_at = now(), responded_at = null;

  update deliveries
     set offered_at = coalesce(offered_at, now()),
         current_offer_driver_id = v_driver,
         offer_expires_at = v_expires,
         offer_score = v_score
   where id = d.id;

  insert into delivery_events (delivery_id, status, actor_id, kind, note)
  values (d.id, 'searching', v_driver, 'offered',
          'Oferta enviada (score ' || round(v_score, 1) || ')');
  return v_driver;
end $$;

create or replace function dispatch_delivery(p_delivery_id uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if not (auth.uid() is null or is_admin() or exists (
        select 1 from deliveries d join businesses b on b.id = d.business_id
         where d.id = p_delivery_id and b.owner_id = auth.uid())) then
    raise exception 'Acesso negado';
  end if;
  return dispatch_delivery_internal(p_delivery_id);
end $$;

-- Expira ofertas vencidas e re-despacha as entregas ainda procurando.
-- Pensada para pg_cron a cada minuto (ver cabeçalho); admin também pode.
create or replace function expire_offers()
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_expired int;
  r record;
begin
  if auth.uid() is not null and not is_admin() then
    raise exception 'Acesso negado';
  end if;

  with expired as (
    update delivery_offers set status = 'expired', responded_at = now()
     where status = 'open' and expires_at <= now()
    returning delivery_id, driver_id
  ), cleared as (
    update deliveries d set current_offer_driver_id = null,
                            offer_expires_at = null, offer_score = null
      from expired e
     where d.id = e.delivery_id and d.current_offer_driver_id = e.driver_id
    returning d.id
  )
  select count(*) into v_expired from expired;

  for r in select id from deliveries where status = 'searching' loop
    perform dispatch_delivery_internal(r.id);
  end loop;
  return v_expired;
end $$;

-- ---------------------------------------------------------------------
-- ETA dinâmico a partir da última localização do entregador.
-- Antes da coleta inclui o trecho loja → cliente; depois, só o resto.
-- ---------------------------------------------------------------------
create or replace function refresh_eta(p_delivery_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  d deliveries;
  b businesses;
  dr drivers;
  v_minutes numeric;
  v_buffer numeric;
  v_center timestamptz;
  v_earliest timestamptz;
  v_latest timestamptz;
  v_promised timestamptz;
  v_delay int;
  v_risk boolean;
begin
  if not can_act_on_delivery(p_delivery_id) then raise exception 'Acesso negado'; end if;
  select * into d from deliveries where id = p_delivery_id;
  if d.id is null or d.driver_id is null
     or d.status in ('searching','delivered','canceled') then return; end if;
  select * into dr from drivers where id = d.driver_id;
  if dr.last_lat is null or dr.last_lng is null then return; end if;
  select * into b from businesses where id = d.business_id;

  if d.status in ('accepted','to_pickup','at_pickup') then
    v_minutes := route_km(dr.last_lat, dr.last_lng, b.lat, b.lng)
                   / vehicle_speed_kmh(dr.vehicle) * 60
                 + d.distance_km / vehicle_speed_kmh(dr.vehicle) * 60
                 + case when d.status = 'at_pickup' then 4 else 6 end;
  else
    v_minutes := route_km(dr.last_lat, dr.last_lng, d.dropoff_lat, d.dropoff_lng)
                   / vehicle_speed_kmh(dr.vehicle) * 60
                 + case when d.status = 'at_dropoff' then 1 else 2 end;
  end if;

  v_center   := now() + make_interval(secs => (v_minutes * 60)::double precision);
  v_buffer   := greatest(4, v_minutes * 0.15);
  v_earliest := greatest(now(), v_center - make_interval(secs => (v_buffer * 60)::double precision));
  v_latest   := v_center + make_interval(secs => (v_buffer * 60)::double precision);
  v_promised := coalesce(d.promised_at, d.created_at + make_interval(mins => d.eta_minutes));
  v_delay    := greatest(0, ceil(extract(epoch from (v_latest - v_promised)) / 60))::int;
  v_risk     := v_delay > 5;

  update deliveries
     set eta_earliest_at = v_earliest, eta_latest_at = v_latest,
         promised_at = v_promised, delay_minutes = v_delay, at_risk = v_risk
   where id = d.id;

  if v_risk and not d.at_risk then
    insert into delivery_events (delivery_id, status, actor_id, kind, note)
    values (d.id, d.status, d.driver_id, 'eta',
            'Risco de atraso: +' || v_delay || ' min');
  end if;
  if v_risk then
    perform queue_customer_notification(d.id, 'delay');
  end if;
end $$;

-- Localização do entregador: só online + aprovado + com consentimento.
create or replace function update_driver_location(p_lat float8, p_lng float8)
returns void
language plpgsql security definer set search_path = public as $$
declare
  dr drivers;
  v_delivery uuid;
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90
     or p_lng not between -180 and 180 then
    raise exception 'Coordenadas inválidas';
  end if;
  select * into dr from drivers where id = auth.uid();
  if dr.id is null or dr.status <> 'approved' then
    raise exception 'Entregador não aprovado';
  end if;
  if not dr.is_online then raise exception 'Fique online para enviar localização'; end if;
  if not dr.location_consent then
    raise exception 'Consentimento de localização necessário';
  end if;

  update drivers set last_lat = p_lat, last_lng = p_lng, last_seen_at = now()
   where id = dr.id;

  select id into v_delivery from deliveries
   where driver_id = dr.id and status not in ('searching','delivered','canceled')
   order by created_at desc limit 1;
  if v_delivery is not null then
    begin
      perform refresh_eta(v_delivery);
    exception when others then null;  -- ETA nunca derruba o envio de localização
    end;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- RPCs substituídas (mesmas assinaturas da 0001)
-- ---------------------------------------------------------------------

-- Criação: preço no servidor (como na 0001) + promessa/ETA inicial,
-- custo de mapas e dispatch imediato para o melhor entregador.
create or replace function create_delivery(
  p_business_id uuid, p_customer_name text, p_customer_phone text, p_dropoff_address text,
  p_dropoff_lat float8, p_dropoff_lng float8, p_notes text default null,
  p_order_value numeric default null, p_payment_note text default null
) returns deliveries
language plpgsql security definer set search_path = public as $$
declare
  b businesses;
  s platform_settings;
  v_km numeric;
  v_total numeric;
  v_eta int;
  v_buffer numeric;
  v_promised timestamptz;
  v_row deliveries;
begin
  select * into b from businesses where id = p_business_id and owner_id = auth.uid();
  if b.id is null then raise exception 'Estabelecimento não encontrado'; end if;
  if b.status <> 'approved' then raise exception 'Estabelecimento aguardando aprovação'; end if;
  select * into s from platform_settings where id = 1;

  v_km := route_km(b.lat, b.lng, p_dropoff_lat, p_dropoff_lng);
  if v_km > 40 then raise exception 'Endereço fora da área de entrega'; end if;
  v_total := round(s.base_fee + s.per_km_fee * v_km, 2);
  v_eta := greatest(8, ceil(v_km * 3.5 + 6))::int;
  v_buffer := greatest(4, v_eta * 0.15);
  v_promised := now() + make_interval(mins => v_eta);

  insert into deliveries (business_id, customer_name, customer_phone, dropoff_address, dropoff_lat, dropoff_lng,
                          notes, order_value, payment_note, distance_km, eta_minutes, price_total, platform_fee, driver_payout,
                          promised_at, eta_earliest_at, eta_latest_at, maps_cost)
  values (b.id, p_customer_name, nullif(p_customer_phone, ''), p_dropoff_address, p_dropoff_lat, p_dropoff_lng,
          nullif(p_notes, ''), p_order_value, p_payment_note, v_km, v_eta,
          v_total, round(v_total * s.commission_pct / 100, 2), v_total - round(v_total * s.commission_pct / 100, 2),
          v_promised,
          v_promised - make_interval(secs => (v_buffer * 60)::double precision),
          v_promised + make_interval(secs => (v_buffer * 60)::double precision),
          coalesce(s.maps_cost_per_delivery, 0))
  returning * into v_row;

  insert into delivery_secrets (delivery_id) values (v_row.id);
  insert into delivery_events (delivery_id, status, actor_id, kind)
  values (v_row.id, 'searching', auth.uid(), 'stage');

  perform dispatch_delivery_internal(v_row.id);
  select * into v_row from deliveries where id = v_row.id;
  return v_row;
end $$;

-- Aceite ATÔMICO e direcionado: só quem recebeu a oferta (ou corrida
-- legada sem oferta atual) e dentro do prazo da oferta.
create or replace function accept_delivery(p_delivery_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_driver drivers;
  v_id uuid;
begin
  select * into v_driver from drivers where id = auth.uid();
  if v_driver.id is null or v_driver.status <> 'approved' then raise exception 'Entregador não aprovado'; end if;
  if not v_driver.is_online then raise exception 'Fique online para aceitar corridas'; end if;
  if exists (select 1 from deliveries where driver_id = v_driver.id and status not in ('delivered','canceled')) then
    raise exception 'Você já tem uma corrida em andamento';
  end if;

  update deliveries
     set driver_id = v_driver.id, status = 'accepted', accepted_at = now(),
         current_offer_driver_id = null, offer_expires_at = null, offer_score = null
   where id = p_delivery_id and status = 'searching' and driver_id is null
     and (current_offer_driver_id is null
          or (current_offer_driver_id = v_driver.id
              and (offer_expires_at is null or offer_expires_at > now())))
  returning id into v_id;
  if v_id is null then
    raise exception 'Corrida já foi aceita por outro entregador ou a oferta expirou';
  end if;

  insert into delivery_offers (delivery_id, driver_id, status, responded_at)
  values (p_delivery_id, v_driver.id, 'accepted', now())
  on conflict (delivery_id, driver_id) do update
    set status = 'accepted', responded_at = now();
  update delivery_offers set status = 'lost', responded_at = now()
   where delivery_id = p_delivery_id and status = 'open' and driver_id <> v_driver.id;
  insert into delivery_events (delivery_id, status, actor_id, kind)
  values (p_delivery_id, 'accepted', v_driver.id, 'stage');

  perform queue_customer_notification(p_delivery_id, 'to_store');
end $$;

-- Recusa / expiração: registra e já oferece ao próximo da fila.
create or replace function decline_delivery(p_delivery_id uuid, p_expired boolean default false)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from drivers where id = auth.uid()) then
    raise exception 'Entregador não encontrado';
  end if;
  if not exists (select 1 from deliveries
                  where id = p_delivery_id and status = 'searching') then
    return;  -- já aceita/cancelada: recusar vira no-op
  end if;
  insert into delivery_offers (delivery_id, driver_id, status, responded_at)
  values (p_delivery_id, auth.uid(),
          case when p_expired then 'expired' else 'declined' end, now())
  on conflict (delivery_id, driver_id) do update
    set status = excluded.status, responded_at = now();

  update deliveries set current_offer_driver_id = null,
                        offer_expires_at = null, offer_score = null
   where id = p_delivery_id and current_offer_driver_id = auth.uid()
     and status = 'searching';

  if exists (select 1 from deliveries where id = p_delivery_id and status = 'searching') then
    perform dispatch_delivery_internal(p_delivery_id);
  end if;
end $$;

-- Avanço de etapa: carimbos de chegada, notificações e carteira/código
-- de segurança exatamente como na 0001.
create or replace function advance_delivery(p_delivery_id uuid, p_code text default null,
                                            p_lat float8 default null, p_lng float8 default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_row  deliveries;
  v_next delivery_status;
  v_hold numeric;
begin
  select * into v_row from deliveries where id = p_delivery_id for update;
  if v_row.id is null or v_row.driver_id is distinct from auth.uid() then
    raise exception 'Corrida não pertence a este entregador';
  end if;

  v_next := case v_row.status
    when 'accepted'   then 'to_pickup'
    when 'to_pickup'  then 'at_pickup'
    when 'at_pickup'  then 'picked_up'
    when 'picked_up'  then 'to_dropoff'
    when 'to_dropoff' then 'at_dropoff'
    when 'at_dropoff' then 'delivered'
  end;
  if v_next is null then raise exception 'Etapa inválida'; end if;

  if v_next = 'delivered' and not exists (
    select 1 from delivery_secrets where delivery_id = p_delivery_id and security_code = coalesce(p_code, '')
  ) then
    raise exception 'Código de segurança incorreto';
  end if;

  update deliveries set
    status             = v_next,
    arrived_pickup_at  = case when v_next = 'at_pickup'  then now() else arrived_pickup_at end,
    picked_up_at       = case when v_next = 'picked_up'  then now() else picked_up_at end,
    arrived_dropoff_at = case when v_next = 'at_dropoff' then now() else arrived_dropoff_at end,
    delivered_at       = case when v_next = 'delivered'  then now() else delivered_at end
  where id = p_delivery_id;

  insert into delivery_events (delivery_id, status, actor_id, lat, lng, kind)
  values (p_delivery_id, v_next, auth.uid(), p_lat, p_lng, 'stage');

  if v_next in ('picked_up','to_dropoff') then
    perform queue_customer_notification(p_delivery_id, 'out_for_delivery');
  elsif v_next = 'at_dropoff' then
    perform queue_customer_notification(p_delivery_id, 'arriving');
  elsif v_next = 'delivered' then
    perform queue_customer_notification(p_delivery_id, 'delivered');
  end if;

  if v_next <> 'delivered' then
    begin
      perform refresh_eta(p_delivery_id);
    exception when others then null;
    end;
  end if;

  if v_next = 'delivered' then
    select pending_hold_hours into v_hold from platform_settings where id = 1;
    insert into wallet_transactions (driver_id, delivery_id, type, amount, status, available_at, description)
    values (v_row.driver_id, v_row.id, 'delivery_credit', v_row.driver_payout, 'pending',
            now() + v_hold * interval '1 hour', 'Entrega #' || v_row.code);
  end if;
end $$;

-- Cancelamento (estabelecimento dono ou admin), só antes da coleta.
create or replace function cancel_delivery(p_delivery_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_row deliveries;
begin
  select d.* into v_row from deliveries d join businesses b on b.id = d.business_id
   where d.id = p_delivery_id and (b.owner_id = auth.uid() or is_admin()) for update of d;
  if v_row.id is null then raise exception 'Entrega não encontrada'; end if;
  if v_row.status not in ('searching','accepted','to_pickup','at_pickup') then
    raise exception 'Não é possível cancelar após a coleta';
  end if;
  update deliveries set status = 'canceled', canceled_at = now(), cancel_reason = p_reason,
                        current_offer_driver_id = null, offer_expires_at = null,
                        offer_score = null
   where id = p_delivery_id;
  update delivery_offers set status = 'superseded', responded_at = now()
   where delivery_id = p_delivery_id and status = 'open';
  insert into delivery_events (delivery_id, status, actor_id, kind)
  values (p_delivery_id, 'canceled', auth.uid(), 'stage');
end $$;

-- ---------------------------------------------------------------------
-- Proteção do entregador: mantém a da 0001 e exige online + aprovado +
-- consentimento para gravar localização direto pela API (o caminho
-- normal é a RPC update_driver_location). Limpar a localização
-- (null) é sempre permitido.
-- ---------------------------------------------------------------------
create or replace function protect_driver_fields() returns trigger language plpgsql as $$
begin
  if is_api_user() then
    new.status := old.status;
    new.rejection_note := old.rejection_note;
    new.rating_avg := old.rating_avg;
    new.rating_count := old.rating_count;
    new.location_consent_at := old.location_consent_at;
    if new.is_online and not old.is_online and old.status <> 'approved' then
      raise exception 'Cadastro aguardando aprovação';
    end if;
    if (new.last_lat is distinct from old.last_lat
        or new.last_lng is distinct from old.last_lng)
       and (new.last_lat is not null or new.last_lng is not null)
       and not (new.is_online and new.location_consent and old.status = 'approved') then
      raise exception 'Localização exige entregador online, aprovado e com consentimento';
    end if;
  end if;
  if new.location_consent and not old.location_consent then
    new.location_consent_at := now();
  elsif not new.location_consent and old.location_consent then
    new.location_consent_at := null;
  end if;
  if new.status <> 'approved' then new.is_online := false; end if;
  return new;
end $$;

-- Visibilidade: corrida procurando entregador só aparece para quem
-- recebeu a oferta (fallback legado: sem oferta atual, qualquer
-- entregador ativo vê, como na 0001).
create or replace function can_see_delivery(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from deliveries d where d.id = p_id and (
      is_admin()
      or d.business_id in (select my_business_ids())
      or d.driver_id = auth.uid()
      or (d.status = 'searching' and is_active_driver()
          and (d.current_offer_driver_id is null
               or d.current_offer_driver_id = auth.uid()))
    ));
$$;

-- Rastreamento público: + janela de ETA, risco/atraso e kind dos eventos.
create or replace function get_tracking(p_token text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'delivery', jsonb_build_object(
      'code', d.code, 'status', d.status, 'customerName', d.customer_name, 'dropoffAddress', d.dropoff_address,
      'dropoffLat', d.dropoff_lat, 'dropoffLng', d.dropoff_lng, 'etaMinutes', d.eta_minutes,
      'etaEarliestAt', extract(epoch from d.eta_earliest_at) * 1000,
      'etaLatestAt', extract(epoch from d.eta_latest_at) * 1000,
      'promisedAt', extract(epoch from d.promised_at) * 1000,
      'atRisk', d.at_risk, 'delayMinutes', d.delay_minutes,
      'securityCode', s.security_code, 'trackingToken', d.tracking_token, 'driverRating', d.driver_rating,
      'events', coalesce((select jsonb_agg(jsonb_build_object('status', e.status, 'kind', e.kind,
                            'at', extract(epoch from e.created_at) * 1000) order by e.id)
                          from delivery_events e where e.delivery_id = d.id), '[]'::jsonb)),
    'business', jsonb_build_object('name', b.name, 'lat', b.lat, 'lng', b.lng),
    'driver', case when dr.id is null then null else jsonb_build_object(
      'fullName', split_part(p.full_name, ' ', 1), 'photo', p.avatar_url, 'vehicle', dr.vehicle, 'plate', dr.plate,
      'ratingAvg', dr.rating_avg,
      'lat', case when d.status in ('to_pickup','at_pickup','picked_up','to_dropoff','at_dropoff') then dr.last_lat end,
      'lng', case when d.status in ('to_pickup','at_pickup','picked_up','to_dropoff','at_dropoff') then dr.last_lng end) end)
  from deliveries d
  join businesses b on b.id = d.business_id
  left join delivery_secrets s on s.delivery_id = d.id
  left join drivers dr on dr.id = d.driver_id
  left join profiles p on p.id = dr.id
  where d.tracking_token = p_token;
$$;

-- ---------------------------------------------------------------------
-- RLS das tabelas novas: admin tudo; loja lê as das suas entregas;
-- entregador não lê notificações. Insert só via RPC/service_role
-- (nenhuma policy de insert para authenticated).
-- ---------------------------------------------------------------------
alter table customer_notifications enable row level security;
alter table admin_alerts           enable row level security;

drop policy if exists notifications_admin on customer_notifications;
drop policy if exists notifications_business_read on customer_notifications;
create policy notifications_admin on customer_notifications
  for all to authenticated using (is_admin()) with check (is_admin());
create policy notifications_business_read on customer_notifications
  for select to authenticated using (
    exists (select 1 from deliveries d
             where d.id = delivery_id and d.business_id in (select my_business_ids())));

drop policy if exists alerts_admin on admin_alerts;
drop policy if exists alerts_business_read on admin_alerts;
create policy alerts_admin on admin_alerts
  for all to authenticated using (is_admin()) with check (is_admin());
create policy alerts_business_read on admin_alerts
  for select to authenticated using (
    delivery_id is not null and exists (
      select 1 from deliveries d
       where d.id = delivery_id and d.business_id in (select my_business_ids())));

-- Grants de tabela mínimos (o RLS acima decide as linhas; update só
-- passa para o admin, pela policy *_admin).
revoke all on customer_notifications, admin_alerts from public, anon;
revoke insert, delete on customer_notifications, admin_alerts from authenticated;
grant select, update on customer_notifications, admin_alerts to authenticated;

-- ---------------------------------------------------------------------
-- Grants das funções novas (padrão da 0001: nada para public/anon)
-- ---------------------------------------------------------------------
revoke execute on function
  vehicle_speed_kmh(vehicle_type), vehicle_penalty(vehicle_type),
  can_act_on_delivery(uuid), queue_customer_notification(uuid, text),
  dispatch_delivery_internal(uuid), dispatch_delivery(uuid), expire_offers(),
  refresh_eta(uuid), update_driver_location(float8, float8)
from public, anon;
revoke execute on function dispatch_delivery_internal(uuid),
  vehicle_speed_kmh(vehicle_type), vehicle_penalty(vehicle_type),
  can_act_on_delivery(uuid) from authenticated;
grant execute on function
  queue_customer_notification(uuid, text), dispatch_delivery(uuid),
  expire_offers(), refresh_eta(uuid), update_driver_location(float8, float8)
to authenticated;

-- Realtime das tabelas novas (ignora se já estiverem na publicação
-- ou se a publicação não existir fora do Supabase).
do $$
begin
  begin
    alter publication supabase_realtime add table customer_notifications;
  exception when duplicate_object or undefined_object then null;
  end;
  begin
    alter publication supabase_realtime add table admin_alerts;
  exception when duplicate_object or undefined_object then null;
  end;
end $$;
