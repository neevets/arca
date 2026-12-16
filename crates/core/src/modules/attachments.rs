//! Receipts and documents attached to transactions. They are stored inside the database, so
//! they are encrypted with it and included in backups.

use rusqlite::{params, OptionalExtension};
use serde::Serialize;

use crate::db::Ctx;
use crate::error::{AppError, Result};
use crate::messages as msg;

pub const MAX_ATTACHMENT_BYTES: usize = 10 * 1024 * 1024;

pub const ALLOWED_TYPES: &[(&str, &str)] = &[
    ("pdf", "application/pdf"),
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("webp", "image/webp"),
    ("gif", "image/gif"),
    ("heic", "image/heic"),
    ("txt", "text/plain"),
];

/// File extensions accepted by the "attach files" dialog.
pub fn allowed_extensions() -> Vec<&'static str> {
    ALLOWED_TYPES.iter().map(|(ext, _)| *ext).collect()
}

pub fn mime_for(file_name: &str) -> Option<&'static str> {
    let ext = std::path::Path::new(file_name).extension()?.to_str()?.to_lowercase();
    ALLOWED_TYPES.iter().find(|(e, _)| *e == ext).map(|(_, mime)| *mime)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentDto {
    pub id: i64,
    pub transaction_id: i64,
    pub file_name: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub created_at: String,
}

pub struct NewFile {
    pub name: String,
    pub data: Vec<u8>,
}

pub fn list(ctx: &Ctx, transaction_id: i64) -> Result<Vec<AttachmentDto>> {
    let mut stmt = ctx.conn.prepare(
        "SELECT id, transaction_id, file_name, mime_type, size_bytes, created_at
         FROM attachments WHERE transaction_id = ?1 ORDER BY id DESC",
    )?;
    let rows = stmt
        .query_map([transaction_id], |r| {
            Ok(AttachmentDto {
                id: r.get(0)?,
                transaction_id: r.get(1)?,
                file_name: r.get(2)?,
                mime_type: r.get(3)?,
                size_bytes: r.get(4)?,
                created_at: r.get(5)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub fn require_transaction(ctx: &Ctx, transaction_id: i64) -> Result<()> {
    let exists =
        ctx.conn.query_row("SELECT 1 FROM transactions WHERE id = ?1", [transaction_id], |_| Ok(())).optional()?;
    exists.ok_or_else(|| AppError::not_found("el movimiento"))
}

pub fn add(ctx: &Ctx, transaction_id: i64, files: &[NewFile]) -> Result<Vec<AttachmentDto>> {
    require_transaction(ctx, transaction_id)?;
    for f in files {
        if mime_for(&f.name).is_none() {
            return Err(AppError::validation(msg::attachment_type_not_allowed(&f.name)));
        }
        if f.data.len() > MAX_ATTACHMENT_BYTES {
            return Err(AppError::validation(msg::attachment_too_big(&f.name)));
        }
    }
    ctx.tx(|| {
        for f in files {
            let name: String = f.name.chars().take(200).collect();
            ctx.conn.execute(
                "INSERT INTO attachments (transaction_id, file_name, mime_type, size_bytes, data)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![transaction_id, name, mime_for(&f.name), f.data.len() as i64, f.data],
            )?;
        }
        Ok(())
    })?;
    list(ctx, transaction_id)
}

pub struct StoredFile {
    pub file_name: String,
    pub data: Vec<u8>,
}

pub fn get(ctx: &Ctx, id: i64) -> Result<StoredFile> {
    ctx.conn
        .query_row("SELECT file_name, data FROM attachments WHERE id = ?1", [id], |r| {
            Ok(StoredFile { file_name: r.get(0)?, data: r.get(1)? })
        })
        .optional()?
        .ok_or_else(|| AppError::not_found("el adjunto"))
}

pub fn delete(ctx: &Ctx, id: i64) -> Result<()> {
    get(ctx, id)?;
    ctx.conn.execute("DELETE FROM attachments WHERE id = ?1", [id])?;
    Ok(())
}
