import { Lock } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { call, errorMessage } from '@/lib/api'
import { useUi } from '@/lib/store'

/**
 * Screen lock with a PIN. It only hides the interface: the encryption of the data
 * on disk depends on how the key is protected (OS or master password).
 */
export function PinLock({ userName, onUnlocked }: { userName: string; onUnlocked(): void }) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setPending(true)
    try {
      if (await call('security.verifyPin', { pin })) onUnlocked()
      else setError('PIN incorrecto.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setPin('')
      setPending(false)
    }
  }

  return (
    <main className="flex h-full items-center justify-center p-6">
      <form onSubmit={submit} className="w-full max-w-xs text-center">
        <div className="text-foreground mx-auto mb-5 flex size-12 items-center justify-center rounded-xl border">
          <Lock className="size-6" aria-hidden />
        </div>
        <h1 className="text-xl font-semibold">
          {userName ? `Hola, ${userName}` : 'Pantalla bloqueada'}
        </h1>
        <p className="text-muted-foreground mt-2 mb-6">Escribe tu PIN para continuar.</p>
        <Field label="PIN" error={error} className="text-left">
          <Input
            type="password"
            inputMode="numeric"
            autoFocus
            maxLength={8}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            className="text-center text-xl tracking-[0.5em]"
          />
        </Field>
        <Button
          type="submit"
          size="lg"
          className="mt-4 w-full"
          loading={pending}
          disabled={pin.length < 4}
        >
          Desbloquear
        </Button>
      </form>
    </main>
  )
}

/** Locks the screen after `minutes` without activity (0 = never). */
export function useAutoLock(minutes: number) {
  const setLocked = useUi((s) => s.setLocked)
  const locked = useUi((s) => s.locked)
  useEffect(() => {
    if (minutes <= 0 || locked) return
    let timer = window.setTimeout(() => setLocked(true), minutes * 60_000)
    const reset = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setLocked(true), minutes * 60_000)
    }
    const events = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'] as const
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }))
    return () => {
      window.clearTimeout(timer)
      events.forEach((ev) => window.removeEventListener(ev, reset))
    }
  }, [minutes, locked, setLocked])
}
