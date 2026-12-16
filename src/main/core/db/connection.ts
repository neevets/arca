import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import * as schema from './schema'
import { AppError } from '../errors'

export type Sqlite = Database.Database
export type Db = BetterSQLite3Database<typeof schema>

export interface DbHandle {
  sqlite: Sqlite
  db: Db
}

/**
 * Abre la base de datos. Con `key`, el fichero se cifra con SQLite3MultipleCiphers
 * (ChaCha20-Poly1305). Sin clave (solo pruebas) queda en claro.
 */
export function openDatabase(file: string, key?: Buffer): DbHandle {
  const sqlite = new Database(file)
  try {
    if (key) {
      if (key.length !== 32) throw new Error('La clave de la base de datos debe tener 32 bytes')
      // hexkey solo admite [0-9a-f]: no hay riesgo de inyección en el PRAGMA.
      sqlite.pragma(`hexkey='${key.toString('hex')}'`)
    }
    // Falla con "file is not a database" si la clave no es correcta.
    sqlite.prepare('SELECT count(*) FROM sqlite_master').get()
    sqlite.pragma('journal_mode = WAL')
    sqlite.pragma('foreign_keys = ON')
    sqlite.pragma('busy_timeout = 5000')
  } catch (err) {
    sqlite.close()
    if (err instanceof Error && /not a database/i.test(err.message)) {
      throw new AppError('WRONG_PASSWORD', 'No se ha podido descifrar la base de datos.')
    }
    throw err
  }
  return { sqlite, db: drizzle(sqlite, { schema }) }
}
