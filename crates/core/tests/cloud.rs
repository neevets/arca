//! The Google Drive copy: a new device that signs in gets everything back, its own
//! connection stays its own, and nothing about the connection travels inside a copy.

mod common;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use common::*;
use serde_json::{json, Value};

const TOKEN: &str = "1//refresh-token-of-this-phone";

fn connect(t: &TestApp, email: &str, token: &str, key: Option<&str>) -> Value {
    t.ok("cloud.connect", json!({ "email": email, "refreshToken": token, "key": key }))
}

#[test]
fn a_new_device_gets_everything_back_from_the_cloud_copy() {
    let old = TestApp::new();
    let bank = id(&old.account("Banco", 150000));
    old.expense(bank, 4210, Some("Alimentación"));
    connect(&old, "carmen@gmail.com", TOKEN, None);
    let snap = old.ok("cloud.snapshot", Value::Null);
    let key = snap["key"].as_str().unwrap().to_string();
    assert_eq!(key.len(), 43);
    let file = B64.decode(snap["file"].as_str().unwrap()).unwrap();
    // The copy is encrypted: no names or amounts in the clear.
    assert!(!String::from_utf8_lossy(&file).contains("Banco"));
    // The connection itself never goes into a copy.
    assert!(!String::from_utf8_lossy(&file).contains(TOKEN));
    let after = old.ok("cloud.recordSync", json!({ "error": null }));
    assert!(after["lastSyncAt"].is_string());

    // A new phone: sign in, find the key next to the copy, restore.
    let new = TestApp::new();
    connect(&new, "carmen@gmail.com", "1//refresh-token-of-the-new-phone", Some(&key));
    new.ok("cloud.restore", json!({ "file": snap["file"], "key": key }));
    let accounts = new.ok("accounts.list", json!({ "includeArchived": false }));
    let banco = find(&accounts, "name", "Banco");
    assert_eq!(banco["balanceCents"], json!(150000 - 4210));

    // It keeps its own connection, and later copies use the same key so both devices
    // can read them.
    let status = new.ok("cloud.status", Value::Null);
    assert_eq!(status["connected"], json!(true));
    assert_eq!(status["email"], json!("carmen@gmail.com"));
    let token = new.ok("cloud.refreshToken", Value::Null);
    assert_eq!(token["refreshToken"], json!("1//refresh-token-of-the-new-phone"));
    assert_eq!(new.ok("cloud.snapshot", Value::Null)["key"], json!(key));
}

#[test]
fn a_wrong_key_or_a_damaged_copy_changes_nothing() {
    let old = TestApp::new();
    old.account("Banco", 1000);
    connect(&old, "carmen@gmail.com", TOKEN, None);
    let snap = old.ok("cloud.snapshot", Value::Null);

    let new = TestApp::new();
    new.account("Efectivo", 500);
    let other_key = "A".repeat(43);
    new.err("cloud.restore", json!({ "file": snap["file"], "key": other_key }));
    new.err("cloud.restore", json!({ "file": "not base64!", "key": snap["key"] }));
    new.err("cloud.restore", json!({ "file": snap["file"], "key": "short" }));
    let accounts = new.ok("accounts.list", json!({ "includeArchived": false }));
    find(&accounts, "name", "Efectivo");
}

#[test]
fn the_connection_is_validated_and_can_be_removed() {
    let t = TestApp::new();
    t.err("cloud.snapshot", Value::Null);
    t.err("cloud.refreshToken", Value::Null);
    t.err("cloud.connect", json!({ "email": "no-at-sign", "refreshToken": TOKEN, "key": null }));
    t.err("cloud.connect", json!({ "email": "a@b.es", "refreshToken": "has space", "key": null }));
    t.err("cloud.connect", json!({ "email": "a@b.es", "refreshToken": TOKEN, "key": "bad" }));
    t.err("cloud.connect", json!({ "email": "a@b.es", "refreshToken": TOKEN, "key": null, "extra": 1 }));

    connect(&t, "a@b.es", TOKEN, None);
    t.ok("cloud.setRefreshToken", json!({ "refreshToken": "1//renewed" }));
    assert_eq!(t.ok("cloud.refreshToken", Value::Null)["refreshToken"], json!("1//renewed"));
    let failed = t.ok("cloud.recordSync", json!({ "error": "Sin conexión" }));
    assert_eq!(failed["lastError"], json!("Sin conexión"));

    let off = t.ok("cloud.disconnect", Value::Null);
    assert_eq!(off["connected"], json!(false));
    t.err("cloud.refreshToken", Value::Null);
}
