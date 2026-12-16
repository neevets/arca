import { z } from 'zod'
import { channel, id, isoDate, isoMonth, name, notes, positiveCents } from './define'

export const FREQUENCIES = ['weekly', 'monthly', 'quarterly', 'yearly'] as const
export const BILL_TYPES = [
  'rent',
  'electricity',
  'water',
  'gas',
  'internet',
  'phone',
  'transport',
  'insurance',
  'subscription',
  'other',
] as const
export type BillType = (typeof BILL_TYPES)[number]
export type FrequencyName = (typeof FREQUENCIES)[number]

export interface RecurringDTO {
  id: number
  name: string
  kind: 'income' | 'expense'
  amountCents: number
  accountId: number
  accountName: string
  categoryId: number | null
  categoryName: string | null
  frequency: FrequencyName
  interval: number
  startDate: string
  nextDueDate: string
  endDate: string | null
  isBill: boolean
  billType: BillType | null
  autoRegister: boolean
  notes: string | null
  active: boolean
  monthlyEquivalentCents: number
  overdue: boolean
  finished: boolean
}

export const recurringInput = z
  .object({
    name,
    kind: z.enum(['income', 'expense']),
    amountCents: positiveCents,
    accountId: id,
    categoryId: id.nullable(),
    frequency: z.enum(FREQUENCIES),
    interval: z.number().int().min(1).max(24),
    startDate: isoDate,
    endDate: isoDate.nullable(),
    isBill: z.boolean(),
    billType: z.enum(BILL_TYPES).nullable(),
    autoRegister: z.boolean(),
    notes,
  })
  .refine((v) => v.endDate === null || v.endDate >= v.startDate, {
    message: 'La fecha de fin debe ser posterior al inicio.',
    path: ['endDate'],
  })

export type CalendarStatus = 'paid' | 'pending' | 'overdue'

export interface CalendarEntry {
  recurringId: number | null
  debtId: number | null
  name: string
  date: string
  amountCents: number
  kind: 'income' | 'expense'
  isBill: boolean
  billType: BillType | null
  status: CalendarStatus
}

export interface ForecastDTO {
  month: string
  expectedIncomeCents: number
  expectedExpenseCents: number
  paidExpenseCents: number
  pendingExpenseCents: number
  entries: CalendarEntry[]
  /** Gasto medio mensual de todas las facturas activas. */
  monthlyBillsCents: number
}

export const recurringContract = {
  'recurring.list': channel<RecurringDTO[]>()(z.object({ isBill: z.boolean().optional() })),
  'recurring.create': channel<RecurringDTO>()(recurringInput),
  'recurring.update': channel<RecurringDTO>()(z.object({ id, data: recurringInput })),
  'recurring.delete': channel<void>()(z.object({ id })),
  'recurring.setActive': channel<void>()(z.object({ id, active: z.boolean() })),
  /** Registra el próximo vencimiento como pagado/cobrado (con importe real si difiere). */
  'recurring.registerNext': channel<void>()(
    z.object({
      id,
      amountCents: positiveCents.optional(),
      date: isoDate.optional(),
      accountId: id.optional(),
    }),
  ),
  'recurring.skipNext': channel<void>()(z.object({ id })),
  'recurring.forecast': channel<ForecastDTO>()(z.object({ month: isoMonth })),
} as const
