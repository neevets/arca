mod common;

use common::*;
use serde_json::{json, Value};

fn list(t: &TestApp, filters: Value) -> Value {
    t.ok("transactions.list", filters)
}

fn count(t: &TestApp) -> i64 {
    t.app.with_ctx(|ctx| arca_core::modules::transactions::count(ctx).unwrap()).unwrap()
}

#[test]
fn opening_balance_is_a_movement_and_balance_is_derived() {
    let t = TestApp::new();
    let a = t.account("Banco", 100000);
    assert_eq!(a["balanceCents"], 100000);
    t.income_on(id(&a), 150000, "2024-06-01");
    t.expense(id(&a), 2550, Some("Supermercado"));
    assert_eq!(t.balance(id(&a)), 100000 + 150000 - 2550);
}

#[test]
fn accounts_with_movements_can_be_archived_but_not_deleted() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 1000));
    let (code, message) = t.err("accounts.delete", json!({ "id": a }));
    assert_eq!(code, "BUSINESS_RULE");
    assert!(message.contains("archivarla"), "{message}");
    t.ok("accounts.setArchived", json!({ "id": a, "archived": true }));
    let active = t.ok("accounts.list", Value::Null);
    assert!(!active.as_array().unwrap().iter().any(|x| x["id"] == a));
    let (_, message) = t.err(
        "transactions.create",
        json!({ "kind": "expense", "accountId": a, "amountCents": 100, "date": "2024-06-10",
                "categoryId": null, "description": "", "notes": null }),
    );
    assert!(message.contains("archivada"), "{message}");

    let empty = id(&t.account("Vacía", 0));
    t.ok("accounts.delete", json!({ "id": empty }));
    let all = t.ok("accounts.list", json!({ "includeArchived": true }));
    assert!(!all.as_array().unwrap().iter().any(|x| x["id"] == empty));
}

#[test]
fn rejects_categories_of_the_wrong_kind() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 0));
    let (_, message) = t.err(
        "transactions.create",
        json!({ "kind": "expense", "accountId": a, "amountCents": 100, "date": "2024-06-01",
                "categoryId": t.category_id("Nómina"), "description": "", "notes": null }),
    );
    assert!(message.contains("ingresos"), "{message}");
}

#[test]
fn editing_an_expense_recomputes_the_balance_and_can_turn_it_into_income() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 10000));
    let tx = id(&t.expense(a, 3000, Some("Supermercado"))["transaction"]);
    assert_eq!(t.balance(a), 7000);
    t.ok(
        "transactions.update",
        json!({ "id": tx, "kind": "expense", "accountId": a, "amountCents": 4500, "date": "2024-06-10",
                "categoryId": t.category_id("Supermercado"), "description": "x", "notes": null }),
    );
    assert_eq!(t.balance(a), 5500);
    t.ok(
        "transactions.update",
        json!({ "id": tx, "kind": "income", "accountId": a, "amountCents": 4500, "date": "2024-06-10",
                "categoryId": null, "description": "x", "notes": null }),
    );
    assert_eq!(t.balance(a), 14500);
    t.ok("transactions.delete", json!({ "id": tx }));
    assert_eq!(t.balance(a), 10000);
}

fn transfer(from: i64, to: i64, cents: i64, date: &str, description: &str) -> Value {
    json!({ "fromAccountId": from, "toAccountId": to, "amountCents": cents, "date": date,
            "description": description, "notes": null })
}

#[test]
fn transfers_move_money_without_changing_totals_or_counting_as_flows() {
    let t = TestApp::new();
    let bank = id(&t.account("Banco", 100000));
    let cash = id(&t.account_of("Efectivo", 2000, "cash"));
    let tr = t.ok("transactions.createTransfer", transfer(bank, cash, 5000, "2024-06-05", ""));
    assert_eq!(tr["counterpartAccountName"], "Efectivo");
    assert_eq!(tr["description"], "Transferencia de Banco a Efectivo");
    assert_eq!(t.balance(bank), 95000);
    assert_eq!(t.balance(cash), 7000);
    assert_eq!(t.wealth().assets_cents, 102000);

    let summary = list(&t, json!({ "from": "2024-06-01", "to": "2024-06-30", "limit": 100, "offset": 0 }));
    assert_eq!(summary["incomeCents"], 0);
    assert_eq!(summary["expenseCents"], 0);
    let flows = t
        .app
        .with_ctx(|ctx| arca_core::modules::transactions::monthly_flows(ctx, "2024-06-01", "2024-06-30").unwrap())
        .unwrap();
    assert_eq!(
        serde_json::to_value(flows).unwrap(),
        json!([{ "month": "2024-06", "incomeCents": 0, "expenseCents": 0 }])
    );
}

#[test]
fn editing_and_deleting_a_transfer_acts_on_both_legs() {
    let t = TestApp::new();
    let a = id(&t.account("A", 10000));
    let b = id(&t.account("B", 0));
    let c = id(&t.account("C", 0));
    let tr = t.ok("transactions.createTransfer", transfer(a, b, 3000, "2024-06-05", "Ahorro"));
    let transfer_id = tr["transferId"].as_str().unwrap().to_string();
    let mut update = transfer(a, c, 4000, "2024-06-06", "Ahorro");
    update["transferId"] = json!(transfer_id);
    t.ok("transactions.updateTransfer", update);
    assert_eq!([t.balance(a), t.balance(b), t.balance(c)], [6000, 0, 4000]);

    // Deleting the incoming leg also deletes the outgoing one.
    let in_leg = id(&list(&t, json!({ "accountId": c, "limit": 10, "offset": 0 }))["items"][0]);
    t.ok("transactions.delete", json!({ "id": in_leg }));
    assert_eq!([t.balance(a), t.balance(c)], [10000, 0]);
    let legs: i64 = t
        .app
        .with_ctx(|ctx| {
            ctx.conn
                .query_row("SELECT COUNT(*) FROM transactions WHERE transfer_id = ?1", [&transfer_id], |r| r.get(0))
                .unwrap()
        })
        .unwrap();
    assert_eq!(legs, 0);
}

#[test]
fn transfers_are_atomic() {
    let t = TestApp::new();
    let a = id(&t.account("A", 10000));
    let b = id(&t.account("B", 0));
    t.ok("accounts.setArchived", json!({ "id": b, "archived": true }));
    let (_, message) = t.err("transactions.createTransfer", transfer(a, b, 100, "2024-06-05", ""));
    assert!(message.contains("archivada"), "{message}");
    assert_eq!(count(&t), 1); // only the opening balance of A

    // Force a failure on the second leg: the first one must be rolled back.
    t.app
        .with_ctx(|ctx| {
            ctx.conn
                .execute_batch(
                    "CREATE TEMP TRIGGER fail_incoming BEFORE INSERT ON transactions
                     WHEN NEW.transfer_id IS NOT NULL AND NEW.amount_cents > 0
                     BEGIN SELECT RAISE(ABORT, 'simulated disk failure'); END;",
                )
                .unwrap()
        })
        .unwrap();
    t.ok("accounts.setArchived", json!({ "id": b, "archived": false }));
    let res = t.call("transactions.createTransfer", transfer(a, b, 100, "2024-06-05", ""));
    assert_eq!(res["ok"], false);
    assert_eq!(count(&t), 1);
    assert_eq!(t.balance(a), 10000);
}

fn adjust(account: i64, mode: &str, cents: i64, reason: &str, notes: Option<&str>) -> Value {
    json!({ "accountId": account, "mode": mode, "amountCents": cents, "reason": reason,
            "date": "2024-06-02", "notes": notes })
}

#[test]
fn setting_a_balance_records_the_difference_and_keeps_history() {
    let t = TestApp::new();
    let cash = id(&t.account_of("Cartera", 5000, "cash"));
    t.ok("accounts.adjustBalance", adjust(cash, "set", 3000, "loss", Some("Se cayó un billete")));
    assert_eq!(t.balance(cash), 3000);
    let items = list(&t, json!({ "accountId": cash, "limit": 10, "offset": 0 }))["items"].clone();
    assert_eq!(items.as_array().unwrap().len(), 2);
    assert_eq!(items[0]["kind"], "adjustment");
    assert_eq!(items[0]["amountCents"], -2000);
    assert_eq!(items[0]["adjustmentReason"], "loss");
    assert_eq!(items[0]["notes"], "Se cayó un billete");
}

#[test]
fn delta_adjustments_and_no_op_validation() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 5000));
    t.ok("accounts.adjustBalance", adjust(a, "delta", 150, "error", None));
    assert_eq!(t.balance(a), 5150);
    let (_, message) = t.err("accounts.adjustBalance", adjust(a, "set", 5150, "error", None));
    assert!(message.contains("ya es ese"), "{message}");
}

#[test]
fn adjustments_are_neither_income_nor_expense() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 5000));
    t.ok("accounts.adjustBalance", adjust(a, "set", 0, "theft", None));
    let s = list(&t, json!({ "from": "2024-06-01", "to": "2024-06-30", "limit": 10, "offset": 0 }));
    assert_eq!([s["incomeCents"].clone(), s["expenseCents"].clone()], [json!(0), json!(0)]);
}

#[test]
fn list_filters_by_category_tree_account_amount_and_text() {
    let t = TestApp::new();
    let a = id(&t.account("A", 100000));
    let b = id(&t.account("B", 100000));
    t.expense(a, 1000, Some("Supermercado"));
    t.expense(a, 5000, Some("Alimentación"));
    t.expense(b, 20000, Some("Electricidad"));
    t.ok(
        "transactions.create",
        json!({ "kind": "expense", "accountId": b, "amountCents": 700, "date": "2024-06-11",
                "categoryId": null, "description": "Café 100% arábica", "notes": null }),
    );

    let food = list(&t, json!({ "categoryId": t.category_id("Alimentación"), "limit": 50, "offset": 0 }));
    assert_eq!(food["total"], 2);
    assert_eq!(food["expenseCents"], 6000);
    let total = |f: Value| list(&t, f)["total"].as_i64().unwrap();
    assert_eq!(total(json!({ "accountId": b, "kinds": ["expense"], "limit": 50, "offset": 0 })), 2);
    assert_eq!(total(json!({ "minCents": 4000, "maxCents": 10000, "limit": 50, "offset": 0 })), 1);
    assert_eq!(total(json!({ "search": "electri", "limit": 50, "offset": 0 })), 1);
    // The % wildcard is escaped: it matches the literal character.
    assert_eq!(total(json!({ "search": "100%", "limit": 50, "offset": 0 })), 1);
    assert_eq!(total(json!({ "search": "%", "kinds": ["expense"], "limit": 50, "offset": 0 })), 1);
    let page = list(&t, json!({ "limit": 2, "offset": 0 }));
    assert_eq!(page["items"].as_array().unwrap().len(), 2);
    assert_eq!(page["total"], 6);
}

#[test]
fn invalid_ipc_payloads_are_rejected() {
    let t = TestApp::new();
    let (code, _) = t.err("accounts.create", json!({ "name": "", "type": "checking" }));
    assert_eq!(code, "VALIDATION");
    let (code, _) = t.err("transactions.list", json!({ "limit": 100000 }));
    assert_eq!(code, "VALIDATION");
    let (code, _) = t.err("no.such.channel", Value::Null);
    assert_eq!(code, "VALIDATION");
}
