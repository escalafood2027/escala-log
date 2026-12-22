import type { DeliveryStatus, VehicleType } from './types'

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2))
export const randCode = (n: number, chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') =>
  Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join('')

export const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
export const km = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km`
export const time = (ts: number) => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
export const dateTime = (ts: number) =>
  new Date(ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

/** Distância em linha reta (km) multiplicada por um fator de malha viária. */
export function routeKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371
  const dLat = ((bLat - aLat) * Math.PI) / 180
  const dLng = ((bLng - aLng) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s)) * 1.3
}

export const STATUS_LABEL: Record<DeliveryStatus, string> = {
  searching: 'Procurando entregador',
  accepted: 'Corrida aceita',
  to_pickup: 'A caminho do estabelecimento',
  at_pickup: 'No estabelecimento',
  picked_up: 'Pedido coletado',
  to_dropoff: 'A caminho do cliente',
  at_dropoff: 'Chegou ao endereço',
  delivered: 'Entrega concluída',
  canceled: 'Cancelada',
}

/** Rótulo do botão que leva para a próxima etapa (app do entregador). */
export const NEXT_ACTION: Partial<Record<DeliveryStatus, string>> = {
  accepted: 'Iniciar rota até o estabelecimento',
  to_pickup: 'Cheguei ao estabelecimento',
  at_pickup: 'Pedido coletado',
  picked_up: 'Iniciar rota até o cliente',
  to_dropoff: 'Cheguei ao endereço',
  at_dropoff: 'Confirmar entrega',
}

export const FLOW: DeliveryStatus[] = [
  'accepted',
  'to_pickup',
  'at_pickup',
  'picked_up',
  'to_dropoff',
  'at_dropoff',
  'delivered',
]

export const ACTIVE: DeliveryStatus[] = ['accepted', 'to_pickup', 'at_pickup', 'picked_up', 'to_dropoff', 'at_dropoff']

export const VEHICLE_LABEL: Record<VehicleType, string> = { moto: 'Moto', bike: 'Bicicleta', carro: 'Carro', a_pe: 'A pé' }

export function statusTone(s: DeliveryStatus) {
  if (s === 'delivered') return 'bg-emerald-100 text-emerald-700'
  if (s === 'canceled') return 'bg-red-100 text-red-700'
  if (s === 'searching') return 'bg-amber-100 text-amber-800'
  return 'bg-orange-100 text-brand-700'
}

export const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
export const startOfWeek = () => {
  const d = new Date()
  return startOfDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)))
}
export const startOfMonth = () => {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime()
}

export const fileToDataUrl = (f: File) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader()
    r.onload = () => res(r.result as string)
    r.onerror = rej
    r.readAsDataURL(f)
  })

/** Geocodifica um endereço (OpenStreetMap Nominatim). Retorna null se não encontrar. */
export async function geocode(address: string): Promise<{ lat: number; lng: number } | null> {
  try {
    const r = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(address)}`,
      { headers: { 'Accept-Language': 'pt-BR' } },
    )
    const j = await r.json()
    if (j?.[0]) return { lat: parseFloat(j[0].lat), lng: parseFloat(j[0].lon) }
  } catch {
    /* sem rede */
  }
  return null
}
