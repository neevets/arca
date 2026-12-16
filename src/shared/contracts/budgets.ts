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
  /** true si el presupuesto viene de un mes anterior (se repite hasta que se cambie). */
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
  /** Gasto en categorías sin presupuesto. */
  unbudgetedSpentCents: number
}

export const budgetsContract = {
  'budgets.overview': channel<BudgetOverviewDTO>()(z.object({ month: isoMonth })),
  /** amountCents null elimina el presupuesto desde ese mes en adelante. */
  'budgets.set': channel<void>()(
    z.object({ categoryId: id, month: isoMonth, amountCents: nonNegativeCents.nullable() }),
  ),
} as const
