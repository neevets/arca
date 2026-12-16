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
