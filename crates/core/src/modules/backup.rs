//! Encrypted backups (AES-256-GCM, key from scrypt) and restore. A backup is a JSON dump of
//! every table, compressed and encrypted with a password the user chooses.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::{DateTime, SecondsFormat, Utc};
use regex::Regex;
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};

use crate::crypto::aead::ScryptParams;
use crate::crypto::backup_file::{decrypt_backup, encrypt_backup, BackupMeta};
use crate::db::{migrate, open_in_memory, schema_version, Ctx, LATEST_SCHEMA_VERSION, TABLE_ORDER};
use crate::error::{AppError, ErrorCode, Result};
use crate::input;
use crate::messages as msg;
use crate::modules::settings::{self, BackupSettings, MACHINE_SETTINGS};

pub const BACKUP_EXTENSION: &str = "arcabackup";

fn file_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^arca-\d{4}-\d{2}-\d{2}-\d{6}\.arcabackup$").expect("valid regex"))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupStatus {
    pub folder: Option<String>,
    pub auto_enabled: bool,
    pub frequency_days: i64,
    pub keep_last: i64,
    pub last_backup_at: Option<String>,
    pub last_backup_file: Option<String>,
    pub has_stored_password: bool,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigureInput {
    pub auto_enabled: bool,
    pub frequency_days: i64,
    pub keep_last: i64,
    /// None keeps the stored password; an empty string removes it.
    pub password: Option<String>,
}

impl ConfigureInput {
    pub fn validated(self) -> Result<Self> {
        Ok(Self {
            auto_enabled: self.auto_enabled,
            frequency_days: input::int_range("frequencyDays", self.frequency_days, 1, 90)?,
            keep_last: input::int_range("keepLast", self.keep_last, 1, 100)?,
            password: match self.password {
                Some(p) if !p.is_empty() => Some(input::password("password", &p)?),
                other => other,
            },
        })
    }
}

pub fn status(ctx: &Ctx) -> Result<BackupStatus> {
    let b = settings::backup(ctx)?;
    Ok(BackupStatus {
        has_stored_password: b.password.is_some(),
        folder: b.folder,
        auto_enabled: b.auto_enabled,
        frequency_days: b.frequency_days,
        keep_last: b.keep_last,
        last_backup_at: b.last_backup_at,
        last_backup_file: b.last_backup_file,
        last_error: b.last_error,
    })
}

fn update(ctx: &Ctx, f: impl FnOnce(&mut BackupSettings)) -> Result<()> {
    let mut b = settings::backup(ctx)?;
    f(&mut b);
    settings::set_backup(ctx, &b)
}

pub fn set_folder(ctx: &Ctx, folder: &str) -> Result<BackupStatus> {
    update(ctx, |b| b.folder = Some(folder.to_string()))?;
    status(ctx)
}

pub fn configure(ctx: &Ctx, input: &ConfigureInput) -> Result<BackupStatus> {
    let current = settings::backup(ctx)?;
    let password = match input.password.as_deref() {
        None => current.password.clone(),
        Some("") => None,
        Some(p) => Some(p.to_string()),
    };
    if input.auto_enabled && password.is_none() {
        return Err(AppError::validation(msg::BACKUP_NEEDS_PASSWORD));
    }
    if input.auto_enabled && current.folder.is_none() {
        return Err(AppError::validation(msg::BACKUP_NEEDS_FOLDER));
    }
    settings::set_backup(
        ctx,
        &BackupSettings {
            auto_enabled: input.auto_enabled,
            frequency_days: input.frequency_days,
            keep_last: input.keep_last,
            password,
            ..current
        },
    )?;
    status(ctx)
}

// Dump --------------------------------------------------------------------------------------

fn read_rows(conn: &Connection, table: &str) -> Result<Vec<Vec<(String, SqlValue)>>> {
    // Table names only ever come from TABLE_ORDER, never from input.
    let mut stmt = conn.prepare(&format!("SELECT * FROM {table} ORDER BY rowid"))?;
    let names: Vec<String> = stmt.column_names().map(String::from).collect();
    let rows = stmt
        .query_map([], |r| {
            names
                .iter()
                .enumerate()
                .map(|(i, name)| Ok((name.clone(), r.get_ref(i)?.to_owned_value())))
                .collect::<rusqlite::Result<Vec<_>>>()
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

trait ToOwnedValue {
    fn to_owned_value(self) -> SqlValue;
}

impl ToOwnedValue for ValueRef<'_> {
    fn to_owned_value(self) -> SqlValue {
        match self {
            ValueRef::Null => SqlValue::Null,
            ValueRef::Integer(i) => SqlValue::Integer(i),
            ValueRef::Real(f) => SqlValue::Real(f),
            ValueRef::Text(t) => SqlValue::Text(String::from_utf8_lossy(t).into_owned()),
            ValueRef::Blob(b) => SqlValue::Blob(b.to_vec()),
        }
    }
}

fn to_json(v: SqlValue) -> Json {
    match v {
        SqlValue::Null => Json::Null,
        SqlValue::Integer(i) => Json::from(i),
        SqlValue::Real(f) => serde_json::Number::from_f64(f).map_or(Json::Null, Json::Number),
        SqlValue::Text(t) => Json::String(t),
        SqlValue::Blob(b) => {
            let mut m = Map::new();
            m.insert("$b64".into(), Json::String(B64.encode(b)));
            Json::Object(m)
        }
    }
}

/// JSON dump of every table. BLOBs (attachments) are base64.
pub fn dump(ctx: &Ctx) -> Result<Vec<u8>> {
    let mut tables = Map::new();
    for table in TABLE_ORDER {
        let rows: Vec<Json> = read_rows(&ctx.conn, table)?
            .into_iter()
            // The Google Drive connection belongs to this device and holds a token.
            .filter(|row| {
                *table != "settings"
                    || !row
                        .iter()
                        .any(|(k, v)| k == "key" && matches!(v, SqlValue::Text(t) if t == settings::CLOUD_KEY))
            })
            .map(|row| Json::Object(row.into_iter().map(|(k, v)| (k, to_json(v))).collect()))
            .collect();
        tables.insert((*table).to_string(), Json::Array(rows));
    }
    let doc = serde_json::json!({
        "format": "arca-dump",
        "schemaVersion": schema_version(&ctx.conn)?,
        "tables": tables,
    });
    Ok(serde_json::to_vec(&doc)?)
}

fn iso(now: DateTime<Utc>) -> String {
    now.to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub fn create_file(
    ctx: &Ctx,
    password: &str,
    app_version: &str,
    kdf: ScryptParams,
    now: DateTime<Utc>,
) -> Result<Vec<u8>> {
    let created_at = iso(now);
    encrypt_backup(
        &dump(ctx)?,
        password,
        BackupMeta { app_version, schema_version: schema_version(&ctx.conn)?, created_at: &created_at },
        kdf,
    )
}

pub fn file_name(now: DateTime<Utc>) -> String {
    format!("arca-{}.{BACKUP_EXTENSION}", now.format("%Y-%m-%d-%H%M%S"))
}

pub fn record_success(ctx: &Ctx, file: &Path, now: DateTime<Utc>) -> Result<()> {
    update(ctx, |b| {
        b.last_backup_at = Some(iso(now));
        b.last_backup_file = Some(file.to_string_lossy().into_owned());
        b.last_error = None;
    })
}

pub fn write_to_folder(
    ctx: &Ctx,
    folder: &Path,
    password: &str,
    app_version: &str,
    kdf: ScryptParams,
    now: DateTime<Utc>,
) -> Result<PathBuf> {
    crate::fs::create_dir_all(folder)?;
    let file = folder.join(file_name(now));
    crate::fs::write(&file, create_file(ctx, password, app_version, kdf, now)?)?;
    record_success(ctx, &file, now)?;
    Ok(file)
}

/// Deletes the oldest automatic backups, keeping the `keep_last` most recent.
pub fn prune(folder: &Path, keep_last: usize) -> Result<()> {
    let mut files: Vec<String> =
        crate::fs::file_names(folder)?.into_iter().filter(|name| file_re().is_match(name)).collect();
    files.sort();
    let excess = files.len().saturating_sub(keep_last);
    for name in &files[..excess] {
        crate::fs::remove_file(&folder.join(name))?;
    }
    Ok(())
}

/// Automatic backup when it is due. Never fails: the error is recorded for the user.
pub fn run_auto_backup_if_due(ctx: &Ctx, app_version: &str, kdf: ScryptParams, now: DateTime<Utc>) -> Option<PathBuf> {
    let b = settings::backup(ctx).ok()?;
    let (true, Some(folder), Some(password)) = (b.auto_enabled, b.folder.as_deref(), b.password.as_deref()) else {
        return None;
    };
    if let Some(last) = b.last_backup_at.as_deref().and_then(|s| DateTime::parse_from_rfc3339(s).ok()) {
        let elapsed = now.signed_duration_since(last.with_timezone(&Utc));
        if elapsed.num_milliseconds() < b.frequency_days * 86_400_000 {
            return None;
        }
    }
    let folder = PathBuf::from(folder);
    let result = write_to_folder(ctx, &folder, password, app_version, kdf, now)
        .and_then(|file| prune(&folder, b.keep_last.max(1) as usize).map(|_| file));
    match result {
        Ok(file) => Some(file),
        Err(e) => {
            let _ = update(ctx, |b| b.last_error = Some(msg::auto_backup_failed(&e.message)));
            None
        }
    }
}

// Restore -----------------------------------------------------------------------------------

struct Dump {
    schema_version: i64,
    tables: Map<String, Json>,
}

fn invalid_format() -> AppError {
    AppError::validation(msg::BACKUP_INVALID_FORMAT)
}

fn parse_dump(payload: &[u8]) -> Result<Dump> {
    let doc: Json = serde_json::from_slice(payload).map_err(|_| invalid_format())?;
    let obj = doc.as_object().ok_or_else(invalid_format)?;
    if obj.get("format").and_then(Json::as_str) != Some("arca-dump") {
        return Err(invalid_format());
    }
    let schema_version =
        obj.get("schemaVersion").and_then(Json::as_i64).filter(|v| *v >= 1).ok_or_else(invalid_format)?;
    let tables = obj.get("tables").and_then(Json::as_object).ok_or_else(invalid_format)?;
    for rows in tables.values() {
        for row in rows.as_array().ok_or_else(invalid_format)? {
            for cell in row.as_object().ok_or_else(invalid_format)?.values() {
                let ok = match cell {
                    Json::Null | Json::String(_) | Json::Number(_) => true,
                    Json::Object(m) => m.len() == 1 && m.get("$b64").is_some_and(Json::is_string),
                    _ => false,
                };
                if !ok {
                    return Err(invalid_format());
                }
            }
        }
    }
    Ok(Dump { schema_version, tables: tables.clone() })
}

fn from_json(v: &Json) -> Result<SqlValue> {
    Ok(match v {
        Json::Null => SqlValue::Null,
        Json::String(s) => SqlValue::Text(s.clone()),
        Json::Number(n) => match n.as_i64() {
            Some(i) => SqlValue::Integer(i),
            None => SqlValue::Real(n.as_f64().unwrap_or(0.0)),
        },
        Json::Object(m) => {
            let b64 = m.get("$b64").and_then(Json::as_str).unwrap_or_default();
            SqlValue::Blob(B64.decode(b64).map_err(|_| invalid_format())?)
        }
        _ => return Err(invalid_format()),
    })
}

/// Inserts rows using only columns that exist in the table (checked against the schema).
fn insert_rows(conn: &Connection, table: &str, rows: &[Vec<(String, SqlValue)>]) -> Result<()> {
    if rows.is_empty() {
        return Ok(());
    }
    let columns: Vec<String> = {
        let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
        let cols = stmt.query_map([], |r| r.get::<_, String>(1))?.collect::<rusqlite::Result<Vec<_>>>()?;
        cols
    };
    for row in rows {
        let cells: Vec<&(String, SqlValue)> = row.iter().filter(|(k, _)| columns.contains(k)).collect();
        let names = cells.iter().map(|(k, _)| format!("\"{k}\"")).collect::<Vec<_>>().join(",");
        let marks = vec!["?"; cells.len()].join(",");
        let sql = format!("INSERT INTO {table} ({names}) VALUES ({marks})");
        conn.prepare_cached(&sql)?.execute(params_from_iter(cells.iter().map(|(_, v)| v)))?;
    }
    Ok(())
}

fn incompatible(e: AppError) -> AppError {
    if e.code == ErrorCode::Validation && e.message == msg::BACKUP_INCONSISTENT {
        e
    } else {
        AppError::validation(msg::BACKUP_INCOMPATIBLE)
    }
}

fn build_staging(dump: &Dump) -> Result<Connection> {
    let staging = open_in_memory()?;
    migrate(&staging, Some(dump.schema_version))?;
    staging.pragma_update(None, "foreign_keys", "OFF")?;
    staging.execute_batch("BEGIN")?;
    for table in TABLE_ORDER {
        let rows: Vec<Vec<(String, SqlValue)>> = dump
            .tables
            .get(*table)
            .and_then(Json::as_array)
            .map(|rows| {
                rows.iter()
                    .map(|row| {
                        row.as_object()
                            .ok_or_else(invalid_format)?
                            .iter()
                            .map(|(k, v)| Ok((k.clone(), from_json(v)?)))
                            .collect::<Result<Vec<_>>>()
                    })
                    .collect::<Result<Vec<_>>>()
            })
            .transpose()?
            .unwrap_or_default();
        insert_rows(&staging, table, &rows)?;
    }
    staging.execute_batch("COMMIT")?;
    migrate(&staging, None)?;
    Ok(staging)
}

/// Restores a backup. It is rebuilt first in memory (running migrations when the backup
/// comes from an older version) and then everything is replaced in a single transaction: if
/// anything fails, the current data stays as it was. `before_apply` runs once the backup is
/// known to be valid (for instance, to save a copy of the current state); only if it
/// succeeds is the data replaced.
pub fn restore(ctx: &Ctx, file: &[u8], password: &str, before_apply: impl FnOnce() -> Result<()>) -> Result<()> {
    let (_, payload) = decrypt_backup(file, password)?;
    let dump = parse_dump(&payload)?;
    if dump.schema_version > LATEST_SCHEMA_VERSION {
        return Err(AppError::validation(msg::BACKUP_FROM_NEWER_APP));
    }
    let staging =
        build_staging(&dump).map_err(|e| if e.message == msg::BACKUP_INVALID_FORMAT { e } else { incompatible(e) })?;
    before_apply()?;

    let live = &ctx.conn;
    let preserved: Vec<(String, String)> = {
        let marks = vec!["?"; MACHINE_SETTINGS.len()].join(",");
        let mut stmt = live.prepare(&format!("SELECT key, value FROM settings WHERE key IN ({marks})"))?;
        let rows = stmt
            .query_map(params_from_iter(MACHINE_SETTINGS.iter()), |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows
    };

    ctx.tx(|| {
        live.pragma_update(None, "defer_foreign_keys", "ON")?;
        for table in TABLE_ORDER.iter().rev() {
            live.execute(&format!("DELETE FROM {table}"), [])?;
        }
        for table in TABLE_ORDER {
            insert_rows(live, table, &read_rows(&staging, table)?)?;
        }
        for (key, value) in &preserved {
            live.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                [key, value],
            )?;
        }
        let violations: i64 = live.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0))?;
        if violations > 0 {
            return Err(AppError::validation(msg::BACKUP_INCONSISTENT));
        }
        Ok(())
    })
    .map_err(incompatible)
}
