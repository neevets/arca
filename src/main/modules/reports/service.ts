import type { PeriodTotals, ReportDTO } from '@shared/contracts/reports'
import type { ColorName } from '@shared/contracts/define'
import { addMonthsToMonth, diffMonths, monthEnd, monthStart, monthsBetween } from '@shared/dates'
import { formatMonth } from '@shared/format'
import { centsToInput, ratio } from '@shared/money'
import type { CategoriesService } from '../categories/service'
import type { DashboardService } from '../dashboard/service'
import type { TransactionsRepository } from '../transactions/repository'

function totals(income: number, expense: number): PeriodTotals {
  return {
    incomeCents: income,
    expenseCents: expense,
    netCents: income - expense,
    savingsRate: income > 0 ? ratio(income - expense, income) : 0,
  }
}

export class ReportsService {
  constructor(
    private readonly transactions: TransactionsRepository,
    private readonly categories: CategoriesService,
    private readonly dashboard: DashboardService,
  ) {}

  private categoryTotals(from: string, to: string): Map<number | null, number> {
    const parentOf = new Map(this.categories.list(true).map((c) => [c.id, c.parentId ?? c.id]))
    const out = new Map<number | null, number>()
    for (const r of this.transactions.expensesByCategory(monthStart(from), monthEnd(to))) {
      const top = r.categoryId === null ? null : (parentOf.get(r.categoryId) ?? null)
      out.set(top, (out.get(top) ?? 0) + r.cents)
    }
    return out
  }

  overview(from: string, to: string): ReportDTO {
    const flows = this.transactions.monthlyFlows(monthStart(from), monthEnd(to))
    const months = monthsBetween(from, to).map((month) => {
      const f = flows.find((x) => x.month === month)
      return { month, ...totals(f?.incomeCents ?? 0, f?.expenseCents ?? 0) }
    })
    const income = months.reduce((a, m) => a + m.incomeCents, 0)
    const expense = months.reduce((a, m) => a + m.expenseCents, 0)

    const length = diffMonths(from, to) + 1
    const prevTo = addMonthsToMonth(from, -1)
    const prevFrom = addMonthsToMonth(from, -length)
    const prevFlows = this.transactions.monthlyFlows(monthStart(prevFrom), monthEnd(prevTo))
    const previous = totals(
      prevFlows.reduce((a, f) => a + f.incomeCents, 0),
      prevFlows.reduce((a, f) => a + f.expenseCents, 0),
    )

    const byId = new Map(this.categories.list(true).map((c) => [c.id, c]))
    const current = this.categoryTotals(from, to)
    const before = this.categoryTotals(prevFrom, prevTo)
    const keys = new Set([...current.keys(), ...before.keys()])
    const categories = [...keys]
      .map((categoryId) => {
        const c = categoryId === null ? undefined : byId.get(categoryId)
        const amountCents = current.get(categoryId) ?? 0
        return {
          categoryId,
          name: c?.name ?? 'Sin categoría',
          color: (c?.color ?? 'slate') as ColorName,
          amountCents,
          share: expense > 0 ? ratio(amountCents, expense) : 0,
          previousCents: before.get(categoryId) ?? 0,
        }
      })
      .sort((a, b) => b.amountCents - a.amountCents || b.previousCents - a.previousCents)

    return {
      from,
      to,
      months,
      totals: totals(income, expense),
      previous: { ...previous, from: prevFrom, to: prevTo },
      netWorth: this.dashboard.netWorthHistory(from, to),
      categories,
    }
  }

  /** Informe en filas para CSV (formato numérico es-ES). */
  toRows(report: ReportDTO): string[][] {
    const pct = (r: number) => `${(r * 100).toFixed(1).replace('.', ',')} %`
    const rows: string[][] = [
      ['Mes', 'Ingresos', 'Gastos', 'Ahorro', 'Tasa de ahorro', 'Patrimonio neto'],
    ]
    for (const m of report.months) {
      const nw = report.netWorth.find((n) => n.month === m.month)?.netWorthCents ?? 0
      rows.push([
        formatMonth(m.month),
        centsToInput(m.incomeCents),
        centsToInput(m.expenseCents),
        centsToInput(m.netCents),
        pct(m.savingsRate),
        centsToInput(nw),
      ])
    }
    rows.push([
      'Total',
      centsToInput(report.totals.incomeCents),
      centsToInput(report.totals.expenseCents),
      centsToInput(report.totals.netCents),
      pct(report.totals.savingsRate),
      '',
    ])
    rows.push([])
    rows.push(['Categoría', 'Gasto', '% del total', 'Periodo anterior'])
    for (const c of report.categories)
      rows.push([c.name, centsToInput(c.amountCents), pct(c.share), centsToInput(c.previousCents)])
    return rows
  }
}
