import { asc, count, eq, getTableColumns, isNull } from 'drizzle-orm'
import type { CategoryDTO } from '@shared/contracts/categories'
import type { Ctx } from '../../core/context'
import { categories, transactions } from '../../core/db/schema'

export class CategoriesRepository {
  constructor(private readonly ctx: Ctx) {}

  list(includeArchived = false): CategoryDTO[] {
    return this.ctx.db
      .select({ ...getTableColumns(categories), usageCount: count(transactions.id) })
      .from(categories)
      .leftJoin(transactions, eq(transactions.categoryId, categories.id))
      .where(includeArchived ? undefined : isNull(categories.archivedAt))
      .groupBy(categories.id)
      .orderBy(asc(categories.kind), asc(categories.sortOrder), asc(categories.name))
      .all()
      .map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        parentId: r.parentId,
        isEssential: r.isEssential,
        color: r.color as CategoryDTO['color'],
        icon: r.icon as CategoryDTO['icon'],
        sortOrder: r.sortOrder,
        archived: r.archivedAt !== null,
        usageCount: r.usageCount,
      }))
  }

  find(id: number): CategoryDTO | null {
    return this.list(true).find((c) => c.id === id) ?? null
  }

  insert(values: typeof categories.$inferInsert): number {
    return this.ctx.db.insert(categories).values(values).returning({ id: categories.id }).get().id
  }

  update(id: number, values: Partial<typeof categories.$inferInsert>): void {
    this.ctx.db.update(categories).set(values).where(eq(categories.id, id)).run()
  }

  updateChildren(parentId: number, values: Partial<typeof categories.$inferInsert>): void {
    this.ctx.db.update(categories).set(values).where(eq(categories.parentId, parentId)).run()
  }

  delete(id: number): void {
    this.ctx.db.delete(categories).where(eq(categories.id, id)).run()
  }

  childIds(parentId: number): number[] {
    return this.ctx.db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.parentId, parentId))
      .all()
      .map((r) => r.id)
  }
}
