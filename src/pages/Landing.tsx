import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Store, Bike, MapPin, Zap, Wallet, ShieldCheck, Clock, Smartphone, ChevronDown, Phone, Mail,
  MessageCircle, Navigation, Package, CircleCheck, TrendingUp, Route, ArrowRight, Users, Banknote,
} from 'lucide-react'
import { Logo, Button, Field } from '../components/ui'
import MapView from '../components/MapView'
import { addLead, useDb } from '../lib/store'

const STEPS = [
  { icon: Smartphone, title: 'Você vende', text: 'Pelo WhatsApp, cardápio digital, site ou telefone. Seus canais, seus clientes.' },
  { icon: Package, title: 'Solicita a entrega', text: 'Informe o endereço do cliente. O preço aparece na hora, sem surpresa.' },
  { icon: Bike, title: 'Um parceiro aceita', text: 'O entregador mais próximo recebe a oferta e vai até você em minutos.' },
  { icon: Navigation, title: 'Todos acompanham', text: 'Você e seu cliente seguem a entrega no mapa, em tempo real, até a confirmação.' },
]

const BIZ = [
  { icon: Zap, title: 'Sem frota própria', text: 'Entregadores sob demanda nos horários de pico, sem custo fixo.' },
  { icon: TrendingUp, title: 'Comissão só por entrega', text: 'Você paga apenas pelas entregas concluídas. Sem mensalidade obrigatória.' },
  { icon: ShieldCheck, title: 'Código de segurança', text: 'O pedido só é dado como entregue com o código do cliente.' },
  { icon: Route, title: 'Painel completo', text: 'Histórico, custos e desempenho das entregas em um só lugar.' },
]
const DRV = [
  { icon: Wallet, title: 'Ganhos claros', text: 'Você vê quanto vai receber antes de aceitar cada corrida.' },
  { icon: Clock, title: 'Seu horário', text: 'Fique online quando quiser. Sem escala fixa.' },
  { icon: Banknote, title: 'Repasse via Pix', text: 'Solicite o saque do saldo disponível direto na carteira.' },
  { icon: Users, title: 'Cadastro gratuito', text: 'Sem taxa de adesão. Aprovação rápida da documentação.' },
]

const FAQ = [
  ['A Escala Log vende comida?', 'Não. Somos uma plataforma de tecnologia e logística. O estabelecimento continua vendendo pelos próprios canais e usa a Escala Log apenas para as entregas.'],
  ['Quanto custa para o estabelecimento?', 'O valor de cada entrega é calculado pela distância e aparece antes da solicitação. A Escala Log fica com uma comissão sobre cada entrega concluída.'],
  ['Como o entregador recebe?', 'Cada entrega concluída gera um crédito na carteira digital. Após o período de compensação, o saldo fica disponível para repasse via Pix.'],
  ['Meu cliente precisa instalar algum aplicativo?', 'Não. Ele recebe um link de rastreamento que abre no navegador, com o mapa e o código de segurança da entrega.'],
  ['Quais documentos o entregador precisa?', 'Documento com foto (CNH para motos e carros), documento do veículo quando aplicável e comprovante de endereço. Tudo enviado pelo app.'],
  ['E se acontecer algum problema na entrega?', 'O entregador registra uma ocorrência pelo app e a equipe de suporte acompanha pelo painel administrativo.'],
]

export default function Landing() {
  const nav = useNavigate()
  const cities = useDb((d) => d.cities)
  const [open, setOpen] = useState<number | null>(0)
  const [lead, setLead] = useState({ kind: 'business' as 'business' | 'driver' | 'contato', name: '', phone: '', email: '', city: '', message: '' })
  const [sent, setSent] = useState(false)

  return (
    <div className="bg-white">
      {/* NAV */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-ink/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-3.5">
          <Logo dark />
          <nav className="hidden items-center gap-7 text-sm font-medium text-white/70 md:flex">
            <a href="#como-funciona" className="hover:text-white">Como funciona</a>
            <a href="#estabelecimentos" className="hover:text-white">Estabelecimentos</a>
            <a href="#entregadores" className="hover:text-white">Entregadores</a>
            <a href="#cidades" className="hover:text-white">Cidades</a>
            <a href="#faq" className="hover:text-white">Dúvidas</a>
          </nav>
          <Button size="sm" onClick={() => nav('/entrar')}>Acessar minha conta</Button>
        </div>
      </header>

      {/* HERO */}
      <section className="relative overflow-hidden bg-ink text-white">
        <div className="pointer-events-none absolute -right-40 -top-40 h-[520px] w-[520px] rounded-full bg-brand-500/25 blur-3xl" />
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 pb-20 pt-14 md:grid-cols-2 md:pt-20">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-white/15 px-3 py-1 text-xs font-semibold text-brand-200">
              <span className="h-1.5 w-1.5 rounded-full bg-brand-500" /> Conectando negócios. Movimentando entregas.
            </span>
            <h1 className="mt-5 text-4xl font-extrabold leading-[1.05] tracking-tight md:text-6xl">
              Suas entregas.<br /><span className="text-brand-500">Nossa tecnologia.</span>
            </h1>
            <p className="mt-5 max-w-lg text-lg text-white/70">
              Conectamos estabelecimentos a entregadores parceiros para simplificar a logística do seu negócio.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button size="lg" onClick={() => nav('/estabelecimento')}><Store size={18} /> Sou estabelecimento</Button>
              <Button size="lg" variant="outline" className="!bg-white/5 !text-white !border-white/20 hover:!bg-white/10" onClick={() => nav('/entregador')}>
                <Bike size={18} /> Quero ser entregador
              </Button>
            </div>
            <button onClick={() => nav('/entrar')} className="mt-4 text-sm font-semibold text-white/60 underline-offset-4 hover:text-white hover:underline">
              Acessar minha conta →
            </button>
          </div>

          <div className="relative">
            <div className="card overflow-hidden !bg-ink-2 ring-1 ring-white/10">
              <MapView
                className="h-80"
                fit
                pins={[
                  { lat: -23.5562, lng: -46.6603, kind: 'business', label: 'Burger da Vila' },
                  { lat: -23.5521, lng: -46.6512, kind: 'driver', label: 'Entregador' },
                  { lat: -23.5468, lng: -46.6425, kind: 'customer', label: 'Cliente' },
                ]}
                route={[[-23.5562, -46.6603], [-23.5521, -46.6512], [-23.5468, -46.6425]]}
              />
              <div className="flex items-center justify-between gap-3 p-4">
                <div>
                  <div className="text-xs text-white/50">Pedido #K7Q2PA</div>
                  <div className="font-display font-semibold">A caminho do cliente</div>
                </div>
                <div className="rounded-xl bg-brand-500 px-3 py-2 text-center">
                  <div className="text-[10px] uppercase tracking-wide text-white/80">Chega em</div>
                  <div className="font-display text-lg font-bold leading-none">8 min</div>
                </div>
              </div>
            </div>
            <div className="card absolute -bottom-6 -left-4 hidden items-center gap-3 p-3 text-ink md:flex">
              <div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-100 text-emerald-700"><CircleCheck size={20} /></div>
              <div>
                <div className="text-xs text-neutral-500">Entrega concluída</div>
                <div className="text-sm font-semibold">Código 4821 confirmado</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* COMO FUNCIONA */}
      <section id="como-funciona" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-20">
        <SectionTitle kicker="Como funciona" title="Da venda à porta do cliente em 4 passos" />
        <div className="mt-12 grid gap-5 md:grid-cols-4">
          {STEPS.map((s, i) => (
            <div key={s.title} className="relative rounded-2xl border border-neutral-100 bg-paper p-6">
              <div className="absolute right-5 top-4 font-display text-5xl font-extrabold text-neutral-200">{i + 1}</div>
              <div className="grid h-12 w-12 place-items-center rounded-xl bg-brand-500 text-white"><s.icon size={22} /></div>
              <h3 className="mt-5 text-lg font-bold">{s.title}</h3>
              <p className="mt-1.5 text-sm text-neutral-600">{s.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* BENEFÍCIOS */}
      <section id="estabelecimentos" className="scroll-mt-20 bg-paper py-20">
        <div className="mx-auto grid max-w-6xl gap-12 px-5 md:grid-cols-2">
          <Benefits id="estab" kicker="Para restaurantes e comércios" title="Entregue mais, sem montar uma frota" items={BIZ}
            cta={<Button onClick={() => nav('/estabelecimento')}>Cadastrar meu estabelecimento <ArrowRight size={16} /></Button>} />
          <div id="entregadores" className="scroll-mt-24">
            <Benefits kicker="Para entregadores" title="Rode quando quiser e saiba quanto vai ganhar" items={DRV} dark
              cta={<Button variant="dark" onClick={() => nav('/entregador')}>Quero ser entregador <ArrowRight size={16} /></Button>} />
          </div>
        </div>
        <p className="mx-auto mt-10 max-w-6xl px-5 text-sm text-neutral-500">
          Atendemos restaurantes, hamburguerias, pizzarias, marmitarias, padarias, mercados e outros estabelecimentos comerciais.
        </p>
      </section>

      {/* CIDADES */}
      <section id="cidades" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-20">
        <SectionTitle kicker="Cidades atendidas" title="Onde a Escala Log já está rodando" />
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          {cities.map((c) => (
            <div key={c.name} className={`flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold ${c.active ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-neutral-200 text-neutral-400'}`}>
              <MapPin size={15} /> {c.name} – {c.state}
              {!c.active && <span className="text-xs font-medium">(em breve)</span>}
            </div>
          ))}
        </div>
      </section>

      {/* CADASTRO DE INTERESSADOS */}
      <section id="interesse" className="bg-ink py-20 text-white">
        <div className="mx-auto grid max-w-6xl gap-12 px-5 md:grid-cols-2">
          <div>
            <h2 className="text-3xl font-extrabold md:text-4xl">Sua cidade ainda não está na lista?</h2>
            <p className="mt-4 text-white/70">Deixe seu contato. Avisamos assim que a Escala Log chegar aí — ou falamos com você para abrir a operação.</p>
            <div id="contato" className="mt-10 space-y-3 text-white/80">
              <div className="flex items-center gap-3"><MessageCircle size={18} className="text-brand-500" /> WhatsApp: (11) 4000-0000</div>
              <div className="flex items-center gap-3"><Mail size={18} className="text-brand-500" /> suporte@escalalog.com.br</div>
              <div className="flex items-center gap-3"><Phone size={18} className="text-brand-500" /> Suporte todos os dias, das 10h às 23h</div>
            </div>
          </div>
          <form
            className="card space-y-3 p-6 text-ink"
            onSubmit={async (e) => {
              e.preventDefault()
              try { await addLead(lead); setSent(true) } catch (x) { alert((x as Error).message) }
            }}
          >
            {sent ? (
              <div className="py-10 text-center">
                <CircleCheck className="mx-auto text-emerald-600" size={40} />
                <h3 className="mt-3 text-xl font-bold">Recebemos seu contato!</h3>
                <p className="mt-1 text-sm text-neutral-500">Nossa equipe vai falar com você em breve.</p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2">
                  {([['business', 'Estabelecimento'], ['driver', 'Entregador'], ['contato', 'Outro']] as const).map(([k, l]) => (
                    <button type="button" key={k} onClick={() => setLead({ ...lead, kind: k })}
                      className={`rounded-xl border px-2 py-2 text-sm font-semibold ${lead.kind === k ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-neutral-200'}`}>
                      {l}
                    </button>
                  ))}
                </div>
                <Field label="Nome"><input required className="input" value={lead.name} onChange={(e) => setLead({ ...lead, name: e.target.value })} /></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Telefone"><input required className="input" value={lead.phone} onChange={(e) => setLead({ ...lead, phone: e.target.value })} /></Field>
                  <Field label="Cidade"><input required className="input" value={lead.city} onChange={(e) => setLead({ ...lead, city: e.target.value })} /></Field>
                </div>
                <Field label="E-mail"><input type="email" className="input" value={lead.email} onChange={(e) => setLead({ ...lead, email: e.target.value })} /></Field>
                <Field label="Mensagem (opcional)"><textarea rows={2} className="input" value={lead.message} onChange={(e) => setLead({ ...lead, message: e.target.value })} /></Field>
                <Button className="w-full" size="lg">Quero ser avisado</Button>
              </>
            )}
          </form>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="mx-auto max-w-3xl scroll-mt-20 px-5 py-20">
        <SectionTitle kicker="Perguntas frequentes" title="Tire suas dúvidas" />
        <div className="mt-10 divide-y divide-neutral-100 rounded-2xl border border-neutral-100">
          {FAQ.map(([q, a], i) => (
            <div key={q}>
              <button className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left font-semibold" onClick={() => setOpen(open === i ? null : i)}>
                {q}
                <ChevronDown size={18} className={`shrink-0 transition ${open === i ? 'rotate-180 text-brand-500' : ''}`} />
              </button>
              {open === i && <p className="px-5 pb-5 text-sm text-neutral-600">{a}</p>}
            </div>
          ))}
        </div>
      </section>

      <footer className="border-t border-neutral-100 bg-paper">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-5 py-8 text-sm text-neutral-500 md:flex-row">
          <Logo size="sm" />
          <span>Conectando negócios. Movimentando entregas.</span>
          <div className="flex gap-4">
            <Link to="/privacidade" className="hover:text-ink">Privacidade</Link>
            <Link to="/admin" className="hover:text-ink">Admin</Link>
            <a href="#contato" className="hover:text-ink">Suporte</a>
          </div>
        </div>
      </footer>
    </div>
  )
}

function SectionTitle({ kicker, title }: { kicker: string; title: string }) {
  return (
    <div className="text-center">
      <div className="text-sm font-bold uppercase tracking-widest text-brand-500">{kicker}</div>
      <h2 className="mt-2 text-3xl font-extrabold tracking-tight md:text-4xl">{title}</h2>
    </div>
  )
}

function Benefits({ kicker, title, items, cta, dark, id }: { kicker: string; title: string; items: typeof BIZ; cta: React.ReactNode; dark?: boolean; id?: string }) {
  return (
    <div id={id} className={`rounded-3xl p-8 ${dark ? 'bg-brand-500 text-white' : 'bg-white'}`}>
      <div className={`text-sm font-bold uppercase tracking-widest ${dark ? 'text-white/80' : 'text-brand-500'}`}>{kicker}</div>
      <h2 className="mt-2 text-2xl font-extrabold md:text-3xl">{title}</h2>
      <div className="mt-8 grid gap-5 sm:grid-cols-2">
        {items.map((b) => (
          <div key={b.title}>
            <b.icon size={22} className={dark ? 'text-white' : 'text-brand-500'} />
            <div className="mt-2 font-semibold">{b.title}</div>
            <p className={`mt-1 text-sm ${dark ? 'text-white/80' : 'text-neutral-600'}`}>{b.text}</p>
          </div>
        ))}
      </div>
      <div className="mt-8">{cta}</div>
    </div>
  )
}
