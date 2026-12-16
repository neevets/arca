//! Home screen summary: net worth, cash available, month flows and what is due soon.

use std::collections::HashMap;

use serde::Serialize;

use crate::dates::{add_days, add_months_to_month, month_end, month_start};
use crate::db::Ctx;
use crate::error::Result;
use crate::messages as msg;
use crate::modules::budgets::{self, BudgetStatus};
use crate::modules::transactions::{self, MonthFlow};
use crate::modules::{accounts, categories, debts, pots, recurring, wealth};
use crate::money::{js_round, ratio};

const UPCOMING_DAYS: i64 = 30;
const HISTORY_MONTHS: i32 = 12;
const COMPARISON_MONTHS: i32 = 6;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpcomingPayment {
    /// `bill`, `recurring` or `debt`.
    pub source: &'static str,
    pub source_id: i64,
    pub name: String,
    pub due_date: String,
    pub amount_cents: i64,
    pub overdue: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetWorthPoint {
    pub month: String,
    pub net_worth_cents: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSummary {
    pub id: i64,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub color: String,
    pub balance_cents: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmergencySummary {
    pub balance_cents: i64,
    pub target_cents: i64,
    pub months_covered: f64,
    pub progress: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategorySpending {
    pub category_id: Option<i64>,
    pub name: String,
    pub color: String,
    pub amount_cents: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetAlertSummary {
    pub category_id: i64,
    pub name: String,
    pub percent: i64,
    pub status: BudgetStatus,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardDto {
    pub month: String,
    pub net_worth_cents: i64,
    pub available_cents: i64,
    pub liquid_cents: i64,
    pub reserved_cents: i64,
    pub debt_cents: i64,
    /// More is reserved than there is liquid money: some set-aside money no longer exists.
    pub over_reserved: bool,
    pub accounts: Vec<AccountSummary>,
    pub month_income_cents: i64,
    pub month_expense_cents: i64,
    pub saving_capacity_cents: i64,
    pub avg_saving_capacity_cents: i64,
    pub savings_rate: f64,
    pub emergency: EmergencySummary,
    pub upcoming: Vec<UpcomingPayment>,
    pub net_worth_history: Vec<NetWorthPoint>,
    pub expenses_by_category: Vec<CategorySpending>,
    pub month_comparison: Vec<MonthFlow>,
    pub budget_alerts: Vec<BudgetAlertSummary>,
    pub has_data: bool,
}

/// Map that remembers insertion order, so ties sort like the original implementation.
pub(crate) struct OrderedSums<K: std::hash::Hash + Eq + Clone> {
    index: HashMap<K, usize>,
    pub entries: Vec<(K, i64)>,
}

impl<K: std::hash::Hash + Eq + Clone> OrderedSums<K> {
    pub fn new() -> Self {
        Self { index: HashMap::new(), entries: Vec::new() }
    }

    pub fn add(&mut self, key: K, value: i64) {
        match self.index.get(&key) {
            Some(&i) => self.entries[i].1 += value,
            None => {
                self.index.insert(key.clone(), self.entries.len());
                self.entries.push((key, value));
            }
        }
    }

    pub fn get(&self, key: &K) -> Option<i64> {
        self.index.get(key).map(|&i| self.entries[i].1)
    }
}

/// Expenses between two dates grouped by top-level category (None: uncategorized).
pub(crate) fn expenses_by_top_level(ctx: &Ctx, from: &str, to: &str) -> Result<OrderedSums<Option<i64>>> {
    let parent_of: HashMap<i64, i64> =
        categories::list(ctx, true)?.iter().map(|c| (c.id, c.parent_id.unwrap_or(c.id))).collect();
    let mut out = OrderedSums::new();
    for row in transactions::expenses_by_category(ctx, from, to)? {
        let top = row.category_id.and_then(|id| parent_of.get(&id).copied());
        out.add(top, row.cents);
    }
    Ok(out)
}

/// Net worth at the end of each month, rebuilt from the transactions.
pub fn net_worth_history(ctx: &Ctx, from: &str, to: &str) -> Result<Vec<NetWorthPoint>> {
    let changes = transactions::monthly_net_change(ctx)?;
    let mut running: i64 = changes.iter().filter(|(m, _)| m.as_str() < from).map(|(_, c)| c).sum();
    let by_month: HashMap<&str, i64> = changes.iter().map(|(m, c)| (m.as_str(), *c)).collect();
    let mut out = Vec::new();
    let mut m = from.to_string();
    while m.as_str() <= to {
        running += by_month.get(m.as_str()).copied().unwrap_or(0);
        out.push(NetWorthPoint {
            net_worth_cents: running - debts::outstanding_at(ctx, &month_end(&m))?,
            month: m.clone(),
        });
        m = add_months_to_month(&m, 1);
    }
    Ok(out)
}

pub fn upcoming(ctx: &Ctx) -> Result<Vec<UpcomingPayment>> {
    let today = ctx.today();
    let limit = add_days(&today, UPCOMING_DAYS);
    let mut items = Vec::new();
    for r in recurring::list(ctx, None)? {
        if !r.active || r.finished || r.kind != "expense" || r.next_due_date > limit {
            continue;
        }
        items.push(UpcomingPayment {
            source: if r.is_bill { "bill" } else { "recurring" },
            source_id: r.id,
            overdue: r.next_due_date < today,
            name: r.name,
            due_date: r.next_due_date,
            amount_cents: r.amount_cents,
        });
    }
    for d in debts::list(ctx, false)? {
        let Some(due) = d.next_due_date.filter(|due| *due <= limit) else { continue };
        items.push(UpcomingPayment {
            source: "debt",
            source_id: d.id,
            name: d.name,
            due_date: due,
            amount_cents: d.monthly_payment_cents,
            overdue: d.overdue,
        });
    }
    items.sort_by(|a, b| a.due_date.cmp(&b.due_date));
    Ok(items)
}

pub fn summary(ctx: &Ctx, month: &str) -> Result<DashboardDto> {
    let w = wealth::snapshot(ctx)?;
    let flows = transactions::monthly_flows(
        ctx,
        &month_start(&add_months_to_month(month, -(COMPARISON_MONTHS - 1))),
        &month_end(month),
    )?;
    let flow_of = |m: &str| {
        flows.iter().find(|f| f.month == m).cloned().unwrap_or(MonthFlow {
            month: m.to_string(),
            income_cents: 0,
            expense_cents: 0,
        })
    };
    let current = flow_of(month);
    let previous_saving: i64 =
        (1..=3).map(|n| flow_of(&add_months_to_month(month, -n))).map(|f| f.income_cents - f.expense_cents).sum();

    let all_categories = categories::list(ctx, true)?;
    let by_id: HashMap<i64, &categories::CategoryDto> = all_categories.iter().map(|c| (c.id, c)).collect();
    let grouped = expenses_by_top_level(ctx, &month_start(month), &month_end(month))?;
    let mut expenses_by_category: Vec<CategorySpending> = grouped
        .entries
        .into_iter()
        .map(|(category_id, amount_cents)| {
            let c = category_id.and_then(|id| by_id.get(&id));
            CategorySpending {
                category_id,
                name: c.map_or(msg::UNCATEGORIZED.to_string(), |c| c.name.clone()),
                color: c.map_or("slate".to_string(), |c| c.color.clone()),
                amount_cents,
            }
        })
        .collect();
    expenses_by_category.sort_by_key(|e| std::cmp::Reverse(e.amount_cents));

    let emergency = pots::emergency(ctx)?;
    let budget = budgets::overview(ctx, month)?;
    let account_list = accounts::list(ctx, false)?;
    let has_data = !account_list.is_empty() || transactions::count(ctx)? > 0;
    let saving = current.income_cents - current.expense_cents;

    Ok(DashboardDto {
        month: month.to_string(),
        net_worth_cents: w.net_worth_cents,
        available_cents: w.available_cents,
        liquid_cents: w.liquid_cents,
        reserved_cents: w.reserved_cents,
        debt_cents: w.debt_cents,
        over_reserved: w.reserved_cents > 0 && w.available_cents < 0,
        accounts: account_list
            .into_iter()
            .map(|a| AccountSummary {
                id: a.id,
                name: a.name,
                kind: a.kind,
                color: a.color,
                balance_cents: a.balance_cents,
            })
            .collect(),
        month_income_cents: current.income_cents,
        month_expense_cents: current.expense_cents,
        saving_capacity_cents: saving,
        avg_saving_capacity_cents: js_round(previous_saving as f64 / 3.0),
        savings_rate: if current.income_cents > 0 { ratio(saving, current.income_cents) } else { 0.0 },
        emergency: EmergencySummary {
            balance_cents: emergency.balance_cents,
            target_cents: emergency.target_cents,
            months_covered: emergency.months_covered,
            progress: emergency.progress,
        },
        upcoming: upcoming(ctx)?,
        net_worth_history: net_worth_history(ctx, &add_months_to_month(month, -(HISTORY_MONTHS - 1)), month)?,
        expenses_by_category,
        month_comparison: (0..COMPARISON_MONTHS)
            .map(|i| flow_of(&add_months_to_month(month, i - (COMPARISON_MONTHS - 1))))
            .collect(),
        budget_alerts: budget
            .items
            .into_iter()
            .filter(|i| matches!(i.status, BudgetStatus::Warning | BudgetStatus::Exceeded))
            .map(|i| BudgetAlertSummary {
                category_id: i.category_id,
                name: i.name,
                percent: i.percent,
                status: i.status,
            })
            .collect(),
        has_data,
    })
}
