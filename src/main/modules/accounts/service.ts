import type { z } from 'zod'
import type {
  AccountDTO,
  accountInput,
  adjustBalanceInput,
  createAccountInput,
} from '@shared/contracts/accounts'
import type { Ctx } from '../../core/context'
import { AppError, businessRule, notFound } from '../../core/errors'
import type { TransactionsRepository } from '../transactions/repository'
import type { AccountsRepository } from './repository'

export class AccountsService {
  constructor(
    private readonly ctx: Ctx,
    private readonly accounts: AccountsRepository,
    private readonly transactions: TransactionsRepository,
  ) {}

  list(includeArchived = false): AccountDTO[] {
    return this.accounts.list(includeArchived)
  }

  get(id: number): AccountDTO {
    const account = this.accounts.find(id)
    if (!account) throw notFound('la cuenta')
    return account
  }

  /** Cuenta existente y activa: requisito para registrar movimientos. */
  requireActive(id: number): AccountDTO {
    const account = this.get(id)
    if (account.archived) throw businessRule(`La cuenta «${account.name}» está archivada.`)
    return account
  }

  create(input: z.infer<typeof createAccountInput>): AccountDTO {
    return this.ctx.tx(() => {
      const id = this.accounts.insert({
        name: input.name,
        type: input.type,
        isLiquid: input.isLiquid,
        color: input.color,
        sortOrder: this.accounts.nextSortOrder(),
      })
      if (input.openingBalanceCents !== 0) {
        this.transactions.insert({
          accountId: id,
          kind: 'opening',
          amountCents: input.openingBalanceCents,
          date: input.openingDate,
          description: 'Saldo inicial',
        })
      }
      return this.get(id)
    })
  }

  update(id: number, input: z.infer<typeof accountInput>): AccountDTO {
    this.get(id)
    this.accounts.update(id, input)
    return this.get(id)
  }

  setArchived(id: number, archived: boolean): void {
    this.get(id)
    this.accounts.update(id, { archivedAt: archived ? new Date().toISOString() : null })
  }

  delete(id: number): void {
    const account = this.get(id)
    if (account.transactionCount > 0) {
      throw businessRule(
        'Esta cuenta tiene movimientos. Puedes archivarla para ocultarla sin perder el historial.',
      )
    }
    try {
      this.accounts.delete(id)
    } catch (err) {
      if (err instanceof Error && /FOREIGN KEY/i.test(err.message)) {
        throw businessRule(
          'Esta cuenta se usa en facturas o movimientos recurrentes. Cámbialos antes de borrarla.',
        )
      }
      throw err
    }
  }

  reorder(ids: number[]): void {
    this.ctx.tx(() => ids.forEach((id, i) => this.accounts.update(id, { sortOrder: i })))
  }

  /**
   * Ajuste de saldo por pérdida, robo o error. Nunca modifica movimientos anteriores:
   * añade un movimiento de ajuste con la diferencia, de modo que queda en el historial.
   */
  adjustBalance(input: z.infer<typeof adjustBalanceInput>): void {
    this.ctx.tx(() => {
      const account = this.requireActive(input.accountId)
      const delta =
        input.mode === 'set' ? input.amountCents - account.balanceCents : input.amountCents
      if (delta === 0) {
        throw new AppError('BUSINESS_RULE', 'El saldo ya es ese: no hace falta ningún ajuste.')
      }
      this.transactions.insert({
        accountId: account.id,
        kind: 'adjustment',
        amountCents: delta,
        date: input.date,
        adjustmentReason: input.reason,
        description: ADJUSTMENT_LABEL[input.reason],
        notes: input.notes,
      })
    })
  }
}

const ADJUSTMENT_LABEL = {
  loss: 'Ajuste por pérdida',
  theft: 'Ajuste por robo',
  error: 'Corrección de saldo',
  other: 'Ajuste de saldo',
} as const
