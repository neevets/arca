import { z } from 'zod'
import { channel, isoDate, name, nonNegativeCents, positiveCents } from './define'

export type KeyProtection = 'os' | 'password' | 'none'

export interface SessionStatus {
  state: 'locked' | 'ready'
  protection: KeyProtection
  onboardingCompleted: boolean
  userName: string
  pinEnabled: boolean
  autoLockMinutes: number
}

export interface AppSettings {
  userName: string
  currency: string
  onboardingCompleted: boolean
  emergencyTargetMonths: number
  essentialMonthlyOverrideCents: number | null
}

export interface SecurityStatus {
  protection: KeyProtection
  osBackend: string
  osAvailable: boolean
  /** The OS offers no real protection for the key (no DPAPI available): the UI warns about it. */
  osWeak: boolean
  pinEnabled: boolean
  autoLockMinutes: number
  dataPath: string
}

export interface BackupStatus {
  folder: string | null
  autoEnabled: boolean
  frequencyDays: number
  keepLast: number
  lastBackupAt: string | null
  lastBackupFile: string | null
  hasStoredPassword: boolean
  lastError: string | null
}

export interface AppInfo {
  version: string
  dataPath: string
  platform: string
}

export type UpdateState =
  'unsupported' | 'idle' | 'checking' | 'downloading' | 'ready' | 'upToDate' | 'failed'

export interface UpdateStatus {
  state: UpdateState
  /** The new version, once one has been found. */
  version: string | null
}

export const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'MXN', 'ARS', 'COP', 'CLP', 'PEN'] as const

export const MIN_PASSWORD = 8
const password = z
  .string()
  .min(MIN_PASSWORD, `Debe tener al menos ${MIN_PASSWORD} caracteres.`)
  .max(256)
const pin = z.string().regex(/^\d{4,8}$/, 'El PIN debe tener entre 4 y 8 cifras.')

export const onboardingInput = z.object({
  userName: z.string().trim().max(60),
  currency: z.enum(CURRENCIES),
  accounts: z
    .array(
      z.object({
        name,
        type: z.enum(['checking', 'cash', 'savings', 'deposit', 'other']),
        balanceCents: z.number().int(),
      }),
    )
    .max(20),
  income: z
    .object({ name, amountCents: positiveCents, dayOfMonth: z.number().int().min(1).max(31) })
    .nullable(),
  essentialExpenses: z
    .array(
      z.object({
        categoryKey: z.enum([
          'housing',
          'utilities',
          'food',
          'transport',
          'health',
          'insurance',
          'debts',
        ]),
        amountCents: positiveCents,
      }),
    )
    .max(10),
  savingsGoal: z
    .object({ name, targetCents: positiveCents, targetDate: isoDate.nullable() })
    .nullable(),
  emergencyFund: z
    .object({ targetMonths: z.number().int().min(1).max(24), currentCents: nonNegativeCents })
    .nullable(),
  backup: z.object({ enable: z.boolean(), password: password.nullable() }),
})
export type OnboardingInput = z.infer<typeof onboardingInput>

export const systemContract = {
  'app.info': channel<AppInfo>()(z.undefined()),
  'updates.status': channel<UpdateStatus>()(z.undefined()),
  'updates.check': channel<UpdateStatus>()(z.undefined()),
  'updates.install': channel<null>()(z.undefined()),
  'session.status': channel<SessionStatus>()(z.undefined()),
  'session.unlock': channel<SessionStatus>()(z.object({ password: z.string().min(1).max(256) })),
  'settings.get': channel<AppSettings>()(z.undefined()),
  'settings.update': channel<AppSettings>()(
    z.object({ userName: z.string().trim().max(60), currency: z.enum(CURRENCIES) }).partial(),
  ),
  'onboarding.complete': channel<void>()(onboardingInput),
  'security.status': channel<SecurityStatus>()(z.undefined()),
  'security.setPassword': channel<SecurityStatus>()(
    z.object({ currentPassword: z.string().max(256).nullable(), newPassword: password }),
  ),
  'security.removePassword': channel<SecurityStatus>()(
    z.object({ currentPassword: z.string().max(256) }),
  ),
  'security.setPin': channel<SecurityStatus>()(z.object({ pin: pin.nullable() })),
  'security.verifyPin': channel<boolean>()(z.object({ pin: z.string().max(8) })),
  'security.setAutoLock': channel<SecurityStatus>()(
    z.object({ minutes: z.number().int().min(0).max(240) }),
  ),
  'backup.status': channel<BackupStatus>()(z.undefined()),
  'backup.chooseFolder': channel<BackupStatus>()(z.undefined()),
  'backup.configure': channel<BackupStatus>()(
    z.object({
      autoEnabled: z.boolean(),
      frequencyDays: z.number().int().min(1).max(90),
      keepLast: z.number().int().min(1).max(100),
      /** null keeps the stored password; "" clears it. */
      password: z.union([password, z.literal('')]).nullable(),
    }),
  ),
  'backup.createNow': channel<{ file: string } | null>()(
    z.object({ password: password.nullable(), saveAs: z.boolean() }),
  ),
  'backup.restore': channel<{ restoredAt: string } | null>()(
    z.object({ password: z.string().min(1).max(256) }),
  ),
} as const
