import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { TriangleAlert, Trash2 } from 'lucide-react'
import { Button, ErrorText, Field } from './ui'
import { deleteAccount } from '../lib/store'

/**
 * Exclusão da própria conta (exigência Apple/Google + LGPD).
 * Confirmação forte: digitar EXCLUIR + senha atual (o servidor confere
 * a senha e o JWT da sessão; nenhum id é enviado).
 */
export default function DeleteAccount({ role }: { role: 'driver' | 'business' }) {
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const [confirmation, setConfirmation] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const ready = confirmation.trim().toUpperCase() === 'EXCLUIR' && password.length > 0

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!ready || busy) return
    setErr('')
    setBusy(true)
    try {
      await deleteAccount(role, password)
      nav('/', { replace: true })
    } catch (x) {
      setErr((x as Error).message)
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <div className="card space-y-2 p-4">
        <div className="font-bold">Privacidade e conta</div>
        <Link to="/privacidade" className="block text-sm font-medium text-brand-600 hover:text-brand-500">
          Política de privacidade
        </Link>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex items-center gap-1.5 text-sm font-semibold text-red-600 hover:text-red-700"
        >
          <Trash2 size={15} /> Excluir minha conta
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="card space-y-3 border border-red-200 p-4">
      <div className="flex items-center gap-2 font-bold text-red-700">
        <TriangleAlert size={17} /> Excluir minha conta
      </div>
      <div className="space-y-1.5 text-sm text-neutral-600">
        <p>Esta ação é <b>imediata e irreversível</b>. Ao excluir:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            {role === 'driver'
              ? 'Seu cadastro, documentos, foto, chave Pix e localização são apagados;'
              : 'Seu cadastro e os dados do estabelecimento são apagados;'}
          </li>
          <li>
            O histórico de entregas concluídas e os registros financeiros são mantidos de forma{' '}
            <b>anonimizada</b> (sem vínculo com você), por obrigação fiscal/contábil — veja a{' '}
            <Link to="/privacidade" className="font-medium text-brand-600 hover:text-brand-500">
              política de privacidade
            </Link>
            ;
          </li>
          <li>
            {role === 'driver'
              ? 'Se houver corrida em andamento, saldo na carteira ou repasse aguardando, a exclusão é bloqueada até resolver — para você não perder dinheiro.'
              : 'Se houver entregas em andamento, a exclusão é bloqueada até concluir ou cancelar.'}
          </li>
        </ul>
      </div>
      <Field label="Digite EXCLUIR para confirmar">
        <input
          className="input uppercase"
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          autoComplete="off"
          placeholder="EXCLUIR"
        />
      </Field>
      <Field label="Sua senha">
        <input
          className="input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
        />
      </Field>
      <ErrorText>{err}</ErrorText>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          className="flex-1"
          disabled={busy}
          onClick={() => {
            setOpen(false)
            setErr('')
            setPassword('')
            setConfirmation('')
          }}
        >
          Cancelar
        </Button>
        <Button type="submit" variant="danger" className="flex-1" disabled={!ready || busy}>
          {busy ? 'Excluindo…' : 'Excluir conta'}
        </Button>
      </div>
    </form>
  )
}
