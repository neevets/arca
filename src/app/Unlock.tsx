import { LockKeyhole } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { call, errorMessage } from '@/lib/api'

/** Descifrado real de la base de datos con la contraseña maestra. */
export function Unlock({ onUnlocked }: { onUnlocked(): void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!password) return setError('Escribe tu contraseña maestra.')
    setPending(true)
    setError(undefined)
    try {
      await call('session.unlock', { password })
      onUnlocked()
    } catch (err) {
      setError(errorMessage(err))
      setPassword('')
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="flex min-h-full items-center justify-center p-6">
      <form onSubmit={submit} className="w-full max-w-sm">
        <div className="bg-primary-soft text-primary mb-6 flex size-12 items-center justify-center rounded-xl">
          <LockKeyhole className="size-6" aria-hidden />
        </div>
        <h1 className="text-xl font-semibold">Abre Arca</h1>
        <p className="text-muted-foreground mt-2 mb-6">
          Tus datos están cifrados. Escribe tu contraseña maestra para descifrarlos.
        </p>
        <Field label="Contraseña maestra" error={error}>
          <Input
            type="password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </Field>
        <Button type="submit" size="lg" className="mt-5 w-full" disabled={pending}>
          {pending ? 'Descifrando…' : 'Abrir'}
        </Button>
        <p className="text-muted-foreground mt-6 text-xs">
          Si la olvidas no se puede recuperar: solo podrás restaurar una copia de seguridad con su
          propia contraseña.
        </p>
      </form>
    </main>
  )
}
