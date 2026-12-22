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
import type { Db, Delivery, Driver, Business, Session, Occurrence, Lead, Settings, DeliveryStatus } from './types'
import { uid, randCode, routeKm, ACTIVE, FLOW } from './utils'
import { isDemo } from './supabase'
import { remote } from './remote'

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
  const settings: Settings = {
    commissionPct: 15,
    baseFee: 6,
    perKmFee: 1.8,
    offerTimeoutSeconds: 30,
    pendingHoldHours: 24,
    minPayout: 20,
  }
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
        { status: 'accepted', at: at - 33 * 60_000 },
        { status: 'delivered', at },
      ],
      createdAt: at - 35 * 60_000,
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
  }
}

// ------------------------------------------------------------------ persistência + realtime
let db: Db = isDemo ? load() : emptyDb()
const listeners = new Set<() => void>()

function load(): Db {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return JSON.parse(raw)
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
    settings: { commissionPct: 15, baseFee: 6, perKmFee: 1.8, offerTimeoutSeconds: 30, pendingHoldHours: 24, minPayout: 20 },
    drivers: [], businesses: [], deliveries: [], occurrences: [], wallet: [], payouts: [], leads: [], cities: [],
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
  if (raw) db = JSON.parse(raw)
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
  })
}

export async function updateDriverLocation(id: string, lat: number, lng: number) {
  if (R) return R.updateDriverLocation(id, lat, lng)
  commit((db) => {
    const d = db.drivers.find((x) => x.id === id)
    if (d) {
      d.lat = lat
      d.lng = lng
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
  data: Pick<Delivery, 'customerName' | 'customerPhone' | 'dropoffAddress' | 'dropoffLat' | 'dropoffLng' | 'notes' | 'orderValue' | 'paymentNote'>,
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
  }
  commit((db) => db.deliveries.unshift(del))
  return del
}

/** Ofertas visíveis para um entregador: procurando, não recusadas e dentro do raio. */
export function offersFor(db: Db, driver: Driver) {
  if (!driver.isOnline || driver.status !== 'approved') return []
  if (db.deliveries.some((d) => d.driverId === driver.id && ACTIVE.includes(d.status))) return []
  return db.deliveries.filter((d) => {
    if (d.status !== 'searching' || d.declinedBy.includes(driver.id)) return false
    const b = db.businesses.find((x) => x.id === d.businessId)
    if (!b || driver.lat == null || driver.lng == null) return true
    return routeKm(driver.lat, driver.lng, b.lat, b.lng) <= 12
  })
}

export async function declineOffer(driverId: string, deliveryId: string, expired = false) {
  if (R) return R.declineOffer(driverId, deliveryId, expired)
  commit((db) => {
    const d = db.deliveries.find((x) => x.id === deliveryId)
    if (d && !d.declinedBy.includes(driverId)) d.declinedBy.push(driverId)
  })
}

/** Aceite atômico (↔ RPC accept_delivery). Só um entregador consegue. */
export async function acceptDelivery(driverId: string, deliveryId: string) {
  if (R) return R.acceptDelivery(driverId, deliveryId)
  return withLock(() => {
    const cur = fresh()
    const drv = cur.drivers.find((x) => x.id === driverId)!
    if (drv.status !== 'approved') throw new Error('Entregador não aprovado')
    if (!drv.isOnline) throw new Error('Fique online para aceitar corridas')
    if (cur.deliveries.some((d) => d.driverId === driverId && ACTIVE.includes(d.status)))
      throw new Error('Você já tem uma corrida em andamento')
    const del = cur.deliveries.find((x) => x.id === deliveryId)
    if (!del || del.status !== 'searching' || del.driverId) throw new Error('Corrida já foi aceita por outro entregador')
    commit((db) => {
      const d = db.deliveries.find((x) => x.id === deliveryId)!
      d.driverId = driverId
      d.status = 'accepted'
      d.events.push({ status: 'accepted', at: Date.now() })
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
    if (next === 'delivered') {
      d.deliveredAt = now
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
    d.status = 'canceled'
    d.canceledAt = Date.now()
    d.cancelReason = reason
    d.events.push({ status: 'canceled', at: Date.now() })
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
