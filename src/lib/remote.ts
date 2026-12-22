/**
 * Camada Supabase (modo produção).
 *
 * Mantém um "espelho" local do que o usuário logado pode ver (o RLS decide),
 * no mesmo formato do modo demo, e o atualiza via Realtime. As ações chamam
 * as RPCs de supabase/migrations/0001_escala_log.sql.
 */
import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { replaceDb, setSessionExternal, getDb } from './store'
import type { Business, City, Db, Delivery, Driver, DriverDoc, Lead, Occurrence, Payout, Session, Settings, WalletTx } from './types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>
const sb = () => supabase!
const ts = (v?: string | null) => (v ? Date.parse(v) : 0)
const num = (v: unknown) => (v == null ? undefined : Number(v))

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
      }
    : { commissionPct: 15, baseFee: 6, perKmFee: 1.8, offerTimeoutSeconds: 30, pendingHoldHours: 24, minPayout: 20 }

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
    .map((e: Row) => ({ status: e.status, at: ts(e.created_at) }))
    .sort((a: { at: number }, b: { at: number }) => a.at - b.at),
  createdAt: ts(r.created_at),
  deliveredAt: r.delivered_at ? ts(r.delivered_at) : undefined,
  canceledAt: r.canceled_at ? ts(r.canceled_at) : undefined,
  cancelReason: r.cancel_reason ?? undefined,
  driverRating: r.driver_rating ?? undefined,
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
const DELIVERY_SELECT = '*, delivery_events(status, created_at), delivery_offers(driver_id, status)'

async function refetch() {
  const client = sb()
  const logged = !!me
  const empty = { data: [] as Row[], error: null }
  const [settings, cities, drivers, businesses, deliveries, occ, wallet, payouts, leads, positions] = await Promise.all([
    client.from('platform_settings').select('*').maybeSingle(),
    client.from('cities').select('*').order('id'),
    logged ? client.from('drivers').select('*, profiles(full_name, email, phone, avatar_url), driver_documents(doc_type, storage_path)') : empty,
    logged ? client.from('businesses').select('*, profiles(full_name, email)') : empty,
    logged ? client.from('deliveries').select(DELIVERY_SELECT).order('created_at', { ascending: false }).limit(300) : empty,
    logged ? client.from('occurrences').select('*').order('created_at', { ascending: false }) : empty,
    logged && me!.role !== 'business' ? client.from('wallet_transactions').select('*') : empty,
    logged && me!.role !== 'business' ? client.from('payout_requests').select('*').order('created_at', { ascending: false }) : empty,
    me?.role === 'admin' ? client.from('leads').select('*').order('created_at', { ascending: false }) : empty,
    me?.role === 'business' ? client.rpc('online_driver_positions') : empty,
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

  const next: Db = {
    version: 1,
    settings: mapSettings(settings.data as Row | null),
    cities: ((cities.data ?? []) as Row[]).map(mapCity),
    drivers: mappedDrivers,
    businesses: ((businesses.data ?? []) as Row[]).map(mapBusiness),
    deliveries: ((deliveries.data ?? []) as Row[]).map(mapDelivery),
    occurrences: ((occ.data ?? []) as Row[]).map(mapOcc),
    wallet: ((wallet.data ?? []) as Row[]).map(mapWallet),
    payouts: ((payouts.data ?? []) as Row[]).map(mapPayout),
    leads: ((leads.data ?? []) as Row[]).map(mapLead),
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
let channel: ReturnType<ReturnType<typeof sb>['channel']> | null = null

function onChange(table: string, p: RealtimePostgresChangesPayload<Row>) {
  // Posição do entregador muda a cada poucos segundos: atualiza só lat/lng, sem recarregar tudo
  if (table === 'drivers' && p.eventType === 'UPDATE') {
    const n = p.new as Row
    const cur = getDb()
    const d = cur.drivers.find((x) => x.id === n.id)
    if (d && d.isOnline === n.is_online && d.status === n.status) {
      replaceDb({ ...cur, drivers: cur.drivers.map((x) => (x.id === n.id ? { ...x, lat: n.last_lat ?? undefined, lng: n.last_lng ?? undefined } : x)) })
      return
    }
  }
  scheduleRefetch()
}

function subscribe() {
  if (channel) void sb().removeChannel(channel)
  if (!me) return
  channel = sb().channel(`escalalog-${me.id}`)
  for (const table of TABLES) channel.on('postgres_changes', { event: '*', schema: 'public', table }, (p) => onChange(table, p))
  channel.subscribe()
}

// ------------------------------------------------------------------ sessão
async function loadSession(uid: string | null) {
  me = null
  const s: Session = {}
  if (uid) {
    const { data: p } = await sb().from('profiles').select('id, role').eq('id', uid).maybeSingle()
    if (p) {
      me = p as Me
      if (p.role === 'driver') s.driverId = uid
      if (p.role === 'admin') s.admin = true
      if (p.role === 'business') {
        const { data: b } = await sb().from('businesses').select('id').eq('owner_id', uid).limit(1).maybeSingle()
        if (b) s.businessId = b.id
      }
    }
  }
  await refetch()
  subscribe()
  setSessionExternal(s)
}

export function initRemote() {
  // onAuthStateChange dispara INITIAL_SESSION ao iniciar. Chamadas ao Supabase dentro dele vão num setTimeout (recomendação do supabase-js).
  let lastUid: string | null | undefined
  sb().auth.onAuthStateChange((_event, session) => {
    const uid = session?.user.id ?? null
    if (uid === lastUid) return
    lastUid = uid
    setTimeout(() => void loadSession(uid), 0)
  })
}

async function signIn(email: string, password: string, role: 'driver' | 'business' | 'admin') {
  const data = check(await sb().auth.signInWithPassword({ email, password }))
  const { data: p } = await sb().from('profiles').select('role').eq('id', data.user!.id).maybeSingle()
  if (p?.role !== role) {
    await sb().auth.signOut()
    const where = { driver: 'entregador', business: 'estabelecimento', admin: 'administrador' }[role]
    throw new Error(`Esta conta não é de ${where}`)
  }
  await loadSession(data.user!.id)
}

// ------------------------------------------------------------------ ações
export const remote = {
  loginDriver: (e: string, p: string) => signIn(e, p, 'driver'),
  loginBusiness: (e: string, p: string) => signIn(e, p, 'business'),
  loginAdmin: (e: string, p: string) => signIn(e, p, 'admin'),

  async logout(role: 'driver' | 'business' | 'admin') {
    if (role === 'driver' && me?.role === 'driver') await sb().from('drivers').update({ is_online: false }).eq('id', me.id)
    await sb().auth.signOut()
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
    // mostra na hora no próprio mapa; o Realtime leva aos outros
    const cur = getDb()
    replaceDb({ ...cur, drivers: cur.drivers.map((x) => (x.id === id ? { ...x, lat, lng } : x)) })
    await sb().from('drivers').update({ last_lat: lat, last_lng: lng, last_seen_at: new Date().toISOString() }).eq('id', id)
  },
  async setBusinessStatus(id: string, status: Business['status']) {
    check(await sb().from('businesses').update({ status }).eq('id', id))
    await refetch()
  },

  async createDelivery(businessId: string, d: Pick<Delivery, 'customerName' | 'customerPhone' | 'dropoffAddress' | 'dropoffLat' | 'dropoffLng' | 'notes' | 'orderValue' | 'paymentNote'>) {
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
    replaceDb({ ...cur, deliveries: cur.deliveries.map((d) => (d.id === deliveryId ? { ...d, declinedBy: [...d.declinedBy, driverId] } : d)) })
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
    m.updated_at = new Date().toISOString()
    check(await sb().from('platform_settings').update(m).eq('id', 1))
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
