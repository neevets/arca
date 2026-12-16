import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { BackupStatus } from '@shared/contracts/system'
import type { Ctx } from '../../core/context'
import type { Statement } from 'better-sqlite3'
import { openDatabase, type Sqlite } from '../../core/db/connection'
import { getSchemaVersion, LATEST_SCHEMA_VERSION, migrate } from '../../core/db/migrate'
import { TABLE_ORDER, type TableName } from '../../core/db/schema'
import { decryptBackup, encryptBackup } from '../../core/crypto/backup-file'
import type { ScryptParams } from '../../core/crypto/aead'
import { AppError } from '../../core/errors'
import type { SettingsRepository } from '../settings/repository'

export const BACKUP_EXTENSION = 'arcabackup'
const FILE_RE = new RegExp(`^arca-\\d{4}-\\d{2}-\\d{2}-\\d{6}\\.${BACKUP_EXTENSION}$`)

type Cell = string | number | null | { $b64: string }
type Row = Record<string, Cell>

const dumpSchema = z.object({
  format: z.literal('arca-dump'),
  schemaVersion: z.number().int().min(1),
  tables: z.record(
    z.string(),
    z.array(
      z.record(
        z.string(),
        z.union([z.string(), z.number(), z.null(), z.object({ $b64: z.string() })]),
      ),
    ),
  ),
})

/** Ajustes propios de este equipo: no se sobrescriben al restaurar una copia. */
const MACHINE_SETTINGS = ['backup', 'lock']

export class BackupService {
  constructor(
    private readonly ctx: Ctx,
    private readonly settings: SettingsRepository,
    private readonly appVersion: string,
    private readonly kdf?: ScryptParams,
  ) {}

  status(): BackupStatus {
    const b = this.settings.get('backup')
    return {
      folder: b.folder,
      autoEnabled: b.autoEnabled,
      frequencyDays: b.frequencyDays,
      keepLast: b.keepLast,
      lastBackupAt: b.lastBackupAt,
      lastBackupFile: b.lastBackupFile,
      hasStoredPassword: b.password !== null,
      lastError: b.lastError,
    }
  }

  setFolder(folder: string): BackupStatus {
    this.settings.set('backup', { ...this.settings.get('backup'), folder })
    return this.status()
  }

  configure(input: {
    autoEnabled: boolean
    frequencyDays: number
    keepLast: number
    password: string | null
  }): BackupStatus {
    const current = this.settings.get('backup')
    const password =
      input.password === null ? current.password : input.password === '' ? null : input.password
    if (input.autoEnabled && password === null) {
      throw new AppError(
        'VALIDATION',
        'Para las copias automáticas necesitas indicar una contraseña.',
      )
    }
    if (input.autoEnabled && current.folder === null) {
      throw new AppError('VALIDATION', 'Elige primero la carpeta donde guardar las copias.')
    }
    this.settings.set('backup', {
      ...current,
      autoEnabled: input.autoEnabled,
      frequencyDays: input.frequencyDays,
      keepLast: input.keepLast,
      password,
    })
    return this.status()
  }

  /** Volcado JSON de todas las tablas. Los BLOB (adjuntos) van en base64. */
  dump(): Buffer {
    const tables: Record<string, Row[]> = {}
    for (const table of TABLE_ORDER) {
      const rows = this.ctx.sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all() as Record<
        string,
        unknown
      >[]
      tables[table] = rows.map((row) => {
        const out: Row = {}
        for (const [k, v] of Object.entries(row)) {
          out[k] = Buffer.isBuffer(v)
            ? { $b64: v.toString('base64') }
            : (v as string | number | null)
        }
        return out
      })
    }
    return Buffer.from(
      JSON.stringify({
        format: 'arca-dump',
        schemaVersion: getSchemaVersion(this.ctx.sqlite),
        tables,
      }),
    )
  }

  async createFile(password: string): Promise<Buffer> {
    return encryptBackup(
      this.dump(),
      password,
      {
        appVersion: this.appVersion,
        schemaVersion: getSchemaVersion(this.ctx.sqlite),
        createdAt: new Date().toISOString(),
      },
      this.kdf,
    )
  }

  async writeToFolder(folder: string, password: string, now = new Date()): Promise<string> {
    mkdirSync(folder, { recursive: true })
    const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
    const name = `arca-${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}-${stamp.slice(9, 15)}.${BACKUP_EXTENSION}`
    const file = join(folder, name)
    writeFileSync(file, await this.createFile(password))
    this.recordSuccess(file, now)
    return file
  }

  recordSuccess(file: string, now = new Date()): void {
    this.settings.set('backup', {
      ...this.settings.get('backup'),
      lastBackupAt: now.toISOString(),
      lastBackupFile: file,
      lastError: null,
    })
  }

  /** Borra las copias automáticas más antiguas, conservando las `keepLast` más recientes. */
  prune(folder: string, keepLast: number): void {
    const files = readdirSync(folder)
      .filter((f) => FILE_RE.test(f))
      .sort()
    for (const f of files.slice(0, Math.max(0, files.length - keepLast))) rmSync(join(folder, f))
  }

  /** Copia automática si toca según la frecuencia. Nunca lanza: registra el error. */
  async runAutoBackupIfDue(now = new Date()): Promise<string | null> {
    const b = this.settings.get('backup')
    if (!b.autoEnabled || !b.folder || !b.password) return null
    if (b.lastBackupAt && now.getTime() - Date.parse(b.lastBackupAt) < b.frequencyDays * 86_400_000)
      return null
    try {
      const file = await this.writeToFolder(b.folder, b.password, now)
      this.prune(b.folder, b.keepLast)
      return file
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.settings.set('backup', {
        ...this.settings.get('backup'),
        lastError: `No se pudo crear la copia automática: ${message}`,
      })
      return null
    }
  }

  /**
   * Restaura una copia. Se reconstruye primero en memoria (aplicando migraciones si la copia
   * es de una versión anterior) y después se sustituye todo en una única transacción:
   * si algo falla, los datos actuales quedan intactos.
   */
  async restore(file: Buffer, password: string, beforeApply?: () => Promise<void>): Promise<void> {
    const { payload } = await decryptBackup(file, password)
    let dump: z.infer<typeof dumpSchema>
    try {
      dump = dumpSchema.parse(JSON.parse(payload.toString('utf8')))
    } catch {
      throw new AppError('VALIDATION', 'La copia de seguridad no tiene un formato válido.')
    }
    if (dump.schemaVersion > LATEST_SCHEMA_VERSION) {
      throw new AppError(
        'VALIDATION',
        'Esta copia se creó con una versión más reciente de Arca. Actualiza la aplicación para restaurarla.',
      )
    }

    const staging = openDatabase(':memory:').sqlite
    try {
      migrate(staging, dump.schemaVersion)
      staging.pragma('foreign_keys = OFF')
      staging.transaction(() => {
        for (const table of TABLE_ORDER)
          insertRows(staging, table, (dump.tables[table] ?? []).map(decodeRow))
      })()
      migrate(staging)
      // Punto de no retorno: la copia es válida. Se ejecuta el gancho (p. ej. copia de seguridad
      // del estado actual) y solo si tiene éxito se sustituyen los datos.
      if (beforeApply) await beforeApply()
      const live = this.ctx.sqlite
      const preserved = live
        .prepare(
          `SELECT key, value FROM settings WHERE key IN (${MACHINE_SETTINGS.map(() => '?').join(',')})`,
        )
        .all(...MACHINE_SETTINGS) as { key: string; value: string }[]

      live.transaction(() => {
        live.pragma('defer_foreign_keys = ON')
        for (const table of [...TABLE_ORDER].reverse()) live.prepare(`DELETE FROM ${table}`).run()
        for (const table of TABLE_ORDER) {
          insertRows(
            live,
            table,
            staging.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all() as Record<
              string,
              unknown
            >[],
          )
        }
        const upsert = live.prepare(
          'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        )
        for (const s of preserved) upsert.run(s.key, s.value)
        const violations = live.pragma('foreign_key_check') as unknown[]
        if (violations.length > 0)
          throw new AppError(
            'VALIDATION',
            'La copia contiene datos incoherentes y no se ha restaurado.',
          )
      })()
    } catch (err) {
      if (err instanceof AppError) throw err
      throw new AppError(
        'VALIDATION',
        'No se ha podido restaurar la copia: los datos no son compatibles.',
      )
    } finally {
      staging.close()
    }
  }

  readFile(path: string): Buffer {
    return readFileSync(path)
  }
}

function decodeRow(row: Row): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    out[k] = v !== null && typeof v === 'object' ? Buffer.from(v.$b64, 'base64') : v
  }
  return out
}

/** Inserta filas usando solo columnas que existen en la tabla (nombres validados contra el esquema). */
function insertRows(db: Sqlite, table: TableName, rows: Record<string, unknown>[]): void {
  if (rows.length === 0) return
  const columns = new Set(
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name),
  )
  const cache = new Map<string, Statement<unknown[]>>()
  for (const row of rows) {
    const keys = Object.keys(row).filter((k) => columns.has(k))
    const sig = keys.join(',')
    let stmt = cache.get(sig)
    if (!stmt) {
      stmt = db.prepare<unknown[]>(
        `INSERT INTO ${table} (${keys.map((k) => `"${k}"`).join(',')}) VALUES (${keys.map(() => '?').join(',')})`,
      )
      cache.set(sig, stmt)
    }
    stmt.run(...keys.map((k) => row[k]))
  }
}
