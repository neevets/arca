import type { z } from 'zod'
import type {
  EmergencyFundDTO,
  GoalDTO,
  PotMovementDTO,
  goalInput,
  potMovementInput,
} from '@shared/contracts/pots'
import { addMonthsToMonth, monthEnd, monthOf, monthStart, addDays } from '@shared/dates'
import { formatMoney } from '@shared/money'
import type { Ctx } from '../../core/context'
import { businessRule, notFound } from '../../core/errors'
import type { BudgetsService } from '../budgets/service'
import type { CategoriesService } from '../categories/service'
import type { SettingsRepository } from '../settings/repository'
import type { TransactionsRepository } from '../transactions/repository'
import type { WealthService } from '../wealth/service'
import { emergencyProgress, essentialMonthly, projectGoal } from './domain'
import type { PotRow, PotsRepository } from './repository'

export const EMERGENCY_NAME = 'Fondo de emergencia'

export class PotsService {
  constructor(
    private readonly ctx: Ctx,
    private readonly repo: PotsRepository,
    private readonly settings: SettingsRepository,
    private readonly wealth: WealthService,
    private readonly categories: CategoriesService,
    private readonly transactions: TransactionsRepository,
    private readonly budgets: BudgetsService,
  ) {}

  ensureEmergencyPot(): PotRow {
    const existing = this.repo.emergency()
    if (existing) return existing
    const id = this.repo.insert({
      kind: 'emergency',
      name: EMERGENCY_NAME,
      color: 'emerald',
      icon: 'shield',
    })
    return this.repo.find(id) as PotRow
  }

  /** Gasto medio en categorías esenciales de los 3 últimos meses completos. */
  private essentialHistory(): number[] {
    const essentialIds = new Set(
      this.categories
        .list(true)
        .filter((c) => c.kind === 'expense' && c.isEssential)
        .map((c) => c.id),
    )
    const current = monthOf(this.ctx.today())
    return [1, 2, 3].map((n) => {
      const m = addMonthsToMonth(current, -n)
      return this.transactions
        .expensesByCategory(monthStart(m), monthEnd(m))
        .filter((r) => r.categoryId !== null && essentialIds.has(r.categoryId))
        .reduce((a, r) => a + r.cents, 0)
    })
  }

  essentialMonthly() {
    return essentialMonthly(
      this.settings.get('essentialMonthlyOverrideCents'),
      this.essentialHistory(),
      this.budgets.essentialBudgetTotal(monthOf(this.ctx.today())),
    )
  }

  emergency(): EmergencyFundDTO {
    const pot = this.ensureEmergencyPot()
    const balanceCents = this.repo.balance(pot.id)
    const targetMonths = this.settings.get('emergencyTargetMonths')
    const essential = this.essentialMonthly()
    const progress = emergencyProgress(balanceCents, essential.cents, targetMonths)
    return {
      potId: pot.id,
      accountId: pot.accountId,
      balanceCents,
      targetMonths,
      essentialMonthlyCents: essential.cents,
      essentialSource: essential.source,
      ...progress,
    }
  }

  configureEmergency(input: {
    targetMonths: number
    essentialMonthlyOverrideCents: number | null
    accountId: number | null
  }): EmergencyFundDTO {
    this.ctx.tx(() => {
      this.settings.set('emergencyTargetMonths', input.targetMonths)
      this.settings.set('essentialMonthlyOverrideCents', input.essentialMonthlyOverrideCents)
      this.repo.update(this.ensureEmergencyPot().id, { accountId: input.accountId })
    })
    return this.emergency()
  }

  private toGoal(pot: PotRow): GoalDTO {
    const balanceCents = this.repo.balance(pot.id)
    const today = this.ctx.today()
    const recent = this.repo.netSince(pot.id, addDays(today, -90))
    const projection = projectGoal({
      targetCents: pot.targetCents ?? 1,
      balanceCents,
      plannedMonthlyCents: pot.plannedMonthlyCents,
      recentMonthlyCents: Math.round(recent / 3),
      targetDate: pot.targetDate,
      today,
    })
    return {
      id: pot.id,
      name: pot.name,
      targetCents: pot.targetCents ?? 0,
      targetDate: pot.targetDate,
      plannedMonthlyCents: pot.plannedMonthlyCents,
      accountId: pot.accountId,
      color: pot.color as GoalDTO['color'],
      icon: pot.icon as GoalDTO['icon'],
      balanceCents,
      archived: pot.archivedAt !== null,
      ...projection,
    }
  }

  goals(includeArchived = false): GoalDTO[] {
    return this.repo.goals(includeArchived).map((p) => this.toGoal(p))
  }

  private requirePot(id: number): PotRow {
    const pot = this.repo.find(id)
    if (!pot) throw notFound('el apartado')
    return pot
  }

  private requireGoal(id: number): PotRow {
    const pot = this.requirePot(id)
    if (pot.kind !== 'goal') throw notFound('el objetivo')
    return pot
  }

  createGoal(input: z.infer<typeof goalInput>): GoalDTO {
    const id = this.repo.insert({ ...input, kind: 'goal' })
    return this.toGoal(this.requireGoal(id))
  }

  updateGoal(id: number, input: z.infer<typeof goalInput>): GoalDTO {
    this.requireGoal(id)
    this.repo.update(id, input)
    return this.toGoal(this.requireGoal(id))
  }

  /** Al archivar un objetivo, el dinero apartado vuelve a estar disponible. */
  setGoalArchived(id: number, archived: boolean): void {
    this.ctx.tx(() => {
      const pot = this.requireGoal(id)
      const balance = this.repo.balance(id)
      if (archived && balance !== 0) {
        this.repo.insertMovement({
          potId: id,
          amountCents: -balance,
          date: this.ctx.today(),
          note: 'Liberado al archivar el objetivo',
        })
      }
      this.repo.update(pot.id, { archivedAt: archived ? new Date().toISOString() : null })
    })
  }

  deleteGoal(id: number): void {
    this.requireGoal(id)
    this.repo.delete(id)
  }

  movements(potId: number): PotMovementDTO[] {
    this.requirePot(potId)
    return this.repo.movements(potId)
  }

  /**
   * Aportación (positiva) o retirada (negativa) de un apartado. El dinero no se mueve de
   * cuenta: solo se reserva. Por eso no se puede reservar más de lo disponible ni retirar
   * más de lo apartado.
   */
  addMovement(input: z.infer<typeof potMovementInput>): PotMovementDTO {
    return this.ctx.tx(() => {
      const pot = this.requirePot(input.potId)
      if (pot.archivedAt) throw businessRule('Este objetivo está archivado.')
      if (input.amountCents > 0) {
        const { availableCents } = this.wealth.snapshot()
        if (input.amountCents > availableCents) {
          throw businessRule(
            availableCents > 0
              ? `Solo tienes ${formatMoney(availableCents)} disponibles para apartar.`
              : 'No tienes dinero disponible para apartar. Revisa los saldos de tus cuentas.',
          )
        }
      } else {
        const balance = this.repo.balance(pot.id)
        if (-input.amountCents > balance) {
          throw businessRule(`Solo hay ${formatMoney(balance)} apartados aquí.`)
        }
      }
      const id = this.repo.insertMovement({ ...input })
      const created = this.repo.findMovement(id)
      if (!created) throw notFound('la aportación')
      return {
        id,
        potId: created.potId,
        amountCents: created.amountCents,
        date: created.date,
        note: created.note,
      }
    })
  }

  deleteMovement(id: number): void {
    this.ctx.tx(() => {
      const m = this.repo.findMovement(id)
      if (!m) throw notFound('el movimiento del apartado')
      if (m.amountCents < 0) {
        // Deshacer una retirada vuelve a reservar ese dinero: debe estar disponible.
        const { availableCents } = this.wealth.snapshot()
        if (-m.amountCents > availableCents) {
          throw businessRule('No hay dinero disponible suficiente para deshacer esta retirada.')
        }
      } else if (this.repo.balance(m.potId) - m.amountCents < 0) {
        throw businessRule('No se puede borrar: el apartado quedaría en negativo.')
      }
      this.repo.deleteMovement(id)
    })
  }
}
