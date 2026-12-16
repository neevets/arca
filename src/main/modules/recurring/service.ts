import type { z } from 'zod'
import type {
  CalendarEntry,
  ForecastDTO,
  RecurringDTO,
  recurringInput,
} from '@shared/contracts/recurring'
import {
  dayOfMonth,
  monthEnd,
  monthStart,
  monthlyEquivalent,
  nextOccurrence,
  occurrencesBetween,
} from '@shared/dates'
import type { Ctx } from '../../core/context'
import { businessRule, notFound } from '../../core/errors'
import type { AccountsService } from '../accounts/service'
import type { CategoriesService } from '../categories/service'
import type { TransactionsService } from '../transactions/service'
import type { RecurringRepository, RecurringRow } from './repository'

type Input = z.infer<typeof recurringInput>

/** Límite de seguridad al materializar vencimientos atrasados. */
const MAX_CATCH_UP = 400

export class RecurringService {
  constructor(
    private readonly ctx: Ctx,
    private readonly repo: RecurringRepository,
    private readonly accounts: AccountsService,
    private readonly categories: CategoriesService,
    private readonly transactions: TransactionsService,
  ) {}

  private toDTO(r: RecurringRow): RecurringDTO {
    const today = this.ctx.today()
    const finished = r.endDate !== null && r.nextDueDate > r.endDate
    return {
      id: r.id,
      name: r.name,
      kind: r.kind,
      amountCents: r.amountCents,
      accountId: r.accountId,
      accountName: r.accountName,
      categoryId: r.categoryId,
      categoryName: r.categoryName,
      frequency: r.frequency,
      interval: r.interval,
      startDate: r.startDate,
      nextDueDate: r.nextDueDate,
      endDate: r.endDate,
      isBill: r.isBill,
      billType: r.billType,
      autoRegister: r.autoRegister,
      notes: r.notes,
      active: r.active,
      monthlyEquivalentCents: monthlyEquivalent(r.amountCents, r.frequency, r.interval),
      overdue: r.active && !finished && r.nextDueDate < today,
      finished,
    }
  }

  private require(id: number): RecurringRow {
    const r = this.repo.find(id)
    if (!r) throw notFound('el pago recurrente')
    return r
  }

  list(isBill?: boolean): RecurringDTO[] {
    return this.repo.list(isBill).map((r) => this.toDTO(r))
  }

  private validate(input: Input): void {
    this.accounts.requireActive(input.accountId)
    if (input.categoryId !== null) this.categories.requireUsable(input.categoryId, input.kind)
    if (input.isBill && input.kind !== 'expense')
      throw businessRule('Una factura siempre es un gasto.')
  }

  create(input: Input): RecurringDTO {
    this.validate(input)
    const id = this.ctx.tx(() => {
      const newId = this.repo.insert({
        ...input,
        billType: input.isBill ? input.billType : null,
        nextDueDate: input.startDate,
      })
      if (input.autoRegister) this.processDue()
      return newId
    })
    return this.toDTO(this.require(id))
  }

  update(id: number, input: Input): RecurringDTO {
    const current = this.require(id)
    this.validate(input)
    this.ctx.tx(() => {
      // Si cambia el calendario, se recalcula el próximo vencimiento desde el nuevo inicio
      // sin volver a registrar lo que ya se pagó.
      let nextDueDate = current.nextDueDate
      if (
        input.startDate !== current.startDate ||
        input.frequency !== current.frequency ||
        input.interval !== current.interval
      ) {
        nextDueDate = input.startDate
        const anchor = dayOfMonth(input.startDate)
        while (nextDueDate < current.nextDueDate) {
          nextDueDate = nextOccurrence(nextDueDate, input.frequency, input.interval, anchor)
        }
      }
      this.repo.update(id, {
        ...input,
        billType: input.isBill ? input.billType : null,
        nextDueDate,
      })
      if (input.autoRegister) this.processDue()
    })
    return this.toDTO(this.require(id))
  }

  delete(id: number): void {
    this.require(id)
    this.repo.delete(id)
  }

  setActive(id: number, active: boolean): void {
    this.require(id)
    this.repo.update(id, { active })
  }

  private advance(r: RecurringRow): void {
    this.repo.update(r.id, {
      nextDueDate: nextOccurrence(r.nextDueDate, r.frequency, r.interval, dayOfMonth(r.startDate)),
    })
  }

  /** Marca el próximo vencimiento como pagado: crea el movimiento y avanza la fecha. */
  registerNext(
    id: number,
    override: { amountCents?: number; date?: string; accountId?: number } = {},
  ): void {
    this.ctx.tx(() => {
      const r = this.require(id)
      if (r.endDate !== null && r.nextDueDate > r.endDate)
        throw businessRule('Este pago recurrente ya ha finalizado.')
      this.transactions.create(
        {
          kind: r.kind,
          accountId: override.accountId ?? r.accountId,
          amountCents: override.amountCents ?? r.amountCents,
          date: override.date ?? r.nextDueDate,
          categoryId: r.categoryId,
          description: r.name,
          notes: null,
        },
        { recurringId: r.id },
      )
      this.advance(r)
    })
  }

  skipNext(id: number): void {
    this.ctx.tx(() => this.advance(this.require(id)))
  }

  /**
   * Registra los vencimientos automáticos pendientes hasta hoy. Es idempotente: cada
   * movimiento se crea en la misma transacción que avanza la fecha del siguiente.
   * Devuelve cuántos movimientos se han creado.
   */
  processDue(): number {
    const today = this.ctx.today()
    let created = 0
    for (const item of this.repo.dueForAutoRegister(today)) {
      try {
        this.ctx.tx(() => {
          let r: RecurringRow = item
          for (let i = 0; i < MAX_CATCH_UP && r.nextDueDate <= today; i++) {
            if (r.endDate !== null && r.nextDueDate > r.endDate) break
            this.registerNext(r.id)
            created++
            r = this.require(r.id)
          }
        })
      } catch (err) {
        // Una recurrencia inválida (p. ej. cuenta archivada) no debe bloquear las demás.
        console.warn(`No se pudo registrar la recurrencia ${item.id}:`, err)
      }
    }
    return created
  }

  /** Vencimientos del mes: pagados (con movimiento) y pendientes (proyectados). */
  calendar(month: string): CalendarEntry[] {
    const from = monthStart(month)
    const to = monthEnd(month)
    const today = this.ctx.today()
    const rows = this.repo.list()
    const byId = new Map(rows.map((r) => [r.id, r]))
    const entries: CalendarEntry[] = []

    for (const t of this.repo.registeredBetween(from, to)) {
      const r = t.recurringId === null ? undefined : byId.get(t.recurringId)
      if (!r) continue
      entries.push({
        recurringId: r.id,
        debtId: null,
        name: r.name,
        date: t.date,
        amountCents: Math.abs(t.amountCents),
        kind: r.kind,
        isBill: r.isBill,
        billType: r.billType,
        status: 'paid',
      })
    }
    for (const r of rows) {
      if (!r.active) continue
      for (const date of occurrencesBetween(
        r.nextDueDate,
        r.frequency,
        r.interval,
        dayOfMonth(r.startDate),
        from,
        to,
        r.endDate,
      )) {
        entries.push({
          recurringId: r.id,
          debtId: null,
          name: r.name,
          date,
          amountCents: r.amountCents,
          kind: r.kind,
          isBill: r.isBill,
          billType: r.billType,
          status: date < today ? 'overdue' : 'pending',
        })
      }
    }
    return entries.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
  }

  forecast(month: string, extra: CalendarEntry[] = []): ForecastDTO {
    const entries = [...this.calendar(month), ...extra].sort((a, b) => a.date.localeCompare(b.date))
    const sum = (f: (e: CalendarEntry) => boolean) =>
      entries.filter(f).reduce((a, e) => a + e.amountCents, 0)
    const monthlyBillsCents = this.repo
      .list(true)
      .filter((r) => r.active && !(r.endDate !== null && r.nextDueDate > r.endDate))
      .reduce((a, r) => a + monthlyEquivalent(r.amountCents, r.frequency, r.interval), 0)
    return {
      month,
      expectedIncomeCents: sum((e) => e.kind === 'income'),
      expectedExpenseCents: sum((e) => e.kind === 'expense'),
      paidExpenseCents: sum((e) => e.kind === 'expense' && e.status === 'paid'),
      pendingExpenseCents: sum((e) => e.kind === 'expense' && e.status !== 'paid'),
      entries,
      monthlyBillsCents,
    }
  }
}
