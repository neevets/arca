import { randomUUID } from 'node:crypto'
import type { z } from 'zod'
import type {
  CreateMovementResult,
  TransactionDTO,
  TransactionListResult,
  movementInput,
  transactionFilters,
  transferInput,
} from '@shared/contracts/transactions'
import { monthOf } from '@shared/dates'
import type { Ctx } from '../../core/context'
import { businessRule, notFound } from '../../core/errors'
import type { AccountsService } from '../accounts/service'
import { escalated } from '../budgets/domain'
import type { BudgetsService } from '../budgets/service'
import type { CategoriesService } from '../categories/service'
import type { TransactionsRepository } from './repository'

type MovementInput = z.infer<typeof movementInput>
type TransferInput = z.infer<typeof transferInput>

export class TransactionsService {
  constructor(
    private readonly ctx: Ctx,
    private readonly repo: TransactionsRepository,
    private readonly accounts: AccountsService,
    private readonly categories: CategoriesService,
    private readonly budgets: BudgetsService,
  ) {}

  list(filters: z.infer<typeof transactionFilters>): TransactionListResult {
    const { categoryId, ...rest } = filters
    const query = {
      ...rest,
      categoryIds: categoryId ? this.categories.withChildren(categoryId) : undefined,
    }
    return { items: this.repo.list(query), ...this.repo.summarize(query) }
  }

  get(id: number): TransactionDTO {
    const t = this.repo.find(id)
    if (!t) throw notFound('el movimiento')
    return t
  }

  create(input: MovementInput, options: { recurringId?: number } = {}): CreateMovementResult {
    return this.ctx.tx(() => {
      this.accounts.requireActive(input.accountId)
      if (input.categoryId !== null) this.categories.requireUsable(input.categoryId, input.kind)

      const month = monthOf(input.date)
      const before =
        input.kind === 'expense' && input.categoryId !== null
          ? this.budgets.statusFor(input.categoryId, month)
          : null

      const id = this.repo.insert({
        accountId: input.accountId,
        kind: input.kind,
        amountCents: input.kind === 'expense' ? -input.amountCents : input.amountCents,
        date: input.date,
        categoryId: input.categoryId,
        description: input.description,
        notes: input.notes,
        recurringId: options.recurringId ?? null,
      })

      const budgetAlerts: CreateMovementResult['budgetAlerts'] = []
      if (before && input.categoryId !== null) {
        const after = this.budgets.statusFor(input.categoryId, month)
        if (after && escalated(before.status, after.status)) {
          budgetAlerts.push({
            categoryName: after.name,
            percent: after.percent,
            exceeded: after.status === 'exceeded',
          })
        }
      }
      return { transaction: this.get(id), budgetAlerts }
    })
  }

  update(id: number, input: MovementInput): TransactionDTO {
    return this.ctx.tx(() => {
      const current = this.get(id)
      this.assertNotDebtPayment(id)
      if (current.kind !== 'income' && current.kind !== 'expense') {
        throw businessRule('Este movimiento no es un ingreso ni un gasto y no se puede editar así.')
      }
      if (input.accountId !== current.accountId) this.accounts.requireActive(input.accountId)
      if (input.categoryId !== null && input.categoryId !== current.categoryId) {
        this.categories.requireUsable(input.categoryId, input.kind)
      } else if (input.categoryId !== null && input.kind !== current.kind) {
        this.categories.requireUsable(input.categoryId, input.kind)
      }
      this.repo.update(id, {
        accountId: input.accountId,
        kind: input.kind,
        amountCents: input.kind === 'expense' ? -input.amountCents : input.amountCents,
        date: input.date,
        categoryId: input.categoryId,
        description: input.description,
        notes: input.notes,
      })
      return this.get(id)
    })
  }

  /** Borra un movimiento. Si es una transferencia, borra las dos patas a la vez. */
  delete(id: number): void {
    this.ctx.tx(() => {
      const current = this.get(id)
      this.assertNotDebtPayment(id)
      if (current.transferId) this.repo.deleteByTransferId(current.transferId)
      else this.repo.delete(id)
    })
  }

  /**
   * Transferencia entre cuentas propias: dos movimientos enlazados con importes opuestos.
   * No es ingreso ni gasto, y el patrimonio total no cambia.
   */
  createTransfer(input: TransferInput): TransactionDTO {
    return this.ctx.tx(() => {
      const from = this.accounts.requireActive(input.fromAccountId)
      const to = this.accounts.requireActive(input.toAccountId)
      const transferId = randomUUID()
      const description = input.description || `Transferencia de ${from.name} a ${to.name}`
      const outId = this.repo.insert({
        accountId: from.id,
        kind: 'transfer',
        amountCents: -input.amountCents,
        date: input.date,
        description,
        notes: input.notes,
        transferId,
      })
      this.repo.insert({
        accountId: to.id,
        kind: 'transfer',
        amountCents: input.amountCents,
        date: input.date,
        description,
        notes: input.notes,
        transferId,
      })
      return this.get(outId)
    })
  }

  updateTransfer(transferId: string, input: TransferInput): TransactionDTO {
    return this.ctx.tx(() => {
      const legs = this.repo.findByTransferId(transferId)
      const out = legs.find((l) => l.amountCents < 0)
      const inn = legs.find((l) => l.amountCents > 0)
      if (!out || !inn || legs.length !== 2) throw notFound('la transferencia')
      if (input.fromAccountId !== out.accountId) this.accounts.requireActive(input.fromAccountId)
      if (input.toAccountId !== inn.accountId) this.accounts.requireActive(input.toAccountId)
      const common = {
        date: input.date,
        description: input.description || out.description,
        notes: input.notes,
      }
      this.repo.update(out.id, {
        ...common,
        accountId: input.fromAccountId,
        amountCents: -input.amountCents,
      })
      this.repo.update(inn.id, {
        ...common,
        accountId: input.toAccountId,
        amountCents: input.amountCents,
      })
      return this.get(out.id)
    })
  }

  private assertNotDebtPayment(id: number): void {
    if (this.repo.isDebtPayment(id)) {
      throw businessRule(
        'Este movimiento es el pago de una deuda. Modifícalo desde la sección Deudas.',
      )
    }
  }

  recentDescriptions(kind: 'income' | 'expense') {
    return this.repo.recentDescriptions(kind).map((r) => ({ ...r, kind }))
  }
}
