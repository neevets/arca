import { AlertTriangle, FolderOpen } from 'lucide-react'
import { lazy, Suspense, useState, type FormEvent } from 'react'
import { MIN_PASSWORD, type BackupStatus } from '@shared/contracts/system'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/misc'
import { call } from '@/lib/api'
import { useMutation, useQuery } from '@/lib/hooks'
import { useUi } from '@/lib/store'
import { isWeb } from '@/lib/platform'

// The Google Drive copy only exists in the browser version, and its code only loads there.
// MODE is written out (not isWeb) so the desktop build drops the import entirely.
const CloudSection =
  import.meta.env.MODE === 'web'
    ? lazy(() => import('@/web/CloudUi').then((m) => ({ default: m.CloudSection })))
    : () => null

const dateTime = new Intl.DateTimeFormat('es-ES', { dateStyle: 'long', timeStyle: 'short' })

export function BackupSection() {
  const { data } = useQuery('backup', () => call('backup.status'))
  const { run, pending } = useMutation()
  const toast = useUi((s) => s.toast)
  const [dialog, setDialog] = useState<'now' | 'saveAs' | 'restore' | null>(null)

  if (!data) return null

  const createNow = async (saveAs: boolean) => {
    if (!data.hasStoredPassword) return setDialog(saveAs ? 'saveAs' : 'now')
    const res = await run(() => call('backup.createNow', { password: null, saveAs }))
    if (res) toast(isWeb ? 'Copia descargada' : `Copia guardada en ${res.file}`)
  }

  return (
    <div className="flex flex-col gap-6">
      {isWeb && (
        <Suspense fallback={null}>
          <CloudSection />
        </Suspense>
      )}
      <div className="bg-surface rounded-xl border p-5">
        <p className="text-muted-foreground text-sm">Última copia</p>
        <p className="mt-1 font-medium">
          {data.lastBackupAt
            ? dateTime.format(new Date(data.lastBackupAt))
            : 'Todavía no has hecho ninguna copia'}
        </p>
        {data.lastBackupFile && !isWeb && (
          <p className="text-muted-foreground mt-0.5 text-sm break-all">{data.lastBackupFile}</p>
        )}
        {data.lastError && (
          <p
            role="alert"
            className="bg-danger-soft text-danger mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            La última copia automática falló: {data.lastError}
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          {isWeb ? (
            <Button onClick={() => createNow(true)} loading={pending}>
              Descargar una copia
            </Button>
          ) : (
            <>
              <Button
                onClick={() => createNow(false)}
                disabled={pending || (!data.folder && data.hasStoredPassword)}
              >
                Hacer una copia ahora
              </Button>
              <Button variant="secondary" onClick={() => createNow(true)} loading={pending}>
                Guardar una copia en…
              </Button>
            </>
          )}
          <Button variant="ghost" onClick={() => setDialog('restore')}>
            Restaurar una copia
          </Button>
        </div>
      </div>

      {!isWeb && (
        <AutoBackupForm
          key={`${data.autoEnabled}-${data.frequencyDays}-${data.keepLast}`}
          status={data}
        />
      )}

      {(dialog === 'now' || dialog === 'saveAs') && (
        <CreateDialog saveAs={dialog === 'saveAs'} onClose={() => setDialog(null)} />
      )}
      {dialog === 'restore' && <RestoreDialog onClose={() => setDialog(null)} />}
    </div>
  )
}

function AutoBackupForm({ status }: { status: BackupStatus }) {
  const { run, pending } = useMutation()
  const [auto, setAuto] = useState(status.autoEnabled)
  const [days, setDays] = useState(String(status.frequencyDays))
  const [keep, setKeep] = useState(String(status.keepLast))
  const [password, setPassword] = useState('')
  const [touched, setTouched] = useState(false)

  const d = Number(days)
  const k = Number(keep)
  const errors = {
    days: Number.isInteger(d) && d >= 1 && d <= 90 ? undefined : 'Entre 1 y 90 días.',
    keep: Number.isInteger(k) && k >= 1 && k <= 100 ? undefined : 'Entre 1 y 100 copias.',
    password:
      password && password.length < MIN_PASSWORD
        ? `Debe tener al menos ${MIN_PASSWORD} caracteres.`
        : auto && !status.hasStoredPassword && !password
          ? 'Las copias automáticas necesitan una contraseña.'
          : undefined,
    folder: auto && !status.folder ? 'Elige primero una carpeta.' : undefined,
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (Object.values(errors).some(Boolean)) return
    const res = await run(
      () =>
        call('backup.configure', {
          autoEnabled: auto,
          frequencyDays: d,
          keepLast: k,
          password: password || null,
        }),
      'Copias de seguridad configuradas',
    )
    if (res) setPassword('')
  }

  return (
    <form onSubmit={submit} className="bg-surface rounded-xl border p-5">
      <h3 className="font-medium">Copias automáticas</h3>
      <div className="mt-4 flex flex-col gap-4">
        <div>
          <p className="text-sm font-medium">Carpeta</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-3">
            <span className="text-muted-foreground min-w-0 flex-1 text-sm break-all">
              {status.folder ?? 'Sin elegir'}
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => run(() => call('backup.chooseFolder'))}
            >
              <FolderOpen /> Cambiar carpeta
            </Button>
          </div>
          {touched && errors.folder && <p className="text-danger mt-1 text-xs">{errors.folder}</p>}
          <p className="text-muted-foreground mt-1 text-xs">
            Mejor en OneDrive o en un disco externo.
          </p>
        </div>
        <label className="flex items-center justify-between gap-4">
          <span>Hacer copias automáticas</span>
          <Switch checked={auto} onCheckedChange={setAuto} label="Hacer copias automáticas" />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Cada cuántos días" error={touched ? errors.days : undefined}>
            <Input
              type="number"
              min={1}
              max={90}
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          </Field>
          <Field
            label="Copias que se conservan"
            error={touched ? errors.keep : undefined}
            hint="Las más antiguas se borran."
          >
            <Input
              type="number"
              min={1}
              max={100}
              value={keep}
              onChange={(e) => setKeep(e.target.value)}
            />
          </Field>
        </div>
        <Field
          label={
            status.hasStoredPassword
              ? 'Cambiar la contraseña de las copias (opcional)'
              : 'Contraseña de las copias'
          }
          error={touched ? errors.password : undefined}
          hint="La necesitarás para restaurar. Apúntala en un lugar seguro."
        >
          <Input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <div>
          <Button type="submit" loading={pending}>
            Guardar configuración
          </Button>
        </div>
      </div>
    </form>
  )
}

function CreateDialog({ saveAs, onClose }: { saveAs: boolean; onClose(): void }) {
  const { run, pending } = useMutation()
  const toast = useUi((s) => s.toast)
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [touched, setTouched] = useState(false)
  const errors = {
    password:
      password.length < MIN_PASSWORD
        ? `Debe tener al menos ${MIN_PASSWORD} caracteres.`
        : undefined,
    again: password !== again ? 'Las contraseñas no coinciden.' : undefined,
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (errors.password || errors.again) return
    const res = await run(() => call('backup.createNow', { password, saveAs }))
    if (res) toast(isWeb ? 'Copia descargada' : `Copia guardada en ${res.file}`)
    if (res !== undefined) onClose()
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Contraseña de la copia"
      description="La copia se cifra con esta contraseña. La necesitarás para restaurarla."
      size="sm"
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Contraseña" error={touched ? errors.password : undefined}>
          <Input
            type="password"
            autoFocus
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label="Repite la contraseña" error={touched ? errors.again : undefined}>
          <Input
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={pending}>
            {pending ? 'Cifrando…' : 'Crear copia'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function RestoreDialog({ onClose }: { onClose(): void }) {
  const { run, pending } = useMutation()
  const toast = useUi((s) => s.toast)
  const refreshSession = useUi((s) => s.refreshSession)
  const [password, setPassword] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!password) return
    const res = await run(() => call('backup.restore', { password }))
    if (res) {
      toast('Copia restaurada. Tus datos son ahora los de la copia.')
      refreshSession()
      onClose()
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Restaurar una copia de seguridad"
      description="Todos tus datos actuales se sustituirán por los de la copia. Antes de hacerlo, Arca guarda automáticamente una copia del estado actual por si necesitas volver atrás."
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field
          label="Contraseña de la copia"
          hint="Al continuar, elige el archivo de la copia (.arcabackup)."
        >
          <Input
            type="password"
            autoFocus
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" variant="danger" loading={pending} disabled={!password}>
            {pending ? 'Restaurando…' : 'Elegir copia y restaurar'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
