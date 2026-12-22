import { useEffect, useMemo, useState } from 'react'
import { NavLink, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { Plus, List, ChartBar, LogOut, MapPin, Copy, Check, Hourglass, Bike, Star, Package, Search, MessageCircle } from 'lucide-react'
import { Logo, Button, Field, ErrorText, DemoHint, StatusBadge, Stat, Empty, act, Loading } from '../../components/ui'
import MapView, { type Pin } from '../../components/MapView'
import { useDb, useSession, loginBusiness, registerBusiness, createDelivery, cancelDelivery, logout, quote, getSecurityCode } from '../../lib/store'
import { isDemo } from '../../lib/supabase'
import { brl, km, dateTime, time, geocode, routeKm, startOfDay, startOfMonth, ACTIVE, STATUS_LABEL, VEHICLE_LABEL } from '../../lib/utils'
import type { Business, Delivery } from '../../lib/types'

export default function BusinessApp() {
  const { businessId, loading } = useSession()
  const biz = useDb((d) => d.businesses.find((x) => x.id === businessId))
  if (loading) return <Loading />
  if (!biz) return <BusinessAuth />
  return (
    <div className="mx-auto flex h-full max-w-md flex-col bg-paper md:max-w-2xl">
      <header className="flex items-center justify-between bg-ink px-4 py-3 text-white">
        <Logo dark size="sm" />
        <div className="text-right">
          <div className="text-sm font-semibold">{biz.name}</div>
          <div className="text-[11px] text-white/50">Escala Log Business</div>
        </div>
      </header>
      <div className="flex-1 overflow-y-auto">
        {biz.status !== 'approved' ? (
          <div className="flex flex-col items-center p-10 text-center">
            <div className="grid h-20 w-20 place-items-center rounded-3xl bg-brand-100 text-brand-600"><Hourglass size={36} /></div>
            <h1 className="mt-6 text-2xl font-extrabold">{biz.status === 'pending' ? 'Cadastro em análise' : 'Cadastro não aprovado'}</h1>
            <p className="mt-2 text-neutral-500">Assim que aprovarmos seu estabelecimento, você poderá solicitar entregas.</p>
            {isDemo && <p className="mt-4 text-xs text-neutral-400">Demo: aprove em /admin → Estabelecimentos.</p>}
            <Button variant="outline" className="mt-8" onClick={() => act(logout('business'))}><LogOut size={16} /> Sair</Button>
          </div>
        ) : (
          <Routes>
            <Route path="entregas/:id" element={<DeliveryDetail biz={biz} />} />
            <Route path="entregas" element={<Deliveries biz={biz} />} />
            <Route path="relatorio" element={<Report biz={biz} />} />
            <Route path="*" element={<NewDelivery biz={biz} />} />
          </Routes>
        )}
      </div>
      {biz.status === 'approved' && (
        <nav className="grid grid-cols-3 border-t border-neutral-200 bg-white pb-[env(safe-area-inset-bottom)]">
          {[
            { to: '/estabelecimento', icon: Plus, label: 'Nova entrega', end: true },
            { to: '/estabelecimento/entregas', icon: List, label: 'Entregas' },
            { to: '/estabelecimento/relatorio', icon: ChartBar, label: 'Relatório' },
          ].map((t) => (
            <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-semibold ${isActive ? 'text-brand-500' : 'text-neutral-400'}`}>
              <t.icon size={22} />{t.label}
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ auth
const CATEGORIES = ['Restaurante', 'Hamburgueria', 'Pizzaria', 'Marmitaria', 'Padaria', 'Mercado', 'Açaí / Sorveteria', 'Farmácia', 'Outro']

function BusinessAuth() {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [email, setEmail] = useState(isDemo ? 'burger@demo.com' : '')
  const [password, setPassword] = useState(isDemo ? '123456' : '')
  const [f, setF] = useState({ name: '', ownerName: '', email: '', password: '', phone: '', cnpj: '', category: 'Restaurante', address: '', city: 'São Paulo', state: 'SP' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })

  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col bg-white">
      <div className="bg-brand-500 px-6 pb-10 pt-8 text-white">
        <Logo brand />
        <h1 className="mt-8 text-3xl font-extrabold">Escala Log <span className="text-ink">Business</span></h1>
        <p className="mt-1 text-white/85">Peça um entregador em segundos e acompanhe tudo pelo mapa.</p>
      </div>
      <div className="-mt-5 flex-1 rounded-t-3xl bg-white px-6 pb-10 pt-6">
        <div className="mb-6 grid grid-cols-2 rounded-xl bg-paper p-1">
          {(['login', 'signup'] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)} className={`rounded-lg py-2 text-sm font-semibold ${mode === m ? 'bg-white shadow' : 'text-neutral-500'}`}>{m === 'login' ? 'Entrar' : 'Cadastrar'}</button>
          ))}
        </div>
        {mode === 'login' ? (
          <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setErr(''); setBusy(true); try { await loginBusiness(email, password) } catch (x) { setErr((x as Error).message) } setBusy(false) }}>
            <Field label="E-mail"><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field label="Senha"><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            <ErrorText>{err}</ErrorText>
            <Button className="w-full" size="lg" disabled={busy}>Entrar</Button>
            {isDemo && <DemoHint>Demo: <b>burger@demo.com</b> (aprovado) · <b>pizza@demo.com</b> (em análise). Senha <b>123456</b>.</DemoHint>}
          </form>
        ) : (
          <form className="space-y-3" onSubmit={async (e) => {
            e.preventDefault()
            setErr(''); setBusy(true)
            const full = `${f.address}, ${f.city} - ${f.state}`
            const pos = (await geocode(full)) ?? { lat: -23.5562 + (Math.random() - 0.5) * 0.02, lng: -46.6603 + (Math.random() - 0.5) * 0.02 }
            try { await registerBusiness({ ...f, address: full, ...pos }) } catch (x) { setErr((x as Error).message) }
            setBusy(false)
          }}>
            <Field label="Nome do estabelecimento"><input required className="input" value={f.name} onChange={set('name')} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Categoria"><select className="input" value={f.category} onChange={set('category')}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
              <Field label="CNPJ (opcional)"><input className="input" value={f.cnpj} onChange={set('cnpj')} /></Field>
            </div>
            <Field label="Responsável"><input required className="input" value={f.ownerName} onChange={set('ownerName')} /></Field>
            <Field label="WhatsApp / telefone"><input required className="input" value={f.phone} onChange={set('phone')} /></Field>
            <Field label="Endereço de coleta"><input required className="input" placeholder="Rua, número, bairro" value={f.address} onChange={set('address')} /></Field>
            <div className="grid grid-cols-[1fr_80px] gap-3">
              <Field label="Cidade"><input required className="input" value={f.city} onChange={set('city')} /></Field>
              <Field label="UF"><input required maxLength={2} className="input uppercase" value={f.state} onChange={set('state')} /></Field>
            </div>
            <Field label="E-mail"><input required type="email" className="input" value={f.email} onChange={set('email')} /></Field>
            <Field label="Senha"><input required minLength={6} type="password" className="input" value={f.password} onChange={set('password')} /></Field>
            <ErrorText>{err}</ErrorText>
            <Button className="w-full" size="lg" disabled={busy}>{busy ? 'Localizando endereço…' : 'Criar conta'}</Button>
          </form>
        )}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ nova entrega
function NewDelivery({ biz }: { biz: Business }) {
  const nav = useNavigate()
  const settings = useDb((d) => d.settings)
  const online = useDb((d) => d.drivers.filter((x) => x.isOnline && x.status === 'approved'))
  const [f, setF] = useState({ customerName: '', customerPhone: '', dropoffAddress: '', notes: '', orderValue: '', paymentNote: 'Pedido já pago' })
  const [point, setPoint] = useState<{ lat: number; lng: number } | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })
  const q = point ? quote(settings, Math.round(routeKm(biz.lat, biz.lng, point.lat, point.lng) * 100) / 100) : null
  const dist = point ? routeKm(biz.lat, biz.lng, point.lat, point.lng) : 0

  async function locate() {
    setErr('')
    if (!f.dropoffAddress.trim()) return
    setBusy(true)
    const p = await geocode(`${f.dropoffAddress}, ${biz.city} - ${biz.state}`)
    setBusy(false)
    if (p && routeKm(biz.lat, biz.lng, p.lat, p.lng) < 40) setPoint(p)
    else {
      // fallback do modo demo: ponto próximo ao estabelecimento
      setPoint({ lat: biz.lat + (Math.random() - 0.5) * 0.04, lng: biz.lng + (Math.random() - 0.5) * 0.04 })
      setErr('Não encontramos o endereço exato no mapa; usamos uma posição aproximada.')
    }
  }

  const pins: Pin[] = [{ lat: biz.lat, lng: biz.lng, kind: 'business', label: biz.name }]
  if (point) pins.push({ ...point, kind: 'customer', label: f.customerName || 'Cliente' })
  online.forEach((d) => d.lat && pins.push({ lat: d.lat, lng: d.lng!, kind: 'driver' }))

  return (
    <form className="space-y-4 p-4" onSubmit={async (e) => {
      e.preventDefault()
      if (!point) return setErr('Localize o endereço do cliente primeiro')
      try {
        setBusy(true)
        const d = await createDelivery(biz.id, {
          ...f, dropoffLat: point.lat, dropoffLng: point.lng,
          orderValue: f.orderValue ? parseFloat(f.orderValue.replace(',', '.')) : undefined,
        })
        nav(`/estabelecimento/entregas/${d.id}`)
      } catch (x) { setErr((x as Error).message) }
      setBusy(false)
    }}>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-extrabold">Solicitar entrega</h1>
        <span className="flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-700"><span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />{online.length} online</span>
      </div>
      <MapView className="card h-48" pins={pins} />

      <div className="card space-y-3 p-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Nome do cliente"><input required className="input" value={f.customerName} onChange={set('customerName')} /></Field>
          <Field label="Telefone do cliente"><input className="input" value={f.customerPhone} onChange={set('customerPhone')} /></Field>
        </div>
        <Field label="Endereço de entrega">
          <div className="flex gap-2">
            <input required className="input" placeholder="Rua, número, bairro" value={f.dropoffAddress} onChange={(e) => { set('dropoffAddress')(e); setPoint(null) }} onBlur={locate} />
            <Button type="button" variant="dark" onClick={locate} disabled={busy}><Search size={16} /></Button>
          </div>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Pagamento">
            <select className="input" value={f.paymentNote} onChange={set('paymentNote')}>
              <option>Pedido já pago</option><option>Cobrar no cartão (maquininha)</option><option>Cobrar em dinheiro</option><option>Cobrar via Pix</option>
            </select>
          </Field>
          <Field label="Valor do pedido"><input className="input" inputMode="decimal" placeholder="R$ 0,00" value={f.orderValue} onChange={set('orderValue')} /></Field>
        </div>
        <Field label="Informações para a entrega"><textarea rows={2} className="input" placeholder="Ex.: apto 42, troco para R$ 100, bebida gelada" value={f.notes} onChange={set('notes')} /></Field>
      </div>

      {q && (
        <div className="card flex items-center justify-between p-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Valor da entrega</div>
            <div className="font-display text-3xl font-extrabold">{brl(q.priceTotal)}</div>
            <div className="text-xs text-neutral-500">{km(dist)} · ~{q.etaMinutes} min após a coleta</div>
          </div>
          <MapPin className="text-brand-500" size={32} />
        </div>
      )}
      <ErrorText>{err}</ErrorText>
      <Button size="lg" className="w-full" disabled={!point}>Chamar entregador</Button>
    </form>
  )
}

// ------------------------------------------------------------------ lista
function Deliveries({ biz }: { biz: Business }) {
  const nav = useNavigate()
  const list = useDb((d) => d.deliveries.filter((x) => x.businessId === biz.id))
  const [tab, setTab] = useState<'ativas' | 'todas'>('ativas')
  const shown = tab === 'ativas' ? list.filter((d) => d.status === 'searching' || ACTIVE.includes(d.status)) : list
  return (
    <div className="space-y-3 p-4">
      <h1 className="text-2xl font-extrabold">Entregas</h1>
      <div className="grid grid-cols-2 rounded-xl bg-white p-1">
        {(['ativas', 'todas'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`rounded-lg py-2 text-sm font-semibold capitalize ${tab === t ? 'bg-ink text-white' : 'text-neutral-500'}`}>{t}</button>
        ))}
      </div>
      {shown.length === 0 && <div className="card"><Empty icon={<Package />} title="Nenhuma entrega ativa" text="Solicite uma nova entrega para começar." /></div>}
      {shown.map((d) => (
        <button key={d.id} onClick={() => nav(`/estabelecimento/entregas/${d.id}`)} className="card flex w-full items-center gap-3 p-4 text-left">
          <div className="flex-1">
            <div className="flex items-center gap-2"><span className="font-semibold">{d.customerName}</span><span className="text-xs text-neutral-400">#{d.code}</span></div>
            <div className="line-clamp-1 text-sm text-neutral-500">{d.dropoffAddress}</div>
            <div className="mt-1.5"><StatusBadge status={d.status} /></div>
          </div>
          <div className="text-right">
            <div className="font-display font-bold">{brl(d.priceTotal)}</div>
            <div className="text-xs text-neutral-400">{time(d.createdAt)}</div>
          </div>
        </button>
      ))}
    </div>
  )
}

// ------------------------------------------------------------------ detalhe
function DeliveryDetail({ biz }: { biz: Business }) {
  const { id } = useParams()
  const d = useDb((db) => db.deliveries.find((x) => x.id === id && x.businessId === biz.id))
  const drv = useDb((db) => db.drivers.find((x) => x.id === d?.driverId))
  const [copied, setCopied] = useState(false)
  const [err, setErr] = useState('')
  const [code, setCode] = useState('')
  useEffect(() => {
    if (d?.id) getSecurityCode(d.id).then(setCode).catch(() => setCode(''))
  }, [d?.id])
  if (!d) return <Empty icon={<Package />} title="Entrega não encontrada" />
  const link = `${location.origin}/rastreio/${d.trackingToken}`
  const pins: Pin[] = [
    { lat: biz.lat, lng: biz.lng, kind: 'business', label: biz.name },
    { lat: d.dropoffLat, lng: d.dropoffLng, kind: 'customer', label: d.customerName },
  ]
  if (drv?.lat && ACTIVE.includes(d.status)) pins.push({ lat: drv.lat, lng: drv.lng!, kind: 'driver', label: drv.fullName })
  const waMsg = encodeURIComponent(`Olá ${d.customerName}! Acompanhe sua entrega de ${biz.name}: ${link}\nCódigo de segurança: ${code}`)

  return (
    <div className="space-y-3 p-4">
      <MapView className="card h-60" pins={pins} />
      <div className="card p-4">
        <div className="flex items-center justify-between"><StatusBadge status={d.status} /><span className="text-xs text-neutral-400">#{d.code}</span></div>
        <div className="mt-2 font-display text-xl font-bold">{d.customerName}</div>
        <div className="text-sm text-neutral-500">{d.dropoffAddress}</div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
          <div className="rounded-xl bg-paper p-2"><div className="text-xs text-neutral-500">Valor</div><b>{brl(d.priceTotal)}</b></div>
          <div className="rounded-xl bg-paper p-2"><div className="text-xs text-neutral-500">Distância</div><b>{km(d.distanceKm)}</b></div>
          <div className="rounded-xl bg-paper p-2"><div className="text-xs text-neutral-500">Código</div><b className="tracking-widest">{code || '····'}</b></div>
        </div>
      </div>

      {d.status === 'searching' && (
        <div className="card flex items-center gap-3 p-4">
          <div className="relative grid h-10 w-10 place-items-center text-brand-500"><span className="pulse absolute inset-0 rounded-full" /><Bike size={20} className="relative" /></div>
          <div className="text-sm"><b>Procurando entregador…</b><br /><span className="text-neutral-500">Oferta enviada aos parceiros próximos.</span></div>
        </div>
      )}
      {drv && (
        <div className="card flex items-center gap-3 p-4">
          <div className="h-11 w-11 overflow-hidden rounded-full bg-brand-100">{drv.photo && <img src={drv.photo} className="h-full w-full object-cover" />}</div>
          <div className="flex-1"><div className="font-semibold">{drv.fullName}</div><div className="text-xs text-neutral-500">{VEHICLE_LABEL[drv.vehicle]}{drv.plate ? ` · ${drv.plate}` : ''} · {drv.phone}</div></div>
          <div className="flex items-center gap-1 text-sm font-semibold"><Star size={14} className="fill-brand-500 text-brand-500" />{drv.ratingAvg.toFixed(1)}</div>
        </div>
      )}

      <div className="card space-y-2 p-4">
        <div className="text-sm font-bold">Link de rastreamento do cliente</div>
        <div className="truncate rounded-lg bg-paper px-3 py-2 font-mono text-xs">{link}</div>
        <div className="grid grid-cols-3 gap-2">
          <Button variant="outline" size="sm" onClick={() => { navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>{copied ? <Check size={15} /> : <Copy size={15} />} Copiar</Button>
          <a className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white" target="_blank" href={`https://wa.me/${(d.customerPhone || '').replace(/\D/g, '')}?text=${waMsg}`}><MessageCircle size={15} /> WhatsApp</a>
          <a className="inline-flex items-center justify-center rounded-xl border border-neutral-200 bg-white px-3 py-1.5 text-sm font-semibold" target="_blank" href={link}>Abrir</a>
        </div>
      </div>

      <div className="card p-4">
        <div className="mb-2 text-sm font-bold">Linha do tempo</div>
        {d.events.map((e, i) => <div key={i} className="flex justify-between py-1 text-sm"><span>{STATUS_LABEL[e.status]}</span><span className="text-neutral-400">{time(e.at)}</span></div>)}
      </div>

      <ErrorText>{err}</ErrorText>
      {['searching', 'accepted', 'to_pickup', 'at_pickup'].includes(d.status) && (
        <Button variant="outline" className="w-full !text-red-600" onClick={async () => { if (confirm('Cancelar esta entrega?')) { try { await cancelDelivery(d.id, 'Cancelado pelo estabelecimento') } catch (x) { setErr((x as Error).message) } } }}>Cancelar entrega</Button>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ relatório
function Report({ biz }: { biz: Business }) {
  const list = useDb((d) => d.deliveries.filter((x) => x.businessId === biz.id))
  const done = list.filter((d) => d.status === 'delivered')
  const month = done.filter((d) => (d.deliveredAt ?? 0) >= startOfMonth())
  const today = done.filter((d) => (d.deliveredAt ?? 0) >= startOfDay())
  const avgMin = useMemo(() => {
    const ts = done.map((d) => ((d.deliveredAt ?? 0) - d.createdAt) / 60000).filter((x) => x > 0)
    return ts.length ? Math.round(ts.reduce((a, b) => a + b, 0) / ts.length) : 0
  }, [done])
  // últimos 7 dias
  const days = Array.from({ length: 7 }, (_, i) => {
    const start = startOfDay(new Date(Date.now() - (6 - i) * 864e5))
    const n = done.filter((d) => (d.deliveredAt ?? 0) >= start && (d.deliveredAt ?? 0) < start + 864e5).length
    return { label: new Date(start).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', ''), n }
  })
  const max = Math.max(1, ...days.map((d) => d.n))
  return (
    <div className="space-y-4 p-4">
      <h1 className="text-2xl font-extrabold">Relatório</h1>
      <div className="grid grid-cols-2 gap-2.5">
        <Stat label="Entregas hoje" value={today.length} />
        <Stat label="Entregas no mês" value={month.length} />
        <Stat label="Gasto no mês" tone="dark" value={brl(month.reduce((s, d) => s + d.priceTotal, 0))} />
        <Stat label="Tempo médio" value={`${avgMin} min`} />
      </div>
      <div className="card p-4">
        <div className="mb-4 text-sm font-bold">Entregas concluídas — últimos 7 dias</div>
        <div className="flex h-36 items-end gap-2">
          {days.map((d, i) => (
            <div key={i} className="flex flex-1 flex-col items-center gap-1">
              <div className="text-xs font-semibold text-neutral-500">{d.n || ''}</div>
              <div className="w-full rounded-t-lg bg-brand-500" style={{ height: `${(d.n / max) * 100}%`, minHeight: d.n ? 4 : 2, opacity: d.n ? 1 : 0.15 }} />
              <div className="text-[11px] capitalize text-neutral-400">{d.label}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="card divide-y divide-neutral-100">
        <div className="px-4 py-3 text-sm font-bold">Histórico</div>
        {done.slice(0, 15).map((d) => (
          <div key={d.id} className="flex justify-between px-4 py-2.5 text-sm"><span>#{d.code} · {d.customerName}</span><span className="text-neutral-500">{dateTime(d.deliveredAt!)} · <b className="text-ink">{brl(d.priceTotal)}</b></span></div>
        ))}
      </div>
      <Button variant="outline" className="w-full" onClick={() => act(logout('business'))}><LogOut size={16} /> Sair</Button>
    </div>
  )
}
