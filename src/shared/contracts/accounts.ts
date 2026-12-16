import { z } from 'zod'
import { channel, color, id, isoDate, cents, name, notes, type ColorName } from './define'

export const ACCOUNT_TYPES = ['checking', 'cash', 'savings', 'deposit', 'other'] as const
export type AccountType = (typeof ACCOUNT_TYPES)[number]

export const ADJUSTMENT_REASONS = ['loss', 'theft', 'error', 'other'] as const
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number]

export interface AccountDTO {
  id: number
  name: string
  type: AccountType
  isLiquid: boolean
  color: ColorName
  sortOrder: number
  archived: boolean
  balanceCents: number
  transactionCount: number
  createdAt: string
}

export const accountInput = z.object({
  name,
  type: z.enum(ACCOUNT_TYPES),
  isLiquid: z.boolean(),
  color,
})

export const createAccountInput = accountInput.extend({
  openingBalanceCents: cents,
  openingDate: isoDate,
})

export const adjustBalanceInput = z.object({
  accountId: id,
  /** set: the account ends with this balance; delta: this amount is added (or subtracted). */
  mode: z.enum(['set', 'delta']),
  amountCents: cents,
  reason: z.enum(ADJUSTMENT_REASONS),
  date: isoDate,
  notes,
})

export const accountsContract = {
  'accounts.list': channel<AccountDTO[]>()(z.object({ includeArchived: z.boolean() }).optional()),
  'accounts.create': channel<AccountDTO>()(createAccountInput),
  'accounts.update': channel<AccountDTO>()(accountInput.extend({ id })),
  'accounts.setArchived': channel<void>()(z.object({ id, archived: z.boolean() })),
  'accounts.delete': channel<void>()(z.object({ id })),
  'accounts.reorder': channel<void>()(z.object({ ids: z.array(id).max(500) })),
  'accounts.adjustBalance': channel<void>()(adjustBalanceInput),
} as const
