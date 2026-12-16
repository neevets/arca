//! Test harness: the real engine behind the real dispatcher, on a temporary folder, with a
//! controllable clock and scripted native dialogs.
#![allow(dead_code)]

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use arca_core::crypto::aead::TEST_SCRYPT;
use arca_core::crypto::keystore::{NoProtector, OsProtector};
use arca_core::error::Result;
use arca_core::platform::{FileFilter, Platform};
use arca_core::rpc::App;
use arca_core::session::Session;
use serde_json::{json, Value};
use tempfile::TempDir;

/// Answers the next native dialog with these paths (empty = cancelled).
#[derive(Default)]
pub struct FakePlatform {
    pub answers: Mutex<VecDeque<Vec<PathBuf>>>,
    pub opened: Mutex<Vec<PathBuf>>,
    pub dialogs: Mutex<Vec<String>>,
    pub docs: PathBuf,
}

impl FakePlatform {
    fn next(&self, title: &str) -> Vec<PathBuf> {
        self.dialogs.lock().unwrap().push(title.to_string());
        self.answers.lock().unwrap().pop_front().unwrap_or_default()
    }
}

impl Platform for FakePlatform {
    fn open_files(&self, title: &str, _: Option<&Path>, _: &[FileFilter], _: bool) -> Vec<PathBuf> {
        self.next(title)
    }
    fn pick_folder(&self, title: &str, _: Option<&Path>) -> Option<PathBuf> {
        self.next(title).into_iter().next()
    }
    fn save_file(&self, title: &str, _: &Path, _: &[FileFilter]) -> Option<PathBuf> {
        self.next(title).into_iter().next()
    }
    fn open_path(&self, path: &Path) -> bool {
        self.opened.lock().unwrap().push(path.to_path_buf());
        true
    }
    fn print_to_pdf(&self, path: &Path) -> Result<()> {
        std::fs::write(path, b"%PDF-1.7 test")?;
        Ok(())
    }
    fn documents_dir(&self) -> PathBuf {
        self.docs.clone()
    }
    fn downloads_dir(&self) -> PathBuf {
        self.docs.clone()
    }
}

pub struct TestApp {
    pub app: App,
    pub platform: Arc<FakePlatform>,
    pub dir: TempDir,
    today: Arc<Mutex<String>>,
    protector: Arc<dyn OsProtector>,
}

impl TestApp {
    pub fn new() -> Self {
        Self::at("2024-06-15")
    }

    pub fn at(today: &str) -> Self {
        Self::with_protector(today, Arc::new(NoProtector))
    }

    pub fn with_protector(today: &str, protector: Arc<dyn OsProtector>) -> Self {
        let dir = TempDir::new().unwrap();
        Self::open(dir, today, protector)
    }

    /// Opens (or re-opens) the app on an existing folder.
    pub fn open(dir: TempDir, today: &str, protector: Arc<dyn OsProtector>) -> Self {
        let docs = dir.path().join("Documentos");
        std::fs::create_dir_all(&docs).unwrap();
        let platform = Arc::new(FakePlatform { docs, ..Default::default() });
        let today = Arc::new(Mutex::new(today.to_string()));
        let clock = today.clone();
        let session = Session::new(dir.path().join("data"), protector.clone(), "0.1.0")
            .with_kdf(TEST_SCRYPT)
            .with_clock(Arc::new(move || clock.lock().unwrap().clone()));
        let app = App::new(session, platform.clone());
        app.start().unwrap();
        Self { app, platform, dir, today, protector }
    }

    /// Simulates closing and starting the app again on the same data folder.
    pub fn reopen(self) -> Self {
        self.app.shutdown();
        let today = self.today.lock().unwrap().clone();
        let Self { app, dir, protector, .. } = self;
        drop(app);
        Self::open(dir, &today, protector)
    }

    pub fn data_dir(&self) -> PathBuf {
        self.dir.path().join("data")
    }

    pub fn set_today(&self, date: &str) {
        *self.today.lock().unwrap() = date.to_string();
    }

    pub fn answer(&self, paths: &[&Path]) {
        self.platform.answers.lock().unwrap().push_back(paths.iter().map(|p| p.to_path_buf()).collect());
    }

    pub fn call(&self, channel: &str, input: Value) -> Value {
        self.app.dispatch(channel, input)
    }

    /// Calls a channel that must succeed and returns its data.
    #[track_caller]
    pub fn ok(&self, channel: &str, input: Value) -> Value {
        let res = self.call(channel, input);
        assert_eq!(res["ok"], json!(true), "{channel} failed: {res}");
        res["data"].clone()
    }

    /// Calls a channel that must fail and returns `(code, message)`.
    #[track_caller]
    pub fn err(&self, channel: &str, input: Value) -> (String, String) {
        let res = self.call(channel, input);
        assert_eq!(res["ok"], json!(false), "{channel} should fail: {res}");
        (res["error"]["code"].as_str().unwrap().to_string(), res["error"]["message"].as_str().unwrap().to_string())
    }

    pub fn category_id(&self, name: &str) -> i64 {
        let cats = self.ok("categories.list", json!({ "includeArchived": true }));
        cats.as_array()
            .unwrap()
            .iter()
            .find(|c| c["name"] == name)
            .unwrap_or_else(|| panic!("category not found: {name}"))["id"]
            .as_i64()
            .unwrap()
    }

    pub fn account(&self, name: &str, opening: i64) -> Value {
        self.account_of(name, opening, "checking")
    }

    pub fn account_of(&self, name: &str, opening: i64, kind: &str) -> Value {
        self.ok(
            "accounts.create",
            json!({
                "name": name, "type": kind, "isLiquid": kind != "deposit", "color": "blue",
                "openingBalanceCents": opening, "openingDate": "2024-01-01"
            }),
        )
    }

    pub fn expense(&self, account: i64, cents: i64, category: Option<&str>) -> Value {
        self.expense_on(account, cents, category, "2024-06-10")
    }

    pub fn expense_on(&self, account: i64, cents: i64, category: Option<&str>, date: &str) -> Value {
        let category_id = category.map(|c| self.category_id(c));
        self.ok(
            "transactions.create",
            json!({
                "kind": "expense", "accountId": account, "amountCents": cents, "date": date,
                "categoryId": category_id, "description": "Gasto", "notes": null
            }),
        )
    }

    pub fn income_on(&self, account: i64, cents: i64, date: &str) -> Value {
        let category_id = self.category_id("Nómina");
        self.ok(
            "transactions.create",
            json!({
                "kind": "income", "accountId": account, "amountCents": cents, "date": date,
                "categoryId": category_id, "description": "Nómina", "notes": null
            }),
        )
    }

    pub fn balance(&self, account: i64) -> i64 {
        let all = self.ok("accounts.list", json!({ "includeArchived": true }));
        all.as_array().unwrap().iter().find(|a| a["id"] == account).unwrap()["balanceCents"].as_i64().unwrap()
    }

    pub fn wealth(&self) -> arca_core::modules::wealth::WealthSnapshot {
        self.app.with_ctx(|ctx| arca_core::modules::wealth::snapshot(ctx).unwrap()).unwrap()
    }

    pub fn emergency_pot(&self) -> i64 {
        self.ok("pots.emergency", Value::Null)["potId"].as_i64().unwrap()
    }
}

pub fn id(v: &Value) -> i64 {
    v["id"].as_i64().unwrap()
}

/// Like Jest's `toMatchObject`: every key in `expected` must equal the same key in `actual`.
#[track_caller]
pub fn assert_matches(actual: &Value, expected: Value) {
    for (key, value) in expected.as_object().expect("expected must be an object") {
        assert_eq!(&actual[key], value, "field `{key}` differs in {actual}");
    }
}

/// Finds the element of a JSON array whose `key` equals `value`.
#[track_caller]
pub fn find(list: &Value, key: &str, value: impl Into<Value>) -> Value {
    let value = value.into();
    list.as_array()
        .expect("not an array")
        .iter()
        .find(|x| x[key] == value)
        .unwrap_or_else(|| panic!("no element with {key} = {value}"))
        .clone()
}
