import { Link } from 'react-router-dom'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { DeliveryStatus } from '../lib/types'
import { STATUS_LABEL, statusTone } from '../lib/utils'

/** `dark`: para fundos pretos. `brand`: para fundos laranja. */
export function Logo({ dark = false, brand = false, size = 'md' }: { dark?: boolean; brand?: boolean; size?: 'sm' | 'md' | 'lg' }) {
  const s = size === 'lg' ? 'h-10' : size === 'sm' ? 'h-6' : 'h-8'
  return (
    <Link to="/" className="inline-flex items-center gap-2">
      <LogoMark onDark={dark && !brand} className={s} />
      <span className={`font-display font-extrabold tracking-tight ${size === 'lg' ? 'text-2xl' : 'text-lg'} ${dark || brand ? 'text-white' : 'text-ink'}`}>
        Escala<span className={brand ? 'text-ink' : 'text-brand-500'}>Log</span>
      </span>
    </Link>
  )
}

/** Símbolo da marca: entregador na moto. `onDark` = versão com fundo laranja para fundos escuros. */
export function LogoMark({ onDark = false, className = 'h-8' }: { onDark?: boolean; className?: string }) {
  const bg = onDark ? '#FF8126' : '#171717'
  const accent = onDark ? '#171717' : '#FF8126'
  const fg = '#FFFFFF'
  const ink = onDark ? '#FF8126' : '#171717'
  return (
    <svg viewBox="0 0 512 512" className={className} role="img" aria-label="Escala Log">
      <rect width="512" height="512" rx="112" fill={bg} />
      <g stroke={accent} strokeWidth="16" strokeLinecap="round">
        <line x1="48" y1="226" x2="104" y2="226"/>
        <line x1="64" y1="268" x2="112" y2="268"/>
        <line x1="48" y1="310" x2="92" y2="310"/>
      </g>
      <g fill="none" stroke={fg} strokeWidth="24">
        <circle cx="164" cy="366" r="48"/>
        <circle cx="384" cy="366" r="48"/>
      </g>
      <circle cx="164" cy="366" r="13" fill={accent}/>
      <circle cx="384" cy="366" r="13" fill={accent}/>
      <line x1="164" y1="366" x2="236" y2="322" stroke={fg} strokeWidth="20" strokeLinecap="round"/>
      <line x1="384" y1="366" x2="350" y2="240" stroke={fg} strokeWidth="20" strokeLinecap="round"/>
      <line x1="134" y1="286" x2="236" y2="286" stroke={fg} strokeWidth="12" strokeLinecap="round"/>
      <rect x="132" y="188" width="100" height="92" rx="14" fill={accent}/>
      <rect x="132" y="226" width="100" height="12" fill={ink} opacity=".3"/>
      <path d="M206 296 H326 L344 330 Q346 340 334 340 H232 Q212 340 206 320 Z" fill={fg}/>
      <path d="M212 270 Q216 258 232 258 H312 Q332 258 334 276 L336 292 H208 Z" fill={accent}/>
      <path d="M332 250 L364 238 L380 304 L344 310 Z" fill={accent}/>
      <line x1="338" y1="230" x2="370" y2="220" stroke={fg} strokeWidth="16" strokeLinecap="round"/>
      <line x1="262" y1="252" x2="292" y2="190" stroke={fg} strokeWidth="42" strokeLinecap="round"/>
      <line x1="298" y1="200" x2="344" y2="228" stroke={fg} strokeWidth="20" strokeLinecap="round"/>
      <polyline points="262,262 318,276 310,318" fill="none" stroke={fg} strokeWidth="24" strokeLinecap="round" strokeLinejoin="round"/>
      <circle cx="304" cy="146" r="40" fill={accent}/>
      <path d="M310 128 H334 Q344 136 344 146 Q344 156 334 164 H310 Q304 164 304 158 V134 Q304 128 310 128 Z" fill={ink}/>
    </svg>
  )
}

type Variant = 'primary' | 'dark' | 'ghost' | 'success' | 'danger' | 'outline'
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand-500 text-white hover:bg-brand-600 shadow-[0_6px_20px_-6px_rgba(255,129,38,.7)]',
  dark: 'bg-ink text-white hover:bg-ink-2',
  ghost: 'bg-transparent text-ink hover:bg-neutral-100',
  outline: 'border border-neutral-200 bg-white text-ink hover:border-neutral-300',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700',
  danger: 'bg-red-600 text-white hover:bg-red-700',
}
export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg' }) {
  const sz = size === 'lg' ? 'px-6 py-3.5 text-base' : size === 'sm' ? 'px-3 py-1.5 text-sm' : 'px-4 py-2.5 text-[15px]'
  return (
    <button
      {...p}
      className={`inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${sz} ${className}`}
    />
  )
}

export function StatusBadge({ status }: { status: DeliveryStatus }) {
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusTone(status)}`}>{STATUS_LABEL[status]}</span>
}

export function Field({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="label">{label}</span>
      {children}
    </label>
  )
}

export function Stat({ label, value, icon, tone = 'default' }: { label: string; value: ReactNode; icon?: ReactNode; tone?: 'default' | 'brand' | 'dark' }) {
  const t = tone === 'brand' ? 'bg-brand-500 text-white' : tone === 'dark' ? 'bg-ink text-white' : 'bg-white'
  return (
    <div className={`card p-4 ${t}`}>
      <div className={`flex items-center gap-2 text-xs font-semibold uppercase tracking-wide ${tone === 'default' ? 'text-neutral-500' : 'text-white/75'}`}>
        {icon}
        {label}
      </div>
      <div className="mt-1.5 font-display text-2xl font-bold">{value}</div>
    </div>
  )
}

export function Empty({ icon, title, text }: { icon: ReactNode; title: string; text?: string }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <div className="mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-500">{icon}</div>
      <div className="font-display font-semibold">{title}</div>
      {text && <p className="mt-1 max-w-xs text-sm text-neutral-500">{text}</p>}
    </div>
  )
}

export function ErrorText({ children }: { children?: ReactNode }) {
  if (!children) return null
  return <div className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{children}</div>
}

export function DemoHint({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-brand-200 bg-brand-50 px-3 py-2 text-xs text-brand-700">{children}</div>
}

/** Link discreto para a política de privacidade pública (/privacidade). */
export function PrivacyLink({ className = '' }: { className?: string }) {
  return (
    <p className={`text-center text-xs text-neutral-400 ${className}`}>
      Ao usar o Escala Log, você concorda com a nossa{' '}
      <Link to="/privacidade" className="font-medium text-brand-600 hover:text-brand-500">
        política de privacidade
      </Link>
      .
    </p>
  )
}

/** Executa uma ação assíncrona e mostra o erro, se houver (botões de "disparar e esquecer"). */
export function act(p: Promise<unknown>) {
  p.catch((e: Error) => alert(e.message))
}

export function Loading() {
  return (
    <div className="grid h-full min-h-[50vh] place-items-center">
      <div className="h-9 w-9 animate-spin rounded-full border-4 border-brand-100 border-t-brand-500" />
    </div>
  )
}
