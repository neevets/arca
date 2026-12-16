import { useState } from 'react'
import type { UpdateStatus } from '@shared/contracts/system'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/misc'
import { errorMessage } from '@/lib/api'
import { useUi } from '@/lib/store'
import { checkForUpdate, installUpdate } from '@/lib/updates'

function describe(update: UpdateStatus | null, version: string | undefined): string {
  switch (update?.state) {
    case 'checking':
      return 'Buscando una versión nueva…'
    case 'downloading':
      return `Descargando la versión ${update.version ?? ''}…`
    case 'ready':
      return `La versión ${update.version ?? ''} está lista. Se instalará cuando cierres Arca.`
    case 'upToDate':
      return `Tienes la última versión (${version ?? ''}).`
    case 'failed':
      return 'No se ha podido comprobar. Revisa la conexión a internet e inténtalo más tarde.'
    default:
      return `Versión ${version ?? ''}.`
  }
}

export function UpdatesSection({ version }: { version: string | undefined }) {
  const autoUpdate = useUi((s) => s.autoUpdate)
  const setAutoUpdate = useUi((s) => s.setAutoUpdate)
  const update = useUi((s) => s.update)
  const toast = useUi((s) => s.toast)
  const [pending, setPending] = useState(false)

  if (update?.state === 'unsupported') {
    return (
      <p className="text-muted-foreground max-w-xl text-sm">
        Esta copia de Arca no se actualiza sola. Las actualizaciones automáticas funcionan en la app
        instalada en Windows.
      </p>
    )
  }

  const busy = pending || update?.state === 'checking' || update?.state === 'downloading'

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
      <p className="text-foreground text-sm" role="status">
        {describe(update, version)}
      </p>
      <div>
        {update?.state === 'ready' ? (
          <Button onClick={() => void act(installUpdate)} disabled={pending}>
            Reiniciar y actualizar
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => void act(checkForUpdate)} disabled={busy}>
            Buscar actualizaciones
          </Button>
        )}
      </div>
    </div>
  )
}
