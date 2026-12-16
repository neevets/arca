import { useState, type FormEvent } from 'react'
import { todayISO } from '@shared/dates'
import { formatDate } from '@shared/format'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RowMenu, Segmented } from '@/components/ui/misc'
import { MoneyInput, useMoneyField } from '@/components/money'
import { call } from '@/lib/api'
import { useMoney } from '@/lib/format'
import { useMutation, useQuery } from '@/lib/hooks'
import { cn } from '@/lib/utils'

/** Historial de aportaciones y retiradas de un fondo u objetivo. */
export function PotHistory({ potId, emptyText }: { potId: number; emptyText: string }) {
  const { data } = useQuery(`pot:${potId}`, () => call('pots.movements', { potId }))
  const fmt = useMoney()
  const { attempt } = useMutation()

  const remove = async (id: number) => {
    if (
      await confirm({
        title: '¿Eliminar este movimiento?',
        message: 'El dinero apartado se recalculará.',
        confirmLabel: 'Eliminar',
      })
    ) {
      await attempt(() => call('pots.deleteMovement', { id }), 'Movimiento eliminado')
    }
  }

  if (!data) return null
  if (data.length === 0) return <p className="text-muted-foreground py-4 text-sm">{emptyText}</p>
  return (
    <ul className="divide-y">
      {data.map((m) => (
        <li key={m.id} className="flex items-center gap-3 py-2.5">
          <span className="num text-muted-foreground w-24 shrink-0 text-sm">
            {formatDate(m.date)}
          </span>
          <span className="min-w-0 flex-1 truncate">
            {m.note || (m.amountCents > 0 ? 'Aportación' : 'Retirada')}
          </span>
          <span className={cn('num font-medium', m.amountCents > 0 && 'text-positive')}>
            {fmt(m.amountCents, { signed: true })}
          </span>
          <RowMenu
            label="Acciones del movimiento"
            actions={[{ label: 'Eliminar', danger: true, onSelect: () => void remove(m.id) }]}
          />
        </li>
      ))}
    </ul>
  )
}

export function PotMovementDialog({
  potId,
  title,
  initial = 'in',
  balanceCents,
  onClose,
}: {
  potId: number
  title: string
  initial?: 'in' | 'out'
  balanceCents: number
  onClose(): void
}) {
  const fmt = useMoney()
  const { run, pending } = useMutation()
  const [direction, setDirection] = useState<'in' | 'out'>(initial)
  const amount = useMoneyField()
  const [date, setDate] = useState(todayISO())
  const [note, setNote] = useState('')
  const [touched, setTouched] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (amount.error || amount.cents === null) return
    const ok = await run(
      () =>
        call('pots.addMovement', {
          potId,
          amountCents: direction === 'in' ? amount.cents! : -amount.cents!,
          date,
          note: note.trim() || null,
        }),
      direction === 'in' ? 'Dinero apartado' : 'Dinero retirado',
    )
    if (ok) onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      description="No se mueve dinero entre cuentas: solo cambia cuánto está reservado y cuánto queda disponible para gastar."
      size="sm"
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Segmented
          label="Tipo"
          value={direction}
          onChange={setDirection}
          options={[
            { value: 'in', label: 'Apartar' },
            { value: 'out', label: 'Retirar' },
          ]}
        />
        <Field
          label="Cantidad"
          error={touched ? amount.error : undefined}
          hint={direction === 'out' ? `Hay ${fmt(balanceCents)} apartados.` : undefined}
        >
          <MoneyInput autoFocus value={amount.text} onValueChange={amount.setText} />
        </Field>
        <Field label="Fecha">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Nota (opcional)">
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={200}
            placeholder={direction === 'out' ? 'Reparación del coche…' : ''}
          />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={pending}>
            {direction === 'in' ? 'Apartar' : 'Retirar'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
