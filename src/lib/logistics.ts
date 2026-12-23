/**
 * Helpers puros de logística: score de despacho, ETA, linha do tempo,
 * templates de notificação ao cliente e parser determinístico de pedidos.
 * Sem acesso a rede/localStorage — usados pelo modo demo e pela UI.
 */
import type { Business, Delivery, Driver, NotificationKind, ParsedOrder, VehicleType } from './types'
import { routeKm, time } from './utils'

// ------------------------------------------------------------------ score
export const vehicleSpeedKmh = (v: VehicleType): number =>
  ({ moto: 32, carro: 26, bike: 15, a_pe: 5 })[v] ?? 25

export const VEHICLE_PENALTY: Record<VehicleType, number> = { moto: 0, carro: 2, bike: 4, a_pe: 10 }

/**
 * Score de despacho (menor = melhor): minutos até o estabelecimento
 * + 8 por entrega ativa + penalidade do veículo + 15 sem localização.
 */
export function scoreDriver(driver: Driver, business?: Business | null, activeCount = 0): number {
  let minutes = 0
  if (business && driver.lat != null && driver.lng != null) {
    minutes = (routeKm(driver.lat, driver.lng, business.lat, business.lng) / vehicleSpeedKmh(driver.vehicle)) * 60
  } else if (driver.lat == null || driver.lng == null) {
    minutes += 15
  }
  const score = minutes + 8 * Math.max(0, activeCount) + (VEHICLE_PENALTY[driver.vehicle] ?? 2)
  return Math.round(score * 10) / 10
}

// ------------------------------------------------------------------ ETA
export interface EtaRange {
  earliest: number
  latest: number
  promised: number
  expectedAt: number
  delayMinutes: number
  atRisk: boolean
}

const MIN = 60_000
const travelMin = (kmDist: number, vehicle: VehicleType) => (kmDist / vehicleSpeedKmh(vehicle)) * 60

/**
 * Recalcula a janela de ETA a partir da etapa atual e das posições atuais.
 * `promised` preserva delivery.promisedAt quando já existe; sem ele, promete
 * com folga sobre o tempo restante estimado. Atraso/risco são medidos contra
 * o horário prometido.
 */
export function etaRangeFor(
  delivery: Delivery,
  driver?: Driver | null,
  business?: Business | null,
  now = Date.now(),
): EtaRange {
  const vehicle = driver?.vehicle ?? 'moto'
  const dropoffTravel = travelMin(delivery.distanceKm || 0, vehicle)
  const driverToStore =
    driver?.lat != null && driver?.lng != null && business
      ? travelMin(routeKm(driver.lat, driver.lng, business.lat, business.lng), vehicle)
      : null
  const driverToCustomer =
    driver?.lat != null && driver?.lng != null
      ? travelMin(routeKm(driver.lat, driver.lng, delivery.dropoffLat, delivery.dropoffLng), vehicle)
      : null

  if (delivery.status === 'delivered' || delivery.status === 'canceled') {
    const at = delivery.deliveredAt ?? delivery.canceledAt ?? now
    const promised = delivery.promisedAt ?? at
    return {
      earliest: at,
      latest: at,
      promised,
      expectedAt: at,
      delayMinutes: delivery.status === 'delivered' ? Math.max(0, Math.ceil((at - promised) / MIN)) : 0,
      atRisk: false,
    }
  }

  let remaining: number
  switch (delivery.status) {
    case 'searching':
      // Sem entregador definido, etaMinutes já cobre preparo + trajeto.
      remaining = driverToStore != null ? driverToStore + 5 + dropoffTravel : Math.max(delivery.etaMinutes || 0, dropoffTravel + 6)
      break
    case 'accepted':
    case 'to_pickup':
      remaining = (driverToStore ?? 6) + 4 + dropoffTravel
      break
    case 'at_pickup':
      remaining = 3 + dropoffTravel
      break
    case 'picked_up':
    case 'to_dropoff':
      remaining = driverToCustomer ?? dropoffTravel
      break
    case 'at_dropoff':
      remaining = 1
      break
    default:
      remaining = Math.max(delivery.etaMinutes || 0, 5)
  }
  remaining = Math.max(1, remaining)

  const expectedAt = now + remaining * MIN
  const earliest = now + Math.max(1, remaining * 0.85) * MIN
  const latest = now + (remaining * 1.25 + 3) * MIN
  const promised = delivery.promisedAt ?? now + Math.ceil(remaining * 1.15 + 5) * MIN
  const delayMinutes = Math.max(0, Math.ceil((expectedAt - promised) / MIN))
  return { earliest, latest, promised, expectedAt, delayMinutes, atRisk: delayMinutes >= 5 }
}

/** "14:05–14:20" a partir de um EtaRange ou dos campos eta* da entrega. */
export function formatEtaRange(
  input: Pick<EtaRange, 'earliest' | 'latest'> | Pick<Delivery, 'etaEarliestAt' | 'etaLatestAt'> | null | undefined,
): string {
  if (!input) return ''
  const earliest = 'earliest' in input ? input.earliest : input.etaEarliestAt
  const latest = 'latest' in input ? input.latest : input.etaLatestAt
  if (!earliest) return ''
  if (!latest || latest === earliest) return time(earliest)
  return `${time(earliest)}–${time(latest)}`
}

// ------------------------------------------------------------------ linha do tempo
export interface StageTimestamp {
  key: 'created' | 'offered' | 'accepted' | 'arrived_pickup' | 'picked_up' | 'arrived_dropoff' | 'delivered' | 'canceled'
  label: string
  at: number
}

const STAGE_LABEL: Record<StageTimestamp['key'], string> = {
  created: 'Pedido criado',
  offered: 'Oferta enviada ao entregador',
  accepted: 'Entregador aceitou',
  arrived_pickup: 'Entregador chegou ao estabelecimento',
  picked_up: 'Pedido coletado',
  arrived_dropoff: 'Entregador chegou ao cliente',
  delivered: 'Entrega concluída',
  canceled: 'Cancelada',
}

/** Etapas já ocorridas, em ordem, usando os campos novos e caindo para os eventos legados. */
export function stageTimestamps(delivery: Delivery): StageTimestamp[] {
  const ev = (status: string, kind?: string) =>
    delivery.events?.find((e) => e.status === status && (kind == null || e.kind === kind))?.at
  const raw: [StageTimestamp['key'], number | undefined][] = [
    ['created', delivery.createdAt],
    ['offered', delivery.offeredAt ?? ev('searching', 'offered')],
    ['accepted', delivery.acceptedAt ?? ev('accepted')],
    ['arrived_pickup', delivery.arrivedPickupAt ?? ev('at_pickup')],
    ['picked_up', delivery.pickedUpAt ?? ev('picked_up')],
    ['arrived_dropoff', delivery.arrivedDropoffAt ?? ev('at_dropoff')],
    ['delivered', delivery.deliveredAt ?? ev('delivered')],
    ['canceled', delivery.canceledAt ?? ev('canceled')],
  ]
  return raw
    .filter((x): x is [StageTimestamp['key'], number] => x[1] != null && x[1] > 0)
    .map(([key, at]) => ({ key, label: STAGE_LABEL[key], at }))
    .sort((a, b) => a.at - b.at)
}

export const EVENT_LABEL: Record<string, string> = {
  offered: 'Oferta enviada',
  no_driver: 'Sem entregador disponível',
  declined: 'Oferta recusada',
  expired: 'Oferta expirada',
  delay: 'Atraso previsto',
}

export const NOTIFICATION_LABEL: Record<NotificationKind, string> = {
  to_store: 'Entregador a caminho do estabelecimento',
  out_for_delivery: 'Saiu para entrega',
  arriving: 'Chegando ao endereço',
  delivered: 'Entrega concluída',
  delay: 'Aviso de atraso',
}

// ------------------------------------------------------------------ notificações ao cliente
export function trackingUrl(delivery: Pick<Delivery, 'trackingToken'>, baseUrl?: string): string {
  const base = (baseUrl || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '')
  return `${base}/rastreio/${delivery.trackingToken}`
}

/** Corpo (pt-BR) da mensagem automática ao cliente, sempre com link de rastreamento. */
export function notificationTemplates(kind: NotificationKind, delivery: Delivery, baseUrl?: string): string {
  const first = (delivery.customerName || '').trim().split(/\s+/)[0]
  const hi = first ? `Olá, ${first}! ` : 'Olá! '
  const link = trackingUrl(delivery, baseUrl)
  const eta = formatEtaRange(delivery)
  const etaTxt = eta ? ` Previsão de chegada: ${eta}.` : ''
  switch (kind) {
    case 'to_store':
      return `${hi}Seu pedido #${delivery.code} foi aceito e o entregador já está a caminho do estabelecimento.${etaTxt} Acompanhe em tempo real: ${link}`
    case 'out_for_delivery':
      return `${hi}Seu pedido #${delivery.code} saiu para entrega!${etaTxt} Acompanhe em tempo real: ${link}`
    case 'arriving':
      return `${hi}O entregador chegou ao seu endereço com o pedido #${delivery.code}.${delivery.securityCode ? ` Informe o código ${delivery.securityCode} para confirmar a entrega.` : ''} Detalhes: ${link}`
    case 'delivered':
      return `${hi}Seu pedido #${delivery.code} foi entregue. Obrigado pela preferência! Detalhes: ${link}`
    case 'delay':
      return `${hi}Pedimos desculpas: seu pedido #${delivery.code} pode atrasar um pouco.${etaTxt} Acompanhe em tempo real: ${link}`
    default:
      return `${hi}Atualização do seu pedido #${delivery.code}: ${link}`
  }
}

// ------------------------------------------------------------------ parser de pedido (determinístico, nunca inventa)
const STREET_RE = /\b(rua|r\.|avenida|av\.|estrada|travessa|tv\.|alameda|rodovia|rod\.|praça|praca|largo|viela)(?![a-zà-ú])/i
const COMPLEMENT_RE = /\b(apto?\.?|apartamento|bloco|bl\.|casa|fundos|sala|loja|andar|torre)\s*[a-z0-9-]*\b/i

function extractPhone(text: string): string {
  const labeled = text.match(/(?:telefone|celular|whats(?:app)?|fone|contato)\s*[:\-]?\s*([+\d][\d\s().-]{7,}\d)/i)
  const candidates = [
    ...(labeled ? [labeled[1]] : []),
    ...(text.match(/(?:\+?55[\s-]?)?\(?\d{2}\)?[\s-]?9\d{4}[\s-]?\d{4}/g) ?? []),
    ...(text.match(/\(?\d{2}\)?[\s-]?\d{4}[\s-]?\d{4}/g) ?? []),
  ]
  for (const c of candidates) {
    let digits = c.replace(/\D/g, '')
    if (digits.startsWith('55') && digits.length > 11) digits = digits.slice(2)
    if (digits.length === 11 && digits[2] === '9') return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`
    if (digits.length === 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`
    if (digits.length === 9 && digits[0] === '9') return `${digits.slice(0, 5)}-${digits.slice(5)}`
  }
  return ''
}

/**
 * Extrai nome/telefone/endereço/complemento/obs de uma mensagem livre.
 * Só retorna o que está no texto; o que falta vai em `missing`.
 */
export function parseOrderText(text: string): ParsedOrder {
  const lines = (text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const used = new Set<number>()
  let customerName = ''
  let address = ''
  let complement = ''
  const notesParts: string[] = []

  lines.forEach((line, i) => {
    const m = line.match(/^(nome|cliente|para|destinat[aá]rio)\s*[:\-]\s*(.+)$/i)
    if (m && !customerName) {
      customerName = m[2].trim()
      used.add(i)
    }
  })
  if (!customerName) {
    const i = lines.findIndex((l) => /^(?:[Pp]edido\s+)?[Pp]ara\s+[A-ZÀ-Ú][a-zà-ú]+(?: [A-ZÀ-Ú][a-zà-ú]+){0,3}$/.test(l))
    if (i >= 0) {
      customerName = lines[i].replace(/^(?:pedido\s+)?para\s+/i, '')
      used.add(i)
    }
  }
  if (!customerName) {
    const i = lines.findIndex((l) => /^[A-ZÀ-Ú][a-zà-ú]+(?: [A-ZÀ-Ú][a-zà-ú]+){1,3}$/.test(l))
    if (i >= 0) {
      customerName = lines[i]
      used.add(i)
    }
  }

  const customerPhone = extractPhone(text ?? '')

  lines.forEach((line, i) => {
    const m = line.match(/^(complemento|apto?\.?|apartamento|bloco)\s*[:\-]?\s*(.+)$/i)
    if (m && !complement) {
      complement = /^(complemento)$/i.test(m[1]) ? m[2].trim() : `${m[1]} ${m[2]}`.trim()
      used.add(i)
    }
  })

  lines.forEach((line, i) => {
    if (address || used.has(i)) return
    const labeled = line.match(/^(endere[çc]o|entrega|local)\s*[:\-]\s*(.+)$/i)
    if (labeled) {
      address = labeled[2].trim()
      used.add(i)
    } else if (STREET_RE.test(line) && /\d/.test(line)) {
      address = line
      used.add(i)
    }
  })
  // Bairro/CEP na linha seguinte ao endereço
  if (address) {
    const addrIdx = lines.findIndex((l, i) => used.has(i) && (l.includes(address) || address.includes(l.replace(/^[^:]+:\s*/, ''))))
    const next = addrIdx >= 0 ? lines[addrIdx + 1] : undefined
    if (next && !used.has(addrIdx + 1) && (/^bairro\b/i.test(next) || /\b\d{5}-\d{3}\b/.test(next))) {
      address = `${address}, ${next.replace(/^bairro\s*[:\-]?\s*/i, '')}`
      used.add(addrIdx + 1)
    }
  }
  // Complemento embutido no endereço: separa sem duplicar
  if (address && !complement) {
    const m = address.match(COMPLEMENT_RE)
    if (m && m.index != null && m.index > 0) {
      complement = m[0].trim()
      address = address.replace(m[0], '').replace(/[\s,;-]+$/, '').replace(/,\s*,/g, ',').trim()
    }
  }

  lines.forEach((line, i) => {
    if (used.has(i)) return
    const m = line.match(/^(obs\.?|observa[çc][ãa]o|observa[çc][õo]es|nota|ponto de refer[êe]ncia|refer[êe]ncia)\s*[:\-]\s*(.+)$/i)
    if (m) {
      notesParts.push(/refer/i.test(m[1]) ? `Ponto de referência: ${m[2].trim()}` : m[2].trim())
      used.add(i)
    } else if (/^(sem\s|troco|pagamento|pagar|cart[ãa]o|pix|dinheiro)\b/i.test(line)) {
      notesParts.push(line)
      used.add(i)
    }
  })

  const missing: string[] = []
  if (!customerName) missing.push('customerName')
  if (!customerPhone) missing.push('customerPhone')
  if (!address) missing.push('address')

  return { customerName, customerPhone, address, complement, notes: notesParts.join(' · '), missing, source: 'local' }
}
