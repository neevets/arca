//! Key/value settings stored as JSON inside the encrypted database.

use rusqlite::OptionalExtension;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::db::Ctx;
use crate::error::Result;

pub const CURRENCIES: &[&str] = &["EUR", "USD", "GBP", "CHF", "MXN", "ARS", "COP", "CLP", "PEN"];

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupSettings {
    pub folder: Option<String>,
    pub auto_enabled: bool,
    pub frequency_days: i64,
    pub keep_last: i64,
    pub last_backup_at: Option<String>,
    pub last_backup_file: Option<String>,
    /// Password for automatic backups. It lives inside the encrypted database.
    pub password: Option<String>,
    pub last_error: Option<String>,
}

impl BackupSettings {
    pub fn defaults() -> Self {
        Self { frequency_days: 7, keep_last: 10, ..Self::default() }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LockSettings {
    pub pin_hash: Option<String>,
    pub auto_lock_minutes: i64,
}

fn get<T: DeserializeOwned>(ctx: &Ctx, key: &str) -> Result<Option<T>> {
    let raw: Option<String> =
        ctx.conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0)).optional()?;
    // A value that no longer parses falls back to the default instead of breaking the app.
    Ok(raw.and_then(|v| serde_json::from_str(&v).ok()))
}

fn set<T: Serialize>(ctx: &Ctx, key: &str, value: &T) -> Result<()> {
    let json = serde_json::to_string(value)?;
    ctx.conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [key, &json],
    )?;
    Ok(())
}

pub fn user_name(ctx: &Ctx) -> Result<String> {
    Ok(get(ctx, "userName")?.unwrap_or_default())
}

pub fn set_user_name(ctx: &Ctx, value: &str) -> Result<()> {
    set(ctx, "userName", &value)
}

pub fn currency(ctx: &Ctx) -> Result<String> {
    Ok(get::<String>(ctx, "currency")?.filter(|c| CURRENCIES.contains(&c.as_str())).unwrap_or_else(|| "EUR".into()))
}

pub fn set_currency(ctx: &Ctx, value: &str) -> Result<()> {
    set(ctx, "currency", &value)
}

pub fn onboarding_completed(ctx: &Ctx) -> Result<bool> {
    Ok(get(ctx, "onboardingCompleted")?.unwrap_or(false))
}

pub fn set_onboarding_completed(ctx: &Ctx, value: bool) -> Result<()> {
    set(ctx, "onboardingCompleted", &value)
}

pub fn emergency_target_months(ctx: &Ctx) -> Result<i64> {
    Ok(get::<i64>(ctx, "emergencyTargetMonths")?.filter(|m| (1..=24).contains(m)).unwrap_or(6))
}

pub fn set_emergency_target_months(ctx: &Ctx, value: i64) -> Result<()> {
    set(ctx, "emergencyTargetMonths", &value)
}

pub fn essential_override(ctx: &Ctx) -> Result<Option<i64>> {
    Ok(get::<Option<i64>>(ctx, "essentialMonthlyOverrideCents")?.flatten())
}

pub fn set_essential_override(ctx: &Ctx, value: Option<i64>) -> Result<()> {
    set(ctx, "essentialMonthlyOverrideCents", &value)
}

pub fn backup(ctx: &Ctx) -> Result<BackupSettings> {
    Ok(get(ctx, "backup")?.unwrap_or_else(BackupSettings::defaults))
}

pub fn set_backup(ctx: &Ctx, value: &BackupSettings) -> Result<()> {
    set(ctx, "backup", value)
}

pub fn lock(ctx: &Ctx) -> Result<LockSettings> {
    Ok(get(ctx, "lock")?.unwrap_or_default())
}

pub fn set_lock(ctx: &Ctx, value: &LockSettings) -> Result<()> {
    set(ctx, "lock", value)
}

pub fn cloud(ctx: &Ctx) -> Result<crate::modules::cloud::CloudSettings> {
    Ok(get(ctx, CLOUD_KEY)?.unwrap_or_default())
}

pub fn set_cloud(ctx: &Ctx, value: &crate::modules::cloud::CloudSettings) -> Result<()> {
    set(ctx, CLOUD_KEY, value)
}

/// Where the Google Drive connection is kept. It is left out of backups (it holds a token
/// that only this device should use).
pub const CLOUD_KEY: &str = "cloud";

/// Settings that belong to this computer and are never overwritten by a restore.
pub const MACHINE_SETTINGS: &[&str] = &["backup", "lock", CLOUD_KEY];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub user_name: String,
    pub currency: String,
    pub onboarding_completed: bool,
    pub emergency_target_months: i64,
    pub essential_monthly_override_cents: Option<i64>,
}

pub fn app_settings(ctx: &Ctx) -> Result<AppSettings> {
    Ok(AppSettings {
        user_name: user_name(ctx)?,
        currency: currency(ctx)?,
        onboarding_completed: onboarding_completed(ctx)?,
        emergency_target_months: emergency_target_months(ctx)?,
        essential_monthly_override_cents: essential_override(ctx)?,
    })
}
