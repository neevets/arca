import { aliasedTable, and, desc, eq, gte, inArray, lte, ne, sql, type SQL } from 'drizzle-orm'
import type { TransactionDTO, TransactionKind } from '@shared/contracts/transactions'
import type { Ctx } from '../../core/context'
import { accounts, categories, transactions } from '../../core/db/schema'

export interface ListQuery {
  from?: string
  to?: string
  accountId?: number
  categoryIds?: number[]
  kinds?: TransactionKind[]
  minCents?: number
  maxCents?: number
  search?: string
  limit: number
  offset: number
}

const counterpart = aliasedTable(transactions, 'cp')
const counterpartAccount = aliasedTable(accounts, 'cpa')

function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`)
}

export class TransactionsRepository {
  constructor(private readonly ctx: Ctx) {}

  private conditions(q: Omit<ListQuery, 'limit' | 'offset'>): SQL | undefined {
    const c: SQL[] = []
    if (q.from) c.push(gte(transactions.date, q.from))
    if (q.to) c.push(lte(transactions.date, q.to))
    if (q.accountId) c.push(eq(transactions.accountId, q.accountId))
    if (q.categoryIds?.length) c.push(inArray(transactions.categoryId, q.categoryIds))
    if (q.kinds?.length) c.push(inArray(transactions.kind, q.kinds))
    if (q.minCents !== undefined) c.push(sql`abs(${transactions.amountCents}) >= ${q.minCents}`)
    if (q.maxCents !== undefined) c.push(sql`abs(${transactions.amountCents}) <= ${q.maxCents}`)
    if (q.search) {
      const pattern = `%${escapeLike(q.search)}%`
      c.push(
        sql`(${transactions.description} LIKE ${pattern} ESCAPE '\\'
          OR ${transactions.notes} LIKE ${pattern} ESCAPE '\\'
          OR ${categories.name} LIKE ${pattern} ESCAPE '\\')`,
      )
    }
    return c.length ? and(...c) : undefined
  }

  private baseSelect() {
    return this.ctx.db
      .select({
        id: transactions.id,
        accountId: transactions.accountId,
        accountName: accounts.name,
        kind: transactions.kind,
        amountCents: transactions.amountCents,
        date: transactions.date,
        categoryId: transactions.categoryId,
        categoryName: categories.name,
        categoryColor: categories.color,
        categoryIcon: categories.icon,
        description: transactions.description,
        notes: transactions.notes,
        transferId: transactions.transferId,
        counterpartAccountId: counterpart.accountId,
        counterpartAccountName: counterpartAccount.name,
        adjustmentReason: transactions.adjustmentReason,
        recurringId: transactions.recurringId,
        attachmentCount: sql<number>`(SELECT count(*) FROM attachments a WHERE a.transaction_id = ${transactions.id})`,
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .leftJoin(categories, eq(categories.id, transactions.categoryId))
      .leftJoin(
        counterpart,
        and(
          eq(counterpart.transferId, transactions.transferId),
          ne(counterpart.id, transactions.id),
        ),
      )
      .leftJoin(counterpartAccount, eq(counterpartAccount.id, counterpart.accountId))
  }

  list(q: ListQuery): TransactionDTO[] {
    return this.baseSelect()
      .where(this.conditions(q))
      .orderBy(desc(transactions.date), desc(transactions.id))
      .limit(q.limit)
      .offset(q.offset)
      .all()
      .map(toDTO)
  }

  summarize(q: Omit<ListQuery, 'limit' | 'offset'>): {
    total: number
    incomeCents: number
    expenseCents: number
  } {
    const row = this.ctx.db
      .select({
        total: sql<number>`count(*)`,
        incomeCents: sql<number>`coalesce(sum(CASE WHEN ${transactions.kind} = 'income' THEN ${transactions.amountCents} END), 0)`,
        expenseCents: sql<number>`coalesce(sum(CASE WHEN ${transactions.kind} = 'expense' THEN -${transactions.amountCents} END), 0)`,
      })
      .from(transactions)
      .leftJoin(categories, eq(categories.id, transactions.categoryId))
      .where(this.conditions(q))
      .get()
    return row ?? { total: 0, incomeCents: 0, expenseCents: 0 }
  }

  find(id: number): TransactionDTO | null {
    const row = this.baseSelect().where(eq(transactions.id, id)).get()
    return row ? toDTO(row) : null
  }

  findByTransferId(transferId: string): (typeof transactions.$inferSelect)[] {
    return this.ctx.db
      .select()
      .from(transactions)
      .where(eq(transactions.transferId, transferId))
      .all()
  }

  insert(values: typeof transactions.$inferInsert): number {
    return this.ctx.db.insert(transactions).values(values).returning({ id: transactions.id }).get()
      .id
  }

  update(id: number, values: Partial<typeof transactions.$inferInsert>): void {
    this.ctx.db.update(transactions).set(values).where(eq(transactions.id, id)).run()
  }

  delete(id: number): void {
    this.ctx.db.delete(transactions).where(eq(transactions.id, id)).run()
  }

  deleteByTransferId(transferId: string): void {
    this.ctx.db.delete(transactions).where(eq(transactions.transferId, transferId)).run()
  }

  /** Gasto (positivo) por categoría en un rango de fechas. */
  expensesByCategory(from: string, to: string): { categoryId: number | null; cents: number }[] {
    return this.ctx.db
      .select({
        categoryId: transactions.categoryId,
        cents: sql<number>`-sum(${transactions.amountCents})`,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.kind, 'expense'),
          gte(transactions.date, from),
          lte(transactions.date, to),
        ),
      )
      .groupBy(transactions.categoryId)
      .all()
  }

  /** Ingresos y gastos por mes (YYYY-MM). Transferencias y ajustes no cuentan. */
  monthlyFlows(
    from: string,
    to: string,
  ): { month: string; incomeCents: number; expenseCents: number }[] {
    return this.ctx.db
      .select({
        month: sql<string>`substr(${transactions.date}, 1, 7)`,
        incomeCents: sql<number>`coalesce(sum(CASE WHEN ${transactions.kind} = 'income' THEN ${transactions.amountCents} END), 0)`,
        expenseCents: sql<number>`coalesce(sum(CASE WHEN ${transactions.kind} = 'expense' THEN -${transactions.amountCents} END), 0)`,
      })
      .from(transactions)
      .where(and(gte(transactions.date, from), lte(transactions.date, to)))
      .groupBy(sql`substr(${transactions.date}, 1, 7)`)
      .orderBy(sql`1`)
      .all()
  }

  /** Variación neta de todas las cuentas por mes, para reconstruir el patrimonio. */
  monthlyNetChange(): { month: string; cents: number }[] {
    return this.ctx.db
      .select({
        month: sql<string>`substr(${transactions.date}, 1, 7)`,
        cents: sql<number>`sum(${transactions.amountCents})`,
      })
      .from(transactions)
      .groupBy(sql`substr(${transactions.date}, 1, 7)`)
      .orderBy(sql`1`)
      .all()
  }

  recentDescriptions(
    kind: 'income' | 'expense',
  ): { description: string; categoryId: number | null }[] {
    return this.ctx.sqlite
      .prepare(
        `SELECT description, category_id AS categoryId FROM transactions
         WHERE kind = ? AND description <> ''
         GROUP BY description
         ORDER BY max(date) DESC, max(id) DESC
         LIMIT 30`,
      )
      .all(kind) as { description: string; categoryId: number | null }[]
  }

  isDebtPayment(id: number): boolean {
    return (
      this.ctx.sqlite.prepare('SELECT 1 FROM debt_payments WHERE transaction_id = ?').get(id) !==
      undefined
    )
  }

  count(): number {
    return (
      this.ctx.db
        .select({ n: sql<number>`count(*)` })
        .from(transactions)
        .get()?.n ?? 0
    )
  }
}

type Row = Omit<TransactionDTO, 'categoryColor' | 'categoryIcon'> & {
  categoryColor: string | null
  categoryIcon: string | null
}

function toDTO(r: Row): TransactionDTO {
  return {
    ...r,
    categoryColor: r.categoryColor as TransactionDTO['categoryColor'],
    categoryIcon: r.categoryIcon as TransactionDTO['categoryIcon'],
  }
}
