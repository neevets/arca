import type { BudgetStatus } from '@shared/contracts/budgets'
import { percentOf } from '@shared/money'

export const WARNING_PERCENT = 80

export interface BudgetEvaluation {
  status: BudgetStatus
  percent: number
  remainingCents: number
}

/** Compara gasto real con presupuesto. Se considera superado solo si se gasta más del límite. */
export function evaluateBudget(budgetCents: number | null, spentCents: number): BudgetEvaluation {
  if (budgetCents === null) return { status: 'none', percent: 0, remainingCents: 0 }
  const remainingCents = budgetCents - spentCents
  if (budgetCents === 0) {
    return {
      status: spentCents > 0 ? 'exceeded' : 'ok',
      percent: spentCents > 0 ? 100 : 0,
      remainingCents,
    }
  }
  const percent = percentOf(spentCents, budgetCents)
  const status: BudgetStatus =
    spentCents > budgetCents ? 'exceeded' : percent >= WARNING_PERCENT ? 'warning' : 'ok'
  return { status, percent, remainingCents }
}

const SEVERITY: Record<BudgetStatus, number> = { none: 0, ok: 1, warning: 2, exceeded: 3 }

/** Devuelve true si el estado ha empeorado a aviso o superado. */
export function escalated(before: BudgetStatus, after: BudgetStatus): boolean {
  return SEVERITY[after] > SEVERITY[before] && SEVERITY[after] >= SEVERITY.warning
}

export interface BudgetRow {
  categoryId: number
  month: string
  amountCents: number | null
}

/**
 * Presupuesto vigente de cada categoría en `month`: la fila del propio mes o, si no
 * existe, la del mes anterior más reciente. Un importe null significa "sin presupuesto".
 */
export function effectiveBudgets(
  rows: BudgetRow[],
  month: string,
): Map<number, { amountCents: number; inherited: boolean }> {
  const latest = new Map<number, BudgetRow>()
  for (const row of rows) {
    if (row.month > month) continue
    const prev = latest.get(row.categoryId)
    if (!prev || row.month > prev.month) latest.set(row.categoryId, row)
  }
  const out = new Map<number, { amountCents: number; inherited: boolean }>()
  for (const [categoryId, row] of latest) {
    if (row.amountCents !== null) {
      out.set(categoryId, { amountCents: row.amountCents, inherited: row.month !== month })
    }
  }
  return out
}
