import type { BudgetItemDTO, BudgetOverviewDTO, BudgetStatus } from '@shared/contracts/budgets'
import { monthEnd, monthStart } from '@shared/dates'
import { businessRule } from '../../core/errors'
import type { CategoriesService } from '../categories/service'
import type { TransactionsRepository } from '../transactions/repository'
import { effectiveBudgets, evaluateBudget } from './domain'
import type { BudgetsRepository } from './repository'

export class BudgetsService {
  constructor(
    private readonly repo: BudgetsRepository,
    private readonly categories: CategoriesService,
    private readonly transactions: TransactionsRepository,
  ) {}

  /** Gasto del mes agrupado por categoría principal (las subcategorías suman en su padre). */
  private spentByTopLevel(month: string): {
    byCategory: Map<number, number>
    uncategorized: number
  } {
    const all = this.categories.list(true)
    const parentOf = new Map(all.map((c) => [c.id, c.parentId ?? c.id]))
    const byCategory = new Map<number, number>()
    let uncategorized = 0
    for (const row of this.transactions.expensesByCategory(monthStart(month), monthEnd(month))) {
      const top = row.categoryId === null ? undefined : parentOf.get(row.categoryId)
      if (top === undefined) uncategorized += row.cents
      else byCategory.set(top, (byCategory.get(top) ?? 0) + row.cents)
    }
    return { byCategory, uncategorized }
  }

  overview(month: string): BudgetOverviewDTO {
    const effective = effectiveBudgets(this.repo.all(), month)
    const { byCategory, uncategorized } = this.spentByTopLevel(month)
    const topLevel = this.categories
      .list(true)
      .filter((c) => c.kind === 'expense' && c.parentId === null)
      .filter((c) => !c.archived || effective.has(c.id) || byCategory.has(c.id))

    const items: BudgetItemDTO[] = topLevel.map((c) => {
      const budget = effective.get(c.id) ?? null
      const spentCents = byCategory.get(c.id) ?? 0
      const ev = evaluateBudget(budget?.amountCents ?? null, spentCents)
      return {
        categoryId: c.id,
        name: c.name,
        color: c.color,
        icon: c.icon,
        isEssential: c.isEssential,
        budgetCents: budget?.amountCents ?? null,
        inherited: budget?.inherited ?? false,
        spentCents,
        remainingCents: ev.remainingCents,
        percent: ev.percent,
        status: ev.status,
      }
    })

    const sum = (list: BudgetItemDTO[], f: (i: BudgetItemDTO) => number) =>
      list.reduce((a, i) => a + f(i), 0)
    const budgeted = items.filter((i) => i.budgetCents !== null)
    const essential = budgeted.filter((i) => i.isEssential)
    const nonEssential = budgeted.filter((i) => !i.isEssential)
    return {
      month,
      items,
      totalBudgetCents: sum(budgeted, (i) => i.budgetCents ?? 0),
      totalSpentCents: sum(budgeted, (i) => i.spentCents),
      essentialBudgetCents: sum(essential, (i) => i.budgetCents ?? 0),
      essentialSpentCents: sum(essential, (i) => i.spentCents),
      nonEssentialBudgetCents: sum(nonEssential, (i) => i.budgetCents ?? 0),
      nonEssentialSpentCents: sum(nonEssential, (i) => i.spentCents),
      unbudgetedSpentCents:
        sum(
          items.filter((i) => i.budgetCents === null),
          (i) => i.spentCents,
        ) + uncategorized,
    }
  }

  statusFor(
    categoryId: number,
    month: string,
  ): { name: string; status: BudgetStatus; percent: number } | null {
    const top = this.categories.topLevelOf(categoryId)
    const item = this.overview(month).items.find((i) => i.categoryId === top)
    return item ? { name: item.name, status: item.status, percent: item.percent } : null
  }

  set(categoryId: number, month: string, amountCents: number | null): void {
    const category = this.categories.get(categoryId)
    if (category.kind !== 'expense' || category.parentId !== null) {
      throw businessRule('Los presupuestos se definen sobre categorías principales de gasto.')
    }
    this.repo.upsert(categoryId, month, amountCents)
  }

  /** Suma de los presupuestos esenciales vigentes en el mes. */
  essentialBudgetTotal(month: string): number {
    return this.overview(month).essentialBudgetCents
  }
}
