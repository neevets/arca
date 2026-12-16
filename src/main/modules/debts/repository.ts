import { and, asc, desc, eq, isNull, lte, sql } from 'drizzle-orm'
import type { Ctx } from '../../core/context'
import { debtPayments, debts } from '../../core/db/schema'

export type DebtRow = typeof debts.$inferSelect
export type DebtPaymentRow = typeof debtPayments.$inferSelect

export class DebtsRepository {
  constructor(private readonly ctx: Ctx) {}

  list(
    includeArchived = false,
  ): (DebtRow & {
    paidPrincipalCents: number
    paidInterestCents: number
    lastPaymentDate: string | null
  })[] {
    return this.ctx.db
      .select({
        id: debts.id,
        name: debts.name,
        lender: debts.lender,
        kind: debts.kind,
        initialBalanceCents: debts.initialBalanceCents,
        interestRateBps: debts.interestRateBps,
        monthlyPaymentCents: debts.monthlyPaymentCents,
        startDate: debts.startDate,
        dueDay: debts.dueDay,
        accountId: debts.accountId,
        notes: debts.notes,
        createdAt: debts.createdAt,
        paidOffAt: debts.paidOffAt,
        archivedAt: debts.archivedAt,
        paidPrincipalCents: sql<number>`coalesce(sum(${debtPayments.principalCents}), 0)`,
        paidInterestCents: sql<number>`coalesce(sum(${debtPayments.interestCents}), 0)`,
        lastPaymentDate: sql<string | null>`max(${debtPayments.date})`,
      })
      .from(debts)
      .leftJoin(debtPayments, eq(debtPayments.debtId, debts.id))
      .where(includeArchived ? undefined : isNull(debts.archivedAt))
      .groupBy(debts.id)
      .orderBy(asc(debts.id))
      .all()
  }

  find(id: number): DebtRow | null {
    return this.ctx.db.select().from(debts).where(eq(debts.id, id)).get() ?? null
  }

  insert(values: typeof debts.$inferInsert): number {
    return this.ctx.db.insert(debts).values(values).returning({ id: debts.id }).get().id
  }

  update(id: number, values: Partial<typeof debts.$inferInsert>): void {
    this.ctx.db.update(debts).set(values).where(eq(debts.id, id)).run()
  }

  delete(id: number): void {
    this.ctx.db.delete(debts).where(eq(debts.id, id)).run()
  }

  payments(debtId: number): DebtPaymentRow[] {
    return this.ctx.db
      .select()
      .from(debtPayments)
      .where(eq(debtPayments.debtId, debtId))
      .orderBy(desc(debtPayments.date), desc(debtPayments.id))
      .all()
  }

  findPayment(id: number): DebtPaymentRow | null {
    return this.ctx.db.select().from(debtPayments).where(eq(debtPayments.id, id)).get() ?? null
  }

  insertPayment(values: typeof debtPayments.$inferInsert): number {
    return this.ctx.db.insert(debtPayments).values(values).returning({ id: debtPayments.id }).get()
      .id
  }

  deletePayment(id: number): void {
    this.ctx.db.delete(debtPayments).where(eq(debtPayments.id, id)).run()
  }

  paidPrincipal(debtId: number): number {
    return (
      this.ctx.db
        .select({ v: sql<number>`coalesce(sum(${debtPayments.principalCents}), 0)` })
        .from(debtPayments)
        .where(eq(debtPayments.debtId, debtId))
        .get()?.v ?? 0
    )
  }

  /** Deuda pendiente total al final de `date`. */
  outstandingAt(date: string): number {
    const registered =
      this.ctx.db
        .select({ v: sql<number>`coalesce(sum(${debts.initialBalanceCents}), 0)` })
        .from(debts)
        .where(lte(debts.startDate, date))
        .get()?.v ?? 0
    const paid =
      this.ctx.db
        .select({ v: sql<number>`coalesce(sum(${debtPayments.principalCents}), 0)` })
        .from(debtPayments)
        .innerJoin(debts, eq(debts.id, debtPayments.debtId))
        .where(and(lte(debtPayments.date, date), lte(debts.startDate, date)))
        .get()?.v ?? 0
    return Math.max(0, registered - paid)
  }
}
