import { z } from 'zod'
import { channel, isoMonth, type ColorName } from './define'

export interface PeriodTotals {
  incomeCents: number
  expenseCents: number
  netCents: number
  savingsRate: number
}

export interface ReportDTO {
  from: string
  to: string
  months: (PeriodTotals & { month: string })[]
  totals: PeriodTotals
  previous: PeriodTotals & { from: string; to: string }
  netWorth: { month: string; netWorthCents: number }[]
  categories: {
    categoryId: number | null
    name: string
    color: ColorName
    amountCents: number
    share: number
    previousCents: number
  }[]
}

const range = z
  .object({ from: isoMonth, to: isoMonth })
  .refine((v) => v.from <= v.to, { message: 'El inicio debe ser anterior al final.', path: ['to'] })

export const reportsContract = {
  'reports.overview': channel<ReportDTO>()(range),
  'reports.exportCsv': channel<{ file: string } | null>()(range),
  'reports.exportPdf': channel<{ file: string } | null>()(
    z.object({ suggestedName: z.string().trim().min(1).max(80) }),
  ),
} as const
