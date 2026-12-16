import type { DashboardDTO, UpcomingPayment } from '@shared/contracts/dashboard'
import type { ColorName } from '@shared/contracts/define'
import { addDays, addMonthsToMonth, monthEnd, monthStart, monthOf } from '@shared/dates'
import { ratio } from '@shared/money'
import type { Ctx } from '../../core/context'
import type { AccountsService } from '../accounts/service'
import type { BudgetsService } from '../budgets/service'
import type { CategoriesService } from '../categories/service'
import type { DebtsRepository } from '../debts/repository'
import type { DebtsService } from '../debts/service'
import type { PotsService } from '../pots/service'
import type { RecurringService } from '../recurring/service'
import type { TransactionsRepository } from '../transactions/repository'
import type { WealthService } from '../wealth/service'

const UPCOMING_DAYS = 30
const HISTORY_MONTHS = 12
const COMPARISON_MONTHS = 6

export class DashboardService {
  constructor(
    private readonly ctx: Ctx,
    private readonly accounts: AccountsService,
    private readonly categories: CategoriesService,
    private readonly transactions: TransactionsRepository,
    private readonly budgets: BudgetsService,
    private readonly pots: PotsService,
    private readonly wealth: WealthService,
    private readonly recurring: RecurringService,
    private readonly debts: DebtsService,
    private readonly debtsRepo: DebtsRepository,
  ) {}

  /** Patrimonio neto al final de cada mes, reconstruido desde los movimientos. */
  netWorthHistory(from: string, to: string): { month: string; netWorthCents: number }[] {
    const changes = this.transactions.monthlyNetChange()
    const out: { month: string; netWorthCents: number }[] = []
    let running = changes.filter((c) => c.month < from).reduce((a, c) => a + c.cents, 0)
    const byMonth = new Map(changes.map((c) => [c.month, c.cents]))
    for (let m = from; m <= to; m = addMonthsToMonth(m, 1)) {
      running += byMonth.get(m) ?? 0
      out.push({ month: m, netWorthCents: running - this.debtsRepo.outstandingAt(monthEnd(m)) })
    }
    return out
  }

  upcoming(): UpcomingPayment[] {
    const today = this.ctx.today()
    const limit = addDays(today, UPCOMING_DAYS)
    const items: UpcomingPayment[] = []
    for (const r of this.recurring.list()) {
      if (!r.active || r.finished || r.kind !== 'expense' || r.nextDueDate > limit) continue
      items.push({
        source: r.isBill ? 'bill' : 'recurring',
        sourceId: r.id,
        name: r.name,
        dueDate: r.nextDueDate,
        amountCents: r.amountCents,
        overdue: r.nextDueDate < today,
      })
    }
    for (const d of this.debts.list()) {
      if (!d.nextDueDate || d.nextDueDate > limit) continue
      items.push({
        source: 'debt',
        sourceId: d.id,
        name: d.name,
        dueDate: d.nextDueDate,
        amountCents: d.monthlyPaymentCents,
        overdue: d.overdue,
      })
    }
    return items.sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  }

  summary(month: string): DashboardDTO {
    const w = this.wealth.snapshot()
    const flows = this.transactions.monthlyFlows(
      monthStart(addMonthsToMonth(month, -(COMPARISON_MONTHS - 1))),
      monthEnd(month),
    )
    const flowOf = (m: string) =>
      flows.find((f) => f.month === m) ?? { month: m, incomeCents: 0, expenseCents: 0 }
    const current = flowOf(month)
    const previous3 = [1, 2, 3].map((n) => flowOf(addMonthsToMonth(month, -n)))
    const avgSaving = Math.round(
      previous3.reduce((a, f) => a + f.incomeCents - f.expenseCents, 0) / 3,
    )

    const allCategories = this.categories.list(true)
    const parentOf = new Map(allCategories.map((c) => [c.id, c.parentId ?? c.id]))
    const byId = new Map(allCategories.map((c) => [c.id, c]))
    const grouped = new Map<number | null, number>()
    for (const row of this.transactions.expensesByCategory(monthStart(month), monthEnd(month))) {
      const top = row.categoryId === null ? null : (parentOf.get(row.categoryId) ?? null)
      grouped.set(top, (grouped.get(top) ?? 0) + row.cents)
    }
    const expensesByCategory = [...grouped.entries()]
      .map(([categoryId, amountCents]) => {
        const c = categoryId === null ? undefined : byId.get(categoryId)
        return {
          categoryId,
          name: c?.name ?? 'Sin categoría',
          color: (c?.color ?? 'slate') as ColorName,
          amountCents,
        }
      })
      .sort((a, b) => b.amountCents - a.amountCents)

    const emergency = this.pots.emergency()
    const budget = this.budgets.overview(month)
    const accounts = this.accounts.list()

    return {
      month,
      netWorthCents: w.netWorthCents,
      availableCents: w.availableCents,
      liquidCents: w.liquidCents,
      reservedCents: w.reservedCents,
      debtCents: w.debtCents,
      overReserved: w.reservedCents > 0 && w.availableCents < 0,
      accounts: accounts.map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        color: a.color,
        balanceCents: a.balanceCents,
      })),
      monthIncomeCents: current.incomeCents,
      monthExpenseCents: current.expenseCents,
      savingCapacityCents: current.incomeCents - current.expenseCents,
      avgSavingCapacityCents: avgSaving,
      savingsRate:
        current.incomeCents > 0
          ? ratio(current.incomeCents - current.expenseCents, current.incomeCents)
          : 0,
      emergency: {
        balanceCents: emergency.balanceCents,
        targetCents: emergency.targetCents,
        monthsCovered: emergency.monthsCovered,
        progress: emergency.progress,
      },
      upcoming: this.upcoming(),
      netWorthHistory: this.netWorthHistory(addMonthsToMonth(month, -(HISTORY_MONTHS - 1)), month),
      expensesByCategory,
      monthComparison: Array.from({ length: COMPARISON_MONTHS }, (_, i) =>
        flowOf(addMonthsToMonth(month, i - (COMPARISON_MONTHS - 1))),
      ),
      budgetAlerts: budget.items
        .filter((i) => i.status === 'warning' || i.status === 'exceeded')
        .map((i) => ({
          categoryId: i.categoryId,
          name: i.name,
          percent: i.percent,
          status: i.status,
        })),
      hasData: accounts.length > 0 || this.transactions.count() > 0,
    }
  }

  currentMonth(): string {
    return monthOf(this.ctx.today())
  }
}
