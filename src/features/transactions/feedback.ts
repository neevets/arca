import type { TransactionDTO } from '@shared/contracts/transactions'
import { formatMoney } from '@shared/money'
import { call } from '@/lib/api'
import { undoAction } from '@/lib/hooks'
import { useUi } from '@/lib/store'

/** Key of a movement's row (both legs of a transfer share it), for the saved glow. */
export function savedKey(t: Pick<TransactionDTO, 'id' | 'transferId'>): string {
  return t.transferId ? `transfer:${t.transferId}` : `tx:${t.id}`
}

/** Second line of a movement's toast: what and where, so it can be checked at a glance. */
export function describe(t: TransactionDTO): string {
  const amount = formatMoney(Math.abs(t.amountCents), useUi.getState().currency)
  if (t.kind === 'transfer') {
    const [from, to] =
      t.amountCents < 0
        ? [t.accountName, t.counterpartAccountName]
        : [t.counterpartAccountName, t.accountName]
    return `${amount} de ${from ?? 'otra cuenta'} a ${to ?? 'otra cuenta'}`
  }
  const what = t.description || t.categoryName || 'Sin categoría'
  return `${amount}, ${what}, ${t.accountName}`
}

/**
 * Whether a deleted movement can be put back exactly as it was. Attachments are deleted
 * with it and a bill's payment also moves the bill, so those are not offered.
 */
export function canRestore(t: TransactionDTO): boolean {
  return (
    (t.kind === 'income' || t.kind === 'expense' || t.kind === 'transfer') &&
    t.attachmentCount === 0 &&
    t.recurringId === null
  )
}

function transferEnds(t: TransactionDTO): { fromAccountId: number; toAccountId: number } {
  const other = t.counterpartAccountId!
  return t.amountCents < 0
    ? { fromAccountId: t.accountId, toAccountId: other }
    : { fromAccountId: other, toAccountId: t.accountId }
}

function fields(t: TransactionDTO) {
  return {
    amountCents: Math.abs(t.amountCents),
    date: t.date,
    description: t.description,
    notes: t.notes,
  }
}

/** Creates the movement again, for undoing a delete. */
export async function recreate(t: TransactionDTO): Promise<TransactionDTO> {
  if (t.kind === 'transfer') {
    return call('transactions.createTransfer', { ...fields(t), ...transferEnds(t) })
  }
  const res = await call('transactions.create', {
    ...fields(t),
    kind: t.kind === 'income' ? 'income' : 'expense',
    accountId: t.accountId,
    categoryId: t.categoryId,
  })
  return res.transaction
}

/** Puts an edited movement back as it was before the edit. */
export function revert(before: TransactionDTO): Promise<TransactionDTO> {
  if (before.kind === 'transfer') {
    return call('transactions.updateTransfer', {
      ...fields(before),
      ...transferEnds(before),
      transferId: before.transferId!,
    })
  }
  return call('transactions.update', {
    ...fields(before),
    id: before.id,
    kind: before.kind === 'income' ? 'income' : 'expense',
    accountId: before.accountId,
    categoryId: before.categoryId,
  })
}

/** Toast for a movement just created, with a button that deletes it again. */
export function announceCreated(t: TransactionDTO) {
  const ui = useUi.getState()
  ui.markSaved(savedKey(t))
  ui.toast(
    t.kind === 'transfer'
      ? 'Transferencia guardada'
      : t.kind === 'income'
        ? 'Ingreso guardado'
        : 'Gasto guardado',
    'success',
    {
      detail: describe(t),
      action: undoAction(() => call('transactions.delete', { id: t.id }), {
        done: 'Movimiento deshecho',
      }),
    },
  )
}

/** Toast for a movement just edited, with a button that restores the previous version. */
export function announceUpdated(before: TransactionDTO, after: TransactionDTO) {
  const ui = useUi.getState()
  ui.markSaved(savedKey(after))
  ui.toast(
    after.kind === 'transfer' ? 'Transferencia actualizada' : 'Movimiento actualizado',
    'success',
    {
      detail: describe(after),
      action: undoAction(() => revert(before), {
        done: 'Cambios deshechos',
        savedKey: savedKey,
      }),
    },
  )
}

/** Toast for a movement just deleted, with a button that puts it back when possible. */
export function announceDeleted(t: TransactionDTO) {
  useUi
    .getState()
    .toast(t.kind === 'transfer' ? 'Transferencia eliminada' : 'Movimiento eliminado', 'success', {
      detail: describe(t),
      action: canRestore(t)
        ? undoAction(() => recreate(t), { done: 'Movimiento recuperado', savedKey: savedKey })
        : undefined,
    })
}
