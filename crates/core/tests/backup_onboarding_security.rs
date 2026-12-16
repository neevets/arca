mod common;

use std::sync::Arc;
use std::time::{Duration, Instant};

use arca_core::crypto::aead::TEST_SCRYPT;
use arca_core::crypto::keystore::OsProtector;
use arca_core::error::Result;
use arca_core::modules::{backup, pin::PinLock, settings};
use chrono::{TimeZone, Utc};
use common::*;
use serde_json::{json, Value};
use zeroize::Zeroizing;

const PASSWORD: &str = "contraseña-segura";

/// Stand-in for DPAPI: reversible, and tied to this "machine" by a fixed mask.
struct FakeDpapi;

impl OsProtector for FakeDpapi {
    fn is_available(&self) -> bool {
        true
    }
    fn backend(&self) -> String {
        "dpapi".into()
    }
    fn encrypt(&self, plain: &[u8]) -> Result<Vec<u8>> {
        Ok(plain.iter().map(|b| b ^ 0x5a).collect())
    }
    fn decrypt(&self, cipher: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
        Ok(Zeroizing::new(cipher.iter().map(|b| b ^ 0x5a).collect()))
    }
}

/// Makes a backup through the "save as" dialog and returns its bytes.
fn backup_file(t: &TestApp) -> Vec<u8> {
    let target = t.dir.path().join("copia.arcabackup");
    t.answer(&[&target]);
    t.ok("backup.createNow", json!({ "password": PASSWORD, "saveAs": true }));
    std::fs::read(&target).unwrap()
}

/// Restores `file` through the open dialog.
fn restore(t: &TestApp, file: &[u8], password: &str) -> Value {
    let path = t.dir.path().join("restaurar.arcabackup");
    std::fs::write(&path, file).unwrap();
    t.answer(&[&path]);
    t.call("backup.restore", json!({ "password": password }))
}

#[test]
fn restore_brings_back_exactly_the_backed_up_data_including_attachments() {
    let source = TestApp::new();
    let a = id(&source.account("Banco", 123456));
    let tx = id(&source.expense(a, 4321, Some("Supermercado"))["transaction"]);
    let png = source.dir.path().join("ticket.png");
    std::fs::write(&png, [1u8, 2, 3]).unwrap();
    source.answer(&[&png]);
    source.ok("attachments.add", json!({ "transactionId": tx }));
    let pot = source.emergency_pot();
    source.ok("pots.addMovement", json!({ "potId": pot, "amountCents": 10000, "date": "2024-06-01", "note": null }));
    source.ok("settings.update", json!({ "userName": "Carmen" }));
    let file = backup_file(&source);

    let target = TestApp::new();
    target.account("Otra cuenta", 999);
    target.ok("security.setPin", json!({ "pin": "2468" }));
    let res = restore(&target, &file, PASSWORD);
    assert_eq!(res["ok"], true, "{res}");

    let accounts: Vec<Value> = target
        .ok("accounts.list", Value::Null)
        .as_array()
        .unwrap()
        .iter()
        .map(|x| json!([x["name"], x["balanceCents"]]))
        .collect();
    assert_eq!(accounts, [json!(["Banco", 123456 - 4321])]);
    assert_eq!(target.ok("settings.get", Value::Null)["userName"], "Carmen");
    assert_eq!(target.ok("pots.emergency", Value::Null)["balanceCents"], 10000);
    let attachment = id(&target.ok("attachments.list", json!({ "transactionId": tx }))[0]);
    let copy = target.dir.path().join("ticket-copia.png");
    target.answer(&[&copy]);
    target.ok("attachments.saveAs", json!({ "id": attachment }));
    assert_eq!(std::fs::read(&copy).unwrap(), [1, 2, 3]);
    // This computer's own settings (the PIN) are kept.
    assert_eq!(target.ok("security.status", Value::Null)["pinEnabled"], true);
    // New rows continue the numbering without collisions.
    assert!(id(&target.account("Nueva", 0)) > a);
    // A safety copy of the previous state was saved first.
    let safety = std::fs::read_dir(target.data_dir().join("antes-de-restaurar")).unwrap().count();
    assert_eq!(safety, 1);
}

#[test]
fn a_wrong_password_leaves_current_data_untouched() {
    let source = TestApp::new();
    source.account("Banco", 100);
    let file = backup_file(&source);
    let target = TestApp::new();
    target.account("Mía", 500);
    let res = restore(&target, &file, "otra-cosa-123");
    assert_eq!(res["error"]["code"], "WRONG_PASSWORD");
    let names: Vec<Value> =
        target.ok("accounts.list", Value::Null).as_array().unwrap().iter().map(|x| x["name"].clone()).collect();
    assert_eq!(names, [json!("Mía")]);
}

#[test]
fn backups_from_newer_versions_are_rejected() {
    let source = TestApp::new();
    source.app.with_ctx(|ctx| ctx.conn.pragma_update(None, "user_version", 99).unwrap()).unwrap();
    let file = backup_file(&source);
    let target = TestApp::new();
    let res = restore(&target, &file, PASSWORD);
    assert!(res["error"]["message"].as_str().unwrap().contains("más reciente"), "{res}");
}

#[test]
fn a_tampered_backup_is_rejected() {
    let source = TestApp::new();
    let mut file = backup_file(&source);
    let last = file.len() - 1;
    file[last] ^= 1;
    let target = TestApp::new();
    let res = restore(&target, &file, PASSWORD);
    assert_eq!(res["ok"], false);
}

#[test]
fn automatic_backups_follow_the_frequency_and_keep_only_the_latest() {
    let t = TestApp::new();
    let folder = t.dir.path().join("copias");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("notas.txt"), "no tocar").unwrap();
    t.answer(&[&folder]);
    t.ok("backup.chooseFolder", Value::Null);
    let (_, m) =
        t.err("backup.configure", json!({ "autoEnabled": true, "frequencyDays": 1, "keepLast": 2, "password": null }));
    assert!(m.contains("contraseña"), "{m}");
    // Configuring makes the first backup right away (with the real clock).
    t.ok("backup.configure", json!({ "autoEnabled": true, "frequencyDays": 1, "keepLast": 2, "password": PASSWORD }));
    for f in std::fs::read_dir(&folder).unwrap() {
        let path = f.unwrap().path();
        if path.extension().is_some_and(|e| e == "arcabackup") {
            std::fs::remove_file(path).unwrap();
        }
    }

    let at = |d: u32, h: u32| Utc.with_ymd_and_hms(2024, 6, d, h, 0, 0).unwrap();
    let run = |now| t.app.with_ctx(|ctx| backup::run_auto_backup_if_due(ctx, "0.1.0", TEST_SCRYPT, now)).unwrap();
    t.app
        .with_ctx(|ctx| {
            let mut s = settings::backup(ctx).unwrap();
            s.last_backup_at = None;
            settings::set_backup(ctx, &s).unwrap()
        })
        .unwrap();
    assert!(run(at(1, 10)).is_some());
    assert!(run(at(1, 20)).is_none());
    run(at(2, 11));
    run(at(3, 12));
    let mut files: Vec<String> =
        std::fs::read_dir(&folder).unwrap().map(|f| f.unwrap().file_name().to_string_lossy().into_owned()).collect();
    files.sort();
    assert_eq!(files, ["arca-2024-06-02-110000.arcabackup", "arca-2024-06-03-120000.arcabackup", "notas.txt"]);
    assert_matches(&t.ok("backup.status", Value::Null), json!({ "lastError": null, "hasStoredPassword": true }));

    // An automatic backup restores like any other.
    let file = std::fs::read(folder.join("arca-2024-06-03-120000.arcabackup")).unwrap();
    assert_eq!(restore(&TestApp::new(), &file, PASSWORD)["ok"], true);
}

#[test]
fn records_the_error_when_the_folder_is_not_accessible() {
    let t = TestApp::new();
    let file = t.dir.path().join("soy-un-fichero");
    std::fs::write(&file, "x").unwrap();
    let bad = file.join("sub");
    t.answer(&[&bad]);
    t.ok("backup.chooseFolder", Value::Null);
    t.ok("backup.configure", json!({ "autoEnabled": true, "frequencyDays": 1, "keepLast": 2, "password": PASSWORD }));
    let status = t.ok("backup.status", Value::Null);
    assert!(status["lastError"].as_str().unwrap().contains("No se pudo crear"), "{status}");
}

#[test]
fn pin_is_verified_and_attempts_are_limited() {
    let t = TestApp::new();
    assert_eq!(t.ok("security.verifyPin", json!({ "pin": "0000" })), true); // no PIN set
    t.ok("security.setPin", json!({ "pin": "2468" }));
    let stored = t.app.with_ctx(|ctx| settings::lock(ctx).unwrap().pin_hash.unwrap()).unwrap();
    assert!(!stored.contains("2468"));
    assert_eq!(t.ok("security.verifyPin", json!({ "pin": "2468" })), true);
    assert_eq!(t.ok("security.verifyPin", json!({ "pin": "1111" })), false);
    let (_, m) = t.err("security.setPin", json!({ "pin": "12" }));
    assert!(!m.is_empty());

    // The lockout, with a controlled clock.
    let mut lock = PinLock::default();
    let start = Instant::now();
    t.app
        .with_ctx(|ctx| {
            for _ in 0..5 {
                assert!(!lock.verify(ctx, "1111", start).unwrap());
            }
            let err = lock.verify(ctx, "2468", start).unwrap_err();
            assert!(err.message.contains("Espera 30 segundos"), "{}", err.message);
            assert!(lock.verify(ctx, "2468", start + Duration::from_secs(31)).unwrap());
        })
        .unwrap();
}

fn onboarding(overrides: Value) -> Value {
    let mut input = json!({
        "userName": "Carmen", "currency": "EUR",
        "accounts": [
            { "name": "Cuenta nómina", "type": "checking", "balanceCents": 250000 },
            { "name": "Cartera", "type": "cash", "balanceCents": 8000 }
        ],
        "income": { "name": "Nómina", "amountCents": 180000, "dayOfMonth": 28 },
        "essentialExpenses": [
            { "categoryKey": "housing", "amountCents": 75000 },
            { "categoryKey": "food", "amountCents": 30000 }
        ],
        "savingsGoal": { "name": "Vacaciones", "targetCents": 150000, "targetDate": null },
        "emergencyFund": { "targetMonths": 4, "currentCents": 50000 },
        "backup": { "enable": true, "password": PASSWORD }
    });
    for (k, v) in overrides.as_object().unwrap() {
        input[k] = v.clone();
    }
    input
}

#[test]
fn onboarding_applies_every_step() {
    let t = TestApp::at("2024-06-15");
    t.ok("onboarding.complete", onboarding(json!({})));
    assert_eq!(t.ok("session.status", Value::Null)["onboardingCompleted"], true);
    let balances: Vec<Value> =
        t.ok("accounts.list", Value::Null).as_array().unwrap().iter().map(|a| a["balanceCents"].clone()).collect();
    assert_eq!(balances, [json!(250000), json!(8000)]);
    assert_matches(
        &t.ok("recurring.list", Value::Null)[0],
        json!({ "kind": "income", "amountCents": 180000, "nextDueDate": "2024-06-28" }),
    );
    assert_eq!(t.ok("budgets.overview", json!({ "month": "2024-06" }))["essentialBudgetCents"], 105000);
    assert_eq!(t.ok("pots.goals", Value::Null)[0]["name"], "Vacaciones");
    assert_matches(
        &t.ok("pots.emergency", Value::Null),
        json!({ "targetMonths": 4, "balanceCents": 50000, "essentialMonthlyCents": 105000, "targetCents": 420000 }),
    );
    let folder = t.platform.docs.join("Arca").join("Copias de seguridad");
    assert_matches(
        &t.ok("backup.status", Value::Null),
        json!({ "autoEnabled": true, "folder": folder.to_string_lossy() }),
    );
    // The first automatic backup is made right away.
    assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 1);
}

#[test]
fn skipping_every_step_still_completes_onboarding() {
    let t = TestApp::new();
    t.ok(
        "onboarding.complete",
        onboarding(json!({ "userName": "", "accounts": [], "income": null, "essentialExpenses": [],
                           "savingsGoal": null, "emergencyFund": null,
                           "backup": { "enable": false, "password": null } })),
    );
    assert_eq!(t.ok("session.status", Value::Null)["onboardingCompleted"], true);
    assert_eq!(t.ok("accounts.list", Value::Null), json!([]));
}

#[test]
fn if_one_step_fails_nothing_is_applied() {
    let t = TestApp::new();
    let (_, m) = t.err(
        "onboarding.complete",
        onboarding(json!({ "userName": "X",
                           "accounts": [{ "name": "Banco", "type": "checking", "balanceCents": 1000 }],
                           "income": null, "essentialExpenses": [], "savingsGoal": null,
                           "emergencyFund": { "targetMonths": 6, "currentCents": 5000 },
                           "backup": { "enable": false, "password": null } })),
    );
    assert!(m.contains("disponibles"), "{m}");
    assert_eq!(t.ok("accounts.list", Value::Null), json!([]));
    assert_eq!(t.ok("session.status", Value::Null)["onboardingCompleted"], false);
}

fn is_plain_sqlite(t: &TestApp) -> bool {
    std::fs::read(t.data_dir().join("arca.db")).unwrap().starts_with(b"SQLite format 3\0")
}

#[test]
fn the_database_file_is_encrypted_and_os_protection_reopens_it() {
    let t = TestApp::with_protector("2024-06-15", Arc::new(FakeDpapi));
    t.account("Banco", 4200);
    assert_matches(
        &t.ok("security.status", Value::Null),
        json!({ "protection": "os", "osBackend": "dpapi", "osWeak": false }),
    );
    assert!(!is_plain_sqlite(&t));
    let keystore = std::fs::read_to_string(t.data_dir().join("keystore.json")).unwrap();
    assert!(keystore.contains("\"os\""), "{keystore}");

    let t = t.reopen();
    assert_eq!(t.ok("session.status", Value::Null)["state"], "ready");
    assert_eq!(t.ok("accounts.list", Value::Null)[0]["balanceCents"], 4200);
}

#[test]
fn master_password_locks_the_data_until_it_is_entered() {
    let t = TestApp::new();
    t.account("Banco", 4200);
    assert_eq!(t.ok("security.status", Value::Null)["osWeak"], true);
    let (_, m) = t.err("security.setPassword", json!({ "currentPassword": null, "newPassword": "corta" }));
    assert!(!m.is_empty());
    t.ok("security.setPassword", json!({ "currentPassword": null, "newPassword": PASSWORD }));
    assert_eq!(t.ok("security.status", Value::Null)["protection"], "password");

    // Closed and opened again: nothing is readable until the password is entered.
    let t = t.reopen();
    assert_eq!(t.ok("session.status", Value::Null)["state"], "locked");
    assert_eq!(t.err("accounts.list", Value::Null).0, "LOCKED");
    assert_eq!(t.err("session.unlock", json!({ "password": "otra-cosa-123" })).0, "WRONG_PASSWORD");
    assert_eq!(t.ok("session.unlock", json!({ "password": PASSWORD }))["state"], "ready");
    assert_eq!(t.ok("accounts.list", Value::Null)[0]["balanceCents"], 4200);

    // Changing it requires the current one.
    assert_eq!(
        t.err("security.setPassword", json!({ "currentPassword": "mal", "newPassword": "otra-contraseña" })).0,
        "WRONG_PASSWORD"
    );
    assert_eq!(t.err("security.removePassword", json!({ "currentPassword": "mal" })).0, "WRONG_PASSWORD");
    t.ok("security.removePassword", json!({ "currentPassword": PASSWORD }));
    let t = t.reopen();
    assert_eq!(t.ok("session.status", Value::Null)["state"], "ready");
}

#[test]
fn locking_the_screen_with_a_pin_is_not_encryption() {
    // The PIN only guards the interface; the data key is unaffected by it.
    let t = TestApp::with_protector("2024-06-15", Arc::new(FakeDpapi));
    let before = std::fs::read(t.data_dir().join("keystore.json")).unwrap();
    t.ok("security.setPin", json!({ "pin": "2468" }));
    t.ok("security.setAutoLock", json!({ "minutes": 5 }));
    assert_eq!(std::fs::read(t.data_dir().join("keystore.json")).unwrap(), before);
    assert_matches(&t.ok("session.status", Value::Null), json!({ "pinEnabled": true, "autoLockMinutes": 5 }));
}
