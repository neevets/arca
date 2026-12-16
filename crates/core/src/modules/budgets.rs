//! Monthly budgets per top-level expense category. A budget set for a month repeats in
//! later months until it is changed.

use std::collections::HashMap;

use rusqlite::params;
use serde::{Deserialize, Serialize};

use crate::dates::{month_end, month_start};
use crate::db::Ctx;
use crate::error::{AppError, Result};
use crate::input;
use crate::messages as msg;
use crate::modules::{categories, transactions};
use crate::money::percent_of;

pub const WARNING_PERCENT: i64 = 80;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BudgetStatus {
    None,
    Ok,
    Warning,
    Exceeded,
}

impl BudgetStatus {
    fn severity(self) -> u8 {
        match self {
            Self::None => 0,
            Self::Ok => 1,
            Self::Warning => 2,
            Self::Exceeded => 3,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BudgetEvaluation {
    pub status: BudgetStatus,
    pub percent: i64,
    pub remaining_cents: i64,
}

/// Compares actual spending with the budget. It is exceeded only when spending goes above it.
pub fn evaluate(budget_cents: Option<i64>, spent_cents: i64) -> BudgetEvaluation {
    let Some(budget) = budget_cents else {
        return BudgetEvaluation { status: BudgetStatus::None, percent: 0, remaining_cents: 0 };
    };
    let remaining_cents = budget - spent_cents;
    if budget == 0 {
        let spent = spent_cents > 0;
        return BudgetEvaluation {
            status: if spent { BudgetStatus::Exceeded } else { BudgetStatus::Ok },
            percent: if spent { 100 } else { 0 },
            remaining_cents,
        };
    }
    let percent = percent_of(spent_cents, budget);
    let status = if spent_cents > budget {
        BudgetStatus::Exceeded
    } else if percent >= WARNING_PERCENT {
        BudgetStatus::Warning
    } else {
        BudgetStatus::Ok
    };
    BudgetEvaluation { status, percent, remaining_cents }
}

/// True when the status got worse and reached warning or exceeded.
pub fn escalated(before: BudgetStatus, after: BudgetStatus) -> bool {
    after.severity() > before.severity() && after.severity() >= BudgetStatus::Warning.severity()
}

#[derive(Debug, Clone)]
pub struct BudgetRow {
    pub category_id: i64,
    pub month: String,
    pub amount_cents: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EffectiveBudget {
    pub amount_cents: i64,
    pub inherited: bool,
}

/// Budget in force for each category in `month`: the row of that month or, failing that,
/// the latest earlier one. A null amount means "no budget".
pub fn effective_budgets(rows: &[BudgetRow], month: &str) -> HashMap<i64, EffectiveBudget> {
    let mut latest: HashMap<i64, &BudgetRow> = HashMap::new();
    for row in rows.iter().filter(|r| r.month.as_str() <= month) {
        match latest.get(&row.category_id) {
            Some(prev) if prev.month >= row.month => {}
            _ => {
                latest.insert(row.category_id, row);
            }
        }
    }
    latest
        .into_iter()
        .filter_map(|(id, row)| {
            row.amount_cents.map(|amount_cents| (id, EffectiveBudget { amount_cents, inherited: row.month != month }))
        })
        .collect()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetItemDto {
    pub category_id: i64,
    pub name: String,
    pub color: String,
    pub icon: String,
    pub is_essential: bool,
    pub budget_cents: Option<i64>,
    /// True when the budget comes from an earlier month.
    pub inherited: bool,
    pub spent_cents: i64,
    pub remaining_cents: i64,
    pub percent: i64,
    pub status: BudgetStatus,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetOverviewDto {
    pub month: String,
    pub items: Vec<BudgetItemDto>,
    pub total_budget_cents: i64,
    pub total_spent_cents: i64,
    pub essential_budget_cents: i64,
    pub essential_spent_cents: i64,
    pub non_essential_budget_cents: i64,
    pub non_essential_spent_cents: i64,
    /// Spending in categories with no budget.
    pub unbudgeted_spent_cents: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetBudgetInput {
    pub category_id: i64,
    pub month: String,
    /// None removes the budget from that month on.
    pub amount_cents: Option<i64>,
}

impl SetBudgetInput {
    pub fn validated(self) -> Result<Self> {
        Ok(Self {
            category_id: input::id("categoryId", self.category_id)?,
            month: input::month("month", &self.month)?,
            amount_cents: self.amount_cents.map(|v| input::non_negative_cents("amountCents", v)).transpose()?,
        })
    }
}

pub fn all_rows(ctx: &Ctx) -> Result<Vec<BudgetRow>> {
    let mut stmt = ctx.conn.prepare("SELECT category_id, month, amount_cents FROM budgets")?;
    let rows = stmt
        .query_map([], |r| Ok(BudgetRow { category_id: r.get(0)?, month: r.get(1)?, amount_cents: r.get(2)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// Spending of the month grouped by top-level category (subcategories add to their parent),
/// plus the uncategorized total.
fn spent_by_top_level(ctx: &Ctx, all: &[categories::CategoryDto], month: &str) -> Result<(HashMap<i64, i64>, i64)> {
    let parent_of: HashMap<i64, i64> = all.iter().map(|c| (c.id, c.parent_id.unwrap_or(c.id))).collect();
    let mut by_category: HashMap<i64, i64> = HashMap::new();
    let mut uncategorized = 0;
    for row in transactions::expenses_by_category(ctx, &month_start(month), &month_end(month))? {
        match row.category_id.and_then(|id| parent_of.get(&id)) {
            Some(&top) => *by_category.entry(top).or_insert(0) += row.cents,
            None => uncategorized += row.cents,
        }
    }
    Ok((by_category, uncategorized))
}

pub fn overview(ctx: &Ctx, month: &str) -> Result<BudgetOverviewDto> {
    let effective = effective_budgets(&all_rows(ctx)?, month);
    let all = categories::list(ctx, true)?;
    let (by_category, uncategorized) = spent_by_top_level(ctx, &all, month)?;
    let items: Vec<BudgetItemDto> = all
        .iter()
        .filter(|c| c.kind == "expense" && c.parent_id.is_none())
        .filter(|c| !c.archived || effective.contains_key(&c.id) || by_category.contains_key(&c.id))
        .map(|c| {
            let budget = effective.get(&c.id);
            let spent_cents = by_category.get(&c.id).copied().unwrap_or(0);
            let ev = evaluate(budget.map(|b| b.amount_cents), spent_cents);
            BudgetItemDto {
                category_id: c.id,
                name: c.name.clone(),
                color: c.color.clone(),
                icon: c.icon.clone(),
                is_essential: c.is_essential,
                budget_cents: budget.map(|b| b.amount_cents),
                inherited: budget.is_some_and(|b| b.inherited),
                spent_cents,
                remaining_cents: ev.remaining_cents,
                percent: ev.percent,
                status: ev.status,
            }
        })
        .collect();

    let budgeted = || items.iter().filter(|i| i.budget_cents.is_some());
    let sum_budget = |f: &dyn Fn(&BudgetItemDto) -> bool| -> i64 {
        budgeted().filter(|i| f(i)).map(|i| i.budget_cents.unwrap_or(0)).sum()
    };
    let sum_spent =
        |f: &dyn Fn(&BudgetItemDto) -> bool| -> i64 { budgeted().filter(|i| f(i)).map(|i| i.spent_cents).sum() };
    let unbudgeted: i64 = items.iter().filter(|i| i.budget_cents.is_none()).map(|i| i.spent_cents).sum();

    Ok(BudgetOverviewDto {
        month: month.to_string(),
        total_budget_cents: sum_budget(&|_| true),
        total_spent_cents: sum_spent(&|_| true),
        essential_budget_cents: sum_budget(&|i| i.is_essential),
        essential_spent_cents: sum_spent(&|i| i.is_essential),
        non_essential_budget_cents: sum_budget(&|i| !i.is_essential),
        non_essential_spent_cents: sum_spent(&|i| !i.is_essential),
        unbudgeted_spent_cents: unbudgeted + uncategorized,
        items,
    })
}

pub struct CategoryStatus {
    pub name: String,
    pub status: BudgetStatus,
    pub percent: i64,
}

pub fn status_for(ctx: &Ctx, category_id: i64, month: &str) -> Result<Option<CategoryStatus>> {
    let top = categories::top_level_of(ctx, category_id)?;
    Ok(overview(ctx, month)?.items.into_iter().find(|i| i.category_id == top).map(|i| CategoryStatus {
        name: i.name,
        status: i.status,
        percent: i.percent,
    }))
}

pub fn set(ctx: &Ctx, input: &SetBudgetInput) -> Result<()> {
    let category = categories::get(ctx, input.category_id)?;
    if category.kind != "expense" || category.parent_id.is_some() {
        return Err(AppError::rule(msg::BUDGET_TOP_LEVEL_ONLY));
    }
    ctx.conn.execute(
        "INSERT INTO budgets (category_id, month, amount_cents) VALUES (?1, ?2, ?3)
         ON CONFLICT (category_id, month) DO UPDATE SET amount_cents = excluded.amount_cents",
        params![input.category_id, input.month, input.amount_cents],
    )?;
    Ok(())
}

/// Sum of the essential budgets in force in the month.
pub fn essential_budget_total(ctx: &Ctx, month: &str) -> Result<i64> {
    Ok(overview(ctx, month)?.essential_budget_cents)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluates_thresholds() {
        assert_eq!(evaluate(None, 500).status, BudgetStatus::None);
        assert_eq!(evaluate(Some(1000), 790).status, BudgetStatus::Ok);
        assert_eq!(evaluate(Some(1000), 800).status, BudgetStatus::Warning);
        assert_eq!(evaluate(Some(1000), 1000).status, BudgetStatus::Warning);
        let over = evaluate(Some(1000), 1001);
        assert_eq!((over.status, over.remaining_cents), (BudgetStatus::Exceeded, -1));
        assert_eq!(evaluate(Some(0), 0).status, BudgetStatus::Ok);
        assert_eq!(evaluate(Some(0), 1).percent, 100);
    }

    #[test]
    fn escalation_only_upwards_to_warning() {
        assert!(escalated(BudgetStatus::Ok, BudgetStatus::Warning));
        assert!(escalated(BudgetStatus::Warning, BudgetStatus::Exceeded));
        assert!(!escalated(BudgetStatus::Warning, BudgetStatus::Warning));
        assert!(!escalated(BudgetStatus::None, BudgetStatus::Ok));
    }

    #[test]
    fn inherits_latest_earlier_month() {
        let rows = vec![
            BudgetRow { category_id: 1, month: "2024-01".into(), amount_cents: Some(100) },
            BudgetRow { category_id: 1, month: "2024-03".into(), amount_cents: Some(300) },
            BudgetRow { category_id: 1, month: "2024-05".into(), amount_cents: None },
            BudgetRow { category_id: 2, month: "2024-04".into(), amount_cents: Some(50) },
        ];
        let m = effective_budgets(&rows, "2024-04");
        assert_eq!(m[&1], EffectiveBudget { amount_cents: 300, inherited: true });
        assert_eq!(m[&2], EffectiveBudget { amount_cents: 50, inherited: false });
        assert!(!effective_budgets(&rows, "2024-06").contains_key(&1));
        assert!(effective_budgets(&rows, "2023-12").is_empty());
    }
}
