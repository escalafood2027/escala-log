/**
 * Camada Supabase (modo produção).
 *
 * Mantém um "espelho" local do que o usuário logado pode ver (o RLS decide),
 * no mesmo formato do modo demo, e o atualiza via Realtime. As ações chamam
 * as RPCs de supabase/migrations/0001_escala_log.sql.
 */
import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { replaceDb, setSessionExternal, getDb, DEFAULT_SETTINGS } from './store'
import { parseOrderText } from './logistics'
import type {
  AdminAlert, Business, City, CustomerNotification, Db, Delivery, Driver, DriverDoc, Lead,
  Occurrence, ParsedOrder, Payout, Session, Settings, WalletTx,
} from './types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>
const sb = () => supabase!
const ts = (v?: string | null) => (v ? Date.parse(v) : 0)
const tsOpt = (v?: string | null) => (v ? Date.parse(v) : undefined)
const num = (v: unknown) => (v == null ? undefined : Number(v))

/** Migration 0002 ainda não aplicada: tabela/coluna/RPC ausente não pode quebrar o app. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const isMissingSchema = (e: any) =>
  !!e &&
  (e.code === 'PGRST202' || // função não encontrada no schema cache
    e.code === 'PGRST204' || // coluna não encontrada
    e.code === '42P01' || // relation does not exist
    e.code === '42703' || // column does not exist
    e.code === '42883' || // function does not exist
    /does not exist|could not find|schema cache/i.test(String(e.message ?? '')))

type Me = { id: string; role: 'driver' | 'business' | 'admin' }
let me: Me | null = null

// ------------------------------------------------------------------ erros
function friendly(msg: string) {
  if (/Invalid login credentials/i.test(msg)) return 'E-mail ou senha inválidos'
  if (/Email not confirmed/i.test(msg)) return 'Confirme seu e-mail antes de entrar'
  if (/User already registered/i.test(msg)) return 'Já existe uma conta com este e-mail'
  if (/Database error saving new user/i.test(msg)) return 'Não foi possível criar a conta. Este CPF já pode estar cadastrado.'
  if (/Password should be/i.test(msg)) return 'A senha precisa de pelo menos 6 caracteres'
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return 'Sem conexão com o servidor. Verifique sua internet ou a URL do Supabase no .env.'
  if (/rate limit/i.test(msg)) return 'Muitas tentativas. Aguarde um minuto e tente de novo.'
  return msg
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function check(r: { data: any; error: { message: string } | null }): any {
  if (r.error) throw new Error(friendly(r.error.message))
  return r.data
}

// ------------------------------------------------------------------ mapeamento linha → modelo
const mapSettings = (r: Row | null): Settings =>
  r
    ? {
        commissionPct: Number(r.commission_pct),
        baseFee: Number(r.base_fee),
        perKmFee: Number(r.per_km_fee),
        offerTimeoutSeconds: r.offer_timeout_seconds,
        pendingHoldHours: Number(r.pending_hold_hours),
        minPayout: Number(r.min_payout),
        messageCostPerSend: num(r.message_cost_per_send) ?? DEFAULT_SETTINGS.messageCostPerSend,
        mapsCostPerDelivery: num(r.maps_cost_per_delivery) ?? DEFAULT_SETTINGS.mapsCostPerDelivery,
        aiCostPerParse: num(r.ai_cost_per_parse) ?? DEFAULT_SETTINGS.aiCostPerParse,
        publicBaseUrl: r.public_base_url ?? undefined,
      }
    : { ...DEFAULT_SETTINGS }

function mapDriver(r: Row, signed: Record<string, string>): Driver {
  const p = r.profiles ?? {}
  return {
    id: r.id,
    fullName: p.full_name ?? 'Entregador',
    cpf: r.cpf,
    birthDate: r.birth_date,
    phone: p.phone ?? '',
    email: p.email ?? '',
    password: '',
    photo: p.avatar_url ?? undefined,
    city: r.city,
    state: r.state,
    address: r.address,
    vehicle: r.vehicle,
    plate: r.plate ?? undefined,
    pixKeyType: r.pix_key_type,
    pixKey: r.pix_key,
    documents: (r.driver_documents ?? []).map((d: Row) => ({
      type: d.doc_type,
      name: String(d.storage_path).split('/').pop(),
      dataUrl: signed[d.storage_path],
    })),
    status: r.status,
    rejectionNote: r.rejection_note ?? undefined,
    isOnline: r.is_online,
    lat: r.last_lat ?? undefined,
    lng: r.last_lng ?? undefined,
    locationConsent: r.location_consent ?? undefined,
    locationConsentAt: tsOpt(r.location_consent_at),
    ratingAvg: Number(r.rating_avg),
    ratingCount: r.rating_count,
    createdAt: ts(r.created_at),
  }
}

const mapBusiness = (r: Row): Business => ({
  id: r.id,
  name: r.name,
  ownerName: r.profiles?.full_name ?? '',
  email: r.profiles?.email ?? '',
  password: '',
  phone: r.phone ?? '',
  cnpj: r.cnpj ?? undefined,
  category: r.category,
  address: r.address,
  city: r.city,
  state: r.state,
  lat: r.lat,
  lng: r.lng,
  status: r.status,
  createdAt: ts(r.created_at),
})

const mapDelivery = (r: Row): Delivery => ({
  id: r.id,
  code: r.code,
  businessId: r.business_id,
  driverId: r.driver_id ?? undefined,
  status: r.status,
  customerName: r.customer_name,
  customerPhone: r.customer_phone ?? undefined,
  dropoffAddress: r.dropoff_address,
  dropoffLat: r.dropoff_lat,
  dropoffLng: r.dropoff_lng,
  notes: r.notes ?? undefined,
  orderValue: num(r.order_value),
  paymentNote: r.payment_note ?? undefined,
  distanceKm: Number(r.distance_km),
  etaMinutes: r.eta_minutes,
  priceTotal: Number(r.price_total),
  platformFee: Number(r.platform_fee),
  driverPayout: Number(r.driver_payout),
  securityCode: '', // nunca vem nesta consulta; o estabelecimento busca via delivery_security_code()
  trackingToken: r.tracking_token,
  declinedBy: (r.delivery_offers ?? []).filter((o: Row) => o.status === 'declined' || o.status === 'expired').map((o: Row) => o.driver_id),
  events: (r.delivery_events ?? [])
    .map((e: Row) => ({ status: e.status, at: ts(e.created_at), kind: e.kind ?? undefined, note: e.note ?? undefined }))
    .sort((a: { at: number }, b: { at: number }) => a.at - b.at),
  createdAt: ts(r.created_at),
  deliveredAt: tsOpt(r.delivered_at),
  canceledAt: tsOpt(r.canceled_at),
  cancelReason: r.cancel_reason ?? undefined,
  driverRating: r.driver_rating ?? undefined,
  offeredAt: tsOpt(r.offered_at),
  acceptedAt: tsOpt(r.accepted_at),
  arrivedPickupAt: tsOpt(r.arrived_pickup_at),
  pickedUpAt: tsOpt(r.picked_up_at),
  arrivedDropoffAt: tsOpt(r.arrived_dropoff_at),
  etaEarliestAt: tsOpt(r.eta_earliest_at),
  etaLatestAt: tsOpt(r.eta_latest_at),
  promisedAt: tsOpt(r.promised_at),
  atRisk: r.at_risk ?? undefined,
  delayMinutes: num(r.delay_minutes),
  currentOfferDriverId: r.current_offer_driver_id ?? undefined,
  offerExpiresAt: tsOpt(r.offer_expires_at),
  offerScore: num(r.offer_score),
  messageCost: num(r.message_cost),
  mapsCost: num(r.maps_cost),
  aiCost: num(r.ai_cost),
})

const mapNotification = (r: Row): CustomerNotification => ({
  id: r.id,
  deliveryId: r.delivery_id,
  kind: r.kind ?? r.type ?? '',
  channel: r.channel ?? undefined,
  to: r.recipient ?? r.to_phone ?? r.phone ?? r.to ?? undefined,
  body: r.body ?? r.message ?? undefined,
  status: r.status ?? 'queued',
  cost: num(r.cost),
  error: r.error ?? undefined,
  createdAt: ts(r.created_at),
  sentAt: tsOpt(r.sent_at),
})
const mapAdminAlert = (r: Row): AdminAlert => ({
  id: r.id,
  deliveryId: r.delivery_id ?? undefined,
  kind: r.kind ?? r.type ?? 'alert',
  message: r.message ?? r.title ?? r.description ?? '',
  resolved: r.resolved ?? r.is_resolved ?? (r.resolved_at ? true : false),
  createdAt: ts(r.created_at),
  resolvedAt: tsOpt(r.resolved_at),
})

const mapWallet = (r: Row): WalletTx => ({
  id: r.id,
  driverId: r.driver_id,
  deliveryId: r.delivery_id ?? undefined,
  type: r.type,
  amount: Number(r.amount),
  availableAt: ts(r.available_at),
  description: r.description ?? '',
  createdAt: ts(r.created_at),
})
const mapPayout = (r: Row): Payout => ({
  id: r.id, driverId: r.driver_id, amount: Number(r.amount), pixKey: r.pix_key, status: r.status,
  createdAt: ts(r.created_at), processedAt: r.processed_at ? ts(r.processed_at) : undefined,
})
const mapOcc = (r: Row): Occurrence => ({
  id: r.id, deliveryId: r.delivery_id, driverId: r.reporter_id, kind: r.kind, description: r.description ?? '',
  resolved: r.resolved, createdAt: ts(r.created_at),
})
const mapLead = (r: Row): Lead => ({
  id: r.id, kind: r.kind, name: r.name, phone: r.phone ?? undefined, email: r.email ?? undefined,
  city: r.city ?? undefined, message: r.message ?? undefined, createdAt: ts(r.created_at),
})
const mapCity = (r: Row): City => ({ name: r.name, state: r.state, active: r.active })

// ------------------------------------------------------------------ leitura
const DELIVERY_SELECT = '*, delivery_events(status, created_at, kind, note), delivery_offers(driver_id, status)'
const DELIVERY_SELECT_LEGACY = '*, delivery_events(status, created_at), delivery_offers(driver_id, status)'
let deliverySelect = DELIVERY_SELECT

async function fetchDeliveries() {
  const q = (sel: string) => sb().from('deliveries').select(sel).order('created_at', { ascending: false }).limit(300)
  let r = await q(deliverySelect)
  if (r.error && deliverySelect !== DELIVERY_SELECT_LEGACY && isMissingSchema(r.error)) {
    deliverySelect = DELIVERY_SELECT_LEGACY // migration 0002 ainda não aplicada
    r = await q(deliverySelect)
  }
  return r
}

/** Tabela nova (0002) ausente ou sem permissão: degrada para lista vazia. */
async function fetchOptional(table: string) {
  try {
    const r = await sb().from(table).select('*').order('created_at', { ascending: false }).limit(300)
    return r.error ? [] : ((r.data ?? []) as Row[])
  } catch {
    return []
  }
}

async function refetch() {
  const client = sb()
  const logged = !!me
  const empty = { data: [] as Row[], error: null }
  const [settings, cities, drivers, businesses, deliveries, occ, wallet, payouts, leads, positions, alertRows, notificationRows] = await Promise.all([
    client.from('platform_settings').select('*').maybeSingle(),
    client.from('cities').select('*').order('id'),
    logged ? client.from('drivers').select('*, profiles(full_name, email, phone, avatar_url), driver_documents(doc_type, storage_path)') : empty,
    logged ? client.from('businesses').select('*, profiles(full_name, email)') : empty,
    logged ? fetchDeliveries() : empty,
    logged ? client.from('occurrences').select('*').order('created_at', { ascending: false }) : empty,
    logged && me!.role !== 'business' ? client.from('wallet_transactions').select('*') : empty,
    logged && me!.role !== 'business' ? client.from('payout_requests').select('*').order('created_at', { ascending: false }) : empty,
    me?.role === 'admin' ? client.from('leads').select('*').order('created_at', { ascending: false }) : empty,
    me?.role === 'business' ? client.rpc('online_driver_positions') : empty,
    logged ? fetchOptional('admin_alerts') : Promise.resolve([] as Row[]),
    logged ? fetchOptional('customer_notifications') : Promise.resolve([] as Row[]),
  ])

  // Documentos: URLs assinadas (bucket privado) só para o admin
  let signed: Record<string, string> = {}
  const driverRows = (drivers.data ?? []) as Row[]
  if (me?.role === 'admin') {
    const paths = driverRows.flatMap((d) => (d.driver_documents ?? []).map((x: Row) => x.storage_path as string))
    if (paths.length) {
      const { data } = await client.storage.from('driver-docs').createSignedUrls(paths, 3600)
      signed = Object.fromEntries((data ?? []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]))
    }
  }

  const mappedDrivers = driverRows.map((d) => mapDriver(d, signed))
  // Para o estabelecimento: pontos dos entregadores online (só coordenadas, sem identidade)
  if (me?.role === 'business') {
    ;((positions.data ?? []) as Row[]).forEach((p, i) => {
      if (!mappedDrivers.some((d) => d.lat === p.lat && d.lng === p.lng))
        mappedDrivers.push({
          id: `online-${i}`, fullName: 'Entregador', cpf: '', birthDate: '', phone: '', email: '', password: '', city: '', state: '',
          address: '', vehicle: 'moto', pixKeyType: 'cpf', pixKey: '', documents: [], status: 'approved', isOnline: true,
          lat: p.lat, lng: p.lng, ratingAvg: 5, ratingCount: 0, createdAt: 0,
        })
    })
  }

  const notificationLogs = notificationRows.map(mapNotification)
  const mappedDeliveries = ((deliveries.data ?? []) as Row[]).map(mapDelivery)
  for (const d of mappedDeliveries) d.notifications = notificationLogs.filter((n) => n.deliveryId === d.id)

  const next: Db = {
    version: 1,
    settings: mapSettings(settings.data as Row | null),
    cities: ((cities.data ?? []) as Row[]).map(mapCity),
    drivers: mappedDrivers,
    businesses: ((businesses.data ?? []) as Row[]).map(mapBusiness),
    deliveries: mappedDeliveries,
    occurrences: ((occ.data ?? []) as Row[]).map(mapOcc),
    wallet: ((wallet.data ?? []) as Row[]).map(mapWallet),
    payouts: ((payouts.data ?? []) as Row[]).map(mapPayout),
    leads: ((leads.data ?? []) as Row[]).map(mapLead),
    adminAlerts: alertRows.map(mapAdminAlert),
    notificationLogs,
  }
  replaceDb(next)
}

let refetchTimer: ReturnType<typeof setTimeout> | undefined
function scheduleRefetch() {
  clearTimeout(refetchTimer)
  refetchTimer = setTimeout(() => void refetch(), 250)
}

// ------------------------------------------------------------------ realtime
const TABLES = ['deliveries', 'delivery_events', 'delivery_offers', 'drivers', 'businesses', 'wallet_transactions', 'payout_requests', 'occurrences', 'platform_settings', 'cities']
// Tabelas da migration 0002 num canal separado: se ainda não existirem, o erro não derruba o canal principal.
const EXTRA_TABLES = ['customer_notifications', 'admin_alerts']
let channel: ReturnType<ReturnType<typeof sb>['channel']> | null = null
let extraChannel: ReturnType<ReturnType<typeof sb>['channel']> | null = null

function onChange(table: string, p: RealtimePostgresChangesPayload<Row>) {
  // Posição do entregador muda a cada poucos segundos: atualiza só lat/lng, sem recarregar tudo
  if (table === 'drivers' && p.eventType === 'UPDATE') {
    const n = p.new as Row
    const cur = getDb()
    const d = cur.drivers.find((x) => x.id === n.id)
    if (d && d.isOnline === n.is_online && d.status === n.status && (n.location_consent === undefined || d.locationConsent === n.location_consent)) {
      replaceDb({ ...cur, drivers: cur.drivers.map((x) => (x.id === n.id ? { ...x, lat: n.last_lat ?? undefined, lng: n.last_lng ?? undefined } : x)) })
      return
    }
  }
  scheduleRefetch()
}

function subscribe() {
  if (channel) void sb().removeChannel(channel)
  if (extraChannel) void sb().removeChannel(extraChannel)
  channel = null
  extraChannel = null
  if (!me) return
  channel = sb().channel(`escalalog-${me.id}`)
  for (const table of TABLES) channel.on('postgres_changes', { event: '*', schema: 'public', table }, (p) => onChange(table, p))
  channel.subscribe()
  extraChannel = sb().channel(`escalalog-extra-${me.id}`)
  for (const table of EXTRA_TABLES) extraChannel.on('postgres_changes', { event: '*', schema: 'public', table }, (p) => onChange(table, p))
  extraChannel.subscribe()
}

// ------------------------------------------------------------------ sessão
// lastUid: undefined = sessão inicial ainda não resolvida (loading continua true;
// nunca marcamos "deslogado" antes de getSession/onAuthStateChange responder).
let lastUid: string | null | undefined
let requestedUid: string | null | undefined
let sessionLoadInFlight: Promise<void> | null = null

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function doLoadSession(uid: string | null) {
  const s: Session = {}
  let nextMe: Me | null = null
  if (uid) {
    let { data: p } = await sb().from('profiles').select('id, role').eq('id', uid).maybeSingle()
    if (!p) {
      // Profile pode atrasar um instante (trigger de cadastro): tenta de novo uma vez.
      await sleep(600)
      ;({ data: p } = await sb().from('profiles').select('id, role').eq('id', uid).maybeSingle())
    }
    if (requestedUid !== uid) return // uma sessão mais nova já foi pedida; ela vence
    if (p) {
      nextMe = p as Me
      if (p.role === 'driver') s.driverId = uid
      if (p.role === 'admin') s.admin = true
      if (p.role === 'business') {
        let { data: b } = await sb().from('businesses').select('id').eq('owner_id', uid).limit(1).maybeSingle()
        if (!b) {
          await sleep(600)
          ;({ data: b } = await sb().from('businesses').select('id').eq('owner_id', uid).limit(1).maybeSingle())
        }
        if (requestedUid !== uid) return
        if (b) s.businessId = b.id
      }
    }
  }
  me = nextMe
  await refetch()
  if (requestedUid !== uid) return
  subscribe()
  setSessionExternal(s) // sem loading: sessão resolvida (logado ou não)
}

/** Dedupe: chamadas concorrentes compartilham o carregamento; o uid mais recente vence. */
function loadSession(uid: string | null): Promise<void> {
  requestedUid = uid
  if (sessionLoadInFlight) return sessionLoadInFlight
  sessionLoadInFlight = (async () => {
    try {
      for (;;) {
        const target = requestedUid as string | null
        await doLoadSession(target)
        if (requestedUid === target) break
      }
    } finally {
      sessionLoadInFlight = null
    }
  })()
  return sessionLoadInFlight
}

function handleAuthUid(uid: string | null) {
  if (uid === lastUid) return // TOKEN_REFRESHED/SIGNED_IN repetido: não recarrega nem derruba a sessão
  lastUid = uid
  // Chamadas ao Supabase fora do callback do onAuthStateChange (recomendação do supabase-js).
  setTimeout(() => void loadSession(uid), 0)
}

let remoteInitialized = false
export function initRemote() {
  if (remoteInitialized) return
  remoteInitialized = true
  sb().auth.onAuthStateChange((_event, session) => {
    handleAuthUid(session?.user.id ?? null)
  })
  // Além do listener, resolve a sessão inicial explicitamente (refresh de página).
  void sb()
    .auth.getSession()
    .then(({ data }) => handleAuthUid(data.session?.user.id ?? null))
    .catch(() => handleAuthUid(null))
}

async function signIn(email: string, password: string, role: 'driver' | 'business' | 'admin') {
  const data = check(await sb().auth.signInWithPassword({ email, password }))
  const uid = data.user!.id
  lastUid = uid // o listener (SIGNED_IN) não recarrega em duplicidade
  const { data: p } = await sb().from('profiles').select('role').eq('id', uid).maybeSingle()
  if (p?.role !== role) {
    lastUid = null
    await sb().auth.signOut()
    await loadSession(null)
    const where = { driver: 'entregador', business: 'estabelecimento', admin: 'administrador' }[role]
    throw new Error(`Esta conta não é de ${where}`)
  }
  await loadSession(uid)
}

/** Aceita a resposta da Edge Function em camelCase ou snake_case. */
function normalizeParsed(data: Row, text: string): ParsedOrder {
  const r: Row = (data.parsed ?? data.order ?? data) as Row
  const str = (...keys: string[]) => {
    for (const k of keys) if (typeof r[k] === 'string' && r[k].trim()) return r[k].trim()
    return ''
  }
  const parsed: ParsedOrder = {
    customerName: str('customerName', 'customer_name', 'name'),
    customerPhone: str('customerPhone', 'customer_phone', 'phone'),
    address: str('address', 'dropoffAddress', 'dropoff_address'),
    complement: str('complement'),
    notes: str('notes', 'note', 'observation'),
    missing: Array.isArray(r.missing) ? r.missing.map(String) : [],
    source: r.source === 'local' ? 'local' : r.source === 'edge' ? 'edge' : 'ai',
  }
  if (!parsed.customerName && !parsed.customerPhone && !parsed.address) return parseOrderText(text)
  if (!Array.isArray(r.missing)) {
    if (!parsed.customerName) parsed.missing.push('customerName')
    if (!parsed.customerPhone) parsed.missing.push('customerPhone')
    if (!parsed.address) parsed.missing.push('address')
  }
  return parsed
}

// ------------------------------------------------------------------ ações
export const remote = {
  loginDriver: (e: string, p: string) => signIn(e, p, 'driver'),
  loginBusiness: (e: string, p: string) => signIn(e, p, 'business'),
  loginAdmin: (e: string, p: string) => signIn(e, p, 'admin'),

  async logout(role: 'driver' | 'business' | 'admin') {
    if (role === 'driver' && me?.role === 'driver') await sb().from('drivers').update({ is_online: false }).eq('id', me.id)
    lastUid = null
    await sb().auth.signOut()
    await loadSession(null)
  },

  /**
   * Exclui a própria conta (Edge Function delete-account): o servidor
   * valida o JWT da sessão + a senha, anonimiza o histórico retido,
   * apaga arquivos e o usuário do Auth. Nenhum id é enviado — a conta
   * excluída é sempre a da sessão. Ver supabase/migrations/0003.
   */
  async deleteAccount(password: string) {
    const { data, error } = await sb().functions.invoke('delete-account', {
      body: { password, confirmation: 'EXCLUIR' },
    })
    if (error) {
      // FunctionsHttpError: a mensagem útil vem no corpo JSON da resposta.
      let msg = ''
      try {
        const ctx = (error as { context?: Response }).context
        if (ctx) msg = ((await ctx.clone().json()) as Row)?.error ?? ''
      } catch {
        /* mantém a mensagem genérica abaixo */
      }
      if (!msg && /failed to send|not found|404/i.test(error.message ?? ''))
        msg = 'Exclusão indisponível no momento (serviço não publicado). Tente mais tarde.'
      throw new Error(msg || friendly(error.message))
    }
    if (!data?.deleted) throw new Error('Não foi possível excluir a conta agora. Tente de novo.')
    lastUid = null
    try {
      localStorage.removeItem('escalalog:push-token')
    } catch {
      /* ignore */
    }
    await sb().auth.signOut({ scope: 'local' }).catch(() => {})
    await loadSession(null)
  },

  async registerDriver(d: Omit<Driver, 'id' | 'status' | 'isOnline' | 'ratingAvg' | 'ratingCount' | 'createdAt'>) {
    const data = check(
      await sb().auth.signUp({
        email: d.email,
        password: d.password,
        options: {
          data: {
            role: 'driver', full_name: d.fullName, phone: d.phone, cpf: d.cpf, birth_date: d.birthDate, city: d.city, state: d.state,
            address: d.address, vehicle: d.vehicle, plate: d.plate ?? '', pix_key_type: d.pixKeyType, pix_key: d.pixKey,
          },
        },
      }),
    )
    if (!data.session)
      throw new Error('Conta criada! Confirme seu e-mail e entre para enviar os documentos. (Dica: desative "Confirm email" no Supabase durante os testes.)')
    const uid = data.user!.id
    if (d.photo) {
      const path = `${uid}/avatar.${extFromDataUrl(d.photo)}`
      check(await sb().storage.from('avatars').upload(path, dataUrlToBlob(d.photo), { upsert: true }))
      const url = sb().storage.from('avatars').getPublicUrl(path).data.publicUrl
      check(await sb().from('profiles').update({ avatar_url: url }).eq('id', uid))
    }
    await uploadDocs(uid, d.documents)
    lastUid = uid
    await loadSession(uid)
  },

  async registerBusiness(b: Omit<Business, 'id' | 'status' | 'createdAt'>) {
    const data = check(
      await sb().auth.signUp({
        email: b.email,
        password: b.password,
        options: {
          data: {
            role: 'business', owner_name: b.ownerName, name: b.name, cnpj: b.cnpj ?? '', category: b.category, phone: b.phone,
            address: b.address, city: b.city, state: b.state, lat: b.lat, lng: b.lng,
          },
        },
      }),
    )
    if (!data.session) throw new Error('Conta criada! Confirme seu e-mail e depois entre.')
    lastUid = data.user!.id
    await loadSession(data.user!.id)
  },

  async setDriverStatus(id: string, status: Driver['status'], note?: string) {
    check(await sb().from('drivers').update({ status, rejection_note: note ?? null }).eq('id', id))
    await refetch()
  },
  async setDriverOnline(id: string, online: boolean) {
    check(await sb().from('drivers').update({ is_online: online, last_seen_at: new Date().toISOString() }).eq('id', id))
    await refetch() // ficar online libera a leitura das corridas disponíveis (RLS)
  },
  async updateDriverLocation(id: string, lat: number, lng: number) {
    const known = getDb().drivers.find((x) => x.id === id)
    if (known && known.locationConsent === false) return // sem consentimento: não envia
    // mostra na hora no próprio mapa; o Realtime leva aos outros
    const cur = getDb()
    replaceDb({ ...cur, drivers: cur.drivers.map((x) => (x.id === id ? { ...x, lat, lng } : x)) })
    const r = await sb().rpc('update_driver_location', { p_lat: lat, p_lng: lng })
    if (r.error && isMissingSchema(r.error)) {
      // RPC da migration 0002 ausente: atualização direta legada
      await sb().from('drivers').update({ last_lat: lat, last_lng: lng, last_seen_at: new Date().toISOString() }).eq('id', id)
    }
    // Outros erros (offline/sem consentimento no servidor): silencioso, é chamado com frequência.
  },
  async setLocationConsent(id: string, consent: boolean) {
    const cur = getDb()
    replaceDb({
      ...cur,
      drivers: cur.drivers.map((x) =>
        x.id === id ? { ...x, locationConsent: consent, locationConsentAt: consent ? Date.now() : undefined } : x,
      ),
    })
    const r = await sb()
      .from('drivers')
      .update({ location_consent: consent, location_consent_at: consent ? new Date().toISOString() : null })
      .eq('id', id)
    if (r.error && !isMissingSchema(r.error)) throw new Error(friendly(r.error.message))
    if (!r.error) await refetch()
    // Coluna ausente (0002 não aplicada): mantém o estado local otimista.
  },
  async expireOffers() {
    const r = await sb().rpc('expire_offers')
    if (r.error) {
      if (isMissingSchema(r.error)) return false
      throw new Error(friendly(r.error.message))
    }
    await refetch()
    return true
  },
  async dispatchDelivery(deliveryId: string) {
    const r = await sb().rpc('dispatch_delivery', { p_delivery_id: deliveryId })
    if (r.error) {
      if (isMissingSchema(r.error)) return null
      throw new Error(friendly(r.error.message))
    }
    await refetch()
    return (r.data as string | null) ?? null
  },
  async parseOrderMessage(text: string): Promise<ParsedOrder> {
    try {
      const { data, error } = await sb().functions.invoke('parse-order', { body: { text } })
      if (error || !data) throw error ?? new Error('parse-order sem resposta')
      return normalizeParsed(data as Row, text)
    } catch {
      return parseOrderText(text) // Edge Function ausente/falhou: parser local
    }
  },
  async resolveAdminAlert(id: string) {
    const cur = getDb()
    replaceDb({
      ...cur,
      adminAlerts: (cur.adminAlerts ?? []).map((a) => (a.id === id ? { ...a, resolved: true, resolvedAt: Date.now() } : a)),
    })
    const r = await sb().from('admin_alerts').update({ resolved: true, resolved_at: new Date().toISOString() }).eq('id', id)
    if (r.error && !isMissingSchema(r.error)) throw new Error(friendly(r.error.message))
  },
  async setBusinessStatus(id: string, status: Business['status']) {
    check(await sb().from('businesses').update({ status }).eq('id', id))
    await refetch()
  },

  async createDelivery(
    businessId: string,
    d: Pick<Delivery, 'customerName' | 'customerPhone' | 'dropoffAddress' | 'dropoffLat' | 'dropoffLng' | 'notes' | 'orderValue' | 'paymentNote'> & { aiCost?: number },
  ) {
    // RPC inalterada: o servidor define ETA/custos e dispara o despacho.
    const row = check(
      await sb().rpc('create_delivery', {
        p_business_id: businessId, p_customer_name: d.customerName, p_customer_phone: d.customerPhone ?? '',
        p_dropoff_address: d.dropoffAddress, p_dropoff_lat: d.dropoffLat, p_dropoff_lng: d.dropoffLng,
        p_notes: d.notes ?? null, p_order_value: d.orderValue ?? null, p_payment_note: d.paymentNote ?? null,
      }),
    ) as Row
    await refetch()
    return mapDelivery(row)
  },
  async declineOffer(driverId: string, deliveryId: string, expired = false) {
    // otimista: some da tela na hora
    const cur = getDb()
    replaceDb({
      ...cur,
      deliveries: cur.deliveries.map((d) =>
        d.id === deliveryId
          ? {
              ...d,
              declinedBy: [...d.declinedBy, driverId],
              currentOfferDriverId: d.currentOfferDriverId === driverId ? undefined : d.currentOfferDriverId,
              offerExpiresAt: d.currentOfferDriverId === driverId ? undefined : d.offerExpiresAt,
            }
          : d,
      ),
    })
    check(await sb().rpc('decline_delivery', { p_delivery_id: deliveryId, p_expired: expired }))
  },
  async acceptDelivery(_driverId: string, deliveryId: string) {
    check(await sb().rpc('accept_delivery', { p_delivery_id: deliveryId }))
    await refetch()
  },
  async advanceDelivery(driverId: string, deliveryId: string, code?: string) {
    const drv = getDb().drivers.find((x) => x.id === driverId)
    check(await sb().rpc('advance_delivery', { p_delivery_id: deliveryId, p_code: code ?? null, p_lat: drv?.lat ?? null, p_lng: drv?.lng ?? null }))
    await refetch()
  },
  async cancelDelivery(deliveryId: string, reason: string) {
    check(await sb().rpc('cancel_delivery', { p_delivery_id: deliveryId, p_reason: reason }))
    await refetch()
  },
  async securityCode(deliveryId: string) {
    return (check(await sb().rpc('delivery_security_code', { p_delivery_id: deliveryId })) as string | null) ?? ''
  },
  async rateDelivery(token: string, rating: number) {
    check(await sb().rpc('rate_delivery', { p_token: token, p_rating: rating }))
  },
  async getTracking(token: string) {
    return check(await sb().rpc('get_tracking', { p_token: token })) as Row | null
  },
  async reportOccurrence(o: Omit<Occurrence, 'id' | 'resolved' | 'createdAt'>) {
    check(await sb().from('occurrences').insert({ delivery_id: o.deliveryId, reporter_id: me!.id, kind: o.kind, description: o.description }))
  },
  async resolveOccurrence(id: string) {
    check(await sb().from('occurrences').update({ resolved: true }).eq('id', id))
    await refetch()
  },
  async requestPayout(_driverId: string, amount: number) {
    check(await sb().rpc('request_payout', { p_amount: amount }))
    await refetch()
  },
  async processPayout(id: string, status: 'paid' | 'rejected') {
    check(await sb().rpc('process_payout', { p_id: id, p_status: status }))
    await refetch()
  },
  async updateSettings(s: Partial<Settings>) {
    const m: Row = {}
    if (s.commissionPct != null) m.commission_pct = s.commissionPct
    if (s.baseFee != null) m.base_fee = s.baseFee
    if (s.perKmFee != null) m.per_km_fee = s.perKmFee
    if (s.offerTimeoutSeconds != null) m.offer_timeout_seconds = s.offerTimeoutSeconds
    if (s.pendingHoldHours != null) m.pending_hold_hours = s.pendingHoldHours
    if (s.minPayout != null) m.min_payout = s.minPayout
    if (s.messageCostPerSend != null) m.message_cost_per_send = s.messageCostPerSend
    if (s.mapsCostPerDelivery != null) m.maps_cost_per_delivery = s.mapsCostPerDelivery
    if (s.aiCostPerParse != null) m.ai_cost_per_parse = s.aiCostPerParse
    if (s.publicBaseUrl != null) m.public_base_url = s.publicBaseUrl || null
    m.updated_at = new Date().toISOString()
    let r = await sb().from('platform_settings').update(m).eq('id', 1)
    if (r.error && isMissingSchema(r.error)) {
      // Colunas da 0002 ausentes: salva o restante sem elas.
      const { message_cost_per_send: _a, maps_cost_per_delivery: _b, ai_cost_per_parse: _c, public_base_url: _d, ...legacy } = m
      r = await sb().from('platform_settings').update(legacy).eq('id', 1)
    }
    check(r)
    await refetch()
  },
  async addLead(l: Omit<Lead, 'id' | 'createdAt'>) {
    check(await sb().from('leads').insert({ kind: l.kind, name: l.name, phone: l.phone, email: l.email, city: l.city, message: l.message }))
  },
  async toggleCity(name: string) {
    const c = getDb().cities.find((x) => x.name === name)!
    check(await sb().from('cities').update({ active: !c.active }).eq('name', name))
    await refetch()
  },
  async addCity(name: string, state: string) {
    check(await sb().from('cities').insert({ name, state: state.toUpperCase() }))
    await refetch()
  },
}

// ------------------------------------------------------------------ uploads
async function uploadDocs(uid: string, docs: DriverDoc[]) {
  for (const doc of docs) {
    if (!doc.file) continue
    const safe = doc.name.replace(/[^\w.-]+/g, '_')
    const path = `${uid}/${doc.type}-${Date.now()}-${safe}`
    check(await sb().storage.from('driver-docs').upload(path, doc.file))
    check(await sb().from('driver_documents').insert({ driver_id: uid, doc_type: doc.type, storage_path: path }))
  }
}
function dataUrlToBlob(u: string) {
  const [head, b64] = u.split(',')
  const mime = head.match(/:(.*?);/)?.[1] ?? 'image/jpeg'
  const bin = atob(b64)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type: mime })
}
const extFromDataUrl = (u: string) => (u.match(/^data:image\/(\w+)/)?.[1] ?? 'jpg').replace('jpeg', 'jpg')
