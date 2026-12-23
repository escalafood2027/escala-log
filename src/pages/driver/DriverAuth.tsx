import { useState } from 'react'
import { Camera, Upload, Check, FileText } from 'lucide-react'
import { Logo, Button, Field, ErrorText, DemoHint, PrivacyLink } from '../../components/ui'
import { loginDriver, registerDriver } from '../../lib/store'
import { fileToDataUrl } from '../../lib/utils'
import { isDemo } from '../../lib/supabase'
import type { DriverDoc, VehicleType } from '../../lib/types'

const DOCS: { type: DriverDoc['type']; label: string; when?: VehicleType[] }[] = [
  { type: 'cnh', label: 'CNH (frente e verso)', when: ['moto', 'carro'] },
  { type: 'rg', label: 'RG ou documento com foto', when: ['bike', 'a_pe'] },
  { type: 'crlv', label: 'Documento do veículo (CRLV)', when: ['moto', 'carro'] },
  { type: 'comprovante_residencia', label: 'Comprovante de endereço' },
  { type: 'selfie', label: 'Selfie segurando o documento' },
]

const maskCpf = (v: string) =>
  v.replace(/\D/g, '').slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2')
const maskPhone = (v: string) =>
  v.replace(/\D/g, '').slice(0, 11).replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2')

export default function DriverAuth() {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col bg-white">
      <div className="bg-ink px-6 pb-10 pt-8 text-white">
        <Logo dark />
        <h1 className="mt-8 text-3xl font-extrabold">Escala Log <span className="text-brand-500">Driver</span></h1>
        <p className="mt-1 text-white/60">Faça entregas quando quiser e receba via Pix.</p>
      </div>
      <div className="-mt-5 flex-1 rounded-t-3xl bg-white px-6 pt-6">
        <div className="mb-6 grid grid-cols-2 rounded-xl bg-paper p-1">
          {(['login', 'signup'] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)} className={`rounded-lg py-2 text-sm font-semibold ${mode === m ? 'bg-white shadow' : 'text-neutral-500'}`}>
              {m === 'login' ? 'Entrar' : 'Cadastro gratuito'}
            </button>
          ))}
        </div>
        {mode === 'login' ? <Login /> : <Signup />}
        <PrivacyLink className="py-6" />
      </div>
    </div>
  )
}

function Login() {
  const [email, setEmail] = useState(isDemo ? 'carlos@demo.com' : '')
  const [password, setPassword] = useState(isDemo ? '123456' : '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault()
        setErr('')
        setBusy(true)
        try { await loginDriver(email, password) } catch (x) { setErr((x as Error).message) }
        setBusy(false)
      }}
    >
      <Field label="E-mail"><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Senha"><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      <ErrorText>{err}</ErrorText>
      <Button className="w-full" size="lg" disabled={busy}>Entrar</Button>
      {isDemo && <DemoHint>Demo: <b>carlos@demo.com</b> ou <b>ana@demo.com</b> (aprovados) · <b>joao@demo.com</b> (em análise). Senha <b>123456</b>.</DemoHint>}
    </form>
  )
}

function Signup() {
  const [step, setStep] = useState(0)
  const [err, setErr] = useState('')
  const [f, setF] = useState({
    fullName: '', cpf: '', birthDate: '', phone: '', email: '', password: '', photo: '',
    city: 'São Paulo', state: 'SP', address: '', vehicle: 'moto' as VehicleType, plate: '',
    pixKeyType: 'cpf' as 'cpf' | 'email' | 'telefone' | 'aleatoria', pixKey: '',
  })
  const [docs, setDocs] = useState<DriverDoc[]>([])
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })
  const needed = DOCS.filter((d) => !d.when || d.when.includes(f.vehicle))
  const needsPlate = f.vehicle === 'moto' || f.vehicle === 'carro'

  async function next(e: React.FormEvent) {
    e.preventDefault()
    setErr('')
    if (step === 0) {
      if (f.cpf.replace(/\D/g, '').length !== 11) return setErr('CPF inválido')
      const age = (Date.now() - new Date(f.birthDate).getTime()) / (365.25 * 864e5)
      if (age < 18) return setErr('É preciso ter 18 anos ou mais')
      if (f.password.length < 6) return setErr('A senha precisa de pelo menos 6 caracteres')
    }
    if (step === 2) {
      const missing = needed.filter((n) => !docs.some((d) => d.type === n.type))
      if (missing.length) return setErr(`Envie: ${missing.map((m) => m.label).join(', ')}`)
    }
    if (step < 3) return setStep(step + 1)
    setBusy(true)
    try {
      await registerDriver({ ...f, plate: needsPlate ? f.plate.toUpperCase() : undefined, documents: docs })
    } catch (x) {
      setErr((x as Error).message)
    }
    setBusy(false)
  }

  return (
    <form className="space-y-4 pb-10" onSubmit={next}>
      <div className="flex gap-1.5">
        {['Dados', 'Veículo', 'Documentos', 'Pix'].map((s, i) => (
          <div key={s} className="flex-1">
            <div className={`h-1.5 rounded-full ${i <= step ? 'bg-brand-500' : 'bg-neutral-200'}`} />
            <div className={`mt-1 text-[11px] font-semibold ${i === step ? 'text-ink' : 'text-neutral-400'}`}>{s}</div>
          </div>
        ))}
      </div>

      {step === 0 && (
        <>
          <label className="mx-auto flex w-fit cursor-pointer flex-col items-center gap-2">
            <div className="grid h-24 w-24 place-items-center overflow-hidden rounded-full bg-paper ring-4 ring-brand-100">
              {f.photo ? <img src={f.photo} className="h-full w-full object-cover" /> : <Camera className="text-neutral-400" />}
            </div>
            <span className="text-xs font-semibold text-brand-600">Foto de perfil</span>
            <input type="file" accept="image/*" className="hidden" onChange={async (e) => e.target.files?.[0] && setF({ ...f, photo: await fileToDataUrl(e.target.files[0]) })} />
          </label>
          <Field label="Nome completo"><input required className="input" value={f.fullName} onChange={set('fullName')} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="CPF"><input required className="input" inputMode="numeric" value={f.cpf} onChange={(e) => setF({ ...f, cpf: maskCpf(e.target.value) })} /></Field>
            <Field label="Nascimento"><input required type="date" className="input" value={f.birthDate} onChange={set('birthDate')} /></Field>
          </div>
          <Field label="Telefone"><input required className="input" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: maskPhone(e.target.value) })} /></Field>
          <Field label="E-mail"><input required type="email" className="input" value={f.email} onChange={set('email')} /></Field>
          <Field label="Senha"><input required type="password" className="input" value={f.password} onChange={set('password')} /></Field>
        </>
      )}

      {step === 1 && (
        <>
          <div className="grid grid-cols-[1fr_80px] gap-3">
            <Field label="Cidade"><input required className="input" value={f.city} onChange={set('city')} /></Field>
            <Field label="UF"><input required maxLength={2} className="input uppercase" value={f.state} onChange={set('state')} /></Field>
          </div>
          <Field label="Endereço"><input required className="input" placeholder="Rua, número, bairro" value={f.address} onChange={set('address')} /></Field>
          <div>
            <span className="label">Tipo de veículo</span>
            <div className="grid grid-cols-4 gap-2">
              {([['moto', '🏍️', 'Moto'], ['bike', '🚲', 'Bike'], ['carro', '🚗', 'Carro'], ['a_pe', '🚶', 'A pé']] as const).map(([v, e, l]) => (
                <button type="button" key={v} onClick={() => setF({ ...f, vehicle: v })}
                  className={`rounded-xl border p-2.5 text-center text-xs font-semibold ${f.vehicle === v ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-neutral-200'}`}>
                  <div className="text-2xl">{e}</div>{l}
                </button>
              ))}
            </div>
          </div>
          {needsPlate && <Field label="Placa"><input required className="input uppercase" placeholder="ABC-1D23" value={f.plate} onChange={set('plate')} /></Field>}
        </>
      )}

      {step === 2 && (
        <div className="space-y-2.5">
          <p className="text-sm text-neutral-500">Os documentos são armazenados de forma privada e só a equipe de aprovação tem acesso.</p>
          {needed.map((n) => {
            const doc = docs.find((d) => d.type === n.type)
            return (
              <label key={n.type} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${doc ? 'border-emerald-300 bg-emerald-50' : 'border-dashed border-neutral-300'}`}>
                <div className={`grid h-10 w-10 place-items-center rounded-lg ${doc ? 'bg-emerald-600 text-white' : 'bg-paper text-neutral-500'}`}>
                  {doc ? <Check size={18} /> : <FileText size={18} />}
                </div>
                <div className="flex-1">
                  <div className="text-sm font-semibold">{n.label}</div>
                  <div className="text-xs text-neutral-500">{doc ? doc.name : 'Toque para enviar (foto ou PDF)'}</div>
                </div>
                <Upload size={16} className="text-neutral-400" />
                <input type="file" accept="image/*,application/pdf" className="hidden" onChange={async (e) => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  // No modo demo guardamos só imagens pequenas; no Supabase vai para o bucket privado driver-docs
                  const dataUrl = file.type.startsWith('image/') && file.size < 400_000 ? await fileToDataUrl(file) : undefined
                  setDocs([...docs.filter((d) => d.type !== n.type), { type: n.type, name: file.name, dataUrl, file }])
                }} />
              </label>
            )
          })}
        </div>
      )}

      {step === 3 && (
        <>
          <p className="text-sm text-neutral-500">Seus ganhos serão repassados para esta chave Pix.</p>
          <Field label="Tipo de chave">
            <select className="input" value={f.pixKeyType} onChange={set('pixKeyType')}>
              <option value="cpf">CPF</option><option value="email">E-mail</option><option value="telefone">Telefone</option><option value="aleatoria">Chave aleatória</option>
            </select>
          </Field>
          <Field label="Chave Pix"><input required className="input" value={f.pixKey} onChange={set('pixKey')} /></Field>
          <p className="text-xs text-neutral-400">Ao concluir, seu cadastro vai para análise. Você poderá receber corridas assim que for aprovado.</p>
        </>
      )}

      <ErrorText>{err}</ErrorText>
      <div className="flex gap-2">
        {step > 0 && <Button type="button" variant="outline" onClick={() => setStep(step - 1)}>Voltar</Button>}
        <Button className="flex-1" size="lg" disabled={busy}>{busy ? 'Enviando…' : step < 3 ? 'Continuar' : 'Enviar cadastro'}</Button>
      </div>
    </form>
  )
}
