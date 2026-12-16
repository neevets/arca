import { and, eq } from 'drizzle-orm'
import type { Ctx } from '../../core/context'
import { budgets } from '../../core/db/schema'
import type { BudgetRow } from './domain'

export class BudgetsRepository {
  constructor(private readonly ctx: Ctx) {}

  all(): BudgetRow[] {
    return this.ctx.db
      .select({
        categoryId: budgets.categoryId,
        month: budgets.month,
        amountCents: budgets.amountCents,
      })
      .from(budgets)
      .all()
  }

  upsert(categoryId: number, month: string, amountCents: number | null): void {
    this.ctx.db
      .insert(budgets)
      .values({ categoryId, month, amountCents })
      .onConflictDoUpdate({ target: [budgets.categoryId, budgets.month], set: { amountCents } })
      .run()
  }

  delete(categoryId: number, month: string): void {
    this.ctx.db
      .delete(budgets)
      .where(and(eq(budgets.categoryId, categoryId), eq(budgets.month, month)))
      .run()
  }
}
