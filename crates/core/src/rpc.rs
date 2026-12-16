//! The only door between the UI and the engine. Every message names a channel from a fixed
//! list and carries a JSON payload that is fully validated here before any work is done.
//! Replies are `{ ok: true, data }` or `{ ok: false, error: { code, message, details? } }`.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use chrono::Utc;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::crypto::backup_file::MIN_BACKUP_PASSWORD;
use crate::error::{AppError, Result};
use crate::input::{self, parse};
use crate::messages as msg;
use crate::modules::attachments::{self, NewFile};
use crate::modules::backup::{self, BACKUP_EXTENSION};
use crate::modules::pin::PinLock;
use crate::modules::settings::{self, CURRENCIES};
use crate::modules::{
    accounts, budgets, categories, cloud, csv, dashboard, debts, onboarding, pots, recurring, reports, transactions,
};
use crate::platform::{FileFilter, Platform};
use crate::session::Session;

/// Every channel the UI may call. Anything else is rejected.
pub const CHANNELS: &[&str] = &[
    "app.info",
    "updates.status",
    "updates.check",
    "updates.install",
    "session.status",
    "session.unlock",
    "settings.get",
    "settings.update",
    "onboarding.complete",
    "security.status",
    "security.setPassword",
    "security.removePassword",
    "security.setPin",
    "security.verifyPin",
    "security.setAutoLock",
    "backup.status",
    "backup.chooseFolder",
    "backup.configure",
    "backup.createNow",
    "backup.restore",
    "cloud.status",
    "cloud.connect",
    "cloud.disconnect",
    "cloud.refreshToken",
    "cloud.setRefreshToken",
    "cloud.snapshot",
    "cloud.recordSync",
    "cloud.restore",
    "accounts.list",
    "accounts.create",
    "accounts.update",
    "accounts.setArchived",
    "accounts.delete",
    "accounts.reorder",
    "accounts.adjustBalance",
    "categories.list",
    "categories.create",
    "categories.update",
    "categories.setArchived",
    "categories.delete",
    "transactions.list",
    "transactions.get",
    "transactions.create",
    "transactions.update",
    "transactions.delete",
    "transactions.createTransfer",
    "transactions.updateTransfer",
    "transactions.recentDescriptions",
    "budgets.overview",
    "budgets.set",
    "pots.emergency",
    "pots.configureEmergency",
    "pots.goals",
    "pots.createGoal",
    "pots.updateGoal",
    "pots.setGoalArchived",
    "pots.deleteGoal",
    "pots.movements",
    "pots.addMovement",
    "pots.deleteMovement",
    "dashboard.summary",
    "recurring.list",
    "recurring.create",
    "recurring.update",
    "recurring.delete",
    "recurring.setActive",
    "recurring.registerNext",
    "recurring.skipNext",
    "recurring.forecast",
    "debts.list",
    "debts.create",
    "debts.update",
    "debts.delete",
    "debts.setArchived",
    "debts.payments",
    "debts.addPayment",
    "debts.deletePayment",
    "debts.suggestSplit",
    "reports.overview",
    "reports.exportCsv",
    "reports.exportPdf",
    "attachments.list",
    "attachments.add",
    "attachments.open",
    "attachments.saveAs",
    "attachments.delete",
    "csv.exportTransactions",
    "csv.pickImport",
    "csv.import",
];

const MAX_IMPORT_BYTES: u64 = 20 * 1024 * 1024;

// Payload shapes shared by several channels ----------------------------------------------------

#[derive(Deserialize)]
struct Id {
    id: i64,
}

#[derive(Deserialize)]
struct WithId<T> {
    id: i64,
    #[serde(flatten)]
    data: T,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct IncludeArchived {
    include_archived: bool,
}

#[derive(Deserialize)]
struct Archive {
    id: i64,
    archived: bool,
}

#[derive(Deserialize)]
struct Month {
    month: String,
}

fn id_of(v: Value) -> Result<i64> {
    input::id("id", parse::<Id>(v)?.id)
}

/// Payload for channels whose input is optional: `null` means the defaults.
fn optional<T: DeserializeOwned + Default>(v: Value) -> Result<T> {
    if v.is_null() {
        Ok(T::default())
    } else {
        parse(v)
    }
}

fn include_archived(v: Value) -> Result<bool> {
    Ok(optional::<IncludeArchived>(v)?.include_archived)
}

fn archive(v: Value) -> Result<(i64, bool)> {
    let a: Archive = parse(v)?;
    Ok((input::id("id", a.id)?, a.archived))
}

fn month(v: Value) -> Result<String> {
    input::month("month", &parse::<Month>(v)?.month)
}

fn data<T: Serialize>(value: T) -> Result<Value> {
    Ok(serde_json::to_value(value)?)
}

fn done(_: ()) -> Result<Value> {
    Ok(Value::Null)
}

/// File name safe on Windows: no folders, reserved or control characters.
pub fn safe_file_name(name: &str) -> String {
    let base = Path::new(name).file_name().and_then(|n| n.to_str()).unwrap_or("");
    let cleaned: String =
        base.chars()
            .map(|c| {
                if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() {
                    '_'
                } else {
                    c
                }
            })
            .take(150)
            .collect();
    if cleaned.is_empty() {
        msg::DEFAULT_ATTACHMENT_NAME.to_string()
    } else {
        cleaned
    }
}

fn today_utc() -> String {
    Utc::now().format("%Y-%m-%d").to_string()
}

fn backup_filter() -> Vec<FileFilter> {
    vec![FileFilter::new(msg::DIALOG_BACKUP_FILTER, &[BACKUP_EXTENSION])]
}

fn csv_filter() -> Vec<FileFilter> {
    vec![FileFilter::new("CSV", &["csv"])]
}

/// Engine state shared by every call from the window.
pub struct App {
    session: Mutex<Session>,
    platform: Arc<dyn Platform>,
    /// Folders with attachments opened in other apps; removed on exit.
    temp_dirs: Mutex<Vec<PathBuf>>,
}

impl App {
    pub fn new(session: Session, platform: Arc<dyn Platform>) -> Self {
        Self { session: Mutex::new(session), platform, temp_dirs: Mutex::new(Vec::new()) }
    }

    fn session(&self) -> MutexGuard<'_, Session> {
        self.session.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn start(&self) -> Result<()> {
        self.session().start()
    }

    /// Runs `f` with the open database (for the shell's periodic work and for tests).
    pub fn with_ctx<R>(&self, f: impl FnOnce(&crate::db::Ctx) -> R) -> Result<R> {
        let s = self.session();
        Ok(f(s.ctx()?))
    }

    /// Periodic work while the app stays open: registers recurring items that became due
    /// (for instance after midnight) and makes the automatic backup when it is due.
    pub fn tick(&self) {
        let s = self.session();
        if let Ok(ctx) = s.ctx() {
            recurring::process_due(ctx);
            backup::run_auto_backup_if_due(ctx, s.app_version(), s.kdf(), Utc::now());
        }
    }

    /// Closes the data and removes temporary files. Called when the app quits.
    pub fn shutdown(&self) {
        for dir in self.temp_dirs.lock().unwrap_or_else(|p| p.into_inner()).drain(..) {
            let _ = crate::fs::remove_dir_all(&dir);
        }
        self.session().close();
    }

    pub fn default_backup_folder(&self) -> PathBuf {
        let mut path = self.platform.documents_dir();
        for part in msg::BACKUP_DEFAULT_FOLDER {
            path.push(part);
        }
        path
    }

    /// Handles one message and always answers with the `IpcResult` shape.
    pub fn dispatch(&self, channel: &str, payload: Value) -> Value {
        let result = if CHANNELS.contains(&channel) {
            self.handle(channel, payload)
        } else {
            Err(AppError::validation(msg::INVALID_DATA))
        };
        match result {
            Ok(data) => json!({ "ok": true, "data": data }),
            Err(error) => json!({ "ok": false, "error": error }),
        }
    }

    fn handle(&self, channel: &str, v: Value) -> Result<Value> {
        let (group, _) = channel.split_once('.').unwrap_or((channel, ""));
        match group {
            "app" | "session" | "settings" | "onboarding" | "security" => self.system(channel, v),
            "updates" => self.updates(channel),
            "backup" => self.backup(channel, v),
            "cloud" => self.cloud(channel, v),
            "reports" | "attachments" | "csv" => self.files(channel, v),
            _ => self.finance(channel, v),
        }
    }

    // Updates -----------------------------------------------------------------------------

    /// The app's own updates. They need no data, so they also work while the data is locked.
    fn updates(&self, channel: &str) -> Result<Value> {
        match channel {
            "updates.status" => data(self.platform.update_status()),
            "updates.check" => data(self.platform.check_for_update()),
            "updates.install" => {
                self.platform.install_update()?;
                data(Value::Null)
            }
            _ => Err(AppError::validation(msg::INVALID_DATA)),
        }
    }

    // System ------------------------------------------------------------------------------

    fn system(&self, channel: &str, v: Value) -> Result<Value> {
        match channel {
            "app.info" => {
                let s = self.session();
                data(json!({
                    "version": s.app_version(),
                    "dataPath": s.db_path().to_string_lossy(),
                    "platform": self.platform.platform_name(),
                }))
            }
            "session.status" => data(self.session().status()?),
            "session.unlock" => {
                #[derive(Deserialize)]
                struct In {
                    password: String,
                }
                let i: In = parse(v)?;
                if i.password.is_empty() || i.password.chars().count() > 256 {
                    return Err(AppError::field("password", msg::INVALID_DATA));
                }
                let mut s = self.session();
                s.unlock(&i.password)?;
                data(s.status()?)
            }
            "settings.get" => data(settings::app_settings(self.session().ctx()?)?),
            "settings.update" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct In {
                    user_name: Option<String>,
                    currency: Option<String>,
                }
                let i: In = parse(v)?;
                let user_name = i.user_name.map(|n| input::text("userName", &n, 60)).transpose()?;
                let currency = i.currency.map(|c| input::one_of("currency", &c, CURRENCIES)).transpose()?;
                let s = self.session();
                let ctx = s.ctx()?;
                if let Some(n) = user_name {
                    settings::set_user_name(ctx, &n)?;
                }
                if let Some(c) = currency {
                    settings::set_currency(ctx, &c)?;
                }
                data(settings::app_settings(ctx)?)
            }
            "onboarding.complete" => {
                let i = parse::<onboarding::OnboardingInput>(v)?.validated()?;
                let folder = self.default_backup_folder();
                let s = self.session();
                let ctx = s.ctx()?;
                onboarding::complete(ctx, &i, &folder.to_string_lossy())?;
                if i.backup.enable && i.backup.password.is_some() {
                    crate::fs::create_dir_all(&folder)?;
                    backup::run_auto_backup_if_due(ctx, s.app_version(), s.kdf(), Utc::now());
                }
                done(())
            }
            "security.status" => data(self.session().security()?),
            "security.setPassword" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct In {
                    current_password: Option<String>,
                    new_password: String,
                }
                let i: In = parse(v)?;
                if i.current_password.as_ref().is_some_and(|p| p.chars().count() > 256) {
                    return Err(AppError::field("currentPassword", msg::INVALID_DATA));
                }
                let next = input::password("newPassword", &i.new_password)?;
                let s = self.session();
                s.set_password(i.current_password.as_deref(), &next)?;
                data(s.security()?)
            }
            "security.removePassword" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct In {
                    current_password: String,
                }
                let i: In = parse(v)?;
                if i.current_password.chars().count() > 256 {
                    return Err(AppError::field("currentPassword", msg::INVALID_DATA));
                }
                let s = self.session();
                s.remove_password(&i.current_password)?;
                data(s.security()?)
            }
            "security.setPin" => {
                #[derive(Deserialize)]
                struct In {
                    pin: Option<String>,
                }
                let i: In = parse(v)?;
                let s = self.session();
                PinLock::set_pin(s.ctx()?, i.pin.as_deref())?;
                data(s.security()?)
            }
            "security.verifyPin" => {
                #[derive(Deserialize)]
                struct In {
                    pin: String,
                }
                let i: In = parse(v)?;
                if i.pin.chars().count() > 8 {
                    return Err(AppError::field("pin", msg::PIN_FORMAT));
                }
                let mut s = self.session();
                let ready = s.ready_mut()?;
                data(ready.pin.verify(&ready.ctx, &i.pin, web_time::Instant::now())?)
            }
            "security.setAutoLock" => {
                #[derive(Deserialize)]
                struct In {
                    minutes: i64,
                }
                let minutes = input::int_range("minutes", parse::<In>(v)?.minutes, 0, 240)?;
                let s = self.session();
                PinLock::set_auto_lock(s.ctx()?, minutes)?;
                data(s.security()?)
            }
            _ => Err(AppError::validation(msg::INVALID_DATA)),
        }
    }

    fn backup(&self, channel: &str, v: Value) -> Result<Value> {
        match channel {
            "backup.status" => data(backup::status(self.session().ctx()?)?),
            "backup.chooseFolder" => {
                let current = backup::status(self.session().ctx()?)?.folder.map(PathBuf::from);
                let default_dir = current.unwrap_or_else(|| self.default_backup_folder());
                let picked = self.platform.pick_folder(msg::DIALOG_BACKUP_FOLDER, Some(&default_dir));
                let s = self.session();
                match picked {
                    Some(folder) => data(backup::set_folder(s.ctx()?, &folder.to_string_lossy())?),
                    None => data(backup::status(s.ctx()?)?),
                }
            }
            "backup.configure" => {
                let i = parse::<backup::ConfigureInput>(v)?.validated()?;
                let s = self.session();
                let ctx = s.ctx()?;
                if backup::configure(ctx, &i)?.auto_enabled {
                    backup::run_auto_backup_if_due(ctx, s.app_version(), s.kdf(), Utc::now());
                }
                data(backup::status(ctx)?)
            }
            "backup.createNow" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct In {
                    password: Option<String>,
                    save_as: bool,
                }
                let i: In = parse(v)?;
                let password = i.password.map(|p| input::password("password", &p)).transpose()?;
                let (password, folder) = {
                    let s = self.session();
                    let ctx = s.ctx()?;
                    let stored = settings::backup(ctx)?;
                    let password = password
                        .or(stored.password)
                        .ok_or_else(|| AppError::validation(msg::BACKUP_PASSWORD_REQUIRED))?;
                    if password.chars().count() < MIN_BACKUP_PASSWORD {
                        return Err(AppError::validation(msg::backup_password_too_short(MIN_BACKUP_PASSWORD)));
                    }
                    if let (false, Some(folder)) = (i.save_as, stored.folder.as_deref()) {
                        let file = backup::write_to_folder(
                            ctx,
                            Path::new(folder),
                            &password,
                            s.app_version(),
                            s.kdf(),
                            Utc::now(),
                        )?;
                        return data(json!({ "file": file.to_string_lossy() }));
                    }
                    (password, stored.folder.map(PathBuf::from))
                };
                let default_path = folder
                    .unwrap_or_else(|| self.platform.documents_dir())
                    .join(format!("arca-{}.{BACKUP_EXTENSION}", today_utc()));
                let Some(target) = self.platform.save_file(msg::DIALOG_SAVE_BACKUP, &default_path, &backup_filter())
                else {
                    return Ok(Value::Null);
                };
                let s = self.session();
                let ctx = s.ctx()?;
                let now = Utc::now();
                crate::fs::write(&target, backup::create_file(ctx, &password, s.app_version(), s.kdf(), now)?)?;
                backup::record_success(ctx, &target, now)?;
                data(json!({ "file": target.to_string_lossy() }))
            }
            "backup.restore" => {
                #[derive(Deserialize)]
                struct In {
                    password: String,
                }
                let i: In = parse(v)?;
                if i.password.is_empty() || i.password.chars().count() > 256 {
                    return Err(AppError::field("password", msg::INVALID_DATA));
                }
                let default_dir = backup::status(self.session().ctx()?)?
                    .folder
                    .map(PathBuf::from)
                    .unwrap_or_else(|| self.platform.documents_dir());
                let picked =
                    self.platform.open_files(msg::DIALOG_RESTORE_BACKUP, Some(&default_dir), &backup_filter(), false);
                let Some(file) = picked.into_iter().next() else { return Ok(Value::Null) };
                let bytes = crate::fs::read(&file)?;
                let s = self.session();
                let ctx = s.ctx()?;
                backup::restore(ctx, &bytes, &i.password, || {
                    // Before replacing anything, the current state is saved, encrypted with the
                    // same password.
                    let safety = s.data_dir().join(msg::SAFETY_COPY_FOLDER);
                    crate::fs::create_dir_all(&safety)?;
                    let now = Utc::now();
                    let name = format!("arca-{}.{BACKUP_EXTENSION}", now.timestamp_millis());
                    crate::fs::write(
                        safety.join(name),
                        backup::create_file(ctx, &i.password, s.app_version(), s.kdf(), now)?,
                    )?;
                    Ok(())
                })?;
                data(json!({ "restoredAt": Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true) }))
            }
            _ => Err(AppError::validation(msg::INVALID_DATA)),
        }
    }

    // Google Drive copy -------------------------------------------------------------------

    /// The interface signs in and moves the files; the engine keeps the connection and
    /// makes or applies the encrypted snapshot.
    fn cloud(&self, channel: &str, v: Value) -> Result<Value> {
        let s = self.session();
        let ctx = s.ctx()?;
        match channel {
            "cloud.status" => data(cloud::status(ctx)?),
            "cloud.connect" => data(cloud::connect(ctx, parse::<cloud::ConnectInput>(v)?.validated()?)?),
            "cloud.disconnect" => data(cloud::disconnect(ctx)?),
            "cloud.refreshToken" => data(json!({ "refreshToken": cloud::refresh_token(ctx)? })),
            "cloud.setRefreshToken" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase", deny_unknown_fields)]
                struct In {
                    refresh_token: String,
                }
                cloud::set_refresh_token(ctx, &parse::<In>(v)?.refresh_token)?;
                data(Value::Null)
            }
            "cloud.snapshot" => data(cloud::snapshot(ctx, s.app_version(), s.kdf(), Utc::now())?),
            "cloud.recordSync" => {
                #[derive(Deserialize)]
                #[serde(deny_unknown_fields)]
                struct In {
                    error: Option<String>,
                }
                data(cloud::record_sync(ctx, parse::<In>(v)?.error, Utc::now())?)
            }
            "cloud.restore" => {
                #[derive(Deserialize)]
                #[serde(deny_unknown_fields)]
                struct In {
                    file: String,
                    key: String,
                }
                let i: In = parse(v)?;
                if !cloud::valid_key(&i.key) {
                    return Err(AppError::field("key", msg::INVALID_DATA));
                }
                let bytes = cloud::decode_file(&i.file)?;
                backup::restore(ctx, &bytes, &i.key, || {
                    // The data being replaced is kept on this device, encrypted with the key.
                    let safety = s.data_dir().join(msg::SAFETY_COPY_FOLDER);
                    crate::fs::create_dir_all(&safety)?;
                    let now = Utc::now();
                    let name = format!("arca-{}.{BACKUP_EXTENSION}", now.timestamp_millis());
                    crate::fs::write(
                        safety.join(name),
                        backup::create_file(ctx, &i.key, s.app_version(), s.kdf(), now)?,
                    )?;
                    Ok(())
                })?;
                data(json!({ "restoredAt": Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true) }))
            }
            _ => Err(AppError::validation(msg::INVALID_DATA)),
        }
    }

    // Finance -----------------------------------------------------------------------------

    fn finance(&self, channel: &str, v: Value) -> Result<Value> {
        let s = self.session();
        let ctx = s.ctx()?;
        match channel {
            "accounts.list" => data(accounts::list(ctx, include_archived(v)?)?),
            "accounts.create" => data(accounts::create(ctx, &parse::<accounts::CreateAccountInput>(v)?.validated()?)?),
            "accounts.update" => {
                let i: WithId<accounts::AccountInput> = parse(v)?;
                data(accounts::update(ctx, input::id("id", i.id)?, &i.data.validated()?)?)
            }
            "accounts.setArchived" => {
                let (id, archived) = archive(v)?;
                done(accounts::set_archived(ctx, id, archived)?)
            }
            "accounts.delete" => done(accounts::delete(ctx, id_of(v)?)?),
            "accounts.reorder" => {
                #[derive(Deserialize)]
                struct In {
                    ids: Vec<i64>,
                }
                let ids = parse::<In>(v)?.ids;
                if ids.len() > 500 {
                    return Err(AppError::field("ids", msg::INVALID_DATA));
                }
                let ids = ids.into_iter().map(|id| input::id("ids", id)).collect::<Result<Vec<_>>>()?;
                done(accounts::reorder(ctx, &ids)?)
            }
            "accounts.adjustBalance" => {
                done(accounts::adjust_balance(ctx, &parse::<accounts::AdjustBalanceInput>(v)?.validated()?)?)
            }

            "categories.list" => data(categories::list(ctx, include_archived(v)?)?),
            "categories.create" => {
                data(categories::create(ctx, &parse::<categories::CreateCategoryInput>(v)?.validated()?)?)
            }
            "categories.update" => {
                let i: WithId<categories::CategoryInput> = parse(v)?;
                data(categories::update(ctx, input::id("id", i.id)?, &i.data.validated()?)?)
            }
            "categories.setArchived" => {
                let (id, archived) = archive(v)?;
                done(categories::set_archived(ctx, id, archived)?)
            }
            "categories.delete" => done(categories::delete(ctx, id_of(v)?)?),

            "transactions.list" => data(transactions::list(ctx, &optional::<transactions::Filters>(v)?.validated()?)?),
            "transactions.get" => data(transactions::get(ctx, id_of(v)?)?),
            "transactions.create" => {
                data(transactions::create(ctx, &parse::<transactions::MovementInput>(v)?.validated()?, None)?)
            }
            "transactions.update" => {
                let i: WithId<transactions::MovementInput> = parse(v)?;
                data(transactions::update(ctx, input::id("id", i.id)?, &i.data.validated()?)?)
            }
            "transactions.delete" => done(transactions::delete(ctx, id_of(v)?)?),
            "transactions.createTransfer" => {
                data(transactions::create_transfer(ctx, &parse::<transactions::TransferInput>(v)?.validated()?)?)
            }
            "transactions.updateTransfer" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct In {
                    transfer_id: String,
                    #[serde(flatten)]
                    data: transactions::TransferInput,
                }
                let i: In = parse(v)?;
                if !input::is_uuid(&i.transfer_id) {
                    return Err(AppError::field("transferId", msg::INVALID_DATA));
                }
                data(transactions::update_transfer(ctx, &i.transfer_id, &i.data.validated()?)?)
            }
            "transactions.recentDescriptions" => {
                #[derive(Deserialize)]
                struct In {
                    kind: String,
                }
                let kind = input::one_of("kind", &parse::<In>(v)?.kind, &["income", "expense"])?;
                data(transactions::recent_descriptions(ctx, &kind)?)
            }

            "budgets.overview" => data(budgets::overview(ctx, &month(v)?)?),
            "budgets.set" => done(budgets::set(ctx, &parse::<budgets::SetBudgetInput>(v)?.validated()?)?),

            "pots.emergency" => data(pots::emergency(ctx)?),
            "pots.configureEmergency" => {
                data(pots::configure_emergency(ctx, &parse::<pots::ConfigureEmergencyInput>(v)?.validated()?)?)
            }
            "pots.goals" => data(pots::goals(ctx, include_archived(v)?)?),
            "pots.createGoal" => data(pots::create_goal(ctx, &parse::<pots::GoalInput>(v)?.validated()?)?),
            "pots.updateGoal" => {
                let i: WithId<pots::GoalInput> = parse(v)?;
                data(pots::update_goal(ctx, input::id("id", i.id)?, &i.data.validated()?)?)
            }
            "pots.setGoalArchived" => {
                let (id, archived) = archive(v)?;
                done(pots::set_goal_archived(ctx, id, archived)?)
            }
            "pots.deleteGoal" => done(pots::delete_goal(ctx, id_of(v)?)?),
            "pots.movements" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct In {
                    pot_id: i64,
                }
                data(pots::movements(ctx, input::id("potId", parse::<In>(v)?.pot_id)?)?)
            }
            "pots.addMovement" => data(pots::add_movement(ctx, &parse::<pots::PotMovementInput>(v)?.validated()?)?),
            "pots.deleteMovement" => done(pots::delete_movement(ctx, id_of(v)?)?),

            "dashboard.summary" => data(dashboard::summary(ctx, &month(v)?)?),

            "recurring.list" => {
                #[derive(Deserialize, Default)]
                #[serde(rename_all = "camelCase")]
                struct In {
                    is_bill: Option<bool>,
                }
                data(recurring::list(ctx, optional::<In>(v)?.is_bill)?)
            }
            "recurring.create" => data(recurring::create(ctx, &parse::<recurring::RecurringInput>(v)?.validated()?)?),
            "recurring.update" => {
                #[derive(Deserialize)]
                struct In {
                    id: i64,
                    data: recurring::RecurringInput,
                }
                let i: In = parse(v)?;
                data(recurring::update(ctx, input::id("id", i.id)?, &i.data.validated()?)?)
            }
            "recurring.delete" => done(recurring::delete(ctx, id_of(v)?)?),
            "recurring.setActive" => {
                #[derive(Deserialize)]
                struct In {
                    id: i64,
                    active: bool,
                }
                let i: In = parse(v)?;
                done(recurring::set_active(ctx, input::id("id", i.id)?, i.active)?)
            }
            "recurring.registerNext" => {
                let i: WithId<recurring::RegisterOverride> = parse(v)?;
                done(recurring::register_next(ctx, input::id("id", i.id)?, &i.data.validated()?)?)
            }
            "recurring.skipNext" => done(recurring::skip_next(ctx, id_of(v)?)?),
            "recurring.forecast" => {
                let m = month(v)?;
                data(recurring::forecast(ctx, &m, debts::calendar(ctx, &m)?)?)
            }

            "debts.list" => data(debts::list(ctx, include_archived(v)?)?),
            "debts.create" => data(debts::create(ctx, &parse::<debts::DebtInput>(v)?.validated()?)?),
            "debts.update" => {
                let i: WithId<debts::DebtInput> = parse(v)?;
                data(debts::update(ctx, input::id("id", i.id)?, &i.data.validated()?)?)
            }
            "debts.delete" => done(debts::delete(ctx, id_of(v)?)?),
            "debts.setArchived" => {
                let (id, archived) = archive(v)?;
                done(debts::set_archived(ctx, id, archived)?)
            }
            "debts.payments" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct In {
                    debt_id: i64,
                }
                data(debts::payments(ctx, input::id("debtId", parse::<In>(v)?.debt_id)?)?)
            }
            "debts.addPayment" => data(debts::add_payment(ctx, &parse::<debts::DebtPaymentInput>(v)?.validated()?)?),
            "debts.deletePayment" => done(debts::delete_payment(ctx, id_of(v)?)?),
            "debts.suggestSplit" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct In {
                    debt_id: i64,
                    amount_cents: i64,
                }
                let i: In = parse(v)?;
                data(debts::suggest_split(
                    ctx,
                    input::id("debtId", i.debt_id)?,
                    input::positive_cents("amountCents", i.amount_cents)?,
                )?)
            }
            _ => Err(AppError::validation(msg::INVALID_DATA)),
        }
    }

    // Files: reports, attachments and CSV ---------------------------------------------------

    fn files(&self, channel: &str, v: Value) -> Result<Value> {
        match channel {
            "reports.overview" => {
                let r = parse::<reports::RangeInput>(v)?.validated()?;
                data(reports::overview(self.session().ctx()?, &r.from, &r.to)?)
            }
            "reports.exportCsv" => {
                let r = parse::<reports::RangeInput>(v)?.validated()?;
                let rows = reports::to_rows(&reports::overview(self.session().ctx()?, &r.from, &r.to)?);
                let default_path = self.platform.documents_dir().join(msg::report_file_name(&r.from, &r.to));
                let Some(target) = self.platform.save_file(msg::DIALOG_EXPORT_REPORT, &default_path, &csv_filter())
                else {
                    return Ok(Value::Null);
                };
                crate::fs::write(&target, csv::to_csv(&rows, &[1, 2, 3, 5]))?;
                data(json!({ "file": target.to_string_lossy() }))
            }
            "reports.exportPdf" => {
                #[derive(Deserialize)]
                #[serde(rename_all = "camelCase")]
                struct In {
                    suggested_name: String,
                }
                let name = input::trimmed(&parse::<In>(v)?.suggested_name);
                if name.is_empty() || name.chars().count() > 80 {
                    return Err(AppError::field("suggestedName", msg::INVALID_DATA));
                }
                // The data must be open to print it.
                self.session().ctx()?;
                let default_path = self.platform.documents_dir().join(format!("{}.pdf", safe_file_name(&name)));
                let filters = [FileFilter::new("PDF", &["pdf"])];
                let Some(target) = self.platform.save_file(msg::DIALOG_EXPORT_PDF, &default_path, &filters) else {
                    return Ok(Value::Null);
                };
                self.platform.print_to_pdf(&target)?;
                data(json!({ "file": target.to_string_lossy() }))
            }
            "attachments.list" => {
                let id = transaction_id(v)?;
                data(attachments::list(self.session().ctx()?, id)?)
            }
            "attachments.add" => {
                let id = transaction_id(v)?;
                attachments::require_transaction(self.session().ctx()?, id)?;
                let filters = [FileFilter::new(msg::DIALOG_ATTACHMENTS_FILTER, &attachments::allowed_extensions())];
                let picked = self.platform.open_files(msg::DIALOG_ADD_ATTACHMENTS, None, &filters, true);
                let mut files = Vec::with_capacity(picked.len());
                for path in picked {
                    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                    if crate::fs::len(&path)? > attachments::MAX_ATTACHMENT_BYTES as u64 {
                        return Err(AppError::validation(msg::attachment_too_big(&name)));
                    }
                    files.push(NewFile { data: crate::fs::read(&path)?, name });
                }
                let s = self.session();
                let ctx = s.ctx()?;
                if files.is_empty() {
                    data(attachments::list(ctx, id)?)
                } else {
                    data(attachments::add(ctx, id, &files)?)
                }
            }
            "attachments.open" => {
                let file = attachments::get(self.session().ctx()?, id_of(v)?)?;
                let dir = crate::fs::temp_dir().join(format!("arca-{}", uuid::Uuid::new_v4()));
                crate::fs::create_dir_all(&dir)?;
                self.temp_dirs.lock().unwrap_or_else(|p| p.into_inner()).push(dir.clone());
                let path = dir.join(safe_file_name(&file.file_name));
                crate::fs::write_private(&path, &file.data)?;
                if !self.platform.open_path(&path) {
                    return Err(AppError::internal(msg::NO_APP_TO_OPEN));
                }
                done(())
            }
            "attachments.saveAs" => {
                let file = attachments::get(self.session().ctx()?, id_of(v)?)?;
                let default_path = self.platform.downloads_dir().join(safe_file_name(&file.file_name));
                let Some(target) = self.platform.save_file(msg::DIALOG_SAVE_ATTACHMENT, &default_path, &[]) else {
                    return Ok(Value::Null);
                };
                crate::fs::write(&target, &file.data)?;
                data(json!({ "file": target.to_string_lossy() }))
            }
            "attachments.delete" => done(attachments::delete(self.session().ctx()?, id_of(v)?)?),
            "csv.exportTransactions" => {
                let filters = optional::<transactions::Filters>(v)?.validated()?;
                let exported = csv::export_transactions(self.session().ctx()?, &filters)?;
                let default_path = self.platform.documents_dir().join(msg::transactions_file_name(&today_utc()));
                let Some(target) =
                    self.platform.save_file(msg::DIALOG_EXPORT_TRANSACTIONS, &default_path, &csv_filter())
                else {
                    return Ok(Value::Null);
                };
                crate::fs::write(&target, exported.csv)?;
                data(json!({ "file": target.to_string_lossy(), "count": exported.count }))
            }
            "csv.pickImport" => {
                self.session().ctx()?;
                let filters = [FileFilter::new("CSV", &["csv", "txt"])];
                let picked = self.platform.open_files(msg::DIALOG_IMPORT_CSV, None, &filters, false);
                let Some(path) = picked.into_iter().next() else { return Ok(Value::Null) };
                if crate::fs::len(&path)? > MAX_IMPORT_BYTES {
                    return Err(AppError::validation(msg::FILE_TOO_BIG_20MB));
                }
                // Spanish banks sometimes export in Windows-1252.
                let text = csv::decode_text(&crate::fs::read(&path)?);
                let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                let mut s = self.session();
                data(s.ready_mut()?.csv.preview(&name, &text)?)
            }
            "csv.import" => {
                let i = parse::<csv::CsvImportInput>(v)?.validated()?;
                let mut s = self.session();
                let ready = s.ready_mut()?;
                data(ready.csv.import(&ready.ctx, &i)?)
            }
            _ => Err(AppError::validation(msg::INVALID_DATA)),
        }
    }
}

fn transaction_id(v: Value) -> Result<i64> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct In {
        transaction_id: i64,
    }
    input::id("transactionId", parse::<In>(v)?.transaction_id)
}
