import { useState } from 'react'
import type { UpdateStatus } from '@shared/contracts/system'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/misc'
import { errorMessage } from '@/lib/api'
import { useUi } from '@/lib/store'
import { checkForUpdate, installUpdate } from '@/lib/updates'

function describe(update: UpdateStatus | null): string | null {
  switch (update?.state) {
    case 'checking':
      return 'Buscando actualizaciones…'
    case 'downloading':
      return `Descargando la versión ${update.version ?? ''}…`
    case 'ready':
      return `Versión ${update.version ?? ''} lista. Se instalará al cerrar Arca.`
    case 'upToDate':
      return 'Arca está al día.'
    case 'failed':
      return 'No se ha podido comprobar. Inténtalo más tarde.'
    default:
      return null
  }
}

export function UpdatesSection() {
  const autoUpdate = useUi((s) => s.autoUpdate)
  const setAutoUpdate = useUi((s) => s.setAutoUpdate)
  const update = useUi((s) => s.update)
  const toast = useUi((s) => s.toast)
  const [pending, setPending] = useState(false)

  if (update?.state === 'unsupported') {
    return <p className="text-muted-foreground text-sm">Esta copia no se actualiza sola.</p>
  }

  const busy = pending || update?.state === 'checking' || update?.state === 'downloading'
  const text = describe(update)

  const act = async (action: () => Promise<void>) => {
    setPending(true)
    try {
      await action()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="grid gap-5">
      <label className="flex items-center justify-between gap-4">
        <span>Actualizar automáticamente</span>
        <Switch
          checked={autoUpdate}
          onCheckedChange={setAutoUpdate}
          label="Actualizar automáticamente"
        />
      </label>
      <div className="flex flex-wrap items-center gap-4">
        {update?.state === 'ready' ? (
          <Button onClick={() => void act(installUpdate)} disabled={pending}>
            Reiniciar y actualizar
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => void act(checkForUpdate)} disabled={busy}>
            Buscar actualizaciones
          </Button>
        )}
        <p className="text-muted-foreground text-sm" role="status">
          {text}
        </p>
      </div>
    </div>
  )
}
