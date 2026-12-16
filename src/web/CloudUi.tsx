/**
 * The Google Drive copy in the browser version: the card in Settings › Copias de
 * seguridad, the button that connects it, and the one that brings everything back on a
 * new phone. Loaded only by the browser build.
 */
import { AlertTriangle, CloudCheck, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { errorMessage } from '@/lib/api'
import { useUi } from '@/lib/store'
import {
  connectBringingCopy,
  connectKeepingThisData,
  disconnect,
  signInAndLook,
  syncNow,
  useCloud,
  type Connection,
} from './cloudSync'
import { GoogleError } from './google'

const dateTime = new Intl.DateTimeFormat('es-ES', { dateStyle: 'long', timeStyle: 'short' })

function GoogleMark() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-[1.15em]">
      <path
        fill="#4285F4"
        d="M22.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h6a5.1 5.1 0 0 1-2.2 3.4v2.8h3.6c2.1-1.9 3.2-4.8 3.2-8.2z"
      />
      <path
        fill="#34A853"
        d="M12 23c3 0 5.5-1 7.4-2.7l-3.6-2.8c-1 .7-2.3 1.1-3.8 1.1-2.9 0-5.4-2-6.3-4.6H2v2.9A11 11 0 0 0 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.7 14c-.2-.7-.4-1.3-.4-2s.1-1.4.4-2V7.1H2A11 11 0 0 0 1 12c0 1.8.4 3.4 1.2 4.9L5.7 14z"
      />
      <path
        fill="#EA4335"
        d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2 7.1L5.7 10c.9-2.7 3.4-4.6 6.3-4.6z"
      />
    </svg>
  )
}

/** Turns a failed sign-in into a toast; closing Google's window on purpose says nothing. */
function report(err: unknown) {
  if (err instanceof GoogleError && err.reason === 'cancelled') return
  useUi.getState().toast(errorMessage(err), 'error')
}

/** Settings › Copias de seguridad, browser version. */
export function CloudSection() {
  const { available, status, syncing } = useCloud()
  const toast = useUi((s) => s.toast)
  const [busy, setBusy] = useState(false)
  const [choice, setChoice] = useState<Connection | null>(null)

  if (!available || !status) return null

  const connect = async () => {
    setBusy(true)
    try {
      const c = await signInAndLook()
      if (c.copy) setChoice(c)
      else {
        await connectKeepingThisData(c)
        toast('Conectada con Google Drive', 'success', { detail: c.session.email })
      }
    } catch (err) {
      report(err)
    } finally {
      setBusy(false)
    }
  }

  const choose = async (bring: boolean) => {
    if (!choice) return
    setBusy(true)
    try {
      if (bring) {
        await connectBringingCopy(choice)
        toast('Datos recuperados de Google Drive')
      } else {
        await connectKeepingThisData(choice)
        toast('Conectada con Google Drive', 'success', { detail: choice.session.email })
      }
      setChoice(null)
    } catch (err) {
      report(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="bg-surface rounded-xl border p-5" aria-labelledby="cloud-title">
      <h3 id="cloud-title" className="flex items-center gap-2 font-medium">
        <GoogleMark /> Copia en Google Drive
      </h3>
      {status.connected ? (
        <>
          <p className="mt-3">
            Conectada a <span className="font-medium">{status.email}</span>
          </p>
          <p className="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-sm">
            {syncing ? (
              <>
                <RefreshCw className="size-4 animate-spin" aria-hidden /> Guardando…
              </>
            ) : status.lastSyncAt ? (
              <>
                <CloudCheck className="text-positive size-4" aria-hidden /> Última copia:{' '}
                {dateTime.format(new Date(status.lastSyncAt))}
              </>
            ) : (
              'Todavía no se ha guardado ninguna copia'
            )}
          </p>
          {status.lastError && !syncing && (
            <p
              role="alert"
              className="bg-danger-soft text-danger mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              {status.lastError}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void syncNow()} loading={syncing}>
              Guardar ahora
            </Button>
            <Button
              variant="ghost"
              onClick={() =>
                void disconnect().then(() => toast('Desconectada de Google Drive'), report)
              }
            >
              Desconectar
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-muted-foreground mt-2 max-w-xl">
            Arca guarda sola una copia cifrada en tu Google Drive cada vez que cambias algo. Si
            cambias de móvil, entra con Google y lo recuperas todo.
          </p>
          <Button className="mt-4" onClick={() => void connect()} loading={busy}>
            <GoogleMark /> Conectar con Google
          </Button>
        </>
      )}
      <p className="text-muted-foreground mt-4 max-w-xl text-sm">
        La copia y la llave que la abre se guardan en una carpeta oculta de tu Google Drive que solo
        usa Arca. Quien entre en tu cuenta de Google podría abrirla: protégela con la verificación
        en dos pasos.
      </p>

      {choice?.copy && (
        <Dialog
          open
          onOpenChange={(o) => !o && !busy && setChoice(null)}
          title="Ya hay una copia en tu Google Drive"
          description={`Se guardó el ${dateTime.format(new Date(choice.copy.modifiedTime))}.`}
          footer={
            <>
              <Button variant="secondary" onClick={() => void choose(false)} disabled={busy}>
                Usar los datos de aquí
              </Button>
              <Button onClick={() => void choose(true)} loading={busy}>
                Traer esa copia
              </Button>
            </>
          }
        >
          <p>
            <span className="font-medium">Traer esa copia</span> cambia los datos de este
            dispositivo por los de la copia.
          </p>
          <p className="mt-2">
            <span className="font-medium">Usar los datos de aquí</span> sustituye la copia de Google
            Drive por lo que tienes en este dispositivo.
          </p>
        </Dialog>
      )}
    </div>
  )
}

/** The welcome's backup step in the browser: connect Google Drive, or download copies. */
export function BackupStep() {
  const available = useCloud((s) => s.available)
  if (!available) {
    return (
      <p className="text-muted-foreground max-w-xl">
        Si borras los datos del navegador, se pierden. Descarga de vez en cuando una copia cifrada
        desde Ajustes › Copias de seguridad.
      </p>
    )
  }
  return (
    <div className="flex flex-col items-start gap-4">
      <p className="text-muted-foreground max-w-xl">
        Conecta tu cuenta de Google y Arca guardará sola una copia cifrada en tu Google Drive. Si
        cambias de móvil, entra con Google y lo recuperas todo.
      </p>
      <ConnectGoogle />
    </div>
  )
}

/** Connects now, keeping what was just set up. */
function ConnectGoogle() {
  const status = useCloud((s) => s.status)
  const toast = useUi((s) => s.toast)
  const [busy, setBusy] = useState(false)
  if (status?.connected) {
    return (
      <p className="flex items-center gap-2">
        <CloudCheck className="text-positive size-5" aria-hidden /> Conectada a {status.email}
      </p>
    )
  }
  return (
    <Button
      onClick={async () => {
        setBusy(true)
        try {
          const c = await signInAndLook()
          await connectKeepingThisData(c)
          toast('Conectada con Google Drive', 'success', { detail: c.session.email })
        } catch (err) {
          report(err)
        } finally {
          setBusy(false)
        }
      }}
      loading={busy}
    >
      <GoogleMark /> Conectar con Google
    </Button>
  )
}

/** Step 1 of the welcome on a new phone: everything back from Google Drive. */
export function RestoreWithGoogle({ onRestored }: { onRestored(): void }) {
  const available = useCloud((s) => s.available)
  const toast = useUi((s) => s.toast)
  const [busy, setBusy] = useState(false)
  if (!available) return null
  return (
    <div className="mt-8 border-t pt-6">
      <p className="font-medium">¿Ya usabas Arca en otro móvil?</p>
      <p className="text-muted-foreground mt-1 text-sm">
        Entra con la misma cuenta de Google y recuperas todos tus datos.
      </p>
      <Button
        variant="secondary"
        className="mt-3"
        loading={busy}
        onClick={async () => {
          setBusy(true)
          try {
            const c = await signInAndLook()
            if (!c.copy) {
              await connectKeepingThisData(c)
              toast('No hay ninguna copia de Arca en esa cuenta de Google', 'warning', {
                detail: 'Sigue los pasos para empezar. A partir de ahora se guardará sola.',
              })
              return
            }
            await connectBringingCopy(c)
            toast('Datos recuperados de Google Drive')
            onRestored()
          } catch (err) {
            report(err)
          } finally {
            setBusy(false)
          }
        }}
      >
        <GoogleMark /> Recuperar con Google
      </Button>
    </div>
  )
}
