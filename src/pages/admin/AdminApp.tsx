import { useState } from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
import {
  LayoutDashboard, Package, Bike, Building2, Banknote, TriangleAlert, Users, Settings as SettingsIcon, LogOut, Check, X, Ban,
  TrendingUp, Activity, Star, FileText, MapPin, Menu,
} from 'lucide-react'
import { Logo, Button, Field, ErrorText, DemoHint, StatusBadge, Stat, Empty, act, Loading } from '../../components/ui'
import MapView, { type Pin } from '../../components/MapView'
import {
  useDb, useSession, loginAdmin, logout, setDriverStatus, setBusinessStatus, processPayout, resolveOccurrence, updateSettings,
  toggleCity, addCity, resetDemo, balances,
} from '../../lib/store'
import { brl, km, dateTime, startOfDay, startOfMonth, ACTIVE, VEHICLE_LABEL, STATUS_LABEL } from '../../lib/utils'
import type { DeliveryStatus, Driver } from '../../lib/types'
import { isDemo } from '../../lib/supabase'

const NAV = [
  { to: '/admin', icon: LayoutDashboard, label: 'Visão geral', end: true },
  { to: '/admin/entregas', icon: Package, label: 'Entregas' },
  { to: '/admin/entregadores', icon: Bike, label: 'Entregadores', badge: 'drivers' },
  { to: '/admin/estabelecimentos', icon: Building2, label: 'Estabelecimentos', badge: 'biz' },
  { to: '/admin/repasses', icon: Banknote, label: 'Repasses', badge: 'payouts' },
  { to: '/admin/ocorrencias', icon: TriangleAlert, label: 'Ocorrências', badge: 'occ' },
  { to: '/admin/leads', icon: Users, label: 'Interessados' },
  { to: '/admin/configuracoes', icon: SettingsIcon, label: 'Configurações' },
] as const

export default function AdminApp() {
  const { admin, loading } = useSession()
  const [menu, setMenu] = useState(false)
  const badges = useDb((d) => ({
    drivers: d.drivers.filter((x) => x.status === 'pending').length,
    biz: d.businesses.filter((x) => x.status === 'pending').length,
    payouts: d.payouts.filter((x) => x.status === 'requested').length,
    occ: d.occurrences.filter((x) => !x.resolved).length,
  }))
  if (loading) return <Loading />
  if (!admin) return <AdminLogin />

  return (
    <div className="flex h-full bg-paper">
      <aside className={`fixed inset-y-0 left-0 z-40 w-64 flex-col bg-ink p-4 text-white md:static md:flex ${menu ? 'flex' : 'hidden'}`}>
        <div className="mb-8 px-2 pt-2"><Logo dark /><div className="mt-1 text-xs font-semibold uppercase tracking-widest text-white/40">Admin</div></div>
        <nav className="flex-1 space-y-1">
          {NAV.map((n) => {
            const count = 'badge' in n ? badges[n.badge] : 0
            return (
              <NavLink key={n.to} to={n.to} end={'end' in n} onClick={() => setMenu(false)}
                className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${isActive ? 'bg-brand-500 text-white' : 'text-white/60 hover:bg-white/5 hover:text-white'}`}>
                <n.icon size={18} /> <span className="flex-1">{n.label}</span>
                {count > 0 && <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-ink">{count}</span>}
              </NavLink>
            )
          })}
        </nav>
        <button onClick={() => act(logout('admin'))} className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-white/60 hover:text-white"><LogOut size={18} /> Sair</button>
      </aside>
      {menu && <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setMenu(false)} />}
      <main className="flex-1 overflow-y-auto">
        <div className="flex items-center gap-3 border-b border-neutral-200 bg-white px-4 py-3 md:hidden">
          <button onClick={() => setMenu(true)}><Menu /></button><Logo size="sm" />
        </div>
        <div className="mx-auto max-w-7xl p-5 md:p-8">
          <Routes>
            <Route path="entregas" element={<DeliveriesPage />} />
            <Route path="entregadores" element={<DriversPage />} />
            <Route path="estabelecimentos" element={<BusinessesPage />} />
            <Route path="repasses" element={<PayoutsPage />} />
            <Route path="ocorrencias" element={<OccurrencesPage />} />
            <Route path="leads" element={<LeadsPage />} />
            <Route path="configuracoes" element={<SettingsPage />} />
            <Route path="*" element={<Overview />} />
          </Routes>
        </div>
      </main>
    </div>
  )
}

function AdminLogin() {
  const [email, setEmail] = useState(isDemo ? 'admin@escalalog.com' : '')
  const [password, setPassword] = useState(isDemo ? 'admin123' : '')
  const [err, setErr] = useState('')
  return (
    <div className="grid min-h-full place-items-center bg-ink p-5">
      <form className="card w-full max-w-sm space-y-4 p-7" onSubmit={async (e) => { e.preventDefault(); setErr(''); try { await loginAdmin(email, password) } catch (x) { setErr((x as Error).message) } }}>
        <Logo />
        <h1 className="text-xl font-bold">Painel administrativo</h1>
        <Field label="E-mail"><input className="input" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Senha"><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <ErrorText>{err}</ErrorText>
        <Button className="w-full" size="lg">Entrar</Button>
        {isDemo && <DemoHint>Demo: <b>admin@escalalog.com</b> / <b>admin123</b></DemoHint>}
      </form>
    </div>
  )
}

function PageTitle({ title, sub }: { title: string; sub?: string }) {
  return <div className="mb-6"><h1 className="text-2xl font-extrabold md:text-3xl">{title}</h1>{sub && <p className="text-neutral-500">{sub}</p>}</div>
}

// ------------------------------------------------------------------ visão geral
function Overview() {
  const db = useDb((d) => d)
  const doneToday = db.deliveries.filter((d) => d.status === 'delivered' && (d.deliveredAt ?? 0) >= startOfDay())
  const doneMonth = db.deliveries.filter((d) => d.status === 'delivered' && (d.deliveredAt ?? 0) >= startOfMonth())
  const active = db.deliveries.filter((d) => ACTIVE.includes(d.status) || d.status === 'searching')
  const online = db.drivers.filter((d) => d.isOnline)
  const pins: Pin[] = [
    ...db.businesses.filter((b) => b.status === 'approved').map((b) => ({ lat: b.lat, lng: b.lng, kind: 'business' as const, label: b.name })),
    ...online.filter((d) => d.lat).map((d) => ({ lat: d.lat!, lng: d.lng!, kind: 'driver' as const, label: d.fullName })),
    ...active.map((d) => ({ lat: d.dropoffLat, lng: d.dropoffLng, kind: 'customer' as const, label: `#${d.code} · ${STATUS_LABEL[d.status]}` })),
  ]
  return (
    <>
      <PageTitle title="Visão geral" sub="Operação em tempo real" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Entregas hoje" icon={<Package size={14} />} value={doneToday.length} />
        <Stat label="Em andamento" icon={<Activity size={14} />} value={active.length} />
        <Stat label="Entregadores online" icon={<Bike size={14} />} value={online.length} />
        <Stat label="Receita hoje" tone="brand" icon={<TrendingUp size={14} />} value={brl(doneToday.reduce((s, d) => s + d.platformFee, 0))} />
        <Stat label="Receita no mês" tone="dark" icon={<TrendingUp size={14} />} value={brl(doneMonth.reduce((s, d) => s + d.platformFee, 0))} />
      </div>
      <div className="mt-5 grid gap-5 lg:grid-cols-[2fr_1fr]">
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4">
            <div className="font-bold">Mapa ao vivo</div>
            <div className="flex gap-3 text-xs font-semibold text-neutral-500">
              <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-full bg-ink" />Lojas</span>
              <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-full bg-emerald-600" />Entregadores</span>
              <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-full bg-brand-500" />Destinos</span>
            </div>
          </div>
          <MapView className="h-[420px]" pins={pins} />
        </div>
        <div className="card">
          <div className="px-5 py-4 font-bold">Entregas em andamento</div>
          {active.length === 0 ? <Empty icon={<Package />} title="Nenhuma entrega ativa" /> : (
            <div className="divide-y divide-neutral-100">
              {active.map((d) => (
                <div key={d.id} className="px-5 py-3">
                  <div className="flex items-center justify-between"><span className="font-semibold">#{d.code}</span><StatusBadge status={d.status} /></div>
                  <div className="text-sm text-neutral-500">{db.businesses.find((b) => b.id === d.businessId)?.name} → {d.customerName}</div>
                  <div className="text-xs text-neutral-400">{db.drivers.find((x) => x.id === d.driverId)?.fullName ?? 'Sem entregador'}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  )
}

// ------------------------------------------------------------------ entregas
function DeliveriesPage() {
  const db = useDb((d) => d)
  const [filter, setFilter] = useState<'all' | DeliveryStatus | 'active'>('all')
  const list = db.deliveries.filter((d) => filter === 'all' || (filter === 'active' ? ACTIVE.includes(d.status) : d.status === filter))
  return (
    <>
      <PageTitle title="Entregas" sub={`${db.deliveries.length} entregas registradas`} />
      <div className="mb-4 flex flex-wrap gap-2">
        {([['all', 'Todas'], ['searching', 'Procurando'], ['active', 'Em andamento'], ['delivered', 'Concluídas'], ['canceled', 'Canceladas']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setFilter(k)} className={`rounded-full px-3.5 py-1.5 text-sm font-semibold ${filter === k ? 'bg-ink text-white' : 'bg-white text-neutral-600'}`}>{l}</button>
        ))}
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-neutral-500">
            <tr className="border-b border-neutral-100">{['Pedido', 'Data', 'Estabelecimento', 'Cliente', 'Entregador', 'Distância', 'Valor', 'Comissão', 'Repasse', 'Status'].map((h) => <th key={h} className="whitespace-nowrap px-4 py-3">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {list.slice(0, 100).map((d) => (
              <tr key={d.id} className="hover:bg-paper">
                <td className="px-4 py-3 font-semibold"><a href={`/rastreio/${d.trackingToken}`} target="_blank" className="hover:text-brand-600">#{d.code}</a></td>
                <td className="whitespace-nowrap px-4 py-3 text-neutral-500">{dateTime(d.createdAt)}</td>
                <td className="px-4 py-3">{db.businesses.find((b) => b.id === d.businessId)?.name}</td>
                <td className="px-4 py-3">{d.customerName}</td>
                <td className="px-4 py-3">{db.drivers.find((x) => x.id === d.driverId)?.fullName ?? '—'}</td>
                <td className="px-4 py-3">{km(d.distanceKm)}</td>
                <td className="px-4 py-3 font-semibold">{brl(d.priceTotal)}</td>
                <td className="px-4 py-3 text-brand-600">{brl(d.platformFee)}</td>
                <td className="px-4 py-3">{brl(d.driverPayout)}</td>
                <td className="px-4 py-3"><StatusBadge status={d.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.length === 0 && <Empty icon={<Package />} title="Nada por aqui" />}
      </div>
    </>
  )
}

// ------------------------------------------------------------------ entregadores
function DriversPage() {
  const drivers = useDb((d) => d.drivers)
  const db = useDb((d) => d)
  const [sel, setSel] = useState<Driver | null>(null)
  const [tab, setTab] = useState<'pending' | 'approved' | 'other'>('pending')
  const list = drivers.filter((d) => (tab === 'other' ? ['rejected', 'blocked'].includes(d.status) : d.status === tab))
  const current = sel ? drivers.find((d) => d.id === sel.id)! : null
  return (
    <>
      <PageTitle title="Entregadores" sub="Aprovação de cadastros e gestão da base" />
      <div className="mb-4 flex gap-2">
        {([['pending', 'Aguardando aprovação'], ['approved', 'Aprovados'], ['other', 'Recusados / bloqueados']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`rounded-full px-3.5 py-1.5 text-sm font-semibold ${tab === k ? 'bg-ink text-white' : 'bg-white text-neutral-600'}`}>
            {l} ({drivers.filter((d) => (k === 'other' ? ['rejected', 'blocked'].includes(d.status) : d.status === k)).length})
          </button>
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-[1fr_420px]">
        <div className="card divide-y divide-neutral-100">
          {list.length === 0 && <Empty icon={<Bike />} title="Nenhum entregador nesta lista" />}
          {list.map((d) => (
            <button key={d.id} onClick={() => setSel(d)} className={`flex w-full items-center gap-3 px-5 py-3.5 text-left hover:bg-paper ${current?.id === d.id ? 'bg-brand-50' : ''}`}>
              <div className="h-10 w-10 overflow-hidden rounded-full bg-brand-100">{d.photo && <img src={d.photo} className="h-full w-full object-cover" />}</div>
              <div className="flex-1">
                <div className="font-semibold">{d.fullName}</div>
                <div className="text-xs text-neutral-500">{VEHICLE_LABEL[d.vehicle]} · {d.city}/{d.state} · cadastro {dateTime(d.createdAt)}</div>
              </div>
              {d.status === 'approved' && (
                <div className="text-right text-xs">
                  <div className={`font-bold ${d.isOnline ? 'text-emerald-600' : 'text-neutral-400'}`}>{d.isOnline ? '● Online' : 'Offline'}</div>
                  <div className="flex items-center gap-0.5 font-semibold"><Star size={11} className="fill-brand-500 text-brand-500" />{d.ratingAvg.toFixed(1)}</div>
                </div>
              )}
            </button>
          ))}
        </div>
        {current ? (
          <div className="card h-fit space-y-4 p-5">
            <div className="flex items-center gap-3">
              <div className="h-14 w-14 overflow-hidden rounded-full bg-brand-100">{current.photo && <img src={current.photo} className="h-full w-full object-cover" />}</div>
              <div><div className="font-display text-lg font-bold">{current.fullName}</div><div className="text-sm text-neutral-500">{current.email}</div></div>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              {[['CPF', current.cpf], ['Nascimento', new Date(current.birthDate).toLocaleDateString('pt-BR')], ['Telefone', current.phone], ['Veículo', `${VEHICLE_LABEL[current.vehicle]} ${current.plate ?? ''}`], ['Endereço', current.address], ['Pix', current.pixKey],
                ['Entregas', db.deliveries.filter((x) => x.driverId === current.id && x.status === 'delivered').length], ['Saldo', brl(balances(db, current.id).available)]].map(([k, v]) => (
                <div key={k as string}><dt className="text-xs text-neutral-500">{k}</dt><dd className="font-medium">{v}</dd></div>
              ))}
            </dl>
            <div>
              <div className="label">Documentos</div>
              <div className="space-y-1.5">
                {current.documents.map((doc) => (
                  <a key={doc.type} href={doc.dataUrl} target="_blank" className="flex items-center gap-2 rounded-lg bg-paper px-3 py-2 text-sm">
                    <FileText size={15} /> <span className="flex-1">{doc.type.replace('_', ' ').toUpperCase()}</span><span className="text-xs text-neutral-400">{doc.name}</span>
                  </a>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {current.status !== 'approved' && <Button variant="success" onClick={() => act(setDriverStatus(current.id, 'approved'))}><Check size={16} /> Aprovar</Button>}
              {current.status === 'pending' && <Button variant="outline" onClick={() => act(setDriverStatus(current.id, 'rejected', prompt('Motivo da recusa (o entregador verá):') || 'Documentação incompleta'))}><X size={16} /> Recusar</Button>}
              {current.status === 'approved' && <Button variant="danger" onClick={() => act(setDriverStatus(current.id, 'blocked', 'Conta bloqueada pela administração'))}><Ban size={16} /> Bloquear</Button>}
            </div>
          </div>
        ) : (
          <div className="card h-fit"><Empty icon={<Bike />} title="Selecione um entregador" text="Veja os dados, documentos e aprove o cadastro." /></div>
        )}
      </div>
    </>
  )
}

// ------------------------------------------------------------------ estabelecimentos
function BusinessesPage() {
  const db = useDb((d) => d)
  return (
    <>
      <PageTitle title="Estabelecimentos" />
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-neutral-500">
            <tr className="border-b border-neutral-100">{['Nome', 'Categoria', 'Responsável', 'Endereço', 'Entregas', 'Faturado', 'Status', ''].map((h) => <th key={h} className="px-4 py-3">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {db.businesses.map((b) => {
              const del = db.deliveries.filter((d) => d.businessId === b.id && d.status === 'delivered')
              return (
                <tr key={b.id}>
                  <td className="px-4 py-3 font-semibold">{b.name}</td>
                  <td className="px-4 py-3">{b.category}</td>
                  <td className="px-4 py-3">{b.ownerName}<div className="text-xs text-neutral-400">{b.phone}</div></td>
                  <td className="max-w-56 px-4 py-3 text-neutral-500"><span className="flex gap-1"><MapPin size={13} className="mt-0.5 shrink-0" />{b.address}</span></td>
                  <td className="px-4 py-3">{del.length}</td>
                  <td className="px-4 py-3">{brl(del.reduce((s, d) => s + d.priceTotal, 0))}</td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${b.status === 'approved' ? 'bg-emerald-100 text-emerald-700' : b.status === 'pending' ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-700'}`}>{{ approved: 'Aprovado', pending: 'Em análise', rejected: 'Recusado', blocked: 'Bloqueado' }[b.status]}</span></td>
                  <td className="whitespace-nowrap px-4 py-3">
                    {b.status !== 'approved' && <Button size="sm" variant="success" onClick={() => act(setBusinessStatus(b.id, 'approved'))}>Aprovar</Button>}
                    {b.status === 'approved' && <Button size="sm" variant="outline" onClick={() => act(setBusinessStatus(b.id, 'blocked'))}>Bloquear</Button>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}

// ------------------------------------------------------------------ repasses
function PayoutsPage() {
  const db = useDb((d) => d)
  return (
    <>
      <PageTitle title="Repasses via Pix" sub="Solicitações de saque dos entregadores" />
      <div className="card divide-y divide-neutral-100">
        {db.payouts.length === 0 && <Empty icon={<Banknote />} title="Nenhum repasse solicitado" />}
        {db.payouts.map((p) => {
          const d = db.drivers.find((x) => x.id === p.driverId)
          return (
            <div key={p.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
              <div className="flex-1">
                <div className="font-semibold">{d?.fullName}</div>
                <div className="text-xs text-neutral-500">Chave Pix ({d?.pixKeyType}): {p.pixKey} · {dateTime(p.createdAt)}</div>
              </div>
              <div className="font-display text-xl font-bold">{brl(p.amount)}</div>
              {p.status === 'requested' ? (
                <div className="flex gap-2">
                  <Button size="sm" variant="success" onClick={() => act(processPayout(p.id, 'paid'))}><Check size={15} /> Marcar como pago</Button>
                  <Button size="sm" variant="outline" onClick={() => act(processPayout(p.id, 'rejected'))}>Recusar</Button>
                </div>
              ) : (
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${p.status === 'paid' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>{p.status === 'paid' ? 'Pago' : 'Recusado'}</span>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}

// ------------------------------------------------------------------ ocorrências
const OCC_LABEL: Record<string, string> = { cliente_ausente: 'Cliente ausente', endereco_errado: 'Endereço errado', pedido_danificado: 'Pedido danificado', acidente: 'Acidente', atraso_coleta: 'Atraso na coleta', outro: 'Outro' }
function OccurrencesPage() {
  const db = useDb((d) => d)
  return (
    <>
      <PageTitle title="Ocorrências" />
      <div className="card divide-y divide-neutral-100">
        {db.occurrences.length === 0 && <Empty icon={<TriangleAlert />} title="Nenhuma ocorrência registrada" />}
        {db.occurrences.map((o) => {
          const del = db.deliveries.find((d) => d.id === o.deliveryId)
          return (
            <div key={o.id} className="flex items-start gap-4 px-5 py-4">
              <div className={`grid h-10 w-10 place-items-center rounded-xl ${o.resolved ? 'bg-neutral-100 text-neutral-400' : 'bg-red-100 text-red-600'}`}><TriangleAlert size={18} /></div>
              <div className="flex-1">
                <div className="font-semibold">{OCC_LABEL[o.kind]} · Pedido #{del?.code}</div>
                <div className="text-sm text-neutral-600">{o.description || 'Sem descrição'}</div>
                <div className="text-xs text-neutral-400">{db.drivers.find((d) => d.id === o.driverId)?.fullName} · {dateTime(o.createdAt)}</div>
              </div>
              {o.resolved ? <span className="text-xs font-semibold text-emerald-600">Resolvida</span> : <Button size="sm" variant="outline" onClick={() => act(resolveOccurrence(o.id))}>Marcar resolvida</Button>}
            </div>
          )
        })}
      </div>
    </>
  )
}

function LeadsPage() {
  const leads = useDb((d) => d.leads)
  return (
    <>
      <PageTitle title="Interessados" sub="Cadastros feitos pela landing page" />
      <div className="card divide-y divide-neutral-100">
        {leads.length === 0 && <Empty icon={<Users />} title="Nenhum interessado ainda" />}
        {leads.map((l) => (
          <div key={l.id} className="flex flex-wrap items-center gap-4 px-5 py-3 text-sm">
            <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-bold text-brand-700">{{ business: 'Estabelecimento', driver: 'Entregador', contato: 'Contato' }[l.kind]}</span>
            <span className="font-semibold">{l.name}</span>
            <span className="text-neutral-500">{l.phone} · {l.email} · {l.city}</span>
            <span className="flex-1 text-neutral-400">{l.message}</span>
            <span className="text-xs text-neutral-400">{dateTime(l.createdAt)}</span>
          </div>
        ))}
      </div>
    </>
  )
}

// ------------------------------------------------------------------ configurações
function SettingsPage() {
  const s = useDb((d) => d.settings)
  const cities = useDb((d) => d.cities)
  const [f, setF] = useState(s)
  const [saved, setSaved] = useState(false)
  const [city, setCity] = useState({ name: '', state: '' })
  const num = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: parseFloat(e.target.value) || 0 })
  const example = f.baseFee + f.perKmFee * 4
  return (
    <>
      <PageTitle title="Configurações" sub="Regras de preço, comissão e operação" />
      <div className="grid gap-5 lg:grid-cols-2">
        <form className="card space-y-4 p-6" onSubmit={async (e) => { e.preventDefault(); try { await updateSettings(f); setSaved(true); setTimeout(() => setSaved(false), 2000) } catch (x) { alert((x as Error).message) } }}>
          <h2 className="font-bold">Preço e comissão</h2>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Comissão Escala Log (%)"><input type="number" step="0.5" className="input" value={f.commissionPct} onChange={num('commissionPct')} /></Field>
            <Field label="Taxa base (R$)"><input type="number" step="0.5" className="input" value={f.baseFee} onChange={num('baseFee')} /></Field>
            <Field label="Valor por km (R$)"><input type="number" step="0.1" className="input" value={f.perKmFee} onChange={num('perKmFee')} /></Field>
            <Field label="Prazo da oferta (s)"><input type="number" className="input" value={f.offerTimeoutSeconds} onChange={num('offerTimeoutSeconds')} /></Field>
            <Field label="Compensação do ganho (h)"><input type="number" step="0.01" className="input" value={f.pendingHoldHours} onChange={num('pendingHoldHours')} /></Field>
            <Field label="Repasse mínimo (R$)"><input type="number" className="input" value={f.minPayout} onChange={num('minPayout')} /></Field>
          </div>
          <div className="rounded-xl bg-paper p-3 text-sm">
            Exemplo, entrega de 4 km: estabelecimento paga <b>{brl(example)}</b> · entregador recebe <b>{brl(example * (1 - f.commissionPct / 100))}</b> · Escala Log fica com <b className="text-brand-600">{brl(example * f.commissionPct / 100)}</b>
          </div>
          <Button>{saved ? <><Check size={16} /> Salvo</> : 'Salvar configurações'}</Button>
        </form>
        <div className="space-y-5">
          <div className="card space-y-3 p-6">
            <h2 className="font-bold">Cidades atendidas</h2>
            {cities.map((c) => (
              <label key={c.name} className="flex items-center justify-between rounded-xl bg-paper px-3 py-2 text-sm">
                <span className="font-medium">{c.name} – {c.state}</span>
                <input type="checkbox" checked={c.active} onChange={() => act(toggleCity(c.name))} className="h-4 w-4 accent-brand-500" />
              </label>
            ))}
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (city.name && city.state) { act(addCity(city.name, city.state)); setCity({ name: '', state: '' }) } }}>
              <input className="input" placeholder="Nova cidade" value={city.name} onChange={(e) => setCity({ ...city, name: e.target.value })} />
              <input className="input !w-20" placeholder="UF" maxLength={2} value={city.state} onChange={(e) => setCity({ ...city, state: e.target.value })} />
              <Button variant="dark">Adicionar</Button>
            </form>
          </div>
          {isDemo && <div className="card space-y-2 p-6">
            <h2 className="font-bold">Modo demonstração</h2>
            <p className="text-sm text-neutral-500">Os dados estão salvos neste navegador. Restaurar apaga tudo e volta aos dados de exemplo.</p>
            <Button variant="outline" className="!text-red-600" onClick={() => confirm('Restaurar dados de demonstração?') && resetDemo()}>Restaurar dados de exemplo</Button>
          </div>}
        </div>
      </div>
    </>
  )
}
