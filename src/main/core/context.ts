import { todayISO } from '@shared/dates'
import type { Db, DbHandle, Sqlite } from './db/connection'

/** Dependencias compartidas por repositorios y servicios. */
export interface Ctx {
  db: Db
  sqlite: Sqlite
  /** Ejecuta `fn` en una transacción SQLite (anidable mediante savepoints). */
  tx<T>(fn: () => T): T
  today(): string
}

export function createCtx(handle: DbHandle, today: () => string = () => todayISO()): Ctx {
  return {
    db: handle.db,
    sqlite: handle.sqlite,
    tx: <T>(fn: () => T): T => handle.sqlite.transaction(fn)(),
    today,
  }
}
