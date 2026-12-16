import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { CURRENCIES } from '@shared/contracts/system'
import type { Ctx } from '../../core/context'
import { settings } from '../../core/db/schema'

const backupSettings = z.object({
  folder: z.string().nullable(),
  autoEnabled: z.boolean(),
  frequencyDays: z.number().int(),
  keepLast: z.number().int(),
  lastBackupAt: z.string().nullable(),
  lastBackupFile: z.string().nullable(),
  /** Contraseña de las copias automáticas. Vive dentro de la base de datos cifrada. */
  password: z.string().nullable(),
  lastError: z.string().nullable(),
})

const lockSettings = z.object({
  pinHash: z.string().nullable(),
  autoLockMinutes: z.number().int(),
})

export const SETTINGS = {
  userName: { schema: z.string(), fallback: '' },
  currency: { schema: z.enum(CURRENCIES), fallback: 'EUR' as const },
  onboardingCompleted: { schema: z.boolean(), fallback: false },
  emergencyTargetMonths: { schema: z.number().int().min(1).max(24), fallback: 6 },
  essentialMonthlyOverrideCents: { schema: z.number().int().nullable(), fallback: null },
  backup: {
    schema: backupSettings,
    fallback: {
      folder: null,
      autoEnabled: false,
      frequencyDays: 7,
      keepLast: 10,
      lastBackupAt: null,
      lastBackupFile: null,
      password: null,
      lastError: null,
    },
  },
  lock: { schema: lockSettings, fallback: { pinHash: null, autoLockMinutes: 0 } },
  recurringLastRun: { schema: z.string().nullable(), fallback: null },
} as const

type Defs = typeof SETTINGS
export type SettingKey = keyof Defs
export type SettingValue<K extends SettingKey> = z.infer<Defs[K]['schema']>

export class SettingsRepository {
  constructor(private readonly ctx: Ctx) {}

  get<K extends SettingKey>(key: K): SettingValue<K> {
    const row = this.ctx.db.select().from(settings).where(eq(settings.key, key)).get()
    const def = SETTINGS[key]
    if (!row) return def.fallback as SettingValue<K>
    const parsed = def.schema.safeParse(JSON.parse(row.value))
    return (parsed.success ? parsed.data : def.fallback) as SettingValue<K>
  }

  set<K extends SettingKey>(key: K, value: SettingValue<K>): void {
    const json = JSON.stringify(SETTINGS[key].schema.parse(value))
    this.ctx.db
      .insert(settings)
      .values({ key, value: json })
      .onConflictDoUpdate({ target: settings.key, set: { value: json } })
      .run()
  }
}
