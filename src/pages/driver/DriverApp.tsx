import { useEffect, useRef, useState } from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
import {
  House, Wallet, User, Power, Star, Package, MapPin, Store, Navigation, Phone, TriangleAlert, X, Clock, LogOut, Hourglass,
  CircleCheck, Ban, Banknote, FileText,
} from 'lucide-react'
import { Button, Stat, Empty, ErrorText, Field, StatusBadge, Logo, act, Loading } from '../../components/ui'
import MapView, { type Pin } from '../../components/MapView'
import {
  useDb, useSession, setDriverOnline, offersFor, acceptDelivery, declineOffer, advanceDelivery, updateDriverLocation,
  reportOccurrence, balances, requestPayout, logout, getDb, setLocationConsent, expireOffers,
} from '../../lib/store'
import { ext, RiskBadge } from '../shared'
import { ACTIVE, FLOW, NEXT_ACTION, STATUS_LABEL, VEHICLE_LABEL, brl, km, dateTime, startOfDay, startOfWeek, startOfMonth, routeKm } from '../../lib/utils'
import type { Delivery, Driver, Occurrence } from '../../lib/types'
import DriverAuth from './DriverAuth'
import { isDemo } from '../../lib/supabase'

const hasConsent = (driver: Driver) => (driver as any).locationConsent === true

export default function DriverApp() {
  const { driverId, loading } = useSession()
  const driver = useDb((d) => d.drivers.find((x) => x.id === driverId))
  // Reload/URL direta: enquanto a sessão (ou o cadastro dela) não resolve,
  // mostra loading em vez de cair na tela de login.
  if (loading || (driverId && !driver)) return <Loading />
  if (!driver) return <DriverAuth />

  return (
    <div className="mx-auto flex h-full max-w-md flex-col bg-paper">
      {driver.status === 'approved' && <GpsTracker driver={driver} />}
      <div className="flex-1 overflow-y-auto">
        {driver.status !== 'approved' ? (
          <Routes>
            <Route path="perfil" element={<Profile driver={driver} />} />
            <Route path="*" element={<Waiting driver={driver} />} />
          </Routes>
        ) : (
          <Routes>
            <Route path="carteira" element={<WalletPage driver={driver} />} />
            <Route path="perfil" element={<Profile driver={driver} />} />
            <Route path="*" element={<Home driver={driver} />} />
          </Routes>
        )}
      </div>
      <nav className="grid grid-cols-3 border-t border-neutral-200 bg-white pb-[env(safe-area-inset-bottom)]">
        {[
          { to: '/entregador', icon: House, label: 'Início', end: true },
          { to: '/entregador/carteira', icon: Wallet, label: 'Carteira' },
          { to: '/entregador/perfil', icon: User, label: 'Perfil' },
        ].map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-semibold ${isActive ? 'text-brand-500' : 'text-neutral-400'}`}>
            <t.icon size={22} />
            {t.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

// ------------------------------------------------------------------ aguardando aprovação
function Waiting({ driver }: { driver: Driver }) {
  const rejected = driver.status === 'rejected' || driver.status === 'blocked'
  return (
    <div className="flex min-h-full flex-col items-center justify-center p-8 text-center">
      <div className={`grid h-20 w-20 place-items-center rounded-3xl ${rejected ? 'bg-red-100 text-red-600' : 'bg-brand-100 text-brand-600'}`}>
        {rejected ? <Ban size={36} /> : <Hourglass size={36} />}
      </div>
      <h1 className="mt-6 text-2xl font-extrabold">
        {driver.status === 'blocked' ? 'Conta bloqueada' : rejected ? 'Cadastro não aprovado' : 'Cadastro em análise'}
      </h1>
      <p className="mt-2 max-w-xs text-neutral-500">
        {rejected
          ? driver.rejectionNote || 'Entre em contato com o suporte para mais informações.'
          : `Olá, ${driver.fullName.split(' ')[0]}! Estamos conferindo seus documentos. Você será liberado para receber corridas assim que a aprovação for concluída.`}
      </p>
      {isDemo && <p className="mt-6 text-xs text-neutral-400">Demo: aprove este cadastro em /admin → Entregadores. A tela atualiza sozinha.</p>}
    </div>
  )
}

// ------------------------------------------------------------------ GPS
/**
 * Fica montado em todo o app do entregador (não para ao trocar de aba).
 * Supabase: GPS real do aparelho. Demo: posição simulada.
 */
function GpsTracker({ driver }: { driver: Driver }) {
  const active = useDb((db) => db.deliveries.find((d) => d.driverId === driver.id && ACTIVE.includes(d.status)))
  const [gpsErr, setGpsErr] = useState('')
  // Localização só com consentimento explícito E online; sem um dos dois,
  // os hooks abaixo não registram watcher/intervalo (e o cleanup para o atual).
  const consent = hasConsent(driver)
  useSimulatedGps(driver, isDemo ? active : undefined, isDemo && consent)
  useRealGps(driver, !isDemo && consent, setGpsErr)
  if (!gpsErr || !driver.isOnline || !consent) return null
  return (
    <div className="fixed inset-x-0 top-0 z-40 mx-auto flex max-w-md items-start gap-2 bg-red-600 px-4 py-2.5 text-sm font-medium text-white">
      <MapPin size={16} className="mt-0.5 shrink-0" /> {gpsErr}
    </div>
  )
}

/** GPS real: envia a posição ao servidor no máximo a cada 4 s, e só se andou 15 m (ou a cada 30 s parado). */
function useRealGps(driver: Driver, enabled: boolean, onError: (m: string) => void) {
  useEffect(() => {
    if (!enabled || !driver.isOnline) return
    if (!('geolocation' in navigator)) {
      onError('Este aparelho não oferece localização. Use o app em um celular com GPS.')
      return
    }
    let last = { lat: 0, lng: 0, at: 0 }
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        onError('')
        const { latitude: lat, longitude: lng } = pos.coords
        const now = Date.now()
        const movedM = last.at ? (routeKm(last.lat, last.lng, lat, lng) / 1.3) * 1000 : Infinity
        if (now - last.at < 4000) return
        if (movedM < 15 && now - last.at < 30000) return
        last = { lat, lng, at: now }
        updateDriverLocation(driver.id, lat, lng).catch(() => {})
      },
      (e) =>
        onError(
          e.code === e.PERMISSION_DENIED
            ? 'Localização bloqueada. Permita o acesso à localização nas configurações do navegador para receber corridas.'
            : 'Não foi possível obter sua localização. Verifique se o GPS está ligado.',
        ),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    )
    return () => navigator.geolocation.clearWatch(id)
  }, [driver.id, driver.isOnline, enabled, onError])
}

/** Modo demo: o entregador "anda" sozinho até a loja e até o cliente. */
function useSimulatedGps(driver: Driver, active: Delivery | undefined, enabled: boolean) {
  const target = useDb((db) => {
    if (!active) return null
    if (['accepted', 'to_pickup'].includes(active.status)) {
      const b = db.businesses.find((x) => x.id === active.businessId)!
      return { lat: b.lat, lng: b.lng, moving: active.status === 'to_pickup' }
    }
    if (active.status === 'to_dropoff') return { lat: active.dropoffLat, lng: active.dropoffLng, moving: true }
    return null
  })
  useEffect(() => {
    if (!enabled || !driver.isOnline) return
    const t = setInterval(() => {
      const d = getDb().drivers.find((x) => x.id === driver.id)!
      let lat = d.lat ?? -23.5545
      let lng = d.lng ?? -46.6551
      if (target?.moving) {
        // anda ~120 m a cada 2 s em direção ao destino
        const dist = routeKm(lat, lng, target.lat, target.lng) / 1.3
        const step = Math.min(1, 0.12 / Math.max(dist, 0.001))
        lat += (target.lat - lat) * step
        lng += (target.lng - lng) * step
      } else if (!active) {
        lat += (Math.random() - 0.5) * 0.0006
        lng += (Math.random() - 0.5) * 0.0006
      } else return
      updateDriverLocation(driver.id, lat, lng).catch(() => {})
    }, 2000)
    return () => clearInterval(t)
  }, [enabled, driver.id, driver.isOnline, target?.lat, target?.lng, target?.moving, active])
}

// ------------------------------------------------------------------ consentimento de localização
function LocationConsentCard({ driver, onAccepted }: { driver: Driver; onAccepted?: () => void }) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (hasConsent(driver)) return null
  return (
    <div className="card space-y-3 border-2 border-brand-200 p-4">
      <div className="flex items-center gap-2 font-bold"><MapPin size={18} className="text-brand-500" /> Compartilhar localização</div>
      <p className="text-sm text-neutral-600">
        Para receber corridas, a Escala Log precisa da sua localização em tempo real <b>apenas enquanto você estiver online</b>:
        ela é usada para oferecer entregas próximas, mostrar seu trajeto ao estabelecimento e ao cliente e estimar o horário de chegada.
        Ao ficar offline ou revogar o consentimento no perfil, o compartilhamento para imediatamente.
      </p>
      <ErrorText>{err}</ErrorText>
      <Button
        className="w-full"
        disabled={busy}
        onClick={async () => {
          setErr('')
          setBusy(true)
          try {
            await setLocationConsent(driver.id, true)
            onAccepted?.()
          } catch (e) {
            setErr((e as Error).message)
          }
          setBusy(false)
        }}
      >
        <CircleCheck size={17} /> Aceito compartilhar minha localização
      </Button>
    </div>
  )
}

// ------------------------------------------------------------------ início
function Home({ driver }: { driver: Driver }) {
  const active = useDb((db) => db.deliveries.find((d) => d.driverId === driver.id && ACTIVE.includes(d.status)))
  const offers = useDb((db) => offersFor(db, driver))
  const businesses = useDb((db) => db.businesses)
  const today = useDb((db) => db.deliveries.filter((d) => d.driverId === driver.id && d.status === 'delivered' && (d.deliveredAt ?? 0) >= startOfDay()))
  const [err, setErr] = useState('')
  const [pendingOnline, setPendingOnline] = useState(false)
  const consent = hasConsent(driver)

  // Ofertas direcionadas expiram no servidor/demo: varre a cada 5 s enquanto houver oferta.
  const hasOffers = offers.length > 0
  useEffect(() => {
    if (!driver.isOnline || !hasOffers) return
    const t = setInterval(() => void expireOffers().catch(() => {}), 5000)
    return () => clearInterval(t)
  }, [driver.isOnline, hasOffers])

  async function toggleOnline() {
    setErr('')
    if (!driver.isOnline && !consent) {
      // Consentimento antes de ficar online (card abaixo); aceitando, já entra online.
      setPendingOnline(true)
      setErr('Aceite o compartilhamento de localização para ficar online.')
      return
    }
    try {
      await setDriverOnline(driver.id, !driver.isOnline)
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  const pins: Pin[] = []
  if (driver.lat) pins.push({ lat: driver.lat, lng: driver.lng!, kind: 'me', label: 'Você' })
  if (!active) offers.forEach((o) => {
    const b = businesses.find((x) => x.id === o.businessId)
    if (b) pins.push({ lat: b.lat, lng: b.lng, kind: 'business', label: `${b.name} · ${brl(o.driverPayout)}` })
  })

  if (active) return <ActiveDelivery driver={driver} delivery={active} />

  return (
    <div className="relative">
      <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between p-4">
        <div className="card flex items-center gap-2 px-3 py-2">
          <div className="h-8 w-8 overflow-hidden rounded-full bg-brand-100">{driver.photo && <img src={driver.photo} className="h-full w-full object-cover" />}</div>
          <div className="text-sm font-semibold">{driver.fullName.split(' ')[0]}</div>
          <div className="flex items-center gap-0.5 text-xs font-semibold text-neutral-500"><Star size={12} className="fill-brand-500 text-brand-500" />{driver.ratingAvg.toFixed(1)}</div>
        </div>
        <button
          onClick={toggleOnline}
          className={`flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold text-white shadow-lg transition ${driver.isOnline ? 'bg-emerald-600' : 'bg-ink'}`}
        >
          <Power size={16} /> {driver.isOnline ? 'Online' : 'Offline'}
        </button>
      </div>
      <MapView className="h-[46vh]" pins={pins} />

      <div className="relative -mt-6 space-y-4 rounded-t-3xl bg-paper px-4 pb-6 pt-5">
        <ErrorText>{err}</ErrorText>
        {!consent && (
          <LocationConsentCard
            driver={driver}
            onAccepted={() => {
              if (pendingOnline) {
                setPendingOnline(false)
                void setDriverOnline(driver.id, true).catch((e) => setErr((e as Error).message))
              }
            }}
          />
        )}
        <div className="grid grid-cols-3 gap-2.5">
          <Stat label="Hoje" tone="dark" value={<span className="text-xl">{brl(today.reduce((s, d) => s + d.driverPayout, 0))}</span>} />
          <Stat label="Entregas" value={today.length} />
          <Stat label="Nota" value={<span className="flex items-center gap-1">{driver.ratingAvg.toFixed(1)}<Star size={16} className="fill-brand-500 text-brand-500" /></span>} />
        </div>

        <div>
          <h2 className="mb-2 px-1 font-bold">Entregas disponíveis</h2>
          {!driver.isOnline ? (
            <div className="card"><Empty icon={<Power />} title="Você está offline" text={consent ? 'Fique online para começar a receber ofertas de corrida na sua região.' : 'Aceite o compartilhamento de localização e fique online para receber ofertas.'} /></div>
          ) : offers.length === 0 ? (
            <div className="card"><Empty icon={<Package />} title="Procurando corridas…" text="Assim que um estabelecimento próximo solicitar uma entrega, a oferta aparece aqui." /></div>
          ) : (
            <div className="space-y-2.5">
              {offers.map((o) => <OfferCard key={o.id} driver={driver} delivery={o} compact />)}
            </div>
          )}
        </div>
      </div>

      {driver.isOnline && offers[0] && <OfferModal key={offers[0].id} driver={driver} delivery={offers[0]} />}
    </div>
  )
}

function useOfferInfo(driver: Driver, delivery: Delivery) {
  return useDb((db) => {
    const b = db.businesses.find((x) => x.id === delivery.businessId)!
    const toPickup = driver.lat ? routeKm(driver.lat, driver.lng!, b.lat, b.lng) : 0
    return { b, toPickup, timeout: db.settings.offerTimeoutSeconds }
  })
}

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [active])
  return now
}

function OfferCard({ driver, delivery, compact }: { driver: Driver; delivery: Delivery; compact?: boolean }) {
  const { b, toPickup } = useOfferInfo(driver, delivery)
  const expiresAt = ext(delivery).offerExpiresAt
  const now = useNow(expiresAt != null)
  const leftSec = expiresAt != null ? Math.max(0, Math.ceil((expiresAt - now) / 1000)) : null
  return (
    <div className={`card p-4 ${compact ? '' : 'shadow-none'}`}>
      <div className="flex items-start justify-between">
        <div>
          <div className="text-xs font-semibold text-neutral-500">{b.category}</div>
          <div className="font-display text-lg font-bold">{b.name}</div>
        </div>
        <div className="text-right">
          <div className="text-xs text-neutral-500">Você recebe</div>
          <div className="font-display text-2xl font-extrabold text-emerald-600">{brl(delivery.driverPayout)}</div>
        </div>
      </div>
      <div className="mt-3 space-y-1.5 text-sm">
        <div className="flex gap-2"><Store size={16} className="mt-0.5 shrink-0 text-ink" /><span><b>Coleta:</b> {b.address}</span></div>
        <div className="flex gap-2"><MapPin size={16} className="mt-0.5 shrink-0 text-brand-500" /><span><b>Entrega:</b> {delivery.dropoffAddress}</span></div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
        <span className="rounded-full bg-paper px-2.5 py-1">Até a loja: {km(toPickup)}</span>
        <span className="rounded-full bg-paper px-2.5 py-1">Entrega: {km(delivery.distanceKm)}</span>
        <span className="rounded-full bg-paper px-2.5 py-1">~{delivery.etaMinutes + Math.ceil(toPickup * 3)} min</span>
        {leftSec != null && (
          <span className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${leftSec <= 10 ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>
            <Clock size={12} /> expira em {leftSec}s
          </span>
        )}
        <RiskBadge d={delivery} />
      </div>
      {delivery.notes && <div className="mt-3 rounded-xl bg-brand-50 px-3 py-2 text-xs text-brand-700"><b>Informações:</b> {delivery.notes}</div>}
    </div>
  )
}

/** Oferta com prazo para responder; expira e recusa automaticamente. */
function OfferModal({ driver, delivery }: { driver: Driver; delivery: Delivery }) {
  const { timeout } = useOfferInfo(driver, delivery)
  const expiresAt = ext(delivery).offerExpiresAt
  const offeredAt = ext(delivery).offeredAt
  const started = useRef(offeredAt ?? Date.now())
  const total = expiresAt != null ? Math.max(1, Math.round((expiresAt - started.current) / 1000)) : timeout
  const [left, setLeft] = useState(total)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const tick = () => {
      const l =
        expiresAt != null
          ? Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
          : Math.max(0, timeout - Math.floor((Date.now() - started.current) / 1000))
      setLeft(l)
      if (l === 0) {
        clearInterval(t)
        // Com prazo gravado, quem expira/redireciona é a lib; sem ele, recusa legada.
        if (expiresAt != null) void expireOffers().catch(() => act(declineOffer(driver.id, delivery.id, true)))
        else act(declineOffer(driver.id, delivery.id, true))
      }
    }
    const t = setInterval(tick, 250)
    tick()
    return () => clearInterval(t)
  }, [timeout, expiresAt, driver.id, delivery.id])

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3">
      <div className="slide-up w-full max-w-md overflow-hidden rounded-3xl bg-white">
        <div className="relative h-1.5 bg-neutral-100">
          <div className="absolute inset-y-0 left-0 bg-brand-500 transition-all" style={{ width: `${Math.min(100, (left / total) * 100)}%` }} />
        </div>
        <div className="flex items-center justify-between px-4 pt-4">
          <span className="rounded-full bg-brand-500 px-3 py-1 text-xs font-bold uppercase tracking-wide text-white">Nova corrida</span>
          <span className="flex items-center gap-1 text-sm font-bold"><Clock size={15} /> {left}s</span>
        </div>
        <OfferCard driver={driver} delivery={delivery} />
        <div className="px-4"><ErrorText>{err}</ErrorText></div>
        <div className="grid grid-cols-[1fr_2fr] gap-2 p-4 pt-2">
          <Button variant="outline" size="lg" onClick={() => act(declineOffer(driver.id, delivery.id))}><X size={18} /> Recusar</Button>
          <Button variant="success" size="lg" disabled={busy} onClick={async () => {
            setBusy(true)
            try { await acceptDelivery(driver.id, delivery.id) } catch (e) { setErr((e as Error).message); setTimeout(() => act(declineOffer(driver.id, delivery.id)), 1500) }
            setBusy(false)
          }}>
            <CircleCheck size={18} /> Aceitar
          </Button>
        </div>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ corrida em andamento
function ActiveDelivery({ driver, delivery }: { driver: Driver; delivery: Delivery }) {
  const b = useDb((db) => db.businesses.find((x) => x.id === delivery.businessId)!)
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [occ, setOcc] = useState(false)
  const [busy, setBusy] = useState(false)
  const goingToStore = ['accepted', 'to_pickup', 'at_pickup'].includes(delivery.status)
  const dest = goingToStore ? { lat: b.lat, lng: b.lng, addr: b.address, name: b.name, phone: b.phone } : { lat: delivery.dropoffLat, lng: delivery.dropoffLng, addr: delivery.dropoffAddress, name: delivery.customerName, phone: delivery.customerPhone }
  const pins: Pin[] = [
    { lat: b.lat, lng: b.lng, kind: 'business', label: b.name },
    { lat: delivery.dropoffLat, lng: delivery.dropoffLng, kind: 'customer', label: delivery.customerName },
  ]
  if (driver.lat) pins.push({ lat: driver.lat, lng: driver.lng!, kind: 'me' })
  const idx = FLOW.indexOf(delivery.status)

  return (
    <div>
      <MapView className="h-[38vh]" pins={pins} route={driver.lat ? [[driver.lat, driver.lng!], [dest.lat, dest.lng]] : undefined} />
      <div className="relative -mt-6 space-y-3 rounded-t-3xl bg-paper px-4 pb-6 pt-5">
        <div className="flex items-center justify-between">
          <span className="flex flex-wrap items-center gap-1.5"><StatusBadge status={delivery.status} /><RiskBadge d={delivery} /></span>
          <span className="text-xs font-semibold text-neutral-400">#{delivery.code}</span>
        </div>
        <LocationConsentCard driver={driver} />
        <div className="flex gap-1">
          {FLOW.map((s, i) => <div key={s} className={`h-1.5 flex-1 rounded-full ${i <= idx ? 'bg-brand-500' : 'bg-neutral-200'}`} title={STATUS_LABEL[s]} />)}
        </div>

        <div className="card p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{goingToStore ? 'Coleta' : 'Entrega'}</div>
          <div className="font-display text-lg font-bold">{dest.name}</div>
          <div className="text-sm text-neutral-600">{dest.addr}</div>
          {!goingToStore && delivery.paymentNote && <div className="mt-2 text-sm"><b>Pagamento:</b> {delivery.paymentNote}</div>}
          {delivery.notes && <div className="mt-2 rounded-xl bg-brand-50 px-3 py-2 text-sm text-brand-700">{delivery.notes}</div>}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <a className="inline-flex items-center justify-center gap-2 rounded-xl bg-ink px-3 py-2.5 text-sm font-semibold text-white"
              target="_blank" href={`https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}`}>
              <Navigation size={16} /> Navegar
            </a>
            <a className="inline-flex items-center justify-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-sm font-semibold" href={`tel:${dest.phone ?? ''}`}>
              <Phone size={16} /> Ligar
            </a>
          </div>
        </div>

        {delivery.status === 'at_dropoff' && (
          <div className="card p-4">
            <Field label="Código de segurança do cliente">
              <input className="input text-center font-display text-3xl font-bold tracking-[0.5em]" inputMode="numeric" maxLength={4} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="••••" />
            </Field>
            <p className="mt-2 text-xs text-neutral-400">O cliente vê este código no link de rastreamento.</p>
          </div>
        )}

        <ErrorText>{err}</ErrorText>
        <Button size="lg" className="w-full" variant={delivery.status === 'at_dropoff' ? 'success' : 'primary'}
          disabled={busy || (delivery.status === 'at_dropoff' && code.length !== 4)}
          onClick={async () => {
            setErr('')
            setBusy(true)
            try { await advanceDelivery(driver.id, delivery.id, code) } catch (e) { setErr((e as Error).message) }
            setBusy(false)
          }}>
          {NEXT_ACTION[delivery.status]}
        </Button>
        <div className="flex items-center justify-between px-1 text-sm">
          <span className="text-neutral-500">Você recebe <b className="text-emerald-600">{brl(delivery.driverPayout)}</b></span>
          <button className="flex items-center gap-1 font-semibold text-red-600" onClick={() => setOcc(true)}><TriangleAlert size={15} /> Ocorrência</button>
        </div>
      </div>
      {occ && <OccurrenceModal driver={driver} delivery={delivery} onClose={() => setOcc(false)} />}
    </div>
  )
}

const OCC_KINDS: [Occurrence['kind'], string][] = [
  ['cliente_ausente', 'Cliente ausente'], ['endereco_errado', 'Endereço errado'], ['atraso_coleta', 'Pedido atrasado na loja'],
  ['pedido_danificado', 'Pedido danificado'], ['acidente', 'Acidente / problema no veículo'], ['outro', 'Outro'],
]
function OccurrenceModal({ driver, delivery, onClose }: { driver: Driver; delivery: Delivery; onClose: () => void }) {
  const [kind, setKind] = useState<Occurrence['kind']>('cliente_ausente')
  const [desc, setDesc] = useState('')
  const [ok, setOk] = useState(false)
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3" onClick={onClose}>
      <div className="slide-up w-full max-w-md space-y-3 rounded-3xl bg-white p-5" onClick={(e) => e.stopPropagation()}>
        {ok ? (
          <Empty icon={<CircleCheck />} title="Ocorrência registrada" text="O suporte da Escala Log já foi notificado e vai acompanhar." />
        ) : (
          <>
            <h3 className="text-lg font-bold">Registrar ocorrência</h3>
            <div className="grid grid-cols-2 gap-2">
              {OCC_KINDS.map(([k, l]) => (
                <button key={k} onClick={() => setKind(k)} className={`rounded-xl border px-3 py-2 text-left text-sm font-semibold ${kind === k ? 'border-red-400 bg-red-50 text-red-700' : 'border-neutral-200'}`}>{l}</button>
              ))}
            </div>
            <textarea className="input" rows={3} placeholder="Descreva o que aconteceu" value={desc} onChange={(e) => setDesc(e.target.value)} />
            <Button variant="danger" className="w-full" onClick={async () => { try { await reportOccurrence({ deliveryId: delivery.id, driverId: driver.id, kind, description: desc }); setOk(true) } catch (x) { alert((x as Error).message) } }}>Enviar ao suporte</Button>
          </>
        )}
        <Button variant="ghost" className="w-full" onClick={onClose}>Fechar</Button>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ carteira
function WalletPage({ driver }: { driver: Driver }) {
  const { available, pending } = useDb((db) => balances(db, driver.id))
  const txs = useDb((db) => db.wallet.filter((t) => t.driverId === driver.id).sort((a, b) => b.createdAt - a.createdAt))
  const minPayout = useDb((db) => db.settings.minPayout)
  const payouts = useDb((db) => db.payouts.filter((p) => p.driverId === driver.id))
  const credits = txs.filter((t) => t.type === 'delivery_credit')
  const sum = (from: number) => credits.filter((t) => t.createdAt >= from).reduce((s, t) => s + t.amount, 0)
  const [amount, setAmount] = useState('')
  const [err, setErr] = useState('')
  const [ok, setOk] = useState('')

  return (
    <div className="space-y-4 p-4">
      <h1 className="pt-2 text-2xl font-extrabold">Carteira</h1>
      <div className="rounded-3xl bg-ink p-5 text-white">
        <div className="text-xs font-semibold uppercase tracking-wide text-white/60">Saldo disponível</div>
        <div className="font-display text-4xl font-extrabold">{brl(available)}</div>
        <div className="mt-1 text-sm text-white/60">Pendente: <b className="text-brand-200">{brl(pending)}</b> <span className="text-xs">(liberado em até 24h)</span></div>
        <form className="mt-4 flex gap-2" onSubmit={async (e) => {
          e.preventDefault()
          setErr(''); setOk('')
          try { await requestPayout(driver.id, parseFloat(amount.replace(',', '.'))); setOk('Repasse solicitado! Você receberá na sua chave Pix.'); setAmount('') } catch (x) { setErr((x as Error).message) }
        }}>
          <input className="input !border-white/10 !bg-white/10 !text-white placeholder:text-white/40" placeholder={`Mín. ${brl(minPayout)}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <Button className="shrink-0"><Banknote size={16} /> Sacar via Pix</Button>
        </form>
        <button className="mt-2 text-xs font-semibold text-brand-200" onClick={() => setAmount(available.toFixed(2).replace('.', ','))}>Usar saldo total</button>
        {err && <div className="mt-2 text-sm text-red-300">{err}</div>}
        {ok && <div className="mt-2 text-sm text-emerald-300">{ok}</div>}
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        <Stat label="Hoje" value={<span className="text-lg">{brl(sum(startOfDay()))}</span>} />
        <Stat label="Semana" value={<span className="text-lg">{brl(sum(startOfWeek()))}</span>} />
        <Stat label="Mês" value={<span className="text-lg">{brl(sum(startOfMonth()))}</span>} />
      </div>

      {payouts.some((p) => p.status === 'requested') && (
        <div className="card p-4 text-sm"><b>Repasses em processamento:</b> {payouts.filter((p) => p.status === 'requested').map((p) => brl(p.amount)).join(', ')}</div>
      )}

      <div className="card divide-y divide-neutral-100">
        <div className="px-4 py-3 font-bold">Histórico</div>
        {txs.slice(0, 40).map((t) => (
          <div key={t.id} className="flex items-center justify-between px-4 py-3">
            <div>
              <div className="text-sm font-semibold">{t.description}</div>
              <div className="text-xs text-neutral-400">
                {dateTime(t.createdAt)}
                {t.type === 'delivery_credit' && t.availableAt > Date.now() && <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-700">pendente</span>}
              </div>
            </div>
            <div className={`font-display font-bold ${t.amount < 0 ? 'text-red-600' : 'text-emerald-600'}`}>{t.amount < 0 ? '−' : '+'}{brl(Math.abs(t.amount))}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ perfil
function Profile({ driver }: { driver: Driver }) {
  const history = useDb((db) => db.deliveries.filter((d) => d.driverId === driver.id).slice(0, 10))
  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between pt-2"><Logo size="sm" /></div>
      <div className="card flex items-center gap-4 p-5">
        <div className="h-16 w-16 overflow-hidden rounded-full bg-brand-100">{driver.photo && <img src={driver.photo} className="h-full w-full object-cover" />}</div>
        <div>
          <div className="font-display text-lg font-bold">{driver.fullName}</div>
          <div className="text-sm text-neutral-500">{VEHICLE_LABEL[driver.vehicle]}{driver.plate ? ` · ${driver.plate}` : ''} · {driver.city}/{driver.state}</div>
          <div className="mt-1 flex items-center gap-1 text-sm font-semibold"><Star size={14} className="fill-brand-500 text-brand-500" /> {driver.ratingAvg.toFixed(2)} <span className="font-normal text-neutral-400">({driver.ratingCount} avaliações)</span></div>
        </div>
      </div>
      <div className="card divide-y divide-neutral-100 text-sm">
        {[['CPF', driver.cpf], ['Telefone', driver.phone], ['E-mail', driver.email], ['Endereço', driver.address], ['Pix', `${driver.pixKeyType}: ${driver.pixKey}`]].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 px-4 py-3"><span className="text-neutral-500">{k}</span><span className="text-right font-medium">{v}</span></div>
        ))}
      </div>
      <div className="card p-4">
        <div className="mb-2 font-bold">Documentos</div>
        {driver.documents.map((d) => <div key={d.type} className="flex items-center gap-2 py-1 text-sm"><FileText size={15} className="text-neutral-400" /> {d.name}</div>)}
      </div>
      {history.length > 0 && (
        <div className="card divide-y divide-neutral-100">
          <div className="px-4 py-3 font-bold">Últimas corridas</div>
          {history.map((d) => (
            <div key={d.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
              <div><div className="font-medium">#{d.code} · {d.customerName}</div><div className="text-xs text-neutral-400">{dateTime(d.createdAt)}</div></div>
              <StatusBadge status={d.status} />
            </div>
          ))}
        </div>
      )}
      <div className="card space-y-2 p-4">
        <div className="flex items-center gap-2 font-bold"><MapPin size={16} className="text-brand-500" /> Localização</div>
        {hasConsent(driver) ? (
          <>
            <p className="text-sm text-neutral-600">Compartilhamento <b>ativado</b> — sua posição é enviada apenas enquanto você estiver online.</p>
            <Button
              variant="outline"
              className="w-full !text-red-600"
              onClick={async () => {
                try {
                  if (driver.isOnline) await setDriverOnline(driver.id, false)
                  await setLocationConsent(driver.id, false)
                } catch (e) {
                  alert((e as Error).message)
                }
              }}
            >
              Revogar consentimento
            </Button>
          </>
        ) : (
          <>
            <p className="text-sm text-neutral-600">Compartilhamento <b>desativado</b>. Sem ele você não fica online nem recebe corridas.</p>
            <LocationConsentCard driver={driver} />
          </>
        )}
      </div>
      <Button variant="outline" className="w-full" onClick={() => act(logout('driver'))}><LogOut size={16} /> Sair</Button>
    </div>
  )
}
