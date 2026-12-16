import { AlertTriangle, KeyRound, Lock, ShieldCheck } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { MIN_PASSWORD, type SecurityStatus } from '@shared/contracts/system'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input, Select } from '@/components/ui/input'
import { call } from '@/lib/api'
import { useMutation, useQuery } from '@/lib/hooks'
import { useUi } from '@/lib/store'

const AUTO_LOCK = [0, 1, 5, 10, 15, 30, 60]

export function SecuritySection() {
  const { data } = useQuery('security', () => call('security.status'))
  const { run } = useMutation()
  const refreshSession = useUi((s) => s.refreshSession)
  const [dialog, setDialog] = useState<'set' | 'change' | 'remove' | 'pin' | null>(null)

  if (!data) return null

  const protectionText = {
    os: 'Tus datos se guardan cifrados en el disco. La clave está protegida por tu cuenta de usuario del sistema, así que Arca se abre sin pedir nada mientras hayas iniciado sesión.',
    password:
      'Tus datos se guardan cifrados en el disco con una clave protegida por tu contraseña maestra. Sin ella nadie puede leerlos, ni siquiera copiando los archivos.',
    none: 'Tus datos se guardan cifrados, pero este sistema no ofrece un almacén seguro para la clave. Pon una contraseña maestra para protegerla.',
  }[data.protection]

  return (
    <div className="flex flex-col gap-6">
      <div className="bg-surface rounded-2xl border p-5">
        <h3 className="flex items-center gap-2 font-medium">
          <ShieldCheck className="text-primary size-5" aria-hidden /> Cifrado de los datos
        </h3>
        <p className="text-muted-foreground mt-2 text-sm">{protectionText}</p>
        {(data.osWeak || data.protection === 'none') && data.protection !== 'password' && (
          <p
            role="alert"
            className="bg-warning-soft text-warning mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            La protección del sistema no es segura en este equipo. Te recomendamos poner una
            contraseña maestra.
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          {data.protection === 'password' ? (
            <>
              <Button variant="secondary" onClick={() => setDialog('change')}>
                <KeyRound /> Cambiar contraseña maestra
              </Button>
              {data.osAvailable && (
                <Button variant="ghost" onClick={() => setDialog('remove')}>
                  Quitar contraseña maestra
                </Button>
              )}
            </>
          ) : (
            <Button variant="secondary" onClick={() => setDialog('set')}>
              <KeyRound /> Poner contraseña maestra
            </Button>
          )}
        </div>
      </div>

      <div className="bg-surface rounded-2xl border p-5">
        <h3 className="flex items-center gap-2 font-medium">
          <Lock className="text-primary size-5" aria-hidden /> Bloqueo de pantalla con PIN
        </h3>
        <p className="text-muted-foreground mt-2 text-sm">
          Oculta tus datos si te alejas del ordenador. Es solo un bloqueo de la pantalla: no cambia
          el cifrado. Para proteger los archivos frente a quien use tu cuenta del equipo, usa la
          contraseña maestra.
        </p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <Button variant="secondary" onClick={() => setDialog('pin')}>
            {data.pinEnabled ? 'Cambiar PIN' : 'Activar PIN'}
          </Button>
          {data.pinEnabled && (
            <>
              <Button
                variant="ghost"
                onClick={async () => {
                  if (await run(() => call('security.setPin', { pin: null }), 'PIN desactivado'))
                    refreshSession()
                }}
              >
                Desactivar PIN
              </Button>
              <Field label="Bloquear tras un tiempo sin uso" className="w-64">
                <Select
                  value={data.autoLockMinutes}
                  onChange={async (e) => {
                    if (
                      await run(
                        () => call('security.setAutoLock', { minutes: Number(e.target.value) }),
                        'Bloqueo automático actualizado',
                      )
                    )
                      refreshSession()
                  }}
                >
                  {AUTO_LOCK.map((m) => (
                    <option key={m} value={m}>
                      {m === 0 ? 'Nunca' : m === 1 ? '1 minuto' : `${m} minutos`}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
        </div>
      </div>

      {(dialog === 'set' || dialog === 'change') && (
        <PasswordDialog
          status={data}
          change={dialog === 'change'}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'remove' && <RemovePasswordDialog onClose={() => setDialog(null)} />}
      {dialog === 'pin' && <PinDialog onClose={() => setDialog(null)} />}
    </div>
  )
}

function PasswordDialog({
  change,
  onClose,
}: {
  status: SecurityStatus
  change: boolean
  onClose(): void
}) {
  const { run, pending } = useMutation()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirmText, setConfirmText] = useState('')
  const [touched, setTouched] = useState(false)
  const errors = {
    current: change && !current ? 'Escribe tu contraseña actual.' : undefined,
    next:
      next.length < MIN_PASSWORD ? `Debe tener al menos ${MIN_PASSWORD} caracteres.` : undefined,
    confirm: next !== confirmText ? 'Las contraseñas no coinciden.' : undefined,
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (Object.values(errors).some(Boolean)) return
    if (
      await run(
        () =>
          call('security.setPassword', {
            currentPassword: change ? current : null,
            newPassword: next,
          }),
        'Contraseña maestra guardada',
      )
    )
      onClose()
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={change ? 'Cambiar contraseña maestra' : 'Poner contraseña maestra'}
      description="Tendrás que escribirla cada vez que abras Arca. Si la olvidas, no hay forma de recuperar los datos salvo restaurar una copia de seguridad."
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        {change && (
          <Field label="Contraseña actual" error={touched ? errors.current : undefined}>
            <Input
              type="password"
              autoFocus
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </Field>
        )}
        <Field
          label="Nueva contraseña"
          error={touched ? errors.next : undefined}
          hint="Una frase larga es más fácil de recordar y más segura."
        >
          <Input
            type="password"
            autoFocus={!change}
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </Field>
        <Field label="Repite la nueva contraseña" error={touched ? errors.confirm : undefined}>
          <Input
            type="password"
            autoComplete="new-password"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
          />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={pending}>
            Guardar contraseña
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function RemovePasswordDialog({ onClose }: { onClose(): void }) {
  const { run, pending } = useMutation()
  const [current, setCurrent] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!current) return
    if (
      await run(
        () => call('security.removePassword', { currentPassword: current }),
        'Contraseña maestra quitada',
      )
    )
      onClose()
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Quitar contraseña maestra"
      description="La clave de cifrado pasará a protegerse con tu cuenta de usuario del sistema y Arca se abrirá sin pedir contraseña."
      size="sm"
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Contraseña actual">
          <Input
            type="password"
            autoFocus
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" variant="danger" disabled={pending || !current}>
            Quitar contraseña
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function PinDialog({ onClose }: { onClose(): void }) {
  const { run, pending } = useMutation()
  const refreshSession = useUi((s) => s.refreshSession)
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [touched, setTouched] = useState(false)
  const errors = {
    pin: /^\d{4,8}$/.test(pin) ? undefined : 'El PIN debe tener entre 4 y 8 cifras.',
    again: pin !== again ? 'Los PIN no coinciden.' : undefined,
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (errors.pin || errors.again) return
    if (await run(() => call('security.setPin', { pin }), 'PIN guardado')) {
      refreshSession()
      onClose()
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="PIN de bloqueo" size="sm">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Nuevo PIN (4 a 8 cifras)" error={touched ? errors.pin : undefined}>
          <Input
            type="password"
            inputMode="numeric"
            autoFocus
            maxLength={8}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        <Field label="Repite el PIN" error={touched ? errors.again : undefined}>
          <Input
            type="password"
            inputMode="numeric"
            maxLength={8}
            value={again}
            onChange={(e) => setAgain(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={pending}>
            Guardar PIN
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
