/**
 * Helpers compartilhados das páginas (ETA, risco/atraso, linha do tempo, custos).
 *
 * Codificado contra o contrato de src/lib/logistics.ts
 * (etaRangeFor / formatEtaRange / stageTimestamps) e os campos opcionais novos
 * de Delivery. Tudo é defensivo: se o helper devolver null/vazio ou um shape
 * inesperado, caímos para os campos da entrega (etaEarliestAt etc.) e para os
 * eventos, então demo e remoto (get_tracking, epoch ms) funcionam igual.
 */
import { CircleCheck, TriangleAlert } from 'lucide-react'
import { etaRangeFor, formatEtaRange, stageTimestamps } from '../lib/logistics'
import { time } from '../lib/utils'
import type { Business, Delivery, Driver } from '../lib/types'

/** Delivery + campos opcionais do contrato novo (podem não existir ainda no tipo). */
export type DeliveryExt = Delivery & {
  offeredAt?: number
  acceptedAt?: number
  arrivedPickupAt?: number
  pickedUpAt?: number
  arrivedDropoffAt?: number
  etaEarliestAt?: number
  etaLatestAt?: number
  promisedAt?: number
  atRisk?: boolean
  delayMinutes?: number
  currentOfferDriverId?: string
  offerExpiresAt?: number
  messageCost?: number
  mapsCost?: number
  aiCost?: number
  events: { status: Delivery['status']; at: number; kind?: string }[]
}

export const ext = (d: Delivery): DeliveryExt => d as DeliveryExt

/** Normaliza epoch ms / epoch s / ISO string / Date para epoch ms. */
export function toTs(v: unknown): number | undefined {
  if (v == null) return undefined
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'string') {
    const n = Number(v)
    if (Number.isFinite(n) && n > 0) return toTs(n)
    const p = Date.parse(v)
    return Number.isFinite(p) ? p : undefined
  }
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v < 1e11 ? v * 1000 : v
  return undefined
}

export interface EtaRange {
  earliest: number
  latest: number
}

function normalizeRange(r: unknown): EtaRange | null {
  if (!r) return null
  if (Array.isArray(r)) {
    const a = toTs(r[0])
    const b = toTs(r[1])
    return a && b ? { earliest: Math.min(a, b), latest: Math.max(a, b) } : null
  }
  if (typeof r === 'object') {
    const o = r as Record<string, unknown>
    const a = toTs(o.earliest ?? o.etaEarliestAt ?? o.earliestAt ?? o.start ?? o.from ?? o.min)
    const b = toTs(o.latest ?? o.etaLatestAt ?? o.latestAt ?? o.end ?? o.to ?? o.max)
    if (a && b) return { earliest: Math.min(a, b), latest: Math.max(a, b) }
    if (a) return { earliest: a, latest: a }
    if (b) return { earliest: b, latest: b }
  }
  return null
}

/** Faixa de ETA (epoch ms) ou null para entregue/cancelada/sem dados. */
export function etaRange(d: Delivery, driver?: Driver, business?: Business): EtaRange | null {
  const x = ext(d)
  if (d.status === 'delivered' || d.status === 'canceled') return null
  // Campos gravados pelo despacho (demo/remoto) são a fonte primária.
  const earliest = toTs(x.etaEarliestAt)
  const latest = toTs(x.etaLatestAt)
  if (earliest && latest) return { earliest: Math.min(earliest, latest), latest: Math.max(earliest, latest) }
  if (earliest || latest) {
    const t = (earliest ?? latest)!
    return { earliest: t, latest: t }
  }
  try {
    const r = normalizeRange(etaRangeFor(d, driver, business))
    if (r) return r
  } catch {
    /* helper indisponível/shape inesperado: usa os campos abaixo */
  }
  const promised = toTs(x.promisedAt)
  if (promised) return { earliest: promised - 8 * 60000, latest: promised }
  // Fallback demo/legado: etaMinutes é "após a coleta".
  const base = toTs(x.pickedUpAt) ?? Math.max(Date.now(), d.createdAt)
  const mid = base + (d.etaMinutes || 0) * 60000
  return { earliest: mid - 4 * 60000, latest: mid + 4 * 60000 }
}

/** "19:40–19:48" (ou "19:40"), null se não houver ETA. */
export function etaText(d: Delivery, driver?: Driver, business?: Business): string | null {
  const r = etaRange(d, driver, business)
  if (!r) return null
  try {
    const s = formatEtaRange(r)
    if (typeof s === 'string' && s.trim()) return s.trim()
  } catch {
    /* idem */
  }
  return r.earliest === r.latest ? time(r.earliest) : `${time(r.earliest)}–${time(r.latest)}`
}

export function delayMinutesOf(d: Delivery): number | undefined {
  const x = ext(d)
  if (typeof x.delayMinutes === 'number' && Number.isFinite(x.delayMinutes)) return Math.round(x.delayMinutes)
  if (d.status === 'delivered' || d.status === 'canceled') return undefined
  const deadline = toTs(x.promisedAt) ?? toTs(x.etaLatestAt)
  if (deadline && Date.now() > deadline) return Math.round((Date.now() - deadline) / 60000)
  try {
    const r = etaRangeFor(d)
    if (r && r.delayMinutes > 0) return Math.round(r.delayMinutes)
  } catch {
    /* idem */
  }
  return undefined
}

export function isAtRisk(d: Delivery): boolean {
  const x = ext(d)
  if (d.status === 'delivered' || d.status === 'canceled') return false
  if (typeof x.atRisk === 'boolean') return x.atRisk
  try {
    if (etaRangeFor(d)?.atRisk) return true
  } catch {
    /* idem */
  }
  const delay = delayMinutesOf(d)
  return delay != null && delay > 0
}

/** Badge de risco/atraso; não renderiza nada se estiver no prazo. */
export function RiskBadge({ d, className = '' }: { d: Delivery; className?: string }) {
  const delay = delayMinutesOf(d)
  const risk = isAtRisk(d)
  if (!risk && !(delay != null && delay > 0)) return null
  const late = delay != null && delay > 0
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${late ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'} ${className}`}
    >
      <TriangleAlert size={12} />
      {late ? `Atrasada ${delay} min` : 'Em risco de atraso'}
    </span>
  )
}

/** Texto de ETA pronto para listas/detalhes: "19:40–19:48" ou "—". */
export function EtaText({ d, driver, business }: { d: Delivery; driver?: Driver; business?: Business }) {
  const t = etaText(d, driver, business)
  return <>{t ?? '—'}</>
}

// ------------------------------------------------------------------ linha do tempo
export interface Stage {
  key: string
  label: string
  at?: number
}

const STAGE_DEFS: { key: string; label: string; field?: keyof DeliveryExt; kinds: string[] }[] = [
  { key: 'created', label: 'Pedido criado', kinds: ['created', 'searching'] },
  { key: 'offered', label: 'Oferta enviada ao entregador', field: 'offeredAt', kinds: ['offered', 'offer'] },
  { key: 'accepted', label: 'Corrida aceita', field: 'acceptedAt', kinds: ['accepted'] },
  { key: 'arrivedPickup', label: 'Entregador chegou à loja', field: 'arrivedPickupAt', kinds: ['arrivedPickup', 'arrived_pickup', 'at_pickup'] },
  { key: 'pickedUp', label: 'Pedido coletado', field: 'pickedUpAt', kinds: ['pickedUp', 'picked_up'] },
  { key: 'arrivedDropoff', label: 'Chegou ao cliente', field: 'arrivedDropoffAt', kinds: ['arrivedDropoff', 'arrived_dropoff', 'at_dropoff'] },
  { key: 'delivered', label: 'Entregue', kinds: ['delivered'] },
  { key: 'canceled', label: 'Cancelada', kinds: ['canceled', 'cancelled'] },
]

const KIND_TO_STAGE: Record<string, string> = Object.fromEntries(
  STAGE_DEFS.flatMap((s) => s.kinds.map((k) => [k, s.key])),
)

/** Etapas canônicas com timestamps (helper da lib + campos + eventos, mesclados). */
export function stagesOf(d: Delivery): Stage[] {
  const x = ext(d)
  const found = new Map<string, number>()

  // 1) helper da lib (array de {key|kind|stage,label,at|ts} ou record key->ts)
  try {
    const raw: unknown = stageTimestamps(d)
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (!item || typeof item !== 'object') continue
        const o = item as Record<string, unknown>
        const key = KIND_TO_STAGE[String(o.key ?? o.kind ?? o.stage ?? o.status ?? '')]
        const at = toTs(o.at ?? o.ts ?? o.time ?? o.timestamp ?? o.createdAt)
        if (key && at && !found.has(key)) found.set(key, at)
      }
    } else if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const key = KIND_TO_STAGE[k] ?? k
        const at = toTs(v && typeof v === 'object' ? (v as Record<string, unknown>).at ?? (v as Record<string, unknown>).ts : v)
        if (at && STAGE_DEFS.some((s) => s.key === key) && !found.has(key)) found.set(key, at)
      }
    }
  } catch {
    /* idem */
  }

  // 2) campos da entrega
  if (!found.has('created') && d.createdAt) found.set('created', d.createdAt)
  for (const s of STAGE_DEFS) {
    if (s.field && !found.has(s.key)) {
      const at = toTs(x[s.field])
      if (at) found.set(s.key, at)
    }
  }
  if (!found.has('delivered')) {
    const at = toTs(d.deliveredAt)
    if (at) found.set('delivered', at)
  }
  if (!found.has('canceled')) {
    const at = toTs(d.canceledAt)
    if (at) found.set('canceled', at)
  }

  // 3) eventos (status e/ou kind)
  for (const e of x.events ?? []) {
    const key = KIND_TO_STAGE[e.kind ?? ''] ?? KIND_TO_STAGE[e.status]
    const at = toTs(e.at)
    if (key && at && !found.has(key)) found.set(key, at)
  }

  return STAGE_DEFS.filter((s) => {
    if (s.key === 'canceled') return d.status === 'canceled' || found.has('canceled')
    if (s.key === 'delivered') return d.status !== 'canceled'
    return true
  }).map((s) => ({ key: s.key, label: s.label, at: found.get(s.key) }))
}

/**
 * Linha do tempo das etapas. showAll: mostra também as futuras (cinza, "—");
 * sem showAll, só as já ocorridas.
 */
export function StageTimeline({ d, showAll = false }: { d: Delivery; showAll?: boolean }) {
  const stages = stagesOf(d).filter((s) => showAll || s.at != null)
  const lastDone = stages.reduce((acc, s, i) => (s.at != null ? i : acc), -1)
  return (
    <ol>
      {stages.map((s, i) => {
        const done = s.at != null
        const cur = i === lastDone && d.status !== 'delivered' && d.status !== 'canceled'
        const canceledStage = s.key === 'canceled'
        return (
          <li key={s.key} className="flex gap-3">
            <div className="flex flex-col items-center">
              <div
                className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${
                  canceledStage && done
                    ? 'bg-red-600 text-white'
                    : done && !cur
                      ? 'bg-emerald-600 text-white'
                      : cur
                        ? 'bg-brand-500 text-white'
                        : 'bg-neutral-200'
                }`}
              >
                {done && !cur ? <CircleCheck size={14} /> : <div className="h-2 w-2 rounded-full bg-white" />}
              </div>
              {i < stages.length - 1 && (
                <div className={`w-0.5 flex-1 ${done && i < lastDone ? 'bg-emerald-600' : 'bg-neutral-200'}`} style={{ minHeight: 18 }} />
              )}
            </div>
            <div className="flex flex-1 items-baseline justify-between gap-3 pb-3">
              <span className={`text-sm ${cur ? 'font-bold' : done ? 'font-medium' : 'text-neutral-400'}`}>{s.label}</span>
              <span className="text-xs tabular-nums text-neutral-400">{s.at != null ? time(s.at) : '—'}</span>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

// ------------------------------------------------------------------ custos
export interface DeliveryCosts {
  message: number
  maps: number
  ai: number
  total: number
}

export function costsOf(d: Delivery): DeliveryCosts {
  const x = ext(d)
  const message = x.messageCost ?? 0
  const maps = x.mapsCost ?? 0
  const ai = x.aiCost ?? 0
  return { message, maps, ai, total: message + maps + ai }
}

export function sumCosts(list: Delivery[]): DeliveryCosts {
  return list.reduce<DeliveryCosts>(
    (acc, d) => {
      const c = costsOf(d)
      return { message: acc.message + c.message, maps: acc.maps + c.maps, ai: acc.ai + c.ai, total: acc.total + c.total }
    },
    { message: 0, maps: 0, ai: 0, total: 0 },
  )
}

/** Prazo usado no "% no prazo": promisedAt, senão etaLatestAt. */
export function deadlineOf(d: Delivery): number | undefined {
  const x = ext(d)
  return toTs(x.promisedAt) ?? toTs(x.etaLatestAt)
}
