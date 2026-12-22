-- =====================================================================
-- ESCALA LOG — Schema (Supabase / PostgreSQL)
-- Conectando negócios. Movimentando entregas.
--
-- Um único banco para os três ambientes (Driver, Business, Admin) +
-- rastreamento público. Permissões ficam no RLS; tudo que mexe em
-- dinheiro ou estado de entrega passa por funções RPC no servidor.
--
-- Como usar: Supabase → SQL Editor → cole este arquivo inteiro → Run.
-- =====================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
create type user_role       as enum ('driver', 'business', 'admin');
create type approval_status as enum ('pending', 'approved', 'rejected', 'blocked');
create type vehicle_type    as enum ('moto', 'bike', 'carro', 'a_pe');
create type delivery_status as enum (
  'searching', 'accepted', 'to_pickup', 'at_pickup', 'picked_up',
  'to_dropoff', 'at_dropoff', 'delivered', 'canceled'
);
create type tx_type   as enum ('delivery_credit', 'payout', 'adjustment');
create type tx_status as enum ('pending', 'available', 'paid', 'canceled');

-- ---------------------------------------------------------------------
-- Configurações da plataforma (editáveis no Admin)
-- ---------------------------------------------------------------------
create table platform_settings (
  id                     int primary key default 1 check (id = 1),
  commission_pct         numeric(5,2) not null default 15.00,
  base_fee               numeric(10,2) not null default 6.00,
  per_km_fee             numeric(10,2) not null default 1.80,
  offer_timeout_seconds  int not null default 30,
  pending_hold_hours     numeric(6,2) not null default 24,
  min_payout             numeric(10,2) not null default 20.00,
  updated_at             timestamptz not null default now()
);
insert into platform_settings (id) values (1);

-- ---------------------------------------------------------------------
-- Perfis (1:1 com auth.users)
-- ---------------------------------------------------------------------
create table profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  role        user_role not null,
  full_name   text not null,
  email       text,
  phone       text,
  avatar_url  text,
  created_at  timestamptz not null default now()
);

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;

-- ---------------------------------------------------------------------
-- Entregadores
-- ---------------------------------------------------------------------
create table drivers (
  id             uuid primary key references profiles(id) on delete cascade,
  cpf            text not null unique,
  birth_date     date not null,
  city           text not null,
  state          char(2) not null,
  address        text not null,
  vehicle        vehicle_type not null,
  plate          text,
  pix_key_type   text not null check (pix_key_type in ('cpf','email','telefone','aleatoria')),
  pix_key        text not null,
  status         approval_status not null default 'pending',
  rejection_note text,
  is_online      boolean not null default false,
  last_lat       double precision,
  last_lng       double precision,
  last_seen_at   timestamptz,
  rating_avg     numeric(3,2) not null default 5.00,
  rating_count   int not null default 0,
  created_at     timestamptz not null default now(),
  constraint plate_required check (vehicle not in ('moto','carro') or plate is not null)
);

create table driver_documents (
  id           uuid primary key default gen_random_uuid(),
  driver_id    uuid not null references drivers(id) on delete cascade,
  doc_type     text not null check (doc_type in ('cnh','rg','crlv','comprovante_residencia','selfie','outro')),
  storage_path text not null,          -- bucket privado "driver-docs"
  status       approval_status not null default 'pending',
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Estabelecimentos
-- ---------------------------------------------------------------------
create table businesses (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references profiles(id) on delete cascade,
  name        text not null,
  cnpj        text,
  category    text not null,
  phone       text,
  address     text not null,
  city        text not null,
  state       char(2) not null,
  lat         double precision not null,
  lng         double precision not null,
  status      approval_status not null default 'pending',
  created_at  timestamptz not null default now()
);
create index on businesses(owner_id);

-- ---------------------------------------------------------------------
-- Entregas
-- ---------------------------------------------------------------------
create table deliveries (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique default upper(substr(md5(gen_random_uuid()::text), 1, 6)),
  business_id     uuid not null references businesses(id),
  driver_id       uuid references drivers(id),
  status          delivery_status not null default 'searching',

  customer_name   text not null,
  customer_phone  text,
  dropoff_address text not null,
  dropoff_lat     double precision not null,
  dropoff_lng     double precision not null,
  notes           text,
  order_value     numeric(10,2),
  payment_note    text,

  distance_km     numeric(6,2) not null,
  eta_minutes     int not null,
  price_total     numeric(10,2) not null,     -- cobrado do estabelecimento
  platform_fee    numeric(10,2) not null,     -- comissão Escala Log
  driver_payout   numeric(10,2) not null,     -- o que o entregador recebe

  tracking_token  text not null unique default encode(gen_random_bytes(12), 'hex'),

  created_at      timestamptz not null default now(),
  accepted_at     timestamptz,
  picked_up_at    timestamptz,
  delivered_at    timestamptz,
  canceled_at     timestamptz,
  cancel_reason   text,

  driver_rating   smallint check (driver_rating between 1 and 5)
);
create index on deliveries(business_id, created_at desc);
create index on deliveries(driver_id, created_at desc);
create index on deliveries(status);

-- Código de segurança fica em tabela separada: o entregador NUNCA consegue lê-lo,
-- só o estabelecimento, o admin e o consumidor (via link de rastreamento).
create table delivery_secrets (
  delivery_id   uuid primary key references deliveries(id) on delete cascade,
  security_code char(4) not null default lpad((floor(random()*10000))::int::text, 4, '0')
);

-- Ofertas: registra recusas/expirações por entregador
create table delivery_offers (
  id          uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references deliveries(id) on delete cascade,
  driver_id   uuid not null references drivers(id) on delete cascade,
  status      text not null default 'open' check (status in ('open','accepted','declined','expired','lost')),
  expires_at  timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  unique (delivery_id, driver_id)
);

-- Linha do tempo da entrega
create table delivery_events (
  id          bigserial primary key,
  delivery_id uuid not null references deliveries(id) on delete cascade,
  status      delivery_status not null,
  actor_id    uuid,
  lat         double precision,
  lng         double precision,
  created_at  timestamptz not null default now()
);
create index on delivery_events(delivery_id);

-- Ocorrências
create table occurrences (
  id          uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references deliveries(id) on delete cascade,
  reporter_id uuid not null references profiles(id),
  kind        text not null check (kind in ('cliente_ausente','endereco_errado','pedido_danificado','acidente','atraso_coleta','outro')),
  description text,
  photo_path  text,
  resolved    boolean not null default false,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Carteira do entregador
-- ---------------------------------------------------------------------
create table wallet_transactions (
  id           uuid primary key default gen_random_uuid(),
  driver_id    uuid not null references drivers(id) on delete cascade,
  delivery_id  uuid references deliveries(id),
  type         tx_type not null,
  amount       numeric(10,2) not null,      -- positivo = crédito, negativo = débito
  status       tx_status not null default 'pending',
  available_at timestamptz not null default now(),
  description  text,
  created_at   timestamptz not null default now()
);
create index on wallet_transactions(driver_id, created_at desc);

create table payout_requests (
  id           uuid primary key default gen_random_uuid(),
  driver_id    uuid not null references drivers(id) on delete cascade,
  amount       numeric(10,2) not null check (amount > 0),
  pix_key      text not null,
  status       text not null default 'requested' check (status in ('requested','paid','rejected')),
  processed_at timestamptz,
  created_at   timestamptz not null default now()
);

-- Leads da landing page
create table leads (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('business','driver','contato')),
  name       text not null,
  phone      text,
  email      text,
  city       text,
  message    text,
  created_at timestamptz not null default now()
);

create table cities (
  id     serial primary key,
  name   text not null,
  state  char(2) not null,
  active boolean not null default true
);
insert into cities (name, state) values ('São Paulo','SP'), ('Campinas','SP'), ('Belo Horizonte','MG'), ('Rio de Janeiro','RJ');

-- Saldo (respeita o RLS de quem consulta)
create or replace view driver_balances with (security_invoker = true) as
select
  t.driver_id,
  coalesce(sum(t.amount) filter (where t.available_at <= now()), 0) as available,
  coalesce(sum(t.amount) filter (where t.available_at >  now()), 0) as pending
from wallet_transactions t
where t.status <> 'canceled'
group by t.driver_id;

-- =====================================================================
-- Cadastro: cria perfil + entregador/estabelecimento a partir do signUp
-- (os dados vêm em options.data do supabase.auth.signUp)
-- =====================================================================
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  if m->>'role' = 'driver' then
    insert into profiles (id, role, full_name, email, phone)
    values (new.id, 'driver', m->>'full_name', new.email, m->>'phone');
    insert into drivers (id, cpf, birth_date, city, state, address, vehicle, plate, pix_key_type, pix_key)
    values (new.id, m->>'cpf', (m->>'birth_date')::date, m->>'city', upper(m->>'state'), m->>'address',
            (m->>'vehicle')::vehicle_type, nullif(upper(m->>'plate'), ''), m->>'pix_key_type', m->>'pix_key');
  elsif m->>'role' = 'business' then
    insert into profiles (id, role, full_name, email, phone)
    values (new.id, 'business', m->>'owner_name', new.email, m->>'phone');
    insert into businesses (owner_id, name, cnpj, category, phone, address, city, state, lat, lng)
    values (new.id, m->>'name', nullif(m->>'cnpj', ''), m->>'category', m->>'phone', m->>'address',
            m->>'city', upper(m->>'state'), (m->>'lat')::double precision, (m->>'lng')::double precision);
  end if;
  -- 'admin' nunca é criado por aqui: veja supabase/seed_admin.sql
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- =====================================================================
-- Proteções: só o admin muda papel, status de aprovação e avaliação.
-- Valem para alterações feitas direto pela API (papéis anon/authenticated);
-- as funções RPC abaixo rodam como dono do banco e aplicam as próprias regras.
-- =====================================================================
create or replace function is_api_user() returns boolean language sql stable as $$
  select current_user in ('anon', 'authenticated') and not is_admin();
$$;
create or replace function protect_profile() returns trigger language plpgsql as $$
begin
  if is_api_user() then new.role := old.role; end if;
  return new;
end $$;
create trigger trg_protect_profile before update on profiles for each row execute function protect_profile();

create or replace function protect_driver_fields() returns trigger language plpgsql as $$
begin
  if is_api_user() then
    new.status := old.status;
    new.rejection_note := old.rejection_note;
    new.rating_avg := old.rating_avg;
    new.rating_count := old.rating_count;
    if new.is_online and not old.is_online and old.status <> 'approved' then
      raise exception 'Cadastro aguardando aprovação';
    end if;
  end if;
  if new.status <> 'approved' then new.is_online := false; end if;
  return new;
end $$;
create trigger trg_protect_driver before update on drivers for each row execute function protect_driver_fields();

create or replace function protect_business_fields() returns trigger language plpgsql as $$
begin
  if is_api_user() then
    new.status := old.status;
    new.owner_id := old.owner_id;
  end if;
  return new;
end $$;
create trigger trg_protect_business before update on businesses for each row execute function protect_business_fields();

-- =====================================================================
-- RPCs (regras de negócio no servidor)
-- =====================================================================

-- Distância aproximada por ruas (linha reta × 1,3)
create or replace function route_km(a_lat float8, a_lng float8, b_lat float8, b_lng float8)
returns numeric language sql immutable as $$
  select round((2 * 6371 * asin(sqrt(
    power(sin(radians(b_lat - a_lat) / 2), 2) +
    cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2)
  )) * 1.3)::numeric, 2);
$$;

-- Criação da entrega: o PREÇO é calculado aqui, nunca no navegador.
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
  v_row deliveries;
begin
  select * into b from businesses where id = p_business_id and owner_id = auth.uid();
  if b.id is null then raise exception 'Estabelecimento não encontrado'; end if;
  if b.status <> 'approved' then raise exception 'Estabelecimento aguardando aprovação'; end if;
  select * into s from platform_settings where id = 1;

  v_km := route_km(b.lat, b.lng, p_dropoff_lat, p_dropoff_lng);
  if v_km > 40 then raise exception 'Endereço fora da área de entrega'; end if;
  v_total := round(s.base_fee + s.per_km_fee * v_km, 2);

  insert into deliveries (business_id, customer_name, customer_phone, dropoff_address, dropoff_lat, dropoff_lng,
                          notes, order_value, payment_note, distance_km, eta_minutes, price_total, platform_fee, driver_payout)
  values (b.id, p_customer_name, nullif(p_customer_phone, ''), p_dropoff_address, p_dropoff_lat, p_dropoff_lng,
          nullif(p_notes, ''), p_order_value, p_payment_note, v_km, greatest(8, ceil(v_km * 3.5 + 6))::int,
          v_total, round(v_total * s.commission_pct / 100, 2), v_total - round(v_total * s.commission_pct / 100, 2))
  returning * into v_row;

  insert into delivery_secrets (delivery_id) values (v_row.id);
  insert into delivery_events (delivery_id, status, actor_id) values (v_row.id, 'searching', auth.uid());
  return v_row;
end $$;

-- Aceite ATÔMICO: impossível dois entregadores aceitarem a mesma corrida.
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
     set driver_id = v_driver.id, status = 'accepted', accepted_at = now()
   where id = p_delivery_id and status = 'searching' and driver_id is null
  returning id into v_id;
  if v_id is null then raise exception 'Corrida já foi aceita por outro entregador'; end if;

  insert into delivery_offers (delivery_id, driver_id, status) values (p_delivery_id, v_driver.id, 'accepted')
  on conflict (delivery_id, driver_id) do update set status = 'accepted';
  insert into delivery_events (delivery_id, status, actor_id) values (p_delivery_id, 'accepted', v_driver.id);
end $$;

-- Recusa / expiração da oferta
create or replace function decline_delivery(p_delivery_id uuid, p_expired boolean default false)
returns void
language sql security definer set search_path = public as $$
  insert into delivery_offers (delivery_id, driver_id, status)
  select p_delivery_id, auth.uid(), case when p_expired then 'expired' else 'declined' end
  where exists (select 1 from drivers where id = auth.uid())
  on conflict (delivery_id, driver_id) do update set status = excluded.status;
$$;

-- Avanço de etapa com validação de transição e do código de segurança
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
    status       = v_next,
    picked_up_at = case when v_next = 'picked_up' then now() else picked_up_at end,
    delivered_at = case when v_next = 'delivered' then now() else delivered_at end
  where id = p_delivery_id;

  insert into delivery_events (delivery_id, status, actor_id, lat, lng)
  values (p_delivery_id, v_next, auth.uid(), p_lat, p_lng);

  if v_next = 'delivered' then
    select pending_hold_hours into v_hold from platform_settings where id = 1;
    insert into wallet_transactions (driver_id, delivery_id, type, amount, status, available_at, description)
    values (v_row.driver_id, v_row.id, 'delivery_credit', v_row.driver_payout, 'pending',
            now() + v_hold * interval '1 hour', 'Entrega #' || v_row.code);
  end if;
end $$;

-- Cancelamento (estabelecimento dono ou admin), só antes da coleta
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
  update deliveries set status = 'canceled', canceled_at = now(), cancel_reason = p_reason where id = p_delivery_id;
  insert into delivery_events (delivery_id, status, actor_id) values (p_delivery_id, 'canceled', auth.uid());
end $$;

-- Código de segurança para o estabelecimento enviar ao cliente
create or replace function delivery_security_code(p_delivery_id uuid)
returns text
language sql stable security definer set search_path = public as $$
  select s.security_code from delivery_secrets s
    join deliveries d on d.id = s.delivery_id
    join businesses b on b.id = d.business_id
   where s.delivery_id = p_delivery_id and (b.owner_id = auth.uid() or is_admin());
$$;

-- Posição dos entregadores online (só coordenadas) para o mapa do estabelecimento
create or replace function online_driver_positions()
returns table (lat float8, lng float8)
language sql stable security definer set search_path = public as $$
  select last_lat, last_lng from drivers
   where is_online and status = 'approved' and last_lat is not null
     and exists (select 1 from profiles where id = auth.uid());
$$;

-- Solicitação de repasse via Pix (debita do saldo disponível)
create or replace function request_payout(p_amount numeric)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_available numeric;
  v_min       numeric;
  v_pix       text;
begin
  perform pg_advisory_xact_lock(hashtext(auth.uid()::text));  -- evita dois saques simultâneos
  select pix_key into v_pix from drivers where id = auth.uid() and status = 'approved';
  if v_pix is null then raise exception 'Entregador não aprovado'; end if;
  select coalesce(sum(amount), 0) into v_available from wallet_transactions
   where driver_id = auth.uid() and status <> 'canceled' and available_at <= now();
  select min_payout into v_min from platform_settings where id = 1;
  if p_amount < v_min then raise exception 'Valor mínimo de repasse: R$ %', v_min; end if;
  if p_amount > v_available then raise exception 'Saldo insuficiente'; end if;

  insert into payout_requests (driver_id, amount, pix_key) values (auth.uid(), p_amount, v_pix);
  insert into wallet_transactions (driver_id, type, amount, status, description)
  values (auth.uid(), 'payout', -p_amount, 'available', 'Repasse Pix solicitado');
end $$;

-- Admin: marca repasse como pago ou recusa (com estorno)
create or replace function process_payout(p_id uuid, p_status text)
returns void
language plpgsql security definer set search_path = public as $$
declare p payout_requests;
begin
  if not is_admin() then raise exception 'Acesso negado'; end if;
  if p_status not in ('paid','rejected') then raise exception 'Status inválido'; end if;
  update payout_requests set status = p_status, processed_at = now()
   where id = p_id and status = 'requested' returning * into p;
  if p.id is null then raise exception 'Repasse já processado'; end if;
  if p_status = 'rejected' then
    insert into wallet_transactions (driver_id, type, amount, status, description)
    values (p.driver_id, 'adjustment', p.amount, 'available', 'Estorno de repasse recusado');
  end if;
end $$;

-- Rastreamento público: só o que o consumidor pode ver, via token.
create or replace function get_tracking(p_token text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'delivery', jsonb_build_object(
      'code', d.code, 'status', d.status, 'customerName', d.customer_name, 'dropoffAddress', d.dropoff_address,
      'dropoffLat', d.dropoff_lat, 'dropoffLng', d.dropoff_lng, 'etaMinutes', d.eta_minutes,
      'securityCode', s.security_code, 'trackingToken', d.tracking_token, 'driverRating', d.driver_rating,
      'events', coalesce((select jsonb_agg(jsonb_build_object('status', e.status, 'at', extract(epoch from e.created_at) * 1000) order by e.id)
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

-- Avaliação do entregador pelo consumidor (uma vez, após a entrega)
create or replace function rate_delivery(p_token text, p_rating int)
returns void
language plpgsql security definer set search_path = public as $$
declare d deliveries;
begin
  if p_rating not between 1 and 5 then raise exception 'Nota inválida'; end if;
  update deliveries set driver_rating = p_rating
   where tracking_token = p_token and status = 'delivered' and driver_rating is null
  returning * into d;
  if d.id is null then return; end if;
  update drivers set
    rating_avg = round((rating_avg * rating_count + p_rating) / (rating_count + 1), 2),
    rating_count = rating_count + 1
   where id = d.driver_id;
end $$;

-- Permissões de execução
revoke execute on all functions in schema public from public, anon;
grant execute on function get_tracking(text), rate_delivery(text, int) to anon, authenticated;
grant execute on function is_admin(), is_api_user(), route_km(float8, float8, float8, float8), create_delivery(uuid, text, text, text, float8, float8, text, numeric, text),
  accept_delivery(uuid), decline_delivery(uuid, boolean), advance_delivery(uuid, text, float8, float8), cancel_delivery(uuid, text),
  delivery_security_code(uuid), online_driver_positions(), request_payout(numeric), process_payout(uuid, text) to authenticated;

-- =====================================================================
-- RLS
-- =====================================================================
alter table platform_settings   enable row level security;
alter table profiles            enable row level security;
alter table drivers             enable row level security;
alter table driver_documents    enable row level security;
alter table businesses          enable row level security;
alter table deliveries          enable row level security;
alter table delivery_secrets    enable row level security;
alter table delivery_offers     enable row level security;
alter table delivery_events     enable row level security;
alter table occurrences         enable row level security;
alter table wallet_transactions enable row level security;
alter table payout_requests     enable row level security;
alter table leads               enable row level security;
alter table cities              enable row level security;

-- Funções auxiliares (security definer evitam recursão entre políticas)
create or replace function my_business_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from businesses where owner_id = auth.uid();
$$;
create or replace function is_active_driver() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from drivers where id = auth.uid() and status = 'approved' and is_online);
$$;
create or replace function is_approved_driver() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from drivers where id = auth.uid() and status = 'approved');
$$;
-- entregadores que atendem (ou atenderam) entregas do meu estabelecimento
create or replace function my_drivers() returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct d.driver_id from deliveries d join businesses b on b.id = d.business_id
   where b.owner_id = auth.uid() and d.driver_id is not null;
$$;
-- estabelecimentos das entregas visíveis para o entregador
create or replace function can_see_delivery(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from deliveries d where d.id = p_id and (
      is_admin()
      or d.business_id in (select my_business_ids())
      or d.driver_id = auth.uid()
      or (d.status = 'searching' and is_active_driver())
    ));
$$;
grant execute on function my_business_ids(), is_active_driver(), is_approved_driver(), my_drivers(), can_see_delivery(uuid) to authenticated;

-- Configurações e cidades: leitura pública, escrita só admin
create policy settings_read  on platform_settings for select using (true);
create policy settings_admin on platform_settings for update to authenticated using (is_admin());
create policy cities_read    on cities for select using (true);
create policy cities_admin   on cities for all to authenticated using (is_admin()) with check (is_admin());

-- Perfis: o próprio, o admin e o estabelecimento atendido pelo entregador
create policy profiles_read on profiles for select to authenticated using (
  id = auth.uid() or is_admin() or id in (select my_drivers())
);
create policy profiles_update on profiles for update to authenticated using (id = auth.uid() or is_admin());

-- Entregadores
create policy drivers_read on drivers for select to authenticated using (
  id = auth.uid() or is_admin() or id in (select my_drivers())
);
create policy drivers_update on drivers for update to authenticated using (id = auth.uid() or is_admin());

create policy docs_rw on driver_documents for all to authenticated
  using (driver_id = auth.uid() or is_admin())
  with check (driver_id = auth.uid() or is_admin());

-- Estabelecimentos: dono, admin e entregadores aprovados (para ver ofertas)
create policy biz_read on businesses for select to authenticated using (
  owner_id = auth.uid() or is_admin() or (status = 'approved' and is_approved_driver())
);
create policy biz_update on businesses for update to authenticated using (owner_id = auth.uid() or is_admin());

-- Entregas: só leitura direta. Criar/aceitar/avançar/cancelar = RPCs.
create policy del_read on deliveries for select to authenticated using (can_see_delivery(id));

create policy secrets_read on delivery_secrets for select to authenticated using (
  is_admin() or exists (select 1 from deliveries d where d.id = delivery_id and d.business_id in (select my_business_ids()))
);

create policy offers_read on delivery_offers for select to authenticated using (driver_id = auth.uid() or is_admin());
create policy events_read on delivery_events for select to authenticated using (can_see_delivery(delivery_id));

create policy occ_read   on occurrences for select to authenticated using (reporter_id = auth.uid() or is_admin());
create policy occ_insert on occurrences for insert to authenticated with check (
  reporter_id = auth.uid() and exists (select 1 from deliveries d where d.id = delivery_id and d.driver_id = auth.uid())
);
create policy occ_admin  on occurrences for update to authenticated using (is_admin()) with check (is_admin());

create policy wallet_read on wallet_transactions for select to authenticated using (driver_id = auth.uid() or is_admin());
create policy payout_read on payout_requests for select to authenticated using (driver_id = auth.uid() or is_admin());

create policy leads_insert on leads for insert with check (true);
create policy leads_admin  on leads for select to authenticated using (is_admin());

-- =====================================================================
-- Realtime (respeita o RLS de cada usuário)
-- =====================================================================
alter publication supabase_realtime add table
  deliveries, delivery_events, delivery_offers, drivers, businesses,
  wallet_transactions, payout_requests, occurrences, platform_settings, cities;

-- =====================================================================
-- Storage
-- =====================================================================
insert into storage.buckets (id, name, public) values
  ('avatars', 'avatars', true),
  ('driver-docs', 'driver-docs', false)   -- documentos: privado, acesso por URL assinada
on conflict do nothing;

create policy "docs: dono envia" on storage.objects for insert to authenticated
  with check (bucket_id = 'driver-docs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "docs: dono e admin leem" on storage.objects for select to authenticated
  using (bucket_id = 'driver-docs' and ((storage.foldername(name))[1] = auth.uid()::text or is_admin()));
create policy "avatars: dono envia" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatars: leitura" on storage.objects for select
  using (bucket_id = 'avatars');
