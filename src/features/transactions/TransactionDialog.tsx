import { FileText, Paperclip, Plus } from 'lucide-react'
import type { TransactionDTO } from '@shared/contracts/transactions'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { Dialog } from '@/components/ui/dialog'
import { RowMenu } from '@/components/ui/misc'
import { call } from '@/lib/api'
import { useMutation, useQuery } from '@/lib/hooks'
import { KIND_LABEL } from '@/lib/labels'
import { MovementForm } from './MovementForm'

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toLocaleString('es-ES', { maximumFractionDigits: 0 })} KB`
  return `${(bytes / 1024 / 1024).toLocaleString('es-ES', { maximumFractionDigits: 1 })} MB`
}

export function TransactionDialog({
  transaction,
  onClose,
}: {
  transaction: TransactionDTO
  onClose(): void
}) {
  const kind =
    transaction.kind === 'income' || transaction.kind === 'expense' ? transaction.kind : 'transfer'
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Editar ${KIND_LABEL[transaction.kind].toLowerCase()}`}
      size="md"
    >
      <MovementForm initialKind={kind} editing={transaction} onDone={onClose} />
      <Attachments transactionId={transaction.id} />
    </Dialog>
  )
}

function Attachments({ transactionId }: { transactionId: number }) {
  const { data } = useQuery(`attachments:${transactionId}`, () =>
    call('attachments.list', { transactionId }),
  )
  const { run, pending } = useMutation()

  const remove = async (id: number, name: string) => {
    if (
      await confirm({
        title: '¿Eliminar el adjunto?',
        message: `Se eliminará «${name}» de Arca.`,
        confirmLabel: 'Eliminar',
      })
    ) {
      await run(() => call('attachments.delete', { id }), 'Adjunto eliminado')
    }
  }

  return (
    <section className="mt-6 border-t pt-5" aria-labelledby="attachments-title">
      <div className="mb-3 flex items-center justify-between">
        <h3 id="attachments-title" className="flex items-center gap-2 font-medium">
          <Paperclip className="size-4" aria-hidden /> Adjuntos
        </h3>
        <Button
          variant="secondary"
          size="sm"
          disabled={pending}
          onClick={() => run(() => call('attachments.add', { transactionId }))}
        >
          <Plus /> Adjuntar archivo
        </Button>
      </div>
      {data && data.length === 0 && (
        <p className="text-muted-foreground text-sm">
          Puedes guardar aquí tickets, facturas o justificantes (PDF o imagen, hasta 10 MB). Se
          guardan cifrados con el resto de tus datos.
        </p>
      )}
      <ul className="flex flex-col divide-y">
        {data?.map((a) => (
          <li key={a.id} className="flex items-center gap-3 py-2">
            <FileText className="text-muted-foreground size-5 shrink-0" aria-hidden />
            <button
              className="min-w-0 flex-1 truncate text-left underline-offset-4 hover:underline"
              onClick={() => run(() => call('attachments.open', { id: a.id }))}
            >
              {a.fileName}
            </button>
            <span className="text-muted-foreground text-sm">{size(a.sizeBytes)}</span>
            <RowMenu
              label={`Acciones de ${a.fileName}`}
              actions={[
                {
                  label: 'Abrir',
                  onSelect: () => void run(() => call('attachments.open', { id: a.id })),
                },
                {
                  label: 'Guardar una copia…',
                  onSelect: () => void run(() => call('attachments.saveAs', { id: a.id })),
                },
                { label: 'Eliminar', danger: true, onSelect: () => void remove(a.id, a.fileName) },
              ]}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}
