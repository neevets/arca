//! A copy of the data in the person's own Google Drive, so a new phone or computer gets
//! everything back by signing in with Google.
//!
//! The engine never talks to the network: the interface signs in and moves the files. What
//! lives here is the connection (stored inside the encrypted database, never in backups) and
//! the snapshot itself, which is an ordinary encrypted backup (scrypt + AES-256-GCM, see
//! crypto::backup_file) under a random key. That key is uploaded next to the snapshot, so
//! whoever controls the Google account can open it: the interface says so plainly.

use base64::engine::general_purpose::{STANDARD as B64, URL_SAFE_NO_PAD as B64URL};
use base64::Engine;
use chrono::{DateTime, SecondsFormat, Utc};
use rand::RngCore;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

use crate::crypto::aead::ScryptParams;
use crate::db::Ctx;
use crate::error::{AppError, Result};
use crate::messages as msg;
use crate::modules::{backup, settings};

/// Largest snapshot accepted back from the cloud (attachments included).
pub const MAX_SNAPSHOT_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CloudSettings {
    pub email: Option<String>,
    /// Lets the interface get new access tokens without asking again. It never leaves the
    /// encrypted database except to the interface that renews the token.
    pub refresh_token: Option<String>,
    /// Encrypts the snapshot in the cloud: 32 random bytes, base64url.
    pub key: Option<String>,
    pub last_sync_at: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CloudStatus {
    pub connected: bool,
    pub email: Option<String>,
    pub last_sync_at: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConnectInput {
    pub email: String,
    pub refresh_token: String,
    /// The key found next to an existing snapshot; none for a first connection.
    pub key: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// The encrypted backup, base64.
    pub file: String,
    pub key: String,
    pub created_at: String,
}

fn key_pattern() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[A-Za-z0-9_-]{43}$").unwrap())
}

/// Checks a sync key's shape: 32 bytes in unpadded base64url.
pub fn valid_key(key: &str) -> bool {
    key_pattern().is_match(key)
}

fn new_key() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    B64URL.encode(bytes)
}

fn iso(now: DateTime<Utc>) -> String {
    now.to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub fn status(ctx: &Ctx) -> Result<CloudStatus> {
    let c = settings::cloud(ctx)?;
    Ok(CloudStatus {
        connected: c.refresh_token.is_some(),
        email: c.email,
        last_sync_at: c.last_sync_at,
        last_error: c.last_error,
    })
}

impl ConnectInput {
    pub fn validated(self) -> Result<Self> {
        let email = self.email.trim().to_string();
        if email.is_empty() || email.chars().count() > 320 || !email.contains('@') {
            return Err(AppError::field("email", msg::INVALID_DATA));
        }
        let token = self.refresh_token.trim().to_string();
        if token.is_empty() || token.len() > 2048 || token.chars().any(char::is_whitespace) {
            return Err(AppError::field("refreshToken", msg::INVALID_DATA));
        }
        if let Some(key) = &self.key {
            if !valid_key(key) {
                return Err(AppError::field("key", msg::INVALID_DATA));
            }
        }
        Ok(Self { email, refresh_token: token, key: self.key })
    }
}

/// Stores the connection. The key of an existing snapshot is kept so this device writes
/// copies the others can read; a first connection gets a new one.
pub fn connect(ctx: &Ctx, input: ConnectInput) -> Result<CloudStatus> {
    let current = settings::cloud(ctx)?;
    let key = input.key.or(current.key).unwrap_or_else(new_key);
    settings::set_cloud(
        ctx,
        &CloudSettings {
            email: Some(input.email),
            refresh_token: Some(input.refresh_token),
            key: Some(key),
            last_sync_at: None,
            last_error: None,
        },
    )?;
    status(ctx)
}

pub fn disconnect(ctx: &Ctx) -> Result<CloudStatus> {
    settings::set_cloud(ctx, &CloudSettings::default())?;
    status(ctx)
}

/// The refresh token, for the interface to renew its access to Google Drive.
pub fn refresh_token(ctx: &Ctx) -> Result<String> {
    settings::cloud(ctx)?.refresh_token.ok_or_else(|| AppError::validation(msg::CLOUD_NOT_CONNECTED))
}

/// Replaces the refresh token when Google issues a new one.
pub fn set_refresh_token(ctx: &Ctx, token: &str) -> Result<()> {
    if token.is_empty() || token.len() > 2048 || token.chars().any(char::is_whitespace) {
        return Err(AppError::field("refreshToken", msg::INVALID_DATA));
    }
    let mut c = settings::cloud(ctx)?;
    if c.refresh_token.is_none() {
        return Err(AppError::validation(msg::CLOUD_NOT_CONNECTED));
    }
    c.refresh_token = Some(token.to_string());
    settings::set_cloud(ctx, &c)
}

/// Everything, encrypted with the sync key, ready to upload.
pub fn snapshot(ctx: &Ctx, app_version: &str, kdf: ScryptParams, now: DateTime<Utc>) -> Result<Snapshot> {
    let key = settings::cloud(ctx)?.key.ok_or_else(|| AppError::validation(msg::CLOUD_NOT_CONNECTED))?;
    let file = backup::create_file(ctx, &key, app_version, kdf, now)?;
    Ok(Snapshot { file: B64.encode(file), key, created_at: iso(now) })
}

/// Notes how the last upload went, for the status line in Settings.
pub fn record_sync(ctx: &Ctx, error: Option<String>, now: DateTime<Utc>) -> Result<CloudStatus> {
    let mut c = settings::cloud(ctx)?;
    match error {
        None => {
            c.last_sync_at = Some(iso(now));
            c.last_error = None;
        }
        Some(e) => c.last_error = Some(e.chars().take(300).collect()),
    }
    settings::set_cloud(ctx, &c)?;
    status(ctx)
}

/// Decodes a snapshot downloaded from the cloud.
pub fn decode_file(file: &str) -> Result<Vec<u8>> {
    if file.len() > MAX_SNAPSHOT_BYTES / 3 * 4 + 4 {
        return Err(AppError::validation(msg::BACKUP_INVALID_FORMAT));
    }
    B64.decode(file.trim()).map_err(|_| AppError::validation(msg::BACKUP_INVALID_FORMAT))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_keys_are_valid_and_different() {
        let a = new_key();
        let b = new_key();
        assert!(valid_key(&a) && valid_key(&b));
        assert_ne!(a, b);
    }

    #[test]
    fn keys_of_the_wrong_shape_are_refused() {
        assert!(!valid_key("short"));
        assert!(!valid_key(&"a".repeat(44)));
        assert!(!valid_key(&format!("{}=", "a".repeat(42))));
    }
}
