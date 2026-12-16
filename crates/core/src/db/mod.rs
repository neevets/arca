//! Encrypted SQLite connection, schema migrations and the shared [`Ctx`].

pub mod seed;

use std::cell::Cell;
use std::path::Path;

use rusqlite::{Connection, OpenFlags};

use crate::error::{AppError, Result};
use crate::messages as msg;

/// Migrations in order; the schema version of each one is its position (1, 2, ...).
pub const MIGRATIONS: &[&str] = &[include_str!("../../migrations/0001_init.sql")];
pub const LATEST_SCHEMA_VERSION: i64 = MIGRATIONS.len() as i64;

/// Tables in dependency order (parents first). Used by backups.
pub const TABLE_ORDER: &[&str] = &[
    "settings",
    "accounts",
    "categories",
    "recurring_items",
    "transactions",
    "attachments",
    "budgets",
    "pots",
    "pot_movements",
    "debts",
    "debt_payments",
];

/// Opens the database. With `key` the file is encrypted with SQLCipher (AES-256);
/// without a key (tests and in-memory staging only) it stays in plain text.
pub fn open_database(path: &Path, key: Option<&[u8]>) -> Result<Connection> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| AppError::unexpected("open database", e))?;
    configure(&conn, key)?;
    Ok(conn)
}

pub fn open_in_memory() -> Result<Connection> {
    let conn = Connection::open_in_memory().map_err(|e| AppError::unexpected("open memory db", e))?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    Ok(conn)
}

fn configure(conn: &Connection, key: Option<&[u8]>) -> Result<()> {
    if let Some(key) = key {
        if key.len() != 32 {
            return Err(AppError::internal("database key must be 32 bytes"));
        }
        // A raw key in SQLCipher's blob syntax: only hex digits, so nothing can be injected.
        let hex: String = key.iter().map(|b| format!("{b:02x}")).collect();
        conn.execute_batch(&format!("PRAGMA key = \"x'{hex}'\";")).map_err(|e| AppError::unexpected("set key", e))?;
    }
    // Fails with "file is not a database" when the key is wrong.
    if conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0)).is_err() {
        return Err(AppError::wrong_password(msg::CANNOT_DECRYPT_DB));
    }
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "busy_timeout", 5000)?;
    Ok(())
}

pub fn schema_version(conn: &Connection) -> Result<i64> {
    Ok(conn.query_row("PRAGMA user_version", [], |r| r.get(0))?)
}

/// Applies pending migrations up to `target` (the latest by default). Each migration runs in
/// its own transaction together with the version bump.
pub fn migrate(conn: &Connection, target: Option<i64>) -> Result<()> {
    let target = target.unwrap_or(LATEST_SCHEMA_VERSION);
    let current = schema_version(conn)?;
    if current > LATEST_SCHEMA_VERSION {
        return Err(AppError::internal(msg::NEWER_SCHEMA));
    }
    for version in (current + 1)..=target {
        let sql = MIGRATIONS[(version - 1) as usize];
        conn.execute_batch(&format!("BEGIN;\n{sql}\nPRAGMA user_version = {version};\nCOMMIT;")).map_err(|e| {
            let _ = conn.execute_batch("ROLLBACK;");
            AppError::unexpected("migration", e)
        })?;
    }
    Ok(())
}

/// Dependencies shared by every service: the connection and the clock.
pub struct Ctx {
    pub conn: Connection,
    depth: Cell<u32>,
    today: Box<dyn Fn() -> String + Send>,
}

impl Ctx {
    pub fn new(conn: Connection) -> Self {
        Self::with_clock(conn, Box::new(crate::dates::today_local))
    }

    pub fn with_clock(conn: Connection, today: Box<dyn Fn() -> String + Send>) -> Self {
        Self { conn, depth: Cell::new(0), today }
    }

    pub fn today(&self) -> String {
        (self.today)()
    }

    pub fn set_clock(&mut self, today: Box<dyn Fn() -> String + Send>) {
        self.today = today;
    }

    /// Runs `f` atomically. Calls nest through savepoints: an error rolls back only the
    /// innermost level and propagates, so the outermost call decides the final outcome.
    pub fn tx<T>(&self, f: impl FnOnce() -> Result<T>) -> Result<T> {
        let depth = self.depth.get();
        let name = format!("arca_sp_{depth}");
        self.conn.execute_batch(&format!("SAVEPOINT {name}"))?;
        self.depth.set(depth + 1);
        let result = f();
        self.depth.set(depth);
        match result {
            Ok(value) => {
                self.conn.execute_batch(&format!("RELEASE {name}"))?;
                Ok(value)
            }
            Err(err) => {
                let _ = self.conn.execute_batch(&format!("ROLLBACK TO {name}; RELEASE {name}"));
                Err(err)
            }
        }
    }

    pub fn last_id(&self) -> i64 {
        self.conn.last_insert_rowid()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_and_rolls_back_nested_transactions() {
        let ctx = Ctx::new(open_in_memory().unwrap());
        migrate(&ctx.conn, None).unwrap();
        assert_eq!(schema_version(&ctx.conn).unwrap(), LATEST_SCHEMA_VERSION);
        let insert = |name: &str| {
            ctx.conn
                .execute("INSERT INTO accounts (name, type) VALUES (?1, 'cash')", [name])
                .map(|_| ())
                .map_err(AppError::from)
        };
        let res: Result<()> = ctx.tx(|| {
            insert("A")?;
            let inner: Result<()> = ctx.tx(|| {
                insert("B")?;
                Err(AppError::rule("boom"))
            });
            assert!(inner.is_err());
            Ok(())
        });
        assert!(res.is_ok());
        let names: Vec<String> = ctx
            .conn
            .prepare("SELECT name FROM accounts ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<std::result::Result<_, _>>()
            .unwrap();
        assert_eq!(names, ["A"]);
    }

    #[test]
    fn check_constraints_become_validation_errors() {
        let ctx = Ctx::new(open_in_memory().unwrap());
        migrate(&ctx.conn, None).unwrap();
        let err = ctx
            .conn
            .execute("INSERT INTO accounts (name, type) VALUES ('X', 'bogus')", [])
            .map_err(AppError::from)
            .unwrap_err();
        assert_eq!(err.code, crate::error::ErrorCode::Validation);
    }

    #[test]
    fn encrypted_file_needs_the_right_key() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("arca.db");
        let key = [7u8; 32];
        {
            let conn = open_database(&path, Some(&key)).unwrap();
            migrate(&conn, None).unwrap();
            conn.execute("INSERT INTO accounts (name, type) VALUES ('Secreto', 'cash')", []).unwrap();
        }
        let raw = std::fs::read(&path).unwrap();
        assert!(!raw.starts_with(b"SQLite format 3"));
        assert!(!raw.windows(7).any(|w| w == b"Secreto"));
        let err = open_database(&path, Some(&[8u8; 32])).unwrap_err();
        assert_eq!(err.code, crate::error::ErrorCode::WrongPassword);
        let conn = open_database(&path, Some(&key)).unwrap();
        let name: String = conn.query_row("SELECT name FROM accounts", [], |r| r.get(0)).unwrap();
        assert_eq!(name, "Secreto");
    }
}
