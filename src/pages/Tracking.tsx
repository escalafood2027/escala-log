import { useParams } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { Star, Store, Bike, ShieldCheck, Clock } from 'lucide-react'
import { Logo, Button, Loading } from '../components/ui'
import MapView, { type Pin } from '../components/MapView'
import { useDb, rateDelivery, getTracking } from '../lib/store'
import { isDemo } from '../lib/supabase'
import { STATUS_LABEL, VEHICLE_LABEL, time } from '../lib/utils'
import type { Business, Delivery, Driver } from '../lib/types'
import { ext, etaText, RiskBadge, StageTimeline, toTs } from './shared'

type TrackingData = { d: Delivery; b: Business; drv?: Driver } | null

/** Demo: lê do banco local. Supabase: RPC get_tracking (anônimo), atualizada a cada 4 s. */
function useTracking(token: string): TrackingData | undefined {
  const local = useDb((db) => {
    const d = db.deliveries.find((x) => x.trackingToken === token)
    if (!d) return null
    return { d, b: db.businesses.find((x) => x.id === d.businessId)!, drv: db.drivers.find((x) => x.id === d.driverId) }
  })
  const [remoteData, setRemoteData] = useState<TrackingData | undefined>(undefined)
  useEffect(() => {
    if (isDemo) return
    let alive = true
    const load = () =>
      getTracking(token)
        .then((r) => {
          if (!alive) return
          if (!r) return setRemoteData(null)
          // get_tracking: { delivery, business, driver } com campos camelCase e
          // timestamps em epoch ms (etaEarliestAt, promisedAt, offeredAt...).
          const raw = r as Record<string, any>
          const d = { events: [], ...raw.delivery } as Delivery
          const b = (raw.business ?? {}) as Business
          const drv = (raw.driver ?? undefined) as Driver | undefined
          setRemoteData({ d, b, drv })
        })
        .catch(() => alive && setRemoteData(null))
    load()
    const t = setInterval(load, 4000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [token])
  return isDemo ? local : remoteData
}

/** Página pública: consumidor acompanha sem instalar app. */
export default function Tracking() {
  const { token = '' } = useParams()
  const data = useTracking(token)
  const [stars, setStars] = useState(0)
  const [rated, setRated] = useState(0)

  if (data === undefined) return <Loading />

  if (!data)
    return (
      <div className="grid min-h-full place-items-center p-6 text-center">
        <div><Logo /><p className="mt-6 text-neutral-500">Link de rastreamento inválido ou expirado.</p></div>
      </div>
    )
  const { d, b, drv } = data
  const x = ext(d)
  const eta = etaText(d, drv, b)
  const promised = toTs(x.promisedAt)
  const moving = ['to_pickup', 'at_pickup', 'picked_up', 'to_dropoff', 'at_dropoff'].includes(d.status)
  const pins: Pin[] = []
  if (b.lat != null && b.lng != null) pins.push({ lat: b.lat, lng: b.lng, kind: 'business', label: b.name })
  if (d.dropoffLat != null && d.dropoffLng != null) pins.push({ lat: d.dropoffLat, lng: d.dropoffLng, kind: 'customer', label: 'Você' })
  if (drv?.lat && moving) pins.push({ lat: drv.lat, lng: drv.lng!, kind: 'driver', label: drv.fullName.split(' ')[0] })

  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col bg-white">
      <header className="flex items-center justify-between px-5 py-4">
        <Logo size="sm" />
        <span className="text-xs font-semibold text-neutral-400">Pedido #{d.code}</span>
      </header>
      <MapView className="h-72" pins={pins} />
      <div className="-mt-6 flex-1 rounded-t-3xl bg-white px-5 pb-8 pt-6 shadow-[0_-8px_24px_rgba(0,0,0,.06)] relative">
        {d.status === 'canceled' ? (
          <>
            <div className="text-center">
              <h1 className="text-2xl font-bold text-red-600">Entrega cancelada</h1>
              <p className="mt-1 text-sm text-neutral-500">Entre em contato com {b.name}.</p>
              {d.canceledAt != null && <p className="mt-1 text-xs text-neutral-400">Cancelada às {time(d.canceledAt)}</p>}
            </div>
            <div className="mt-6"><StageTimeline d={d} /></div>
          </>
        ) : (
          <>
            <div className="text-sm font-semibold text-brand-500">{b.name}</div>
            <h1 className="text-2xl font-extrabold">{d.status === 'delivered' ? 'Pedido entregue!' : STATUS_LABEL[d.status]}</h1>
            {d.status === 'delivered' ? (
              d.deliveredAt != null && (
                <p className="mt-1 flex items-center gap-1.5 text-sm text-neutral-500"><Clock size={15} /> Entregue às {time(d.deliveredAt)}</p>
              )
            ) : (
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <p className="flex items-center gap-1.5 text-sm text-neutral-500">
                  <Clock size={15} />
                  {eta ? <>Previsão de chegada: <b className="text-ink">{eta}</b></> : <>Previsão: cerca de {d.etaMinutes} min após a coleta</>}
                  {promised != null && <span className="text-neutral-400">(prometido até {time(promised)})</span>}
                </p>
                <RiskBadge d={d} />
              </div>
            )}

            {d.status !== 'delivered' && (
              <div className="mt-5 flex items-center gap-4 rounded-2xl bg-ink p-4 text-white">
                <ShieldCheck className="text-brand-500" size={28} />
                <div className="flex-1">
                  <div className="text-xs text-white/60">Código de segurança — informe ao entregador</div>
                  <div className="font-display text-3xl font-extrabold tracking-[0.3em]">{d.securityCode}</div>
                </div>
              </div>
            )}

            {drv && (
              <div className="mt-4 flex items-center gap-3 rounded-2xl border border-neutral-100 p-3">
                <div className="grid h-11 w-11 place-items-center overflow-hidden rounded-full bg-brand-100 text-brand-700">
                  {drv.photo ? <img src={drv.photo} className="h-full w-full object-cover" /> : <Bike size={20} />}
                </div>
                <div className="flex-1">
                  <div className="font-semibold">{drv.fullName.split(' ')[0]}</div>
                  <div className="text-xs text-neutral-500">{VEHICLE_LABEL[drv.vehicle] ?? ''}{drv.plate ? ` · ${drv.plate}` : ''}</div>
                </div>
                {drv.ratingAvg != null && <div className="flex items-center gap-1 text-sm font-semibold"><Star size={14} className="fill-brand-500 text-brand-500" />{drv.ratingAvg.toFixed(1)}</div>}
              </div>
            )}

            <div className="mt-6"><StageTimeline d={d} showAll /></div>

            {d.status === 'delivered' && drv && (
              <div className="mt-2 rounded-2xl bg-paper p-5 text-center">
                {d.driverRating || rated ? (
                  <p className="font-semibold">Obrigado pela avaliação! ⭐ {d.driverRating || rated}</p>
                ) : (
                  <>
                    <p className="font-semibold">Como foi a entrega?</p>
                    <div className="mt-3 flex justify-center gap-2">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button key={n} onClick={() => setStars(n)}>
                          <Star size={30} className={n <= stars ? 'fill-brand-500 text-brand-500' : 'text-neutral-300'} />
                        </button>
                      ))}
                    </div>
                    <Button className="mt-4" disabled={!stars} onClick={async () => { try { await rateDelivery(d.trackingToken, stars); setRated(stars) } catch (x) { alert((x as Error).message) } }}>Enviar avaliação</Button>
                  </>
                )}
              </div>
            )}
          </>
        )}
        <div className="mt-8 flex items-center justify-center gap-1.5 text-xs text-neutral-400"><Store size={13} /> Entrega realizada com tecnologia Escala Log</div>
      </div>
    </div>
  )
}
