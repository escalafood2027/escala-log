/**
 * Camada de dados. Sem .env: MODO DEMO (abaixo). Com .env: Supabase (ver remote.ts).
 *
 * Os três ambientes (Driver, Business, Admin) e o rastreamento leem e escrevem
 * no MESMO banco. Aqui ele vive no localStorage e é sincronizado em tempo real
 * entre abas via BroadcastChannel (equivalente ao Supabase Realtime).
 *
 * Cada ação abaixo corresponde a uma tabela/RPC em supabase/migrations/0001_escala_log.sql
 * (ex.: acceptDelivery ↔ accept_delivery). Para produção, troque o corpo destas funções
 * por chamadas supabase.from(...)/supabase.rpc(...) — a UI não precisa mudar.
 */
import { useSyncExternalStore } from 'react'
import type {
  AdminAlert, CustomerNotification, Db, Delivery, Driver, Business, NotificationKind, ParsedOrder,
  Session, Occurrence, Lead, Settings, DeliveryStatus,
} from './types'
import { uid, randCode, routeKm, ACTIVE, FLOW } from './utils'
import { etaRangeFor, notificationTemplates, parseOrderText, scoreDriver } from './logistics'
import { isDemo } from './supabase'
import { remote } from './remote'

export { etaRangeFor, formatEtaRange, notificationTemplates, parseOrderText, scoreDriver, stageTimestamps, trackingUrl } from './logistics'
export type { EtaRange, StageTimestamp } from './logistics'

export const DEFAULT_SETTINGS: Required<Settings> = {
  commissionPct: 15,
  baseFee: 6,
  perKmFee: 1.8,
  offerTimeoutSeconds: 30,
  pendingHoldHours: 24,
  minPayout: 20,
  messageCostPerSend: 0.1,
  mapsCostPerDelivery: 0.05,
  aiCostPerParse: 0.02,
  publicBaseUrl: '',
}

/** Com VITE_SUPABASE_URL/ANON_KEY definidos, as ações vão para o Supabase. */
const R = isDemo ? null : remote

const KEY = 'escalalog:db:v1'
const SESSION_KEY = 'escalalog:session'
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('escalalog') : null

// ------------------------------------------------------------------ seed
const H = 3600_000
const D = 24 * H
function seed(): Db {
  const now = Date.now()
  const settings: Settings = { ...DEFAULT_SETTINGS }
  const b1: Business = {
    id: 'biz-burger',
    name: 'Burger da Vila',
    ownerName: 'Marcos Andrade',
    email: 'burger@demo.com',
    password: '123456',
    phone: '(11) 98888-1111',
    cnpj: '12.345.678/0001-90',
    category: 'Hamburgueria',
    address: 'Rua Augusta, 1500 - Consolação, São Paulo',
    city: 'São Paulo',
    state: 'SP',
    lat: -23.5562,
    lng: -46.6603,
    status: 'approved',
    createdAt: now - 40 * D,
  }
  const b2: Business = {
    id: 'biz-pizza',
    name: 'Pizzaria Bella Massa',
    ownerName: 'Giulia Rossi',
    email: 'pizza@demo.com',
    password: '123456',
    phone: '(11) 97777-2222',
    category: 'Pizzaria',
    address: 'Rua dos Pinheiros, 800 - Pinheiros, São Paulo',
    city: 'São Paulo',
    state: 'SP',
    lat: -23.5668,
    lng: -46.6869,
    status: 'pending',
    createdAt: now - 1 * D,
  }
  const base = {
    documents: [
      { type: 'cnh' as const, name: 'cnh.jpg' },
      { type: 'crlv' as const, name: 'crlv.pdf' },
    ],
    city: 'São Paulo',
    state: 'SP',
    password: '123456',
    isOnline: false,
    locationConsent: true,
    locationConsentAt: now - 30 * D,
  }
  const d1: Driver = {
    ...base,
    id: 'drv-carlos',
    fullName: 'Carlos Souza',
    cpf: '123.456.789-00',
    birthDate: '1994-05-12',
    phone: '(11) 96666-3333',
    email: 'carlos@demo.com',
    address: 'Rua Frei Caneca, 200',
    vehicle: 'moto',
    plate: 'FXT-2B19',
    pixKeyType: 'email',
    pixKey: 'carlos@demo.com',
    status: 'approved',
    ratingAvg: 4.9,
    ratingCount: 87,
    lat: -23.5545,
    lng: -46.6551,
    createdAt: now - 30 * D,
  }
  const d2: Driver = {
    ...base,
    id: 'drv-ana',
    fullName: 'Ana Lima',
    cpf: '987.654.321-00',
    birthDate: '1999-11-03',
    phone: '(11) 95555-4444',
    email: 'ana@demo.com',
    address: 'Av. Rebouças, 1000',
    vehicle: 'bike',
    pixKeyType: 'telefone',
    pixKey: '(11) 95555-4444',
    status: 'approved',
    ratingAvg: 4.8,
    ratingCount: 41,
    lat: -23.5601,
    lng: -46.6722,
    createdAt: now - 20 * D,
  }
  const d3: Driver = {
    ...base,
    id: 'drv-joao',
    fullName: 'João Pereira',
    cpf: '111.222.333-44',
    birthDate: '2000-02-20',
    phone: '(11) 94444-5555',
    email: 'joao@demo.com',
    address: 'Rua Vergueiro, 3000',
    vehicle: 'moto',
    plate: 'GHI-7K21',
    pixKeyType: 'cpf',
    pixKey: '111.222.333-44',
    status: 'pending',
    ratingAvg: 5,
    ratingCount: 0,
    createdAt: now - 2 * H,
  }

  // histórico de entregas concluídas do Carlos (para carteira e relatórios)
  const deliveries: Delivery[] = []
  const wallet: Db['wallet'] = []
  const names = ['Fernanda', 'Rafael', 'Juliana', 'Bruno', 'Patrícia', 'Lucas', 'Camila', 'Diego']
  for (let i = 0; i < 26; i++) {
    const at = now - Math.floor(i * 0.9 * D) - (i % 3) * H - 2 * H
    const dist = 1.5 + ((i * 7) % 6)
    const q = quote(settings, dist)
    const id = uid()
    deliveries.push({
      id,
      code: randCode(6),
      businessId: b1.id,
      driverId: i % 4 === 3 ? d2.id : d1.id,
      status: 'delivered',
      customerName: names[i % names.length],
      dropoffAddress: 'Endereço de exemplo, São Paulo',
      dropoffLat: b1.lat + (Math.random() - 0.5) * 0.04,
      dropoffLng: b1.lng + (Math.random() - 0.5) * 0.04,
      distanceKm: dist,
      ...q,
      securityCode: '0000',
      trackingToken: randCode(16),
      declinedBy: [],
      events: [
        { status: 'searching', at: at - 35 * 60_000 },
        { status: 'searching', kind: 'offered', at: at - 34 * 60_000 },
        { status: 'accepted', at: at - 33 * 60_000 },
        { status: 'at_pickup', at: at - 25 * 60_000 },
        { status: 'picked_up', at: at - 23 * 60_000 },
        { status: 'at_dropoff', at: at - 2 * 60_000 },
        { status: 'delivered', at },
      ],
      createdAt: at - 35 * 60_000,
      offeredAt: at - 34 * 60_000,
      acceptedAt: at - 33 * 60_000,
      arrivedPickupAt: at - 25 * 60_000,
      pickedUpAt: at - 23 * 60_000,
      arrivedDropoffAt: at - 2 * 60_000,
      etaEarliestAt: at - 8 * 60_000,
      etaLatestAt: at + 4 * 60_000,
      promisedAt: at + 5 * 60_000,
      atRisk: false,
      delayMinutes: 0,
      messageCost: round(4 * DEFAULT_SETTINGS.messageCostPerSend),
      mapsCost: DEFAULT_SETTINGS.mapsCostPerDelivery,
      aiCost: 0,
      notifications: [],
      deliveredAt: at,
      driverRating: 5,
    })
    const drv = i % 4 === 3 ? d2.id : d1.id
    wallet.push({
      id: uid(),
      driverId: drv,
      deliveryId: id,
      type: 'delivery_credit',
      amount: q.driverPayout,
      availableAt: at + settings.pendingHoldHours * H,
      description: `Entrega #${deliveries[i].code}`,
      createdAt: at,
    })
  }
  wallet.push({
    id: uid(),
    driverId: d1.id,
    type: 'payout',
    amount: -120,
    availableAt: now - 10 * D,
    description: 'Repasse Pix',
    createdAt: now - 10 * D,
  })

  return {
    version: 1,
    settings,
    drivers: [d1, d2, d3],
    businesses: [b1, b2],
    deliveries,
    occurrences: [],
    wallet,
    payouts: [
      { id: uid(), driverId: d1.id, amount: 120, pixKey: d1.pixKey, status: 'paid', createdAt: now - 10 * D, processedAt: now - 10 * D },
    ],
    leads: [],
    cities: [
      { name: 'São Paulo', state: 'SP', active: true },
      { name: 'Campinas', state: 'SP', active: true },
      { name: 'Belo Horizonte', state: 'MG', active: true },
      { name: 'Rio de Janeiro', state: 'RJ', active: false },
    ],
    adminAlerts: [],
    notificationLogs: [],
  }
}

// ------------------------------------------------------------------ persistência + realtime
let db: Db = isDemo ? load() : emptyDb()
const listeners = new Set<() => void>()

/** Preenche defaults em dados antigos (localStorage de versões anteriores). */
function normalizeDb(raw: Partial<Db> | null | undefined): Db {
  const d = (raw ?? {}) as Db
  d.version = d.version ?? 1
  d.settings = { ...DEFAULT_SETTINGS, ...(d.settings ?? {}) }
  d.drivers = (d.drivers ?? []).map((x) => ({ locationConsent: false, ...x }))
  d.businesses = d.businesses ?? []
  d.adminAlerts = d.adminAlerts ?? []
  d.notificationLogs = d.notificationLogs ?? []
  d.deliveries = (d.deliveries ?? []).map((x) => ({
    atRisk: false,
    delayMinutes: 0,
    messageCost: 0,
    mapsCost: 0,
    aiCost: 0,
    ...x,
    declinedBy: x.declinedBy ?? [],
    events: x.events ?? [],
    notifications: x.notifications ?? d.notificationLogs!.filter((n) => n.deliveryId === x.id),
  }))
  d.occurrences = d.occurrences ?? []
  d.wallet = d.wallet ?? []
  d.payouts = d.payouts ?? []
  d.leads = d.leads ?? []
  d.cities = d.cities ?? []
  return d
}

function load(): Db {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const d = normalizeDb(JSON.parse(raw))
      localStorage.setItem(KEY, JSON.stringify(d))
      return d
    }
  } catch {
    /* ignore */
  }
  const s = seed()
  localStorage.setItem(KEY, JSON.stringify(s))
  return s
}

function emptyDb(): Db {
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    drivers: [], businesses: [], deliveries: [], occurrences: [], wallet: [], payouts: [], leads: [], cities: [],
    adminAlerts: [], notificationLogs: [],
  }
}

/** Usado pela camada Supabase para publicar o espelho atualizado. */
export function replaceDb(next: Db) {
  db = next
  emit()
}

function emit() {
  listeners.forEach((l) => l())
}

/** Lê sempre a versão mais recente (outras abas podem ter escrito). */
function fresh(): Db {
  const raw = localStorage.getItem(KEY)
  if (raw) {
    try {
      db = normalizeDb(JSON.parse(raw))
    } catch {
      /* mantém o espelho atual */
    }
  }
  return db
}

function commit(mutator: (d: Db) => void) {
  const next: Db = structuredClone(fresh())
  mutator(next)
  db = next
  localStorage.setItem(KEY, JSON.stringify(db))
  channel?.postMessage('changed')
  emit()
}

if (isDemo) {
  channel?.addEventListener('message', () => {
    fresh()
    emit()
  })
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      fresh()
      emit()
    }
  })
}

export function useDb<T>(selector: (d: Db) => T): T {
  const snap = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => db,
  )
  return selector(snap)
}
export const getDb = () => db

/** Exclusão mútua entre abas (Web Locks). No Supabase isso é feito pelo UPDATE ... WHERE no Postgres. */
async function withLock<T>(fn: () => T): Promise<T> {
  if (navigator.locks) return navigator.locks.request('escalalog-write', async () => fn())
  return fn()
}

// ------------------------------------------------------------------ sessão (Supabase Auth no modo real)
const sessionListeners = new Set<() => void>()
let session: Session = isDemo ? JSON.parse(localStorage.getItem(SESSION_KEY) || '{}') : { loading: true }
export function useSession() {
  return useSyncExternalStore(
    (cb) => {
      sessionListeners.add(cb)
      return () => sessionListeners.delete(cb)
    },
    () => session,
  )
}
export function setSessionExternal(s: Session) {
  session = s
  sessionListeners.forEach((l) => l())
}
function setSession(s: Session) {
  session = s
  localStorage.setItem(SESSION_KEY, JSON.stringify(s))
  sessionListeners.forEach((l) => l())
}

export async function loginDriver(email: string, password: string) {
  if (R) return R.loginDriver(email, password)
  const d = fresh().drivers.find((x) => x.email.toLowerCase() === email.toLowerCase() && x.password === password)
  if (!d) throw new Error('E-mail ou senha inválidos')
  setSession({ ...session, driverId: d.id })
  return d
}
export async function loginBusiness(email: string, password: string) {
  if (R) return R.loginBusiness(email, password)
  const b = fresh().businesses.find((x) => x.email.toLowerCase() === email.toLowerCase() && x.password === password)
  if (!b) throw new Error('E-mail ou senha inválidos')
  setSession({ ...session, businessId: b.id })
  return b
}
export async function loginAdmin(email: string, password: string) {
  if (R) return R.loginAdmin(email, password)
  if (email !== 'admin@escalalog.com' || password !== 'admin123') throw new Error('Credenciais inválidas')
  setSession({ ...session, admin: true })
}
export async function logout(role: 'driver' | 'business' | 'admin') {
  if (R) return R.logout(role)
  const s = { ...session }
  if (role === 'driver') {
    if (s.driverId) await setDriverOnline(s.driverId, false)
    delete s.driverId
  }
  if (role === 'business') delete s.businessId
  if (role === 'admin') delete s.admin
  setSession(s)
}

/**
 * Exclui a própria conta (entregador ou estabelecimento).
 * Produção: Edge Function delete-account (JWT + senha; anonimiza o
 * histórico retido e apaga cadastro/arquivos/Auth — migration 0003).
 * Demo: espelha as mesmas regras no banco local.
 */
export async function deleteAccount(role: 'driver' | 'business', password: string) {
  if (R) return R.deleteAccount(password)
  const cur = fresh()
  if (role === 'driver') {
    const driver = cur.drivers.find((x) => x.id === session.driverId)
    if (!driver) throw new Error('Conta não encontrada')
    if (driver.password !== password) throw new Error('Senha incorreta. A conta não foi excluída.')
    if (cur.deliveries.some((d) => d.driverId === driver.id && !['delivered', 'canceled'].includes(d.status)))
      throw new Error('Você tem uma corrida em andamento. Conclua ou aguarde o cancelamento antes de excluir a conta.')
    if (cur.payouts.some((p) => p.driverId === driver.id && p.status === 'requested'))
      throw new Error('Você tem um repasse Pix aguardando processamento. Aguarde a conclusão antes de excluir a conta.')
    const balance = cur.wallet.filter((t) => t.driverId === driver.id).reduce((s, t) => s + t.amount, 0)
    if (balance > 0)
      throw new Error(`Você ainda tem saldo na carteira (R$ ${round(balance)}). Solicite o repasse e aguarde o pagamento antes de excluir a conta.`)
    commit((db) => {
      for (const d of db.deliveries) {
        if (d.driverId === driver.id) {
          d.driverId = undefined
          d.driverRating = undefined
        }
        if (d.currentOfferDriverId === driver.id) d.currentOfferDriverId = undefined
        d.declinedBy = d.declinedBy.filter((x) => x !== driver.id)
      }
      for (const t of db.wallet) if (t.driverId === driver.id) t.driverId = 'excluido'
      for (const p of db.payouts)
        if (p.driverId === driver.id) {
          p.driverId = 'excluido'
          p.pixKey = 'removida'
        }
      for (const o of db.occurrences)
        if (o.driverId === driver.id) {
          o.driverId = 'excluido'
          o.description = ''
        }
      db.leads = db.leads.filter((l) => l.email?.toLowerCase() !== driver.email.toLowerCase())
      db.drivers = db.drivers.filter((x) => x.id !== driver.id)
    })
    const s = { ...session }
    delete s.driverId
    setSession(s)
  } else {
    const biz = cur.businesses.find((x) => x.id === session.businessId)
    if (!biz) throw new Error('Conta não encontrada')
    if (biz.password !== password) throw new Error('Senha incorreta. A conta não foi excluída.')
    if (cur.deliveries.some((d) => d.businessId === biz.id && !['delivered', 'canceled'].includes(d.status)))
      throw new Error('Seu estabelecimento tem entregas em andamento. Conclua ou cancele antes de excluir a conta.')
    commit((db) => {
      for (const d of db.deliveries)
        if (d.businessId === biz.id) {
          d.customerName = 'Cliente removido'
          d.customerPhone = undefined
          d.dropoffAddress = '[removido]'
          d.dropoffLat = 0
          d.dropoffLng = 0
          d.notes = undefined
          d.paymentNote = undefined
          d.securityCode = ''
          d.trackingToken = uid()
          d.notifications = []
        }
      db.notificationLogs = (db.notificationLogs ?? []).filter(
        (n) => !db.deliveries.some((d) => d.businessId === biz.id && d.id === n.deliveryId),
      )
      const target = db.businesses.find((x) => x.id === biz.id)!
      Object.assign(target, {
        name: 'Estabelecimento excluído', ownerName: 'Usuário excluído', email: '', password: '',
        phone: '', cnpj: undefined, address: '[removido]', city: '—', state: '--',
        lat: 0, lng: 0, status: 'blocked' as const,
      })
      db.leads = db.leads.filter((l) => l.email?.toLowerCase() !== biz.email.toLowerCase())
    })
    const s = { ...session }
    delete s.businessId
    setSession(s)
  }
  try {
    localStorage.removeItem('escalalog:push-token')
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------------------------ regras de negócio
export function quote(s: Settings, distanceKm: number) {
  const priceTotal = round(s.baseFee + s.perKmFee * distanceKm)
  const platformFee = round((priceTotal * s.commissionPct) / 100)
  return {
    priceTotal,
    platformFee,
    driverPayout: round(priceTotal - platformFee),
    etaMinutes: Math.max(8, Math.ceil(distanceKm * 3.5 + 6)),
  }
}
function round(v: number) {
  return Math.round(v * 100) / 100
}

// ------------------------------------------------------------------ despacho demo (↔ dispatch_delivery / expire_offers)
/** Registra notificação ao cliente (demo: status 'test', sem envio real). Dedupe por entrega+tipo. */
function queueNotification(db: Db, delivery: Delivery, kind: NotificationKind, now = Date.now()) {
  db.notificationLogs = db.notificationLogs ?? []
  if (db.notificationLogs.some((n) => n.deliveryId === delivery.id && n.kind === kind)) return
  const cost = db.settings.messageCostPerSend ?? DEFAULT_SETTINGS.messageCostPerSend
  const log: CustomerNotification = {
    id: uid(),
    deliveryId: delivery.id,
    kind,
    channel: 'whatsapp',
    to: delivery.customerPhone,
    body: notificationTemplates(kind, delivery, db.settings.publicBaseUrl || undefined),
    status: 'test',
    cost,
    createdAt: now,
  }
  db.notificationLogs.unshift(log)
  delivery.notifications = [...(delivery.notifications ?? []), log]
  delivery.messageCost = round((delivery.messageCost ?? 0) + cost)
}

function addAdminAlert(db: Db, delivery: Delivery, kind: string, message: string, now = Date.now()) {
  db.adminAlerts = db.adminAlerts ?? []
  if (db.adminAlerts.some((a) => a.deliveryId === delivery.id && a.kind === kind && !a.resolved)) return
  const alert: AdminAlert = { id: uid(), deliveryId: delivery.id, kind, message, resolved: false, createdAt: now }
  db.adminAlerts.unshift(alert)
}

/**
 * Direciona a oferta ao melhor entregador online, aprovado e com consentimento
 * de localização (menor score). Muta o Db recebido; retorna o id escolhido ou null.
 * Sem candidato: limpa a oferta e gera alerta para o admin (dedupe).
 */
export function dispatchDemo(db: Db, delivery: Delivery, now = Date.now()): string | null {
  if (delivery.status !== 'searching') return null
  const business = db.businesses.find((b) => b.id === delivery.businessId)
  const candidates = db.drivers
    .filter((d) => d.isOnline && d.status === 'approved' && d.locationConsent === true && !delivery.declinedBy.includes(d.id))
    .filter((d) => !business || d.lat == null || d.lng == null || routeKm(d.lat, d.lng, business.lat, business.lng) <= 12)
    .map((d) => ({
      driver: d,
      score: scoreDriver(d, business, db.deliveries.filter((x) => x.driverId === d.id && ACTIVE.includes(x.status)).length),
    }))
    .sort((a, b) => a.score - b.score || b.driver.ratingAvg - a.driver.ratingAvg)

  const best = candidates[0]
  if (!best) {
    delivery.currentOfferDriverId = undefined
    delivery.offerExpiresAt = undefined
    delivery.offerScore = undefined
    const lastNoDriver = [...delivery.events].reverse().find((e) => e.kind === 'no_driver')?.at ?? 0
    if (now - lastNoDriver > 5 * 60_000)
      delivery.events.push({ status: 'searching', kind: 'no_driver', at: now, note: 'Nenhum entregador online com consentimento' })
    addAdminAlert(db, delivery, 'no_driver', `Entrega #${delivery.code} sem entregador disponível`, now)
    return null
  }
  delivery.currentOfferDriverId = best.driver.id
  delivery.offerScore = best.score
  delivery.offeredAt = now
  delivery.offerExpiresAt = now + (db.settings.offerTimeoutSeconds || 30) * 1000
  delivery.events.push({ status: 'searching', kind: 'offered', at: now, note: best.driver.fullName })
  const eta = etaRangeFor(delivery, best.driver, business, now)
  delivery.etaEarliestAt = eta.earliest
  delivery.etaLatestAt = eta.latest
  delivery.promisedAt = delivery.promisedAt ?? eta.promised
  delivery.delayMinutes = eta.delayMinutes
  delivery.atRisk = eta.atRisk
  return best.driver.id
}

/** Expira ofertas vencidas e re-despacha; também tenta despachar entregas sem oferta. Retorna se algo mudou. */
function expireOffersIn(db: Db, now = Date.now()): boolean {
  let changed = false
  for (const d of db.deliveries) {
    if (d.status !== 'searching') continue
    if (d.currentOfferDriverId && d.offerExpiresAt != null && d.offerExpiresAt <= now) {
      if (!d.declinedBy.includes(d.currentOfferDriverId)) d.declinedBy.push(d.currentOfferDriverId)
      d.events.push({ status: 'searching', kind: 'expired', at: now })
      d.currentOfferDriverId = undefined
      d.offerExpiresAt = undefined
      dispatchDemo(db, d, now)
      changed = true
    } else if (!d.currentOfferDriverId) {
      const lastAttempt = [...d.events].reverse().find((e) => e.kind === 'offered' || e.kind === 'no_driver')?.at ?? 0
      if (now - lastAttempt >= (db.settings.offerTimeoutSeconds || 30) * 1000) {
        dispatchDemo(db, d, now)
        changed = true
      }
    }
  }
  return changed
}

/** Para a UI chamar em intervalo (ex.: a cada 5s). No Supabase chama expire_offers. */
export async function expireOffers() {
  if (R) return R.expireOffers()
  const now = Date.now()
  const cur = fresh()
  const needs = cur.deliveries.some((d) => {
    if (d.status !== 'searching') return false
    if (d.currentOfferDriverId) return d.offerExpiresAt != null && d.offerExpiresAt <= now
    const lastAttempt = [...d.events].reverse().find((e) => e.kind === 'offered' || e.kind === 'no_driver')?.at ?? 0
    return now - lastAttempt >= (cur.settings.offerTimeoutSeconds || 30) * 1000
  })
  if (!needs) return false
  let changed = false
  commit((db) => {
    changed = expireOffersIn(db, now)
  })
  return changed
}
export const checkOfferExpiry = expireOffers

/** Re-despacha manualmente uma entrega (↔ RPC dispatch_delivery). */
export async function dispatchDelivery(deliveryId: string) {
  if (R) return R.dispatchDelivery(deliveryId)
  let chosen: string | null = null
  commit((db) => {
    const d = db.deliveries.find((x) => x.id === deliveryId)
    if (d) chosen = dispatchDemo(db, d)
  })
  return chosen
}

function refreshEta(db: Db, delivery: Delivery, now = Date.now()) {
  const driver = db.drivers.find((d) => d.id === (delivery.driverId ?? delivery.currentOfferDriverId))
  const business = db.businesses.find((b) => b.id === delivery.businessId)
  const eta = etaRangeFor(delivery, driver, business, now)
  delivery.etaEarliestAt = eta.earliest
  delivery.etaLatestAt = eta.latest
  delivery.promisedAt = delivery.promisedAt ?? eta.promised
  delivery.delayMinutes = eta.delayMinutes
  delivery.atRisk = eta.atRisk
  return eta
}

// Entregadores ---------------------------------------------------------
export async function registerDriver(data: Omit<Driver, 'id' | 'status' | 'isOnline' | 'ratingAvg' | 'ratingCount' | 'createdAt'>) {
  if (R) return R.registerDriver(data)
  if (fresh().drivers.some((d) => d.cpf === data.cpf || d.email.toLowerCase() === data.email.toLowerCase()))
    throw new Error('Já existe cadastro com este CPF ou e-mail')
  if ((data.vehicle === 'moto' || data.vehicle === 'carro') && !data.plate) throw new Error('Informe a placa do veículo')
  const d: Driver = { ...data, documents: data.documents.map(({ file: _f, ...x }) => x), id: uid(), status: 'pending', isOnline: false, ratingAvg: 5, ratingCount: 0, createdAt: Date.now() }
  commit((db) => db.drivers.push(d))
  setSession({ ...session, driverId: d.id })
  return d
}

export async function setDriverStatus(id: string, status: Driver['status'], note?: string) {
  if (R) return R.setDriverStatus(id, status, note)
  commit((db) => {
    const d = db.drivers.find((x) => x.id === id)!
    d.status = status
    d.rejectionNote = note
    if (status !== 'approved') d.isOnline = false
  })
}

export async function setDriverOnline(id: string, online: boolean) {
  if (R) return R.setDriverOnline(id, online)
  commit((db) => {
    const d = db.drivers.find((x) => x.id === id)!
    if (online && d.status !== 'approved') throw new Error('Cadastro aguardando aprovação')
    d.isOnline = online
    const now = Date.now()
    if (online) {
      // Novo entregador disponível: tenta despachar o que estava sem oferta.
      for (const del of db.deliveries)
        if (del.status === 'searching' && !del.currentOfferDriverId) dispatchDemo(db, del, now)
    } else {
      // Saiu: libera as ofertas que detinha para o próximo melhor. Mantém a última posição.
      for (const del of db.deliveries)
        if (del.status === 'searching' && del.currentOfferDriverId === id) {
          del.currentOfferDriverId = undefined
          del.offerExpiresAt = undefined
          dispatchDemo(db, del, now)
        }
    }
  })
}

/** Consentimento de compartilhamento de localização em tempo real. */
export async function setLocationConsent(driverId: string, consent: boolean) {
  if (R) return R.setLocationConsent(driverId, consent)
  commit((db) => {
    const d = db.drivers.find((x) => x.id === driverId)
    if (!d) return
    const now = Date.now()
    d.locationConsent = consent
    d.locationConsentAt = consent ? now : undefined
    if (!consent) {
      // Sem consentimento não recebe oferta direcionada: re-despacha as que detinha.
      for (const del of db.deliveries)
        if (del.status === 'searching' && del.currentOfferDriverId === driverId) {
          del.currentOfferDriverId = undefined
          del.offerExpiresAt = undefined
          dispatchDemo(db, del, now)
        }
    } else if (d.isOnline) {
      for (const del of db.deliveries)
        if (del.status === 'searching' && !del.currentOfferDriverId) dispatchDemo(db, del, now)
    }
  })
}

export async function updateDriverLocation(id: string, lat: number, lng: number) {
  if (R) return R.updateDriverLocation(id, lat, lng)
  const cur = fresh().drivers.find((x) => x.id === id)
  if (!cur || !cur.isOnline || cur.locationConsent !== true) return // sem consentimento/offline: não rastreia
  commit((db) => {
    const d = db.drivers.find((x) => x.id === id)
    if (!d || !d.isOnline || d.locationConsent !== true) return
    d.lat = lat
    d.lng = lng
    const now = Date.now()
    for (const del of db.deliveries) {
      const mine = del.driverId === id && ACTIVE.includes(del.status)
      const offered = del.status === 'searching' && del.currentOfferDriverId === id
      if (!mine && !offered) continue
      const eta = refreshEta(db, del, now)
      if (mine && eta.atRisk) queueNotification(db, del, 'delay', now)
    }
  })
}

// Estabelecimentos -----------------------------------------------------
export async function registerBusiness(data: Omit<Business, 'id' | 'status' | 'createdAt'>) {
  if (R) return R.registerBusiness(data)
  if (fresh().businesses.some((b) => b.email.toLowerCase() === data.email.toLowerCase()))
    throw new Error('Já existe cadastro com este e-mail')
  const b: Business = { ...data, id: uid(), status: 'pending', createdAt: Date.now() }
  commit((db) => db.businesses.push(b))
  setSession({ ...session, businessId: b.id })
  return b
}
export async function setBusinessStatus(id: string, status: Business['status']) {
  if (R) return R.setBusinessStatus(id, status)
  commit((db) => {
    db.businesses.find((x) => x.id === id)!.status = status
  })
}

// Entregas -------------------------------------------------------------
export async function createDelivery(
  businessId: string,
  data: Pick<Delivery, 'customerName' | 'customerPhone' | 'dropoffAddress' | 'dropoffLat' | 'dropoffLng' | 'notes' | 'orderValue' | 'paymentNote'> & {
    /** Custo de IA já incorrido ao interpretar o pedido (parseOrderMessage), se houver. */
    aiCost?: number
  },
) {
  if (R) return R.createDelivery(businessId, data)
  const cur = fresh()
  const b = cur.businesses.find((x) => x.id === businessId)!
  if (b.status !== 'approved') throw new Error('Estabelecimento aguardando aprovação')
  const distanceKm = round(routeKm(b.lat, b.lng, data.dropoffLat, data.dropoffLng))
  const now = Date.now()
  const del: Delivery = {
    ...data,
    id: uid(),
    code: randCode(6),
    businessId,
    status: 'searching',
    distanceKm,
    ...quote(cur.settings, distanceKm),
    securityCode: String(Math.floor(Math.random() * 10000)).padStart(4, '0'),
    trackingToken: randCode(16, 'abcdefghijkmnpqrstuvwxyz23456789'),
    declinedBy: [],
    events: [{ status: 'searching', at: now }],
    createdAt: now,
    atRisk: false,
    delayMinutes: 0,
    messageCost: 0,
    mapsCost: cur.settings.mapsCostPerDelivery ?? DEFAULT_SETTINGS.mapsCostPerDelivery,
    aiCost: data.aiCost ?? 0,
    notifications: [],
  }
  const eta = etaRangeFor(del, null, b, now)
  del.etaEarliestAt = eta.earliest
  del.etaLatestAt = eta.latest
  del.promisedAt = eta.promised
  let created = del
  commit((db) => {
    db.deliveries.unshift(del)
    dispatchDemo(db, del, now)
    created = del
  })
  return created
}

/**
 * Ofertas visíveis para um entregador. Com despacho direcionado, só quem detém
 * a oferta atual (e dentro do prazo) vê a corrida. Entregas legadas (nunca
 * despachadas) mantêm a visibilidade antiga por raio. Expiração é preguiçosa
 * aqui (só esconde); o re-despacho acontece em expireOffers()/accept/decline.
 */
export function offersFor(db: Db, driver: Driver) {
  if (!driver.isOnline || driver.status !== 'approved') return []
  if (db.deliveries.some((d) => d.driverId === driver.id && ACTIVE.includes(d.status))) return []
  const now = Date.now()
  return db.deliveries.filter((d) => {
    if (d.status !== 'searching' || d.declinedBy.includes(driver.id)) return false
    if (d.currentOfferDriverId) {
      if (d.currentOfferDriverId !== driver.id) return false
      return d.offerExpiresAt == null || d.offerExpiresAt > now
    }
    const dispatched = d.offeredAt != null || d.events?.some((e) => e.kind === 'offered' || e.kind === 'no_driver')
    if (dispatched) return false // aguardando re-despacho (expireOffers)
    const b = db.businesses.find((x) => x.id === d.businessId)
    if (!b || driver.lat == null || driver.lng == null) return true
    return routeKm(driver.lat, driver.lng, b.lat, b.lng) <= 12
  })
}

export async function declineOffer(driverId: string, deliveryId: string, expired = false) {
  if (R) return R.declineOffer(driverId, deliveryId, expired)
  commit((db) => {
    const d = db.deliveries.find((x) => x.id === deliveryId)
    if (!d || d.status !== 'searching') return
    if (!d.declinedBy.includes(driverId)) d.declinedBy.push(driverId)
    if (d.currentOfferDriverId === driverId) {
      const now = Date.now()
      d.events.push({ status: 'searching', kind: expired ? 'expired' : 'declined', at: now })
      d.currentOfferDriverId = undefined
      d.offerExpiresAt = undefined
      dispatchDemo(db, d, now) // próximo melhor
    }
  })
}

/** Aceite atômico (↔ RPC accept_delivery). Só um entregador consegue. */
export async function acceptDelivery(driverId: string, deliveryId: string) {
  if (R) return R.acceptDelivery(driverId, deliveryId)
  await expireOffers() // expiração preguiçosa: re-despacha antes de validar
  return withLock(() => {
    const cur = fresh()
    const drv = cur.drivers.find((x) => x.id === driverId)!
    if (drv.status !== 'approved') throw new Error('Entregador não aprovado')
    if (!drv.isOnline) throw new Error('Fique online para aceitar corridas')
    if (cur.deliveries.some((d) => d.driverId === driverId && ACTIVE.includes(d.status)))
      throw new Error('Você já tem uma corrida em andamento')
    const del = cur.deliveries.find((x) => x.id === deliveryId)
    if (!del || del.status !== 'searching' || del.driverId) throw new Error('Corrida já foi aceita por outro entregador')
    if (del.currentOfferDriverId && del.currentOfferDriverId !== driverId)
      throw new Error('Esta oferta foi direcionada a outro entregador')
    if (del.offerExpiresAt != null && del.offerExpiresAt <= Date.now()) throw new Error('Oferta expirada')
    if (del.declinedBy.includes(driverId)) throw new Error('Você já recusou esta corrida')
    commit((db) => {
      const d = db.deliveries.find((x) => x.id === deliveryId)!
      const now = Date.now()
      d.driverId = driverId
      d.status = 'accepted'
      d.acceptedAt = now
      d.currentOfferDriverId = undefined
      d.offerExpiresAt = undefined
      d.events.push({ status: 'accepted', at: now })
      refreshEta(db, d, now)
      queueNotification(db, d, 'to_store', now)
    })
  })
}

/** Avança para a próxima etapa (↔ RPC advance_delivery). */
export async function advanceDelivery(driverId: string, deliveryId: string, code?: string) {
  if (R) return R.advanceDelivery(driverId, deliveryId, code)
  const cur = fresh()
  const del = cur.deliveries.find((x) => x.id === deliveryId)!
  if (del.driverId !== driverId) throw new Error('Corrida não pertence a este entregador')
  const idx = FLOW.indexOf(del.status)
  if (idx < 0 || idx === FLOW.length - 1) throw new Error('Etapa inválida')
  const next: DeliveryStatus = FLOW[idx + 1]
  if (next === 'delivered' && code !== del.securityCode) throw new Error('Código de segurança incorreto')
  commit((db) => {
    const d = db.deliveries.find((x) => x.id === deliveryId)!
    const now = Date.now()
    d.status = next
    d.events.push({ status: next, at: now })
    if (next === 'at_pickup') d.arrivedPickupAt = now
    if (next === 'picked_up') d.pickedUpAt = now
    if (next === 'at_dropoff') d.arrivedDropoffAt = now
    if (next !== 'delivered') refreshEta(db, d, now)
    if (next === 'to_dropoff') queueNotification(db, d, 'out_for_delivery', now)
    if (next === 'at_dropoff') queueNotification(db, d, 'arriving', now)
    if (next === 'delivered') {
      d.deliveredAt = now
      d.atRisk = false
      d.delayMinutes = d.promisedAt ? Math.max(0, Math.ceil((now - d.promisedAt) / 60_000)) : 0
      d.etaEarliestAt = now
      d.etaLatestAt = now
      queueNotification(db, d, 'delivered', now)
      db.wallet.push({
        id: uid(),
        driverId,
        deliveryId,
        type: 'delivery_credit',
        amount: d.driverPayout,
        availableAt: now + db.settings.pendingHoldHours * H,
        description: `Entrega #${d.code}`,
        createdAt: now,
      })
    }
  })
}

export async function cancelDelivery(deliveryId: string, reason: string) {
  if (R) return R.cancelDelivery(deliveryId, reason)
  const del = fresh().deliveries.find((x) => x.id === deliveryId)!
  if (['picked_up', 'to_dropoff', 'at_dropoff', 'delivered', 'canceled'].includes(del.status))
    throw new Error('Não é possível cancelar após a coleta')
  commit((db) => {
    const d = db.deliveries.find((x) => x.id === deliveryId)!
    const now = Date.now()
    d.status = 'canceled'
    d.canceledAt = now
    d.cancelReason = reason
    d.currentOfferDriverId = undefined
    d.offerExpiresAt = undefined
    d.atRisk = false
    d.events.push({ status: 'canceled', at: now })
    for (const a of db.adminAlerts ?? [])
      if (a.deliveryId === deliveryId && !a.resolved) {
        a.resolved = true
        a.resolvedAt = now
      }
  })
}

export async function rateDelivery(token: string, rating: number) {
  if (R) return R.rateDelivery(token, rating)
  commit((db) => {
    const d = db.deliveries.find((x) => x.trackingToken === token)
    if (!d || d.driverRating || d.status !== 'delivered') return
    d.driverRating = rating
    const drv = db.drivers.find((x) => x.id === d.driverId)
    if (drv) {
      drv.ratingAvg = round((drv.ratingAvg * drv.ratingCount + rating) / (drv.ratingCount + 1))
      drv.ratingCount++
    }
  })
}

export async function reportOccurrence(o: Omit<Occurrence, 'id' | 'resolved' | 'createdAt'>) {
  if (R) return R.reportOccurrence(o)
  commit((db) => db.occurrences.unshift({ ...o, id: uid(), resolved: false, createdAt: Date.now() }))
}
export async function resolveOccurrence(id: string) {
  if (R) return R.resolveOccurrence(id)
  commit((db) => {
    db.occurrences.find((x) => x.id === id)!.resolved = true
  })
}

// Carteira -------------------------------------------------------------
export function balances(db: Db, driverId: string) {
  const now = Date.now()
  let available = 0
  let pending = 0
  for (const t of db.wallet) {
    if (t.driverId !== driverId) continue
    if (t.availableAt <= now) available += t.amount
    else pending += t.amount
  }
  return { available: round(available), pending: round(pending) }
}

export async function requestPayout(driverId: string, amount: number) {
  if (R) return R.requestPayout(driverId, amount)
  return withLock(() => {
    const cur = fresh()
    const { available } = balances(cur, driverId)
    if (amount < cur.settings.minPayout) throw new Error(`Valor mínimo de repasse: R$ ${cur.settings.minPayout}`)
    if (amount > available) throw new Error('Saldo insuficiente')
    const drv = cur.drivers.find((x) => x.id === driverId)!
    commit((db) => {
      const now = Date.now()
      db.payouts.unshift({ id: uid(), driverId, amount, pixKey: drv.pixKey, status: 'requested', createdAt: now })
      db.wallet.push({ id: uid(), driverId, type: 'payout', amount: -amount, availableAt: now, description: 'Repasse Pix solicitado', createdAt: now })
    })
  })
}

export async function processPayout(id: string, status: 'paid' | 'rejected') {
  if (R) return R.processPayout(id, status)
  commit((db) => {
    const p = db.payouts.find((x) => x.id === id)!
    p.status = status
    p.processedAt = Date.now()
    if (status === 'rejected')
      db.wallet.push({ id: uid(), driverId: p.driverId, type: 'adjustment', amount: p.amount, availableAt: Date.now(), description: 'Estorno de repasse recusado', createdAt: Date.now() })
  })
}

// Admin / landing -------------------------------------------------------
export async function updateSettings(s: Partial<Settings>) {
  if (R) return R.updateSettings(s)
  commit((db) => Object.assign(db.settings, s))
}
export async function addLead(l: Omit<Lead, 'id' | 'createdAt'>) {
  if (R) return R.addLead(l)
  commit((db) => db.leads.unshift({ ...l, id: uid(), createdAt: Date.now() }))
}
export async function toggleCity(name: string) {
  if (R) return R.toggleCity(name)
  commit((db) => {
    const c = db.cities.find((x) => x.name === name)!
    c.active = !c.active
  })
}
export async function addCity(name: string, state: string) {
  if (R) return R.addCity(name, state)
  commit((db) => db.cities.push({ name, state: state.toUpperCase(), active: true }))
}
/** Rastreamento público (modo Supabase): dados limitados, via token. */
export async function getTracking(token: string) {
  return R ? R.getTracking(token) : null
}

/**
 * Interpreta uma mensagem de pedido (ex.: WhatsApp do cliente).
 * Supabase: Edge Function parse-order; demo ou falha: parser local determinístico.
 */
export async function parseOrderMessage(text: string): Promise<ParsedOrder> {
  if (R) return R.parseOrderMessage(text)
  return parseOrderText(text)
}

export async function resolveAdminAlert(id: string) {
  if (R) return R.resolveAdminAlert(id)
  commit((db) => {
    const a = (db.adminAlerts ?? []).find((x) => x.id === id)
    if (a) {
      a.resolved = true
      a.resolvedAt = Date.now()
    }
  })
}

/** Código de segurança para o estabelecimento enviar ao cliente. */
export async function getSecurityCode(deliveryId: string) {
  if (R) return R.securityCode(deliveryId)
  return fresh().deliveries.find((d) => d.id === deliveryId)?.securityCode ?? ''
}

export function resetDemo() {
  localStorage.removeItem(KEY)
  localStorage.removeItem(SESSION_KEY)
  location.href = '/'
}
