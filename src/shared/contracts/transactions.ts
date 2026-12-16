import { z } from 'zod'
import type { AdjustmentReason } from './accounts'
import {
  channel,
  description,
  id,
  isoDate,
  nonNegativeCents,
  notes,
  positiveCents,
  type ColorName,
  type IconName,
} from './define'

export const TRANSACTION_KINDS = ['opening', 'income', 'expense', 'transfer', 'adjustment'] as const
export type TransactionKind = (typeof TRANSACTION_KINDS)[number]

export interface TransactionDTO {
  id: number
  accountId: number
  accountName: string
  kind: TransactionKind
  /** Con signo desde el punto de vista de la cuenta. */
  amountCents: number
  date: string
  categoryId: number | null
  categoryName: string | null
  categoryColor: ColorName | null
  categoryIcon: IconName | null
  description: string
  notes: string | null
  transferId: string | null
  counterpartAccountId: number | null
  counterpartAccountName: string | null
  adjustmentReason: AdjustmentReason | null
  recurringId: number | null
  attachmentCount: number
}

export const transactionFilters = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  accountId: id.optional(),
  /** Incluye las subcategorías. */
  categoryId: id.optional(),
  kinds: z.array(z.enum(TRANSACTION_KINDS)).max(5).optional(),
  minCents: nonNegativeCents.optional(),
  maxCents: nonNegativeCents.optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).default(0),
})
export type TransactionFilters = z.input<typeof transactionFilters>

export interface TransactionListResult {
  items: TransactionDTO[]
  total: number
  incomeCents: number
  expenseCents: number
}

export const movementInput = z.object({
  kind: z.enum(['income', 'expense']),
  accountId: id,
  amountCents: positiveCents,
  date: isoDate,
  categoryId: id.nullable(),
  description,
  notes,
})

export const transferInput = z
  .object({
    fromAccountId: id,
    toAccountId: id,
    amountCents: positiveCents,
    date: isoDate,
    description,
    notes,
  })
  .refine((v) => v.fromAccountId !== v.toAccountId, {
    message: 'Elige dos cuentas distintas.',
    path: ['toAccountId'],
  })

export interface CreateMovementResult {
  transaction: TransactionDTO
  /** Presupuestos que esta operación ha llevado al 80 % o por encima del 100 %. */
  budgetAlerts: { categoryName: string; percent: number; exceeded: boolean }[]
}

export const transactionsContract = {
  'transactions.list': channel<TransactionListResult>()(transactionFilters),
  'transactions.get': channel<TransactionDTO>()(z.object({ id })),
  'transactions.create': channel<CreateMovementResult>()(movementInput),
  'transactions.update': channel<TransactionDTO>()(movementInput.extend({ id })),
  'transactions.delete': channel<void>()(z.object({ id })),
  'transactions.createTransfer': channel<TransactionDTO>()(transferInput),
  'transactions.updateTransfer': channel<TransactionDTO>()(
    z
      .object({
        transferId: z.string().uuid(),
        fromAccountId: id,
        toAccountId: id,
        amountCents: positiveCents,
        date: isoDate,
        description,
        notes,
      })
      .refine((v) => v.fromAccountId !== v.toAccountId, {
        message: 'Elige dos cuentas distintas.',
        path: ['toAccountId'],
      }),
  ),
  'transactions.recentDescriptions': channel<
    { description: string; categoryId: number | null; kind: 'income' | 'expense' }[]
  >()(z.object({ kind: z.enum(['income', 'expense']) })),
} as const
