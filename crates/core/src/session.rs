//! Data lifecycle: creates or reads the keystore, unwraps the data key and opens the
//! encrypted database. While locked (master password not yet entered) there is no open
//! connection and no key in memory.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::Utc;
use serde::Serialize;

use crate::crypto::aead::{ScryptParams, DEFAULT_SCRYPT};
use crate::crypto::keystore::{
    new_data_key, read_keystore, unwrap_key, wrap_with_os, wrap_with_password, write_keystore, DataKey, KeyProtection,
    OsProtector,
};
use crate::db::{migrate, open_database, seed, Ctx};
use crate::error::{AppError, Result};
use crate::messages as msg;
use crate::modules::csv::CsvImports;
use crate::modules::pin::PinLock;
use crate::modules::{backup, pots, recurring, settings};

pub type Clock = Arc<dyn Fn() -> String + Send + Sync>;

/// Everything that exists only while the data is open.
pub struct Ready {
    pub ctx: Ctx,
    key: DataKey,
    pub pin: PinLock,
    pub csv: CsvImports,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionStatus {
    /// `locked` or `ready`.
    pub state: &'static str,
    pub protection: KeyProtection,
    pub onboarding_completed: bool,
    pub user_name: String,
    pub pin_enabled: bool,
    pub auto_lock_minutes: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityStatus {
    pub protection: KeyProtection,
    pub os_backend: String,
    pub os_available: bool,
    /// The OS offers no real protection for the key.
    pub os_weak: bool,
    pub pin_enabled: bool,
    pub auto_lock_minutes: i64,
    pub data_path: String,
}

pub struct Session {
    data_dir: PathBuf,
    protector: Arc<dyn OsProtector>,
    app_version: String,
    kdf: ScryptParams,
    clock: Option<Clock>,
    ready: Option<Ready>,
}

impl Session {
    pub fn new(data_dir: impl Into<PathBuf>, protector: Arc<dyn OsProtector>, app_version: impl Into<String>) -> Self {
        Self {
            data_dir: data_dir.into(),
            protector,
            app_version: app_version.into(),
            kdf: DEFAULT_SCRYPT,
            clock: None,
            ready: None,
        }
    }

    /// Cheaper key derivation (tests only).
    pub fn with_kdf(mut self, kdf: ScryptParams) -> Self {
        self.kdf = kdf;
        self
    }

    /// Fixed "today" (tests only).
    pub fn with_clock(mut self, clock: Clock) -> Self {
        self.clock = Some(clock);
        self
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn db_path(&self) -> PathBuf {
        self.data_dir.join("arca.db")
    }

    pub fn keystore_path(&self) -> PathBuf {
        self.data_dir.join("keystore.json")
    }

    pub fn app_version(&self) -> &str {
        &self.app_version
    }

    pub fn kdf(&self) -> ScryptParams {
        self.kdf
    }

    pub fn start(&mut self) -> Result<()> {
        crate::fs::create_dir_all(&self.data_dir)?;
        match read_keystore(&self.keystore_path())? {
            None => {
                if crate::fs::exists(&self.db_path()) {
                    return Err(AppError::internal(msg::DB_WITHOUT_KEY));
                }
                let key = new_data_key();
                write_keystore(&self.keystore_path(), &wrap_with_os(&key, self.protector.as_ref())?)?;
                self.open(key, true)
            }
            Some(ks) if ks.mode() != KeyProtection::Password => {
                let key = unwrap_key(&ks, self.protector.as_ref(), None)?;
                self.open(key, false)
            }
            Some(_) => Ok(()),
        }
    }

    pub fn unlock(&mut self, password: &str) -> Result<()> {
        if self.ready.is_some() {
            return Ok(());
        }
        let ks = read_keystore(&self.keystore_path())?.ok_or_else(|| AppError::internal(msg::KEYSTORE_MISSING))?;
        let key = unwrap_key(&ks, self.protector.as_ref(), Some(password))?;
        self.open(key, false)
    }

    fn open(&mut self, key: DataKey, fresh: bool) -> Result<()> {
        let conn = open_database(&self.db_path(), Some(&key[..]))?;
        migrate(&conn, None)?;
        let ctx = match &self.clock {
            Some(clock) => {
                let clock = clock.clone();
                Ctx::with_clock(conn, Box::new(move || clock()))
            }
            None => Ctx::new(conn),
        };
        if fresh {
            seed::seed_categories(&ctx)?;
        }
        pots::ensure_emergency_pot(&ctx)?;
        self.ready = Some(Ready { ctx, key, pin: PinLock::default(), csv: CsvImports::default() });
        self.on_ready();
        Ok(())
    }

    /// Work done each time the data opens: due recurring items and the automatic backup.
    fn on_ready(&mut self) {
        let (version, kdf) = (self.app_version.clone(), self.kdf);
        if let Some(ready) = &self.ready {
            recurring::process_due(&ready.ctx);
            backup::run_auto_backup_if_due(&ready.ctx, &version, kdf, Utc::now());
        }
    }

    pub fn is_ready(&self) -> bool {
        self.ready.is_some()
    }

    pub fn ready(&self) -> Result<&Ready> {
        self.ready.as_ref().ok_or_else(AppError::locked)
    }

    pub fn ready_mut(&mut self) -> Result<&mut Ready> {
        self.ready.as_mut().ok_or_else(AppError::locked)
    }

    pub fn ctx(&self) -> Result<&Ctx> {
        Ok(&self.ready()?.ctx)
    }

    pub fn protection(&self) -> KeyProtection {
        read_keystore(&self.keystore_path()).ok().flatten().map_or(KeyProtection::Os, |ks| ks.mode())
    }

    pub fn status(&self) -> Result<SessionStatus> {
        let Some(ready) = &self.ready else {
            return Ok(SessionStatus {
                state: "locked",
                protection: self.protection(),
                onboarding_completed: true,
                user_name: String::new(),
                pin_enabled: false,
                auto_lock_minutes: 0,
            });
        };
        let lock = settings::lock(&ready.ctx)?;
        Ok(SessionStatus {
            state: "ready",
            protection: self.protection(),
            onboarding_completed: settings::onboarding_completed(&ready.ctx)?,
            user_name: settings::user_name(&ready.ctx)?,
            pin_enabled: lock.pin_hash.is_some(),
            auto_lock_minutes: lock.auto_lock_minutes,
        })
    }

    pub fn security(&self) -> Result<SecurityStatus> {
        let ready = self.ready()?;
        let lock = settings::lock(&ready.ctx)?;
        let backend = self.protector.backend();
        Ok(SecurityStatus {
            protection: self.protection(),
            os_weak: matches!(backend.as_str(), "basic_text" | "unknown" | "unavailable"),
            os_backend: backend,
            os_available: self.protector.is_available(),
            pin_enabled: lock.pin_hash.is_some(),
            auto_lock_minutes: lock.auto_lock_minutes,
            data_path: self.data_dir.to_string_lossy().into_owned(),
        })
    }

    fn verify_current_password(&self, password: Option<&str>) -> Result<()> {
        let Some(ks) = read_keystore(&self.keystore_path())? else { return Ok(()) };
        if ks.mode() != KeyProtection::Password {
            return Ok(());
        }
        let password =
            password.filter(|p| !p.is_empty()).ok_or_else(|| AppError::wrong_password(msg::ENTER_CURRENT_PASSWORD))?;
        unwrap_key(&ks, self.protector.as_ref(), Some(password)).map(|_| ())
    }

    /// Sets or changes the master password. Only the data key is re-wrapped.
    pub fn set_password(&self, current: Option<&str>, next: &str) -> Result<()> {
        let ready = self.ready()?;
        self.verify_current_password(current)?;
        write_keystore(&self.keystore_path(), &wrap_with_password(&ready.key, next, self.kdf)?)
    }

    /// Back to protection by the operating system.
    pub fn remove_password(&self, current: &str) -> Result<()> {
        let ready = self.ready()?;
        self.verify_current_password(Some(current))?;
        write_keystore(&self.keystore_path(), &wrap_with_os(&ready.key, self.protector.as_ref())?)
    }

    /// Closes the database and wipes the key from memory.
    pub fn close(&mut self) {
        self.ready = None;
    }
}
