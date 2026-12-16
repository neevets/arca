import { asc, desc, eq, gte, sql, and, isNull } from 'drizzle-orm'
import type { Ctx } from '../../core/context'
import { potMovements, pots } from '../../core/db/schema'

export type PotRow = typeof pots.$inferSelect

export class PotsRepository {
  constructor(private readonly ctx: Ctx) {}

  emergency(): PotRow | null {
    return this.ctx.db.select().from(pots).where(eq(pots.kind, 'emergency')).get() ?? null
  }

  goals(includeArchived = false): PotRow[] {
    return this.ctx.db
      .select()
      .from(pots)
      .where(
        includeArchived
          ? eq(pots.kind, 'goal')
          : and(eq(pots.kind, 'goal'), isNull(pots.archivedAt)),
      )
      .orderBy(asc(pots.id))
      .all()
  }

  find(id: number): PotRow | null {
    return this.ctx.db.select().from(pots).where(eq(pots.id, id)).get() ?? null
  }

  insert(values: typeof pots.$inferInsert): number {
    return this.ctx.db.insert(pots).values(values).returning({ id: pots.id }).get().id
  }

  update(id: number, values: Partial<typeof pots.$inferInsert>): void {
    this.ctx.db.update(pots).set(values).where(eq(pots.id, id)).run()
  }

  delete(id: number): void {
    this.ctx.db.delete(pots).where(eq(pots.id, id)).run()
  }

  balance(potId: number): number {
    return (
      this.ctx.db
        .select({ v: sql<number>`coalesce(sum(${potMovements.amountCents}), 0)` })
        .from(potMovements)
        .where(eq(potMovements.potId, potId))
        .get()?.v ?? 0
    )
  }

  totalReserved(): number {
    return (
      this.ctx.db
        .select({ v: sql<number>`coalesce(sum(${potMovements.amountCents}), 0)` })
        .from(potMovements)
        .get()?.v ?? 0
    )
  }

  /** Aportación neta desde `fromDate` (para estimar el ritmo de ahorro). */
  netSince(potId: number, fromDate: string): number {
    return (
      this.ctx.db
        .select({ v: sql<number>`coalesce(sum(${potMovements.amountCents}), 0)` })
        .from(potMovements)
        .where(and(eq(potMovements.potId, potId), gte(potMovements.date, fromDate)))
        .get()?.v ?? 0
    )
  }

  movements(potId: number) {
    return this.ctx.db
      .select({
        id: potMovements.id,
        potId: potMovements.potId,
        amountCents: potMovements.amountCents,
        date: potMovements.date,
        note: potMovements.note,
      })
      .from(potMovements)
      .where(eq(potMovements.potId, potId))
      .orderBy(desc(potMovements.date), desc(potMovements.id))
      .all()
  }

  findMovement(id: number) {
    return this.ctx.db.select().from(potMovements).where(eq(potMovements.id, id)).get() ?? null
  }

  insertMovement(values: typeof potMovements.$inferInsert): number {
    return this.ctx.db.insert(potMovements).values(values).returning({ id: potMovements.id }).get()
      .id
  }

  deleteMovement(id: number): void {
    this.ctx.db.delete(potMovements).where(eq(potMovements.id, id)).run()
  }
}
