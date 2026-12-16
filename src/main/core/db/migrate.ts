import type { Sqlite } from './connection'

const files = import.meta.glob<string>('./migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** Migraciones en orden. La versión de cada una es su posición (1, 2, ...). */
export const MIGRATIONS: readonly string[] = Object.keys(files)
  .sort()
  .map((name) => files[name] as string)

export const LATEST_SCHEMA_VERSION = MIGRATIONS.length

export function getSchemaVersion(sqlite: Sqlite): number {
  return sqlite.pragma('user_version', { simple: true }) as number
}

/**
 * Aplica las migraciones pendientes hasta `target` (por defecto, la última).
 * Cada migración se ejecuta en su propia transacción junto con el cambio de versión.
 */
export function migrate(sqlite: Sqlite, target: number = LATEST_SCHEMA_VERSION): void {
  const current = getSchemaVersion(sqlite)
  if (current > LATEST_SCHEMA_VERSION) {
    throw new Error(
      `La base de datos pertenece a una versión más reciente de Arca (esquema ${current}).`,
    )
  }
  for (let version = current + 1; version <= target; version++) {
    const source = MIGRATIONS[version - 1] as string
    const statements = source
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean)
    sqlite.transaction(() => {
      for (const statement of statements) sqlite.exec(statement)
      sqlite.pragma(`user_version = ${version}`)
    })()
  }
}
