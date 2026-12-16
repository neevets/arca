import type { OnboardingInput } from '@shared/contracts/system'
import { addMonthsAnchored, daysInMonth, makeDate, monthOf } from '@shared/dates'
import type { Ctx } from '../../core/context'
import { categoryIdByKey } from '../../core/db/seed'
import type { Services } from '../../services'

const ACCOUNT_COLORS = ['blue', 'emerald', 'violet', 'amber', 'sky', 'pink'] as const

/** Primera fecha >= hoy con ese día del mes (recortado al último día). */
function nextDayOfMonth(today: string, day: number): string {
  const [y, m] = today.split('-').map(Number) as [number, number]
  const candidate = makeDate(y, m, Math.min(day, daysInMonth(y, m)))
  return candidate >= today ? candidate : addMonthsAnchored(candidate, 1, day)
}

/**
 * Aplica el asistente inicial en una sola transacción. Cada bloque es opcional:
 * lo que la usuaria omite se puede configurar después desde cada sección.
 */
export function completeOnboarding(
  ctx: Ctx,
  s: Services,
  input: OnboardingInput,
  defaultBackupFolder: string,
): void {
  ctx.tx(() => {
    const today = ctx.today()
    s.settings.set('userName', input.userName)
    s.settings.set('currency', input.currency)

    const created = input.accounts.map((a, i) =>
      s.accounts.create({
        name: a.name,
        type: a.type,
        isLiquid: a.type !== 'deposit',
        color: ACCOUNT_COLORS[i % ACCOUNT_COLORS.length] ?? 'blue',
        openingBalanceCents: a.balanceCents,
        openingDate: today,
      }),
    )
    const mainAccount = created.find((a) => a.type === 'checking') ?? created[0]

    if (input.income && mainAccount) {
      s.recurring.create({
        name: input.income.name,
        kind: 'income',
        amountCents: input.income.amountCents,
        accountId: mainAccount.id,
        categoryId: categoryIdByKey(ctx, 'salary'),
        frequency: 'monthly',
        interval: 1,
        startDate: nextDayOfMonth(today, input.income.dayOfMonth),
        endDate: null,
        isBill: false,
        billType: null,
        autoRegister: false,
        notes: null,
      })
    }

    const month = monthOf(today)
    for (const e of input.essentialExpenses) {
      const categoryId = categoryIdByKey(ctx, e.categoryKey)
      if (categoryId !== null) s.budgets.set(categoryId, month, e.amountCents)
    }

    if (input.savingsGoal) {
      s.pots.createGoal({
        name: input.savingsGoal.name,
        targetCents: input.savingsGoal.targetCents,
        targetDate: input.savingsGoal.targetDate,
        plannedMonthlyCents: null,
        accountId: null,
        color: 'sky',
        icon: 'piggy-bank',
      })
    }

    const fund = s.pots.ensureEmergencyPot()
    if (input.emergencyFund) {
      s.settings.set('emergencyTargetMonths', input.emergencyFund.targetMonths)
      if (input.emergencyFund.currentCents > 0) {
        s.pots.addMovement({
          potId: fund.id,
          amountCents: input.emergencyFund.currentCents,
          date: today,
          note: 'Saldo inicial del fondo',
        })
      }
    }

    if (input.backup.enable && input.backup.password) {
      s.settings.set('backup', {
        ...s.settings.get('backup'),
        folder: defaultBackupFolder,
        autoEnabled: true,
        password: input.backup.password,
      })
    }

    s.settings.set('onboardingCompleted', true)
  })
}
