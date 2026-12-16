mod common;
use common::*;
use serde_json::json;

#[test]
fn harness_works() {
    let t = TestApp::new();
    let a = t.account("Banco", 1000);
    assert_eq!(t.balance(id(&a)), 1000);
    let _ = json!({});
}

#[test]
fn updates_are_unsupported_unless_the_shell_offers_them() {
    let t = TestApp::new();
    let status = json!({ "state": "unsupported", "version": null });
    assert_eq!(t.ok("updates.status", json!(null)), status);
    assert_eq!(t.ok("updates.check", json!(null)), status);
    let (code, message) = t.err("updates.install", json!(null));
    assert_eq!(code, "VALIDATION");
    assert_eq!(message, "No hay ninguna actualización lista para instalar.");
}
