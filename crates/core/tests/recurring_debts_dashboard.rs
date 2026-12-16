mod common;

use arca_core::modules::recurring;
use common::*;
use serde_json::{json, Value};

/// Creates the "Luz" bill with `overrides` merged on top of the defaults.
fn bill(t: &TestApp, account: i64, overrides: Value) -> Value {
    let input = bill_input(t, account, overrides);
    t.ok("recurring.create", input)
}

fn bill_input(t: &TestApp, account: i64, overrides: Value) -> Value {
    let mut input = json!({
        "name": "Luz", "kind": "expense", "amountCents": 6000, "accountId": account,
        "categoryId": t.category_id("Electricidad"), "frequency": "monthly", "interval": 1,
        "startDate": "2024-04-30", "endDate": null, "isBill": true, "billType": "electricity",
        "autoRegister": false, "notes": null
    });
    for (k, v) in overrides.as_object().unwrap() {
        input[k] = v.clone();
    }
    input
}

fn process_due(t: &TestApp) -> usize {
    t.app.with_ctx(recurring::process_due).unwrap()
}

fn first_recurring(t: &TestApp) -> Value {
    t.ok("recurring.list", Value::Null)[0].clone()
}

#[test]
fn overdue_items_are_auto_registered_exactly_once() {
    let t = TestApp::at("2024-06-15");
    let a = id(&t.account("Banco", 100000));
    let r = bill(&t, a, json!({ "autoRegister": true, "startDate": "2024-03-31" }));
    // 31/3, 30/4 and 31/5 are registered; 30/6 is not due yet.
    assert_eq!(t.balance(a), 100000 - 3 * 6000);
    assert_eq!(first_recurring(&t)["nextDueDate"], "2024-06-30");
    assert_eq!(process_due(&t), 0); // idempotent
    t.set_today("2024-07-31");
    assert_eq!(process_due(&t), 2);
    let items = t.ok("transactions.list", json!({ "limit": 50, "offset": 0, "kinds": ["expense"] }))["items"].clone();
    let dates: Vec<&str> = items.as_array().unwrap().iter().map(|x| x["date"].as_str().unwrap()).collect();
    assert_eq!(dates, ["2024-07-31", "2024-06-30", "2024-05-31", "2024-04-30", "2024-03-31"]);
    let latest = id(&t.ok("transactions.list", json!({ "limit": 1, "offset": 0 }))["items"][0]);
    assert_eq!(t.ok("transactions.get", json!({ "id": latest }))["recurringId"], r["id"]);
}

#[test]
fn the_tick_registers_due_items_too() {
    let t = TestApp::at("2024-06-15");
    let a = id(&t.account("Banco", 100000));
    bill(&t, a, json!({ "autoRegister": true, "startDate": "2024-06-15" }));
    assert_eq!(t.balance(a), 94000);
    t.set_today("2024-07-15");
    t.app.tick();
    assert_eq!(t.balance(a), 88000);
}

#[test]
fn the_end_date_is_respected() {
    let t = TestApp::at("2024-12-31");
    let a = id(&t.account("Banco", 100000));
    bill(&t, a, json!({ "autoRegister": true, "startDate": "2024-01-10", "endDate": "2024-03-10" }));
    assert_eq!(t.ok("transactions.list", json!({ "kinds": ["expense"], "limit": 50, "offset": 0 }))["total"], 3);
    assert_eq!(first_recurring(&t)["finished"], true);
}

#[test]
fn manual_bills_stay_pending_and_can_be_paid_with_another_amount_or_skipped() {
    let t = TestApp::at("2024-06-15");
    let a = id(&t.account("Banco", 100000));
    let r = id(&bill(&t, a, json!({ "startDate": "2024-06-10" })));
    assert_eq!(first_recurring(&t)["overdue"], true);
    t.ok("recurring.registerNext", json!({ "id": r, "amountCents": 7350 }));
    assert_eq!(t.balance(a), 100000 - 7350);
    assert_matches(&first_recurring(&t), json!({ "nextDueDate": "2024-07-10", "overdue": false }));
    t.ok("recurring.skipNext", json!({ "id": r }));
    assert_eq!(first_recurring(&t)["nextDueDate"], "2024-08-10");
}

#[test]
fn monthly_calendar_and_forecast() {
    let t = TestApp::at("2024-06-15");
    let a = id(&t.account("Banco", 100000));
    let luz = id(&bill(&t, a, json!({ "startDate": "2024-06-05" })));
    bill(
        &t,
        a,
        json!({ "name": "Netflix", "amountCents": 1299, "billType": "subscription", "startDate": "2024-06-20",
                "categoryId": t.category_id("Suscripciones") }),
    );
    bill(
        &t,
        a,
        json!({ "name": "Seguro coche", "amountCents": 36000, "billType": "insurance", "frequency": "yearly",
                "startDate": "2024-09-01", "categoryId": t.category_id("Seguros") }),
    );
    t.ok("recurring.registerNext", json!({ "id": luz }));
    let f = t.ok("recurring.forecast", json!({ "month": "2024-06" }));
    let entries: Vec<Value> =
        f["entries"].as_array().unwrap().iter().map(|e| json!([e["name"], e["date"], e["status"]])).collect();
    assert_eq!(entries, [json!(["Luz", "2024-06-05", "paid"]), json!(["Netflix", "2024-06-20", "pending"])]);
    assert_eq!(f["paidExpenseCents"], 6000);
    assert_eq!(f["pendingExpenseCents"], 1299);
    assert_eq!(f["monthlyBillsCents"], 6000 + 1299 + 3000);
    let september = t.ok("recurring.forecast", json!({ "month": "2024-09" }));
    let names: Vec<&str> =
        september["entries"].as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["Seguro coche", "Luz", "Netflix"]);
}

#[test]
fn a_bill_cannot_be_income() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 0));
    let (_, m) = t.err("recurring.create", bill_input(&t, a, json!({ "kind": "income", "categoryId": null })));
    assert!(m.contains("gasto"), "{m}");
}

fn loan(t: &TestApp, account: Option<i64>) -> Value {
    t.ok(
        "debts.create",
        json!({ "name": "Préstamo coche", "lender": "Banco", "kind": "loan", "initialBalanceCents": 1_000_000,
                "interestRateBps": 600, "monthlyPaymentCents": 19333, "startDate": "2024-01-01", "dueDay": 5,
                "accountId": account, "notes": null }),
    )
}

fn debt(t: &TestApp, id: i64) -> Value {
    find(&t.ok("debts.list", json!({ "includeArchived": true })), "id", id)
}

fn payment(debt: i64, date: &str, cents: i64, account: Option<i64>) -> Value {
    json!({ "debtId": debt, "date": date, "amountCents": cents, "interestCents": null, "accountId": account })
}

#[test]
fn debts_compute_outstanding_interest_and_remaining_term() {
    let t = TestApp::at("2024-06-15");
    let d = loan(&t, None);
    assert_matches(
        &d,
        json!({ "outstandingCents": 1_000_000, "monthlyInterestCents": 5000, "remainingMonths": 60,
                "nextDueDate": "2024-06-05", "overdue": true, "paymentTooLow": false, "payoffDate": "2029-05-05" }),
    );
}

#[test]
fn payments_split_interest_and_principal_and_record_the_expense() {
    let t = TestApp::at("2024-06-15");
    let a = id(&t.account("Banco", 500000));
    let d = id(&loan(&t, Some(a)));
    let p = t.ok("debts.addPayment", payment(d, "2024-06-05", 19333, Some(a)));
    assert_matches(&p, json!({ "interestCents": 5000, "principalCents": 14333 }));
    assert_eq!(t.balance(a), 500000 - 19333);
    assert_matches(
        &debt(&t, d),
        json!({ "outstandingCents": 1_000_000 - 14333, "nextDueDate": "2024-07-05", "overdue": false }),
    );
    // Net worth only drops by the interest.
    assert_eq!(t.wealth().net_worth_cents, 500000 - 19333 - (1_000_000 - 14333));
    // The generated expense cannot be edited from Movements.
    let (_, m) = t.err("transactions.delete", json!({ "id": p["transactionId"] }));
    assert!(m.contains("Deudas"), "{m}");
    t.ok("debts.deletePayment", json!({ "id": id(&p) }));
    assert_eq!(t.balance(a), 500000);
    assert_eq!(debt(&t, d)["outstandingCents"], 1_000_000);
}

#[test]
fn cannot_overpay_and_a_paid_debt_is_marked_as_such() {
    let t = TestApp::at("2024-06-15");
    let d = id(&t.ok(
        "debts.create",
        json!({ "name": "Amiga", "lender": null, "kind": "personal", "initialBalanceCents": 30000,
                "interestRateBps": 0, "monthlyPaymentCents": 10000, "startDate": "2024-06-01", "dueDay": 1,
                "accountId": null, "notes": null }),
    ));
    let (_, m) = t.err("debts.addPayment", payment(d, "2024-06-10", 30001, None));
    assert!(m.contains("pendiente"), "{m}");
    t.ok("debts.addPayment", payment(d, "2024-06-10", 30000, None));
    assert_matches(
        &debt(&t, d),
        json!({ "paidOff": true, "outstandingCents": 0, "nextDueDate": null, "progress": 1.0 }),
    );
    let (_, m) = t.err("debts.addPayment", payment(d, "2024-06-11", 1, None));
    assert!(m.contains("pagada"), "{m}");
}

#[test]
fn warns_when_the_payment_does_not_cover_interest() {
    let t = TestApp::new();
    let d = t.ok(
        "debts.create",
        json!({ "name": "Tarjeta", "lender": null, "kind": "credit_card", "initialBalanceCents": 1_000_000,
                "interestRateBps": 2400, "monthlyPaymentCents": 15000, "startDate": "2024-01-01", "dueDay": 1,
                "accountId": null, "notes": null }),
    );
    assert_matches(&d, json!({ "paymentTooLow": true, "remainingMonths": null }));
}

#[test]
fn dashboard_summarizes_net_worth_available_money_flows_and_savings_rate() {
    let t = TestApp::at("2024-06-15");
    let a = id(&t.account("Banco", 200000));
    let cash = id(&t.account_of("Efectivo", 10000, "cash"));
    t.account_of("Plazo fijo", 500000, "deposit");
    t.income_on(a, 250000, "2024-06-01");
    t.expense_on(a, 80000, Some("Alquiler o hipoteca"), "2024-06-02");
    t.expense_on(cash, 5000, Some("Supermercado"), "2024-06-03");
    t.expense_on(a, 15000, Some("Restaurantes y cafeterías"), "2024-06-04");
    let pot = t.emergency_pot();
    t.ok("pots.addMovement", json!({ "potId": pot, "amountCents": 100000, "date": "2024-06-05", "note": null }));
    t.ok(
        "debts.create",
        json!({ "name": "Préstamo", "lender": null, "kind": "loan", "initialBalanceCents": 300000,
                "interestRateBps": 0, "monthlyPaymentCents": 10000, "startDate": "2024-01-01", "dueDay": 20,
                "accountId": null, "notes": null }),
    );

    let d = t.ok("dashboard.summary", json!({ "month": "2024-06" }));
    let assets = 200000 + 10000 + 500000 + 250000 - 80000 - 5000 - 15000;
    assert_eq!(d["netWorthCents"], assets - 300000);
    assert_eq!(d["liquidCents"], assets - 500000);
    assert_eq!(d["availableCents"], assets - 500000 - 100000);
    assert_eq!(d["reservedCents"], 100000);
    assert_matches(
        &d,
        json!({ "monthIncomeCents": 250000, "monthExpenseCents": 100000, "savingCapacityCents": 150000,
                "savingsRate": 0.6 }),
    );
    let by_category: Vec<Value> =
        d["expensesByCategory"].as_array().unwrap().iter().map(|e| json!([e["name"], e["amountCents"]])).collect();
    assert_eq!(
        by_category,
        [json!(["Vivienda", 80000]), json!(["Restaurantes y ocio", 15000]), json!(["Alimentación", 5000])]
    );
    assert_eq!(
        d["upcoming"],
        json!([{ "source": "debt", "sourceId": 1, "name": "Préstamo", "dueDate": "2024-06-20",
                 "amountCents": 10000, "overdue": false }])
    );
    assert_eq!(d["monthComparison"].as_array().unwrap().len(), 6);
    let history = d["netWorthHistory"].as_array().unwrap();
    assert_eq!(history.len(), 12);
    assert_eq!(history.last().unwrap()["netWorthCents"], d["netWorthCents"]);
    // January: opening balances minus the debt recorded that month.
    assert_eq!(find(&d["netWorthHistory"], "month", "2024-01")["netWorthCents"], 710000 - 300000);
    assert_eq!(find(&d["netWorthHistory"], "month", "2023-12")["netWorthCents"], 0);
}

#[test]
fn dashboard_flags_over_reservation_when_set_aside_money_is_spent() {
    let t = TestApp::at("2024-06-15");
    let a = id(&t.account("Banco", 100000));
    let pot = t.emergency_pot();
    t.ok("pots.addMovement", json!({ "potId": pot, "amountCents": 80000, "date": "2024-06-01", "note": null }));
    t.expense(a, 50000, Some("Viajes"));
    let d = t.ok("dashboard.summary", json!({ "month": "2024-06" }));
    assert_eq!(d["availableCents"], -30000);
    assert_eq!(d["overReserved"], true);
}
