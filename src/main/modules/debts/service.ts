import type { z } from 'zod'
import type { CalendarEntry } from '@shared/contracts/recurring'
import type { DebtDTO, DebtPaymentDTO, debtInput, debtPaymentInput } from '@shared/contracts/debts'
import { formatMoney } from '@shared/money'
import { monthEnd, monthStart } from '@shared/dates'
import type { Ctx } from '../../core/context'
import { businessRule, notFound } from '../../core/errors'
import { categoryIdByKey } from '../../core/db/seed'
import type { AccountsService } from '../accounts/service'
import type { TransactionsRepository } from '../transactions/repository'
import { monthlyInterest, nextDueDate, payoffDate, payoffPlan, splitPayment } from './domain'
import type { DebtsRepository } from './repository'

type DebtListRow = ReturnType<DebtsRepository['list']>[number]

export class DebtsService {
  constructor(
    private readonly ctx: Ctx,
    private readonly repo: DebtsRepository,
    private readonly accounts: AccountsService,
    private readonly transactions: TransactionsRepository,
  ) {}

  private toDTO(d: DebtListRow): DebtDTO {
    const today = this.ctx.today()
    const outstandingCents = Math.max(0, d.initialBalanceCents - d.paidPrincipalCents)
    const paidOff = outstandingCents === 0
    const due =
      paidOff || d.monthlyPaymentCents === 0
        ? null
        : nextDueDate(d.dueDay, today, d.lastPaymentDate)
    const plan = paidOff
      ? null
      : payoffPlan(outstandingCents, d.interestRateBps, d.monthlyPaymentCents)
    return {
      id: d.id,
      name: d.name,
      lender: d.lender,
      kind: d.kind,
      initialBalanceCents: d.initialBalanceCents,
      outstandingCents,
      interestRateBps: d.interestRateBps,
      monthlyPaymentCents: d.monthlyPaymentCents,
      startDate: d.startDate,
      dueDay: d.dueDay,
      accountId: d.accountId,
      notes: d.notes,
      paidPrincipalCents: d.paidPrincipalCents,
      paidInterestCents: d.paidInterestCents,
      nextDueDate: due,
      overdue: due !== null && due < today,
      monthlyInterestCents: monthlyInterest(outstandingCents, d.interestRateBps),
      remainingMonths: plan?.months ?? null,
      payoffDate: plan && due ? payoffDate(due, plan.months, d.dueDay) : null,
      remainingInterestCents: plan?.totalInterestCents ?? null,
      paymentTooLow: !paidOff && d.monthlyPaymentCents > 0 && plan === null,
      progress: Math.round((d.paidPrincipalCents / d.initialBalanceCents) * 1000) / 1000,
      paidOff,
      archived: d.archivedAt !== null,
    }
  }

  list(includeArchived = false): DebtDTO[] {
    return this.repo.list(includeArchived).map((d) => this.toDTO(d))
  }

  get(id: number): DebtDTO {
    const d = this.repo.list(true).find((x) => x.id === id)
    if (!d) throw notFound('la deuda')
    return this.toDTO(d)
  }

  create(input: z.infer<typeof debtInput>): DebtDTO {
    if (input.accountId !== null) this.accounts.requireActive(input.accountId)
    return this.get(this.repo.insert(input))
  }

  update(id: number, input: z.infer<typeof debtInput>): DebtDTO {
    const current = this.get(id)
    if (input.accountId !== null && input.accountId !== current.accountId)
      this.accounts.requireActive(input.accountId)
    if (input.initialBalanceCents < current.paidPrincipalCents) {
      throw businessRule(
        `Ya se han amortizado ${formatMoney(current.paidPrincipalCents)}: el importe inicial no puede ser menor.`,
      )
    }
    this.repo.update(id, input)
    return this.get(id)
  }

  delete(id: number): void {
    this.get(id)
    this.repo.delete(id)
  }

  setArchived(id: number, archived: boolean): void {
    this.get(id)
    this.repo.update(id, { archivedAt: archived ? new Date().toISOString() : null })
  }

  payments(debtId: number): DebtPaymentDTO[] {
    this.get(debtId)
    return this.repo.payments(debtId).map((p) => ({
      id: p.id,
      debtId: p.debtId,
      date: p.date,
      amountCents: p.amountCents,
      principalCents: p.principalCents,
      interestCents: p.interestCents,
      transactionId: p.transactionId,
    }))
  }

  suggestSplit(debtId: number, amountCents: number) {
    const d = this.get(debtId)
    return splitPayment(amountCents, d.outstandingCents, d.interestRateBps)
  }

  /**
   * Registra un pago. La parte de capital reduce la deuda; si se indica cuenta, el pago
   * completo se registra también como gasto en ella (sale dinero de la cuenta).
   */
  addPayment(input: z.infer<typeof debtPaymentInput>): DebtPaymentDTO {
    return this.ctx.tx(() => {
      const debt = this.get(input.debtId)
      if (debt.paidOff) throw businessRule('Esta deuda ya está pagada.')
      const split =
        input.interestCents === null
          ? splitPayment(input.amountCents, debt.outstandingCents, debt.interestRateBps)
          : {
              interestCents: input.interestCents,
              principalCents: input.amountCents - input.interestCents,
            }
      if (split.principalCents < 0)
        throw businessRule('Los intereses no pueden superar el importe del pago.')
      if (split.principalCents > debt.outstandingCents) {
        throw businessRule(
          `El pago amortizaría más de lo pendiente (${formatMoney(debt.outstandingCents)} de capital). Ajusta el importe.`,
        )
      }

      let transactionId: number | null = null
      if (input.accountId !== null) {
        this.accounts.requireActive(input.accountId)
        transactionId = this.transactions.insert({
          accountId: input.accountId,
          kind: 'expense',
          amountCents: -input.amountCents,
          date: input.date,
          categoryId: categoryIdByKey(this.ctx, 'debts'),
          description: `Pago: ${debt.name}`,
        })
      }
      const id = this.repo.insertPayment({
        debtId: debt.id,
        date: input.date,
        amountCents: input.amountCents,
        ...split,
        transactionId,
      })
      if (split.principalCents === debt.outstandingCents) {
        this.repo.update(debt.id, { paidOffAt: new Date().toISOString() })
      }
      return this.payments(debt.id).find((p) => p.id === id) as DebtPaymentDTO
    })
  }

  /** Borra un pago y, si lo generó, también su gasto asociado. */
  deletePayment(id: number): void {
    this.ctx.tx(() => {
      const p = this.repo.findPayment(id)
      if (!p) throw notFound('el pago')
      this.repo.deletePayment(id)
      if (p.transactionId !== null) this.transactions.delete(p.transactionId)
      this.repo.update(p.debtId, { paidOffAt: null })
    })
  }

  /** Cuotas pendientes del mes para el calendario de vencimientos. */
  calendar(month: string): CalendarEntry[] {
    const from = monthStart(month)
    const to = monthEnd(month)
    const today = this.ctx.today()
    const entries: CalendarEntry[] = []
    for (const d of this.list()) {
      for (const p of this.repo.payments(d.id)) {
        if (p.date >= from && p.date <= to) {
          entries.push({
            recurringId: null,
            debtId: d.id,
            name: d.name,
            date: p.date,
            amountCents: p.amountCents,
            kind: 'expense',
            isBill: true,
            billType: null,
            status: 'paid',
          })
        }
      }
      if (d.nextDueDate && d.nextDueDate >= from && d.nextDueDate <= to) {
        entries.push({
          recurringId: null,
          debtId: d.id,
          name: d.name,
          date: d.nextDueDate,
          amountCents: d.monthlyPaymentCents,
          kind: 'expense',
          isBill: true,
          billType: null,
          status: d.nextDueDate < today ? 'overdue' : 'pending',
        })
      }
    }
    return entries
  }
}
