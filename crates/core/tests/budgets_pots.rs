mod common;

use common::*;
use serde_json::{json, Value};

fn set_budget(t: &TestApp, category: &str, month: &str, cents: Option<i64>) {
    t.ok("budgets.set", json!({ "categoryId": t.category_id(category), "month": month, "amountCents": cents }));
}

fn budget_item(t: &TestApp, category: &str, month: &str) -> Value {
    let overview = t.ok("budgets.overview", json!({ "month": month }));
    find(&overview["items"], "categoryId", t.category_id(category))
}

fn alerts(v: &Value) -> Value {
    v["budgetAlerts"].clone()
}

fn movement(pot: i64, cents: i64, date: &str, note: Option<&str>) -> Value {
    json!({ "potId": pot, "amountCents": cents, "date": date, "note": note })
}

fn goal(name: &str, target: i64, date: Option<&str>, planned: Option<i64>, icon: &str) -> Value {
    json!({ "name": name, "targetCents": target, "targetDate": date, "plannedMonthlyCents": planned,
            "accountId": null, "color": "sky", "icon": icon })
}

#[test]
fn budget_compares_with_spending_including_subcategories() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 500000));
    set_budget(&t, "Alimentación", "2024-06", Some(30000));
    t.expense(a, 10000, Some("Supermercado"));
    t.expense(a, 5000, Some("Alimentación"));
    t.expense_on(a, 99999, Some("Supermercado"), "2024-05-20"); // another month
    assert_matches(
        &budget_item(&t, "Alimentación", "2024-06"),
        json!({ "budgetCents": 30000, "spentCents": 15000, "remainingCents": 15000, "percent": 50,
                "status": "ok", "inherited": false }),
    );
}

#[test]
fn budget_carries_over_to_later_months_until_changed() {
    let t = TestApp::new();
    set_budget(&t, "Alimentación", "2024-03", Some(30000));
    set_budget(&t, "Alimentación", "2024-06", Some(35000));
    let get = |m: &str| budget_item(&t, "Alimentación", m);
    assert_eq!(get("2024-02")["budgetCents"], Value::Null);
    assert_matches(&get("2024-04"), json!({ "budgetCents": 30000, "inherited": true }));
    assert_matches(&get("2024-07"), json!({ "budgetCents": 35000, "inherited": true }));
    set_budget(&t, "Alimentación", "2024-08", None);
    assert_eq!(get("2024-09")["budgetCents"], Value::Null);
    assert_eq!(get("2024-07")["budgetCents"], 35000);
}

#[test]
fn alerts_when_an_expense_reaches_80_percent_or_exceeds_the_limit() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 500000));
    set_budget(&t, "Restaurantes y ocio", "2024-06", Some(10000));
    assert_eq!(alerts(&t.expense(a, 5000, Some("Restaurantes y cafeterías"))), json!([]));
    assert_eq!(
        alerts(&t.expense(a, 3500, Some("Restaurantes y cafeterías"))),
        json!([{ "categoryName": "Restaurantes y ocio", "percent": 85, "exceeded": false }])
    );
    assert_eq!(alerts(&t.expense(a, 1000, Some("Restaurantes y cafeterías"))), json!([]));
    assert_eq!(
        alerts(&t.expense(a, 1000, Some("Viajes"))),
        json!([{ "categoryName": "Restaurantes y ocio", "percent": 105, "exceeded": true }])
    );
}

#[test]
fn separates_essential_and_non_essential_spending() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 500000));
    set_budget(&t, "Vivienda", "2024-06", Some(70000));
    set_budget(&t, "Compras", "2024-06", Some(10000));
    t.expense(a, 70000, Some("Alquiler o hipoteca"));
    t.expense(a, 2000, Some("Ropa y calzado"));
    t.expense(a, 1500, None);
    let o = t.ok("budgets.overview", json!({ "month": "2024-06" }));
    assert_matches(
        &o,
        json!({ "essentialBudgetCents": 70000, "essentialSpentCents": 70000,
                "nonEssentialBudgetCents": 10000, "nonEssentialSpentCents": 2000,
                "unbudgetedSpentCents": 1500, "totalBudgetCents": 80000 }),
    );
}

#[test]
fn budgets_only_on_top_level_expense_categories() {
    let t = TestApp::new();
    for category in ["Supermercado", "Nómina"] {
        let (_, message) = t.err(
            "budgets.set",
            json!({ "categoryId": t.category_id(category), "month": "2024-06", "amountCents": 100 }),
        );
        assert!(message.contains("principales"), "{message}");
    }
}

#[test]
fn emergency_fund_reserves_money_without_double_counting() {
    let t = TestApp::new();
    let a = id(&t.account("Banco", 1000000));
    let pot = t.emergency_pot();
    t.ok("pots.addMovement", movement(pot, 300000, "2024-06-01", None));
    let w = t.wealth();
    assert_eq!(w.net_worth_cents, 1000000);
    assert_eq!(w.reserved_cents, 300000);
    assert_eq!(w.available_cents, 700000);
    assert_eq!(t.balance(a), 1000000);
}

#[test]
fn cannot_reserve_more_than_available_nor_withdraw_more_than_set_aside() {
    let t = TestApp::new();
    t.account("Banco", 100000);
    let deposit = t.account_of("Plazo fijo", 500000, "deposit");
    assert_eq!(deposit["isLiquid"], false);
    let pot = t.emergency_pot();
    let (_, m) = t.err("pots.addMovement", movement(pot, 100001, "2024-06-01", None));
    assert!(m.contains("disponibles"), "{m}");
    t.ok("pots.addMovement", movement(pot, 100000, "2024-06-01", None));
    let (_, m) = t.err("pots.addMovement", movement(pot, 1, "2024-06-01", None));
    assert!(m.contains("No tienes dinero disponible"), "{m}");
    let (_, m) = t.err("pots.addMovement", movement(pot, -100001, "2024-06-02", None));
    assert!(m.contains("apartados"), "{m}");
    t.ok("pots.addMovement", movement(pot, -40000, "2024-06-02", Some("Avería")));
    assert_eq!(t.ok("pots.emergency", Value::Null)["balanceCents"], 60000);
    assert_eq!(t.ok("pots.movements", json!({ "potId": pot })).as_array().unwrap().len(), 2);
}

#[test]
fn emergency_target_from_budgets_history_or_manual_value() {
    let t = TestApp::at("2024-06-15");
    let a = id(&t.account("Banco", 5000000));
    // No history yet: essential budgets are used.
    set_budget(&t, "Vivienda", "2024-06", Some(80000));
    assert_matches(
        &t.ok("pots.emergency", Value::Null),
        json!({ "essentialSource": "budgets", "essentialMonthlyCents": 80000, "targetCents": 480000 }),
    );
    // With history for the three previous full months.
    t.expense_on(a, 90000, Some("Alquiler o hipoteca"), "2024-03-05");
    t.expense_on(a, 90000, Some("Alquiler o hipoteca"), "2024-04-05");
    t.expense_on(a, 120000, Some("Electricidad"), "2024-05-05");
    t.expense_on(a, 50000, Some("Viajes"), "2024-05-06"); // not essential
    t.expense_on(a, 999999, Some("Alquiler o hipoteca"), "2024-06-05"); // current month: ignored
    assert_matches(
        &t.ok("pots.emergency", Value::Null),
        json!({ "essentialSource": "history", "essentialMonthlyCents": 100000 }),
    );
    // Manual value and configurable months.
    let configured = t.ok(
        "pots.configureEmergency",
        json!({ "targetMonths": 3, "essentialMonthlyOverrideCents": 150000, "accountId": a }),
    );
    assert_matches(
        &configured,
        json!({ "essentialSource": "manual", "targetCents": 450000, "accountId": a, "targetMonths": 3 }),
    );
    t.ok("pots.addMovement", movement(id_of(&configured, "potId"), 225000, "2024-06-15", None));
    assert_matches(
        &t.ok("pots.emergency", Value::Null),
        json!({ "progress": 0.5, "monthsCovered": 1.5, "remainingCents": 225000 }),
    );
}

fn id_of(v: &Value, key: &str) -> i64 {
    v[key].as_i64().unwrap()
}

#[test]
fn goals_track_contributions_and_estimate_a_date() {
    let t = TestApp::at("2024-06-15");
    let a = id(&t.account("Banco", 1000000));
    t.income_on(a, 100, "2024-06-01");
    let g = t.ok("pots.createGoal", goal("Vacaciones", 120000, Some("2024-12-31"), Some(20000), "plane"));
    t.ok("pots.addMovement", movement(id(&g), 20000, "2024-06-15", None));
    let goals = t.ok("pots.goals", Value::Null);
    assert_matches(
        &goals[0],
        json!({ "balanceCents": 20000, "remainingCents": 100000, "estimatedDate": "2024-11-15",
                "requiredMonthlyCents": 16667, "onTrack": true, "completed": false }),
    );
    assert_eq!(t.wealth().available_cents, 1000100 - 20000);
}

#[test]
fn archiving_a_goal_releases_its_money() {
    let t = TestApp::new();
    t.account("Banco", 100000);
    let g = id(&t.ok("pots.createGoal", goal("Coche", 500000, None, None, "car")));
    t.ok("pots.addMovement", movement(g, 50000, "2024-06-01", None));
    assert_eq!(t.wealth().available_cents, 50000);
    t.ok("pots.setGoalArchived", json!({ "id": g, "archived": true }));
    assert_eq!(t.wealth().available_cents, 100000);
    assert_eq!(t.ok("pots.goals", Value::Null), json!([]));
    assert_matches(
        &t.ok("pots.goals", json!({ "includeArchived": true }))[0],
        json!({ "archived": true, "balanceCents": 0 }),
    );
}

#[test]
fn deleting_a_contribution_cannot_leave_a_negative_balance() {
    let t = TestApp::new();
    t.account("Banco", 100000);
    let g = id(&t.ok("pots.createGoal", goal("X", 50000, None, None, "car")));
    let add = id(&t.ok("pots.addMovement", movement(g, 30000, "2024-06-01", None)));
    t.ok("pots.addMovement", movement(g, -20000, "2024-06-02", None));
    let (_, m) = t.err("pots.deleteMovement", json!({ "id": add }));
    assert!(m.contains("negativo"), "{m}");
}
