import type { EssentialSource } from '@shared/contracts/pots'
import { addMonthsAnchored, diffMonths, monthOf, type ISODate } from '@shared/dates'

/**
 * Gastos esenciales mensuales: valor manual si existe; si no, media de los últimos meses
 * completos con datos; si no hay historial, suma de presupuestos esenciales.
 */
export function essentialMonthly(
  manualCents: number | null,
  historyTotals: number[],
  essentialBudgetsCents: number,
): { cents: number; source: EssentialSource } {
  if (manualCents !== null) return { cents: manualCents, source: 'manual' }
  const withData = historyTotals.filter((v) => v > 0)
  if (withData.length > 0) {
    const sum = withData.reduce((a, b) => a + b, 0)
    return { cents: Math.round(sum / withData.length), source: 'history' }
  }
  if (essentialBudgetsCents > 0) return { cents: essentialBudgetsCents, source: 'budgets' }
  return { cents: 0, source: 'none' }
}

export interface EmergencyProgress {
  targetCents: number
  progress: number
  monthsCovered: number
  remainingCents: number
}

export function emergencyProgress(
  balanceCents: number,
  essentialMonthlyCents: number,
  targetMonths: number,
): EmergencyProgress {
  const targetCents = essentialMonthlyCents * targetMonths
  const progress = targetCents > 0 ? Math.min(1, Math.max(0, balanceCents / targetCents)) : 0
  const monthsCovered =
    essentialMonthlyCents > 0
      ? Math.floor((Math.max(0, balanceCents) * 10) / essentialMonthlyCents) / 10
      : 0
  return {
    targetCents,
    progress: Math.round(progress * 1000) / 1000,
    monthsCovered,
    remainingCents: Math.max(0, targetCents - balanceCents),
  }
}

export interface GoalProjectionInput {
  targetCents: number
  balanceCents: number
  plannedMonthlyCents: number | null
  /** Media mensual de aportaciones netas recientes (si no hay plan). */
  recentMonthlyCents: number
  targetDate: ISODate | null
  today: ISODate
}

export interface GoalProjection {
  progress: number
  remainingCents: number
  completed: boolean
  estimatedDate: ISODate | null
  requiredMonthlyCents: number | null
  onTrack: boolean | null
}

export function projectGoal(input: GoalProjectionInput): GoalProjection {
  const remainingCents = Math.max(0, input.targetCents - input.balanceCents)
  const progress =
    Math.round(Math.min(1, Math.max(0, input.balanceCents / input.targetCents)) * 1000) / 1000
  if (remainingCents === 0) {
    return {
      progress: 1,
      remainingCents: 0,
      completed: true,
      estimatedDate: null,
      requiredMonthlyCents: null,
      onTrack: true,
    }
  }

  const pace =
    input.plannedMonthlyCents ?? (input.recentMonthlyCents > 0 ? input.recentMonthlyCents : 0)
  const estimatedDate =
    pace > 0 ? addMonthsAnchored(input.today, Math.ceil(remainingCents / pace)) : null

  let requiredMonthlyCents: number | null = null
  if (input.targetDate) {
    const monthsLeft = Math.max(1, diffMonths(monthOf(input.today), monthOf(input.targetDate)))
    requiredMonthlyCents =
      input.targetDate < input.today ? remainingCents : Math.ceil(remainingCents / monthsLeft)
  }

  let onTrack: boolean | null = null
  if (input.targetDate) {
    onTrack = estimatedDate !== null && estimatedDate <= input.targetDate
  }

  return {
    progress,
    remainingCents,
    completed: false,
    estimatedDate,
    requiredMonthlyCents,
    onTrack,
  }
}
