import { Link } from 'react-router-dom'
import { Bike, Store, LayoutDashboard, ArrowRight } from 'lucide-react'
import { Logo } from '../components/ui'

const OPTIONS = [
  { to: '/entregador', icon: Bike, title: 'Escala Log Driver', text: 'Sou entregador parceiro' },
  { to: '/estabelecimento', icon: Store, title: 'Escala Log Business', text: 'Sou estabelecimento' },
  { to: '/admin', icon: LayoutDashboard, title: 'Escala Log Admin', text: 'Equipe Escala Log' },
]

export default function Entrar() {
  return (
    <div className="grid min-h-full place-items-center bg-ink p-5">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center"><Logo dark size="lg" /></div>
        <div className="space-y-3">
          {OPTIONS.map((o) => (
            <Link key={o.to} to={o.to} className="card group flex items-center gap-4 p-5 transition hover:-translate-y-0.5">
              <div className="grid h-12 w-12 place-items-center rounded-xl bg-brand-500 text-white"><o.icon size={22} /></div>
              <div className="flex-1">
                <div className="font-display font-bold">{o.title}</div>
                <div className="text-sm text-neutral-500">{o.text}</div>
              </div>
              <ArrowRight className="text-neutral-300 transition group-hover:translate-x-1 group-hover:text-brand-500" />
            </Link>
          ))}
        </div>
      </div>
    </div>
  )
}
