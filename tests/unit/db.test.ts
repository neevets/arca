import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../../src/main/core/db/connection'
import { getSchemaVersion, LATEST_SCHEMA_VERSION, migrate } from '../../src/main/core/db/migrate'

const dirs: string[] = []
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'arca-db-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('base de datos', () => {
  it('aplica las migraciones y fija user_version', () => {
    const { sqlite } = openDatabase(':memory:')
    migrate(sqlite)
    expect(getSchemaVersion(sqlite)).toBe(LATEST_SCHEMA_VERSION)
    const tables = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[]
    expect(tables.map((t) => t.name).sort()).toContain('transactions')
    migrate(sqlite) // idempotente
    expect(getSchemaVersion(sqlite)).toBe(LATEST_SCHEMA_VERSION)
  })

  it('impone las reglas de signo de los movimientos', () => {
    const { sqlite } = openDatabase(':memory:')
    migrate(sqlite)
    sqlite.prepare("INSERT INTO accounts (name, type) VALUES ('Banco', 'checking')").run()
    const insert = sqlite.prepare(
      'INSERT INTO transactions (account_id, kind, amount_cents, date) VALUES (1, ?, ?, ?)',
    )
    expect(() => insert.run('expense', 500, '2024-01-01')).toThrow(/CHECK/)
    expect(() => insert.run('income', -500, '2024-01-01')).toThrow(/CHECK/)
    expect(() => insert.run('transfer', 500, '2024-01-01')).toThrow(/CHECK/)
    expect(() => insert.run('expense', -500, '2024-01-01')).not.toThrow()
  })

  it('solo permite un fondo de emergencia', () => {
    const { sqlite } = openDatabase(':memory:')
    migrate(sqlite)
    const insert = sqlite.prepare("INSERT INTO pots (kind, name) VALUES (?, 'x')")
    insert.run('emergency')
    insert.run('goal')
    insert.run('goal')
    expect(() => insert.run('emergency')).toThrow(/UNIQUE/)
  })

  it('cifra el fichero en disco y rechaza una clave incorrecta', () => {
    const file = join(tempDir(), 'arca.db')
    const key = randomBytes(32)
    const first = openDatabase(file, key)
    migrate(first.sqlite)
    first.sqlite.prepare("INSERT INTO settings (key, value) VALUES ('secreto', '\"Nómina\"')").run()
    first.sqlite.close()

    const raw = readFileSync(file)
    expect(raw.subarray(0, 15).toString('latin1')).not.toBe('SQLite format 3')
    expect(raw.includes(Buffer.from('Nómina'))).toBe(false)

    expect(() => openDatabase(file, randomBytes(32))).toThrow(/descifrar/)
    const again = openDatabase(file, key)
    expect(again.sqlite.prepare('SELECT value FROM settings').get()).toEqual({ value: '"Nómina"' })
    again.sqlite.close()
  })
})
