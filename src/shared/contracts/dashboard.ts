import { z } from 'zod'
import type { AccountType } from './accounts'
import type { BudgetStatus } from './budgets'
import { channel, isoMonth, type ColorName } from './define'

export interface MonthFlow {
  month: string
  incomeCents: number
  expenseCents: number
}

export interface UpcomingPayment {
  source: 'bill' | 'recurring' | 'debt'
  sourceId: number
  name: string
  dueDate: string
  amountCents: number
  overdue: boolean
}

export interface DashboardDTO {
  month: string
  netWorthCents: number
  availableCents: number
  liquidCents: number
  reservedCents: number
  debtCents: number
  /** Lo reservado supera el dinero líquido: hay dinero apartado que ya no existe. */
  overReserved: boolean
  accounts: {
    id: number
    name: string
    type: AccountType
    color: ColorName
    balanceCents: number
  }[]
  monthIncomeCents: number
  monthExpenseCents: number
  savingCapacityCents: number
  avgSavingCapacityCents: number
  savingsRate: number
  emergency: { balanceCents: number; targetCents: number; monthsCovered: number; progress: number }
  upcoming: UpcomingPayment[]
  netWorthHistory: { month: string; netWorthCents: number }[]
  expensesByCategory: {
    categoryId: number | null
    name: string
    color: ColorName
    amountCents: number
  }[]
  monthComparison: MonthFlow[]
  budgetAlerts: { categoryId: number; name: string; percent: number; status: BudgetStatus }[]
  hasData: boolean
}

export const dashboardContract = {
  'dashboard.summary': channel<DashboardDTO>()(z.object({ month: isoMonth })),
} as const
