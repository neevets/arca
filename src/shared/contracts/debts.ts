import { z } from 'zod'
import { channel, id, isoDate, name, nonNegativeCents, notes, positiveCents } from './define'

export const DEBT_KINDS = ['loan', 'mortgage', 'credit_card', 'personal', 'other'] as const
export type DebtKind = (typeof DEBT_KINDS)[number]

export interface DebtDTO {
  id: number
  name: string
  lender: string | null
  kind: DebtKind
  initialBalanceCents: number
  outstandingCents: number
  interestRateBps: number
  monthlyPaymentCents: number
  startDate: string
  dueDay: number
  accountId: number | null
  notes: string | null
  paidPrincipalCents: number
  paidInterestCents: number
  nextDueDate: string | null
  overdue: boolean
  monthlyInterestCents: number
  remainingMonths: number | null
  payoffDate: string | null
  remainingInterestCents: number | null
  /** The payment does not cover the interest. */
  paymentTooLow: boolean
  progress: number
  paidOff: boolean
  archived: boolean
}

export interface DebtPaymentDTO {
  id: number
  debtId: number
  date: string
  amountCents: number
  principalCents: number
  interestCents: number
  transactionId: number | null
}

export const debtInput = z.object({
  name,
  lender: z.string().trim().max(60).nullable(),
  kind: z.enum(DEBT_KINDS),
  initialBalanceCents: positiveCents,
  /** Annual nominal rate in basis points: 3.5 % = 350. */
  interestRateBps: z.number().int().min(0).max(10_000),
  monthlyPaymentCents: nonNegativeCents,
  startDate: isoDate,
  dueDay: z.number().int().min(1).max(31),
  accountId: id.nullable(),
  notes,
})

export const debtPaymentInput = z.object({
  debtId: id,
  date: isoDate,
  amountCents: positiveCents,
  /** null: computed from the nominal rate. */
  interestCents: nonNegativeCents.nullable(),
  /** When given, the expense is also recorded in that account. */
  accountId: id.nullable(),
})

export const debtsContract = {
  'debts.list': channel<DebtDTO[]>()(z.object({ includeArchived: z.boolean() }).optional()),
  'debts.create': channel<DebtDTO>()(debtInput),
  'debts.update': channel<DebtDTO>()(debtInput.extend({ id })),
  'debts.delete': channel<void>()(z.object({ id })),
  'debts.setArchived': channel<void>()(z.object({ id, archived: z.boolean() })),
  'debts.payments': channel<DebtPaymentDTO[]>()(z.object({ debtId: id })),
  'debts.addPayment': channel<DebtPaymentDTO>()(debtPaymentInput),
  'debts.deletePayment': channel<void>()(z.object({ id })),
  'debts.suggestSplit': channel<{ interestCents: number; principalCents: number }>()(
    z.object({ debtId: id, amountCents: positiveCents }),
  ),
} as const
