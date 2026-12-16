import { z } from 'zod'
import {
  cents,
  channel,
  color,
  icon,
  id,
  isoDate,
  name,
  nonNegativeCents,
  positiveCents,
  type ColorName,
  type IconName,
} from './define'

export type EssentialSource = 'manual' | 'history' | 'budgets' | 'none'

export interface PotMovementDTO {
  id: number
  potId: number
  amountCents: number
  date: string
  note: string | null
}

export interface EmergencyFundDTO {
  potId: number | null
  accountId: number | null
  balanceCents: number
  targetMonths: number
  essentialMonthlyCents: number
  essentialSource: EssentialSource
  targetCents: number
  /** 0..1 */
  progress: number
  /** Meses de gastos esenciales que cubre el fondo (1 decimal). */
  monthsCovered: number
  remainingCents: number
}

export interface GoalDTO {
  id: number
  name: string
  targetCents: number
  targetDate: string | null
  plannedMonthlyCents: number | null
  accountId: number | null
  color: ColorName
  icon: IconName
  balanceCents: number
  progress: number
  remainingCents: number
  /** Fecha estimada de cumplimiento según aportaciones planificadas o el ritmo real. */
  estimatedDate: string | null
  /** Aportación mensual necesaria para llegar a la fecha límite. */
  requiredMonthlyCents: number | null
  onTrack: boolean | null
  completed: boolean
  archived: boolean
}

export const goalInput = z.object({
  name,
  targetCents: positiveCents,
  targetDate: isoDate.nullable(),
  plannedMonthlyCents: positiveCents.nullable(),
  accountId: id.nullable(),
  color,
  icon,
})

export const potMovementInput = z.object({
  potId: id,
  /** Positivo: aportación; negativo: retirada. */
  amountCents: cents.refine((v) => v !== 0, 'El importe no puede ser cero.'),
  date: isoDate,
  note: z.string().trim().max(200).nullable(),
})

export const potsContract = {
  'pots.emergency': channel<EmergencyFundDTO>()(z.undefined()),
  'pots.configureEmergency': channel<EmergencyFundDTO>()(
    z.object({
      targetMonths: z.number().int().min(1).max(24),
      essentialMonthlyOverrideCents: nonNegativeCents.nullable(),
      accountId: id.nullable(),
    }),
  ),
  'pots.goals': channel<GoalDTO[]>()(z.object({ includeArchived: z.boolean() }).optional()),
  'pots.createGoal': channel<GoalDTO>()(goalInput),
  'pots.updateGoal': channel<GoalDTO>()(goalInput.extend({ id })),
  'pots.setGoalArchived': channel<void>()(z.object({ id, archived: z.boolean() })),
  'pots.deleteGoal': channel<void>()(z.object({ id })),
  'pots.movements': channel<PotMovementDTO[]>()(z.object({ potId: id })),
  'pots.addMovement': channel<PotMovementDTO>()(potMovementInput),
  'pots.deleteMovement': channel<void>()(z.object({ id })),
} as const
