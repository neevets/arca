import { z } from 'zod'
import { channel, id, isoMonth, nonNegativeCents, type ColorName, type IconName } from './define'

export type BudgetStatus = 'none' | 'ok' | 'warning' | 'exceeded'

export interface BudgetItemDTO {
  categoryId: number
  name: string
  color: ColorName
  icon: IconName
  isEssential: boolean
  budgetCents: number | null
  /** true when the budget comes from an earlier month (it repeats until changed). */
  inherited: boolean
  spentCents: number
  remainingCents: number
  percent: number
  status: BudgetStatus
}

export interface BudgetOverviewDTO {
  month: string
  items: BudgetItemDTO[]
  totalBudgetCents: number
  totalSpentCents: number
  essentialBudgetCents: number
  essentialSpentCents: number
  nonEssentialBudgetCents: number
  nonEssentialSpentCents: number
  /** Spending in categories without a budget. */
  unbudgetedSpentCents: number
}

export const budgetsContract = {
  'budgets.overview': channel<BudgetOverviewDTO>()(z.object({ month: isoMonth })),
  /** amountCents null removes the budget from that month on. */
  'budgets.set': channel<void>()(
    z.object({ categoryId: id, month: isoMonth, amountCents: nonNegativeCents.nullable() }),
  ),
} as const
