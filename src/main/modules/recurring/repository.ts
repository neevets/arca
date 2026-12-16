import { and, asc, eq, gte, isNotNull, lte } from 'drizzle-orm'
import type { Ctx } from '../../core/context'
import { accounts, categories, recurringItems, transactions } from '../../core/db/schema'

export type RecurringRow = typeof recurringItems.$inferSelect & {
  accountName: string
  categoryName: string | null
}

export class RecurringRepository {
  constructor(private readonly ctx: Ctx) {}

  private select() {
    return this.ctx.db
      .select({
        id: recurringItems.id,
        name: recurringItems.name,
        kind: recurringItems.kind,
        amountCents: recurringItems.amountCents,
        accountId: recurringItems.accountId,
        categoryId: recurringItems.categoryId,
        frequency: recurringItems.frequency,
        interval: recurringItems.interval,
        startDate: recurringItems.startDate,
        nextDueDate: recurringItems.nextDueDate,
        endDate: recurringItems.endDate,
        isBill: recurringItems.isBill,
        billType: recurringItems.billType,
        autoRegister: recurringItems.autoRegister,
        notes: recurringItems.notes,
        active: recurringItems.active,
        createdAt: recurringItems.createdAt,
        accountName: accounts.name,
        categoryName: categories.name,
      })
      .from(recurringItems)
      .innerJoin(accounts, eq(accounts.id, recurringItems.accountId))
      .leftJoin(categories, eq(categories.id, recurringItems.categoryId))
  }

  list(isBill?: boolean): RecurringRow[] {
    return this.select()
      .where(isBill === undefined ? undefined : eq(recurringItems.isBill, isBill))
      .orderBy(asc(recurringItems.nextDueDate), asc(recurringItems.name))
      .all()
  }

  find(id: number): RecurringRow | null {
    return this.select().where(eq(recurringItems.id, id)).get() ?? null
  }

  dueForAutoRegister(today: string): RecurringRow[] {
    return this.select()
      .where(
        and(
          eq(recurringItems.active, true),
          eq(recurringItems.autoRegister, true),
          lte(recurringItems.nextDueDate, today),
        ),
      )
      .all()
  }

  insert(values: typeof recurringItems.$inferInsert): number {
    return this.ctx.db
      .insert(recurringItems)
      .values(values)
      .returning({ id: recurringItems.id })
      .get().id
  }

  update(id: number, values: Partial<typeof recurringItems.$inferInsert>): void {
    this.ctx.db.update(recurringItems).set(values).where(eq(recurringItems.id, id)).run()
  }

  delete(id: number): void {
    this.ctx.db.delete(recurringItems).where(eq(recurringItems.id, id)).run()
  }

  /** Movimientos ya registrados a partir de recurrencias en un rango. */
  registeredBetween(from: string, to: string) {
    return this.ctx.db
      .select({
        recurringId: transactions.recurringId,
        date: transactions.date,
        amountCents: transactions.amountCents,
        kind: transactions.kind,
      })
      .from(transactions)
      .where(
        and(
          isNotNull(transactions.recurringId),
          gte(transactions.date, from),
          lte(transactions.date, to),
        ),
      )
      .all()
  }
}
