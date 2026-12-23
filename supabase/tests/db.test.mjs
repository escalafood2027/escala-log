// Testa o schema num Postgres em memória (PGlite), simulando Auth/Storage/Realtime do Supabase.
// Rode: npm run test:db
import { PGlite } from '@electric-sql/pglite'
import fs from 'fs'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
process.on('unhandledRejection', e => { console.log('ERRO:', e.message, e.position ? 'pos ' + e.position : '', e.where ?? ''); process.exit(1) })
const db = new PGlite({ extensions: { pgcrypto } })
const stub = `
create role anon nologin; create role authenticated nologin; create role supabase_auth_admin nologin;
create schema auth; create schema storage;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public, storage to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
create table storage.buckets (id text primary key, name text, public boolean);
create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
create publication supabase_realtime;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
`
await db.exec(stub)
await db.exec(fs.readFileSync(new URL('../migrations/0001_escala_log.sql', import.meta.url), 'utf8'))
console.log('✓ migração aplicada')

const ids = {}
async function as(role, uid, sql, params) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false); set role ${role};`)
  try { return (await db.query(sql, params)).rows } finally { await db.exec('reset role') }
}
const expectErr = async (label, p) => { try { await p; console.log('✗ ESPERAVA ERRO:', label) } catch (e) { console.log('✓', label, '→', e.message) } }

const mk = async (email, meta) => (await db.query(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, meta])).rows[0].id
ids.d1 = await mk('carlos@x.com', { role: 'driver', full_name: 'Carlos Souza', phone: '1', cpf: '111', birth_date: '1990-01-01', city: 'SP', state: 'sp', address: 'a', vehicle: 'moto', plate: 'abc1234', pix_key_type: 'cpf', pix_key: '111' })
ids.d2 = await mk('ana@x.com', { role: 'driver', full_name: 'Ana Lima', phone: '2', cpf: '222', birth_date: '1990-01-01', city: 'SP', state: 'SP', address: 'a', vehicle: 'bike', pix_key_type: 'cpf', pix_key: '222' })
ids.b = await mk('burger@x.com', { role: 'business', owner_name: 'Marcos', name: 'Burger', category: 'Hamburgueria', phone: '3', address: 'Rua Augusta', city: 'SP', state: 'SP', lat: -23.5562, lng: -46.6603 })
ids.evil = await mk('evil@x.com', { role: 'admin', full_name: 'x' })
ids.adm = await mk('adm@x.com', {})
await db.query(`insert into profiles (id, role, full_name) values ($1, 'admin', 'Adm')`, [ids.adm])
console.log('✓ cadastros via trigger:', (await db.query(`select role, count(*) from profiles group by role order by role`)).rows.map(r => r.role + '=' + r.count).join(' '))
await expectErr('CPF duplicado bloqueia cadastro', mk('dup@x.com', { role: 'driver', full_name: 'D', phone: '1', cpf: '111', birth_date: '1990-01-01', city: 'SP', state: 'SP', address: 'a', vehicle: 'bike', pix_key_type: 'cpf', pix_key: '1' }))

const bizId = (await db.query(`select id from businesses`)).rows[0].id
// escalada de privilégio
await as('authenticated', ids.b, `update profiles set role = 'admin' where id = auth.uid()`)
await as('authenticated', ids.b, `update businesses set status = 'approved'`)
const chk = (await db.query(`select (select role from profiles where id=$1) r, (select status from businesses) s`, [ids.b])).rows[0]
console.log(chk.r === 'business' && chk.s === 'pending' ? '✓' : '✗', 'usuário não consegue virar admin nem se autoaprovar', chk)
await expectErr('entregador pendente não fica online', as('authenticated', ids.d1, `update drivers set is_online = true where id = auth.uid()`))
await expectErr('estabelecimento pendente não cria entrega', as('authenticated', ids.b, `select create_delivery($1,'Cli','','Av Paulista',-23.56,-46.65)`, [bizId]))

// admin aprova
await as('authenticated', ids.adm, `update drivers set status = 'approved'`)
await as('authenticated', ids.adm, `update businesses set status = 'approved'`)
await as('authenticated', ids.adm, `update platform_settings set pending_hold_hours = 0`)
console.log('✓ admin aprovou:', (await db.query(`select status from drivers`)).rows.map(r => r.status).join(','))

const del = (await as('authenticated', ids.b, `select * from create_delivery($1,'Fernanda','11999','Av Paulista, 1000',-23.5614,-46.6559,'apto 42')`, [bizId]))[0]
console.log('✓ entrega criada com preço do servidor:', del.code, del.distance_km, 'km', 'R$', del.price_total, '(entregador', del.driver_payout, '/ taxa', del.platform_fee + ')')

console.log((await as('authenticated', ids.d1, `select count(*) n from deliveries`))[0].n == 0 ? '✓' : '✗', 'entregador offline não vê corridas')
await as('authenticated', ids.d1, `update drivers set is_online = true, last_lat=-23.55, last_lng=-46.65 where id = auth.uid()`)
await as('authenticated', ids.d2, `update drivers set is_online = true where id = auth.uid()`)
console.log((await as('authenticated', ids.d1, `select count(*) n from deliveries`))[0].n == 1 ? '✓' : '✗', 'entregador online vê a oferta')
console.log((await as('authenticated', ids.d1, `select count(*) n from businesses`))[0].n == 1 ? '✓' : '✗', 'entregador vê dados da loja')
console.log((await as('authenticated', ids.d1, `select count(*) n from delivery_secrets`))[0].n == 0 ? '✓' : '✗', 'entregador NÃO lê o código de segurança')
console.log((await as('authenticated', ids.b, `select count(*) n from drivers`))[0].n == 0 ? '✓' : '✗', 'loja não vê entregadores antes do aceite')

await as('authenticated', ids.d1, `select accept_delivery($1)`, [del.id])
await expectErr('segundo entregador não aceita a mesma corrida', as('authenticated', ids.d2, `select accept_delivery($1)`, [del.id]))
console.log((await as('authenticated', ids.d2, `select count(*) n from deliveries`))[0].n == 0 ? '✓' : '✗', 'corrida some para os outros entregadores')
console.log((await as('authenticated', ids.b, `select count(*) n from drivers`))[0].n == 1 ? '✓' : '✗', 'loja passa a ver o entregador da sua entrega')
await expectErr('outro entregador não avança a corrida', as('authenticated', ids.d2, `select advance_delivery($1)`, [del.id]))
for (let i = 0; i < 5; i++) await as('authenticated', ids.d1, `select advance_delivery($1)`, [del.id])
await expectErr('código errado não conclui', as('authenticated', ids.d1, `select advance_delivery($1, '0000')`, [del.id]))
const code = (await as('authenticated', ids.b, `select delivery_security_code($1) c`, [del.id]))[0].c
console.log('✓ loja obtém o código:', code)
await expectErr('cancelamento após coleta bloqueado', as('authenticated', ids.b, `select cancel_delivery($1,'x')`, [del.id]))
await as('authenticated', ids.d1, `select advance_delivery($1, $2)`, [del.id, code])
console.log('✓ entregue; eventos:', (await as('authenticated', ids.b, `select string_agg(status::text, '>' order by id) s from delivery_events`))[0].s)

const tr = (await as('anon', null, `select get_tracking($1) t`, [del.tracking_token]))[0].t
console.log('✓ rastreamento anônimo:', tr.delivery.status, tr.driver.fullName, tr.business.name, tr.delivery.events.length, 'eventos')
await expectErr('anônimo não lê tabelas', as('anon', null, `select count(*) from deliveries`).then(r => { if (r[0].count == 0) throw new Error('0 linhas (RLS)'); }))
await as('anon', null, `select rate_delivery($1, 4)`, [del.tracking_token])
await as('anon', null, `select rate_delivery($1, 1)`, [del.tracking_token])
console.log('✓ avaliação única:', (await db.query(`select rating_avg, rating_count from drivers where id=$1`, [ids.d1])).rows[0])

console.log('✓ saldo:', (await as('authenticated', ids.d1, `select * from driver_balances`))[0])
await expectErr('saque acima do saldo', as('authenticated', ids.d1, `select request_payout(500)`))
await expectErr('saque abaixo do mínimo', as('authenticated', ids.d1, `select request_payout(5)`))
await as('authenticated', ids.adm, `update platform_settings set min_payout = 1`)
await as('authenticated', ids.d1, `select request_payout(5)`)
await expectErr('entregador não processa o próprio repasse', as('authenticated', ids.d1, `select process_payout(id,'paid') from payout_requests`))
await as('authenticated', ids.adm, `select process_payout(id,'rejected') from payout_requests`)
console.log('✓ saldo após estorno:', (await as('authenticated', ids.d1, `select available from driver_balances`))[0])
console.log((await as('authenticated', ids.d2, `select count(*) n from driver_balances`))[0].n == 0 ? '✓' : '✗', 'entregador não vê saldo dos outros')
await as('anon', null, `insert into leads (kind, name) values ('driver','Lead')`)
console.log((await as('anon', null, `select count(*) n from leads`))[0].n == 0 ? '✓' : '✗', 'lead inserido; anônimo não lê leads')
await expectErr('anônimo não altera configurações', as('anon', null, `update platform_settings set commission_pct = 0 returning 1`).then(r => { if (!r.length) throw new Error('0 linhas (RLS)') }))

// ------------------------------------------------------------------
// Migration 0002 + 0003 (exclusão de conta)
// ------------------------------------------------------------------
await db.exec(fs.readFileSync(new URL('../migrations/0002_logistics_intelligence.sql', import.meta.url), 'utf8'))
console.log('✓ migração 0002 aplicada')
await db.exec(fs.readFileSync(new URL('../migrations/0003_account_deletion.sql', import.meta.url), 'utf8'))
console.log('✓ migração 0003 aplicada')

const prepare = (uid) => as('service_role', null, `select prepare_account_deletion($1) r`, [uid])

// usuário logado NÃO chama a RPC direto (só a Edge Function, service role)
await expectErr('authenticated não executa prepare_account_deletion',
  as('authenticated', ids.d1, `select prepare_account_deletion($1)`, [ids.d1]))
await expectErr('anon não executa prepare_account_deletion',
  as('anon', null, `select prepare_account_deletion($1)`, [ids.d1]))

// admin não se autoexclui
await expectErr('admin bloqueado', prepare(ids.adm))

// entregador com saldo na carteira: bloqueado até sacar
await expectErr('entregador com saldo bloqueado', prepare(ids.d1))

// zera o saldo (ajuste) e exclui: histórico anonimizado, cadastro some
await db.query(`insert into wallet_transactions (driver_id, type, amount, status, description)
                values ($1, 'adjustment', -6.55, 'available', 'acerto teste')`, [ids.d1])
const prepDriver = (await prepare(ids.d1))[0].r
console.log(prepDriver.role === 'driver' ? '✓' : '✗', 'prepare entregador:', JSON.stringify(prepDriver))
const afterDriver = (await db.query(`
  select (select full_name from profiles where id=$1) nome,
         (select cpf from drivers where id=$1) cpf,
         (select last_lat from drivers where id=$1) lat,
         (select count(*) from deliveries where driver_id=$1) entregas_vinculadas,
         (select count(*) from wallet_transactions where driver_id is null) financeiro_anonimizado,
         (select count(*) from delivery_events where actor_id=$1) eventos_vinculados`, [ids.d1])).rows[0]
console.log(afterDriver.nome === 'Usuário excluído' && String(afterDriver.cpf).startsWith('excluido:') &&
  afterDriver.lat == null && afterDriver.entregas_vinculadas == 0 &&
  afterDriver.financeiro_anonimizado > 0 && afterDriver.eventos_vinculados == 0 ? '✓' : '✗',
  'entregador anonimizado, histórico financeiro retido sem vínculo', afterDriver)
// idempotente + delete do Auth cascateia sem travar em FK
await prepare(ids.d1)
await db.query(`delete from auth.users where id=$1`, [ids.d1])
console.log((await db.query(`select count(*) n from profiles where id=$1`, [ids.d1])).rows[0].n == 0 ? '✓' : '✗',
  'delete do auth.users cascateia perfil/entregador')

// estabelecimento com entrega ativa: bloqueado; após cancelar, exclui
ids.b2 = await mk('loja2@x.com', { role: 'business', owner_name: 'Lia', name: 'Loja2', category: 'Mercado', phone: '9', address: 'Rua B', city: 'SP', state: 'SP', lat: -23.55, lng: -46.63 })
await db.query(`update businesses set status='approved' where owner_id=$1`, [ids.b2])
const biz2 = (await db.query(`select id from businesses where owner_id=$1`, [ids.b2])).rows[0].id
const del2 = (await as('authenticated', ids.b2, `select * from create_delivery($1,'Cliente Real','11988887777','Rua do Cliente, 10',-23.551,-46.631)`, [biz2]))[0]
await expectErr('loja com entrega ativa bloqueada', prepare(ids.b2))
await as('authenticated', ids.b2, `select cancel_delivery($1,'teste')`, [del2.id])
const tokenAntes = del2.tracking_token
await prepare(ids.b2)
const afterBiz = (await db.query(`
  select (select name from businesses where id=$1) loja,
         (select owner_id from businesses where id=$1) dono,
         (select customer_name from deliveries where id=$2) cliente,
         (select customer_phone from deliveries where id=$2) fone,
         (select tracking_token from deliveries where id=$2) token,
         (select price_total from deliveries where id=$2) valor`, [biz2, del2.id])).rows[0]
console.log(afterBiz.loja === 'Estabelecimento excluído' && afterBiz.dono == null &&
  afterBiz.cliente === 'Cliente removido' && afterBiz.fone == null &&
  afterBiz.token !== tokenAntes && Number(afterBiz.valor) > 0 ? '✓' : '✗',
  'loja anonimizada, cliente removido, valor retido, link invalidado', afterBiz)
await db.query(`delete from auth.users where id=$1`, [ids.b2])
console.log((await db.query(`select count(*) n from businesses where id=$1`, [biz2])).rows[0].n == 1 ? '✓' : '✗',
  'linha histórica da loja sobrevive anonimizada ao delete do Auth')
console.log('✓ exclusão de conta (0003) OK')
