import { and, asc, count, eq, getTableColumns, isNull, lte, sql } from 'drizzle-orm'
import type { AccountDTO } from '@shared/contracts/accounts'
import type { Ctx } from '../../core/context'
import { accounts, transactions } from '../../core/db/schema'

type AccountRow = typeof accounts.$inferSelect

export class AccountsRepository {
  constructor(private readonly ctx: Ctx) {}

  list(includeArchived = false): AccountDTO[] {
    const rows = this.ctx.db
      .select({
        ...getTableColumns(accounts),
        balanceCents: sql<number>`coalesce(sum(${transactions.amountCents}), 0)`,
        transactionCount: count(transactions.id),
      })
      .from(accounts)
      .leftJoin(transactions, eq(transactions.accountId, accounts.id))
      .where(includeArchived ? undefined : isNull(accounts.archivedAt))
      .groupBy(accounts.id)
      .orderBy(asc(accounts.sortOrder), asc(accounts.id))
      .all()
    return rows.map((r) => toDTO(r, r.balanceCents, r.transactionCount))
  }

  find(id: number): AccountDTO | null {
    const row = this.ctx.db.select().from(accounts).where(eq(accounts.id, id)).get()
    if (!row) return null
    const agg = this.ctx.db
      .select({
        balance: sql<number>`coalesce(sum(${transactions.amountCents}), 0)`,
        n: count(transactions.id),
      })
      .from(transactions)
      .where(eq(transactions.accountId, id))
      .get()
    return toDTO(row, agg?.balance ?? 0, agg?.n ?? 0)
  }

  insert(values: typeof accounts.$inferInsert): number {
    return this.ctx.db.insert(accounts).values(values).returning({ id: accounts.id }).get().id
  }

  update(id: number, values: Partial<typeof accounts.$inferInsert>): void {
    this.ctx.db.update(accounts).set(values).where(eq(accounts.id, id)).run()
  }

  delete(id: number): void {
    this.ctx.db.delete(accounts).where(eq(accounts.id, id)).run()
  }

  nextSortOrder(): number {
    const row = this.ctx.db
      .select({ max: sql<number | null>`max(${accounts.sortOrder})` })
      .from(accounts)
      .get()
    return (row?.max ?? -1) + 1
  }

  /** Saldo total de todas las cuentas al final de `date` (incluidas archivadas). */
  balancesAt(date: string): { accountId: number; isLiquid: boolean; balanceCents: number }[] {
    return this.ctx.db
      .select({
        accountId: accounts.id,
        isLiquid: accounts.isLiquid,
        balanceCents: sql<number>`coalesce(sum(${transactions.amountCents}), 0)`,
      })
      .from(accounts)
      .leftJoin(
        transactions,
        and(eq(transactions.accountId, accounts.id), lte(transactions.date, date)),
      )
      .groupBy(accounts.id)
      .all()
  }
}

function toDTO(row: AccountRow, balanceCents: number, transactionCount: number): AccountDTO {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    isLiquid: row.isLiquid,
    color: row.color as AccountDTO['color'],
    sortOrder: row.sortOrder,
    archived: row.archivedAt !== null,
    balanceCents,
    transactionCount,
    createdAt: row.createdAt,
  }
}
