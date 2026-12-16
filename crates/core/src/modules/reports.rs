//! Period reports: monthly totals, comparison with the previous period of equal length and
//! spending by category.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::dates::{add_months_to_month, diff_months, month_end, month_start, months_between};
use crate::db::Ctx;
use crate::error::{AppError, Result};
use crate::input;
use crate::messages as msg;
use crate::modules::dashboard::{self, NetWorthPoint, OrderedSums};
use crate::modules::{categories, transactions};
use crate::money::{cents_to_input, js_round, ratio};

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeriodTotals {
    pub income_cents: i64,
    pub expense_cents: i64,
    pub net_cents: i64,
    pub savings_rate: f64,
}

fn totals(income: i64, expense: i64) -> PeriodTotals {
    PeriodTotals {
        income_cents: income,
        expense_cents: expense,
        net_cents: income - expense,
        savings_rate: if income > 0 { ratio(income - expense, income) } else { 0.0 },
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthTotals {
    pub month: String,
    #[serde(flatten)]
    pub totals: PeriodTotals,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviousPeriod {
    #[serde(flatten)]
    pub totals: PeriodTotals,
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryReport {
    pub category_id: Option<i64>,
    pub name: String,
    pub color: String,
    pub amount_cents: i64,
    pub share: f64,
    pub previous_cents: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportDto {
    pub from: String,
    pub to: String,
    pub months: Vec<MonthTotals>,
    pub totals: PeriodTotals,
    pub previous: PreviousPeriod,
    pub net_worth: Vec<NetWorthPoint>,
    pub categories: Vec<CategoryReport>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RangeInput {
    pub from: String,
    pub to: String,
}

impl RangeInput {
    pub fn validated(self) -> Result<Self> {
        let v = Self { from: input::month("from", &self.from)?, to: input::month("to", &self.to)? };
        if v.from > v.to {
            return Err(AppError::field("to", msg::RANGE_ORDER));
        }
        Ok(v)
    }
}

fn category_totals(ctx: &Ctx, from: &str, to: &str) -> Result<OrderedSums<Option<i64>>> {
    dashboard::expenses_by_top_level(ctx, &month_start(from), &month_end(to))
}

pub fn overview(ctx: &Ctx, from: &str, to: &str) -> Result<ReportDto> {
    let flows = transactions::monthly_flows(ctx, &month_start(from), &month_end(to))?;
    let months: Vec<MonthTotals> = months_between(from, to)
        .into_iter()
        .map(|month| {
            let f = flows.iter().find(|x| x.month == month);
            let t = totals(f.map_or(0, |f| f.income_cents), f.map_or(0, |f| f.expense_cents));
            MonthTotals { month, totals: t }
        })
        .collect();
    let income: i64 = months.iter().map(|m| m.totals.income_cents).sum();
    let expense: i64 = months.iter().map(|m| m.totals.expense_cents).sum();

    let length = diff_months(from, to) + 1;
    let prev_to = add_months_to_month(from, -1);
    let prev_from = add_months_to_month(from, -length);
    let prev_flows = transactions::monthly_flows(ctx, &month_start(&prev_from), &month_end(&prev_to))?;
    let previous =
        totals(prev_flows.iter().map(|f| f.income_cents).sum(), prev_flows.iter().map(|f| f.expense_cents).sum());

    let all = categories::list(ctx, true)?;
    let by_id: HashMap<i64, &categories::CategoryDto> = all.iter().map(|c| (c.id, c)).collect();
    let current = category_totals(ctx, from, to)?;
    let before = category_totals(ctx, &prev_from, &prev_to)?;
    let mut keys: Vec<Option<i64>> = current.entries.iter().map(|(k, _)| *k).collect();
    for (k, _) in &before.entries {
        if !keys.contains(k) {
            keys.push(*k);
        }
    }
    let mut cats: Vec<CategoryReport> = keys
        .into_iter()
        .map(|category_id| {
            let c = category_id.and_then(|id| by_id.get(&id));
            let amount_cents = current.get(&category_id).unwrap_or(0);
            CategoryReport {
                category_id,
                name: c.map_or(msg::UNCATEGORIZED.to_string(), |c| c.name.clone()),
                color: c.map_or("slate".to_string(), |c| c.color.clone()),
                amount_cents,
                share: if expense > 0 { ratio(amount_cents, expense) } else { 0.0 },
                previous_cents: before.get(&category_id).unwrap_or(0),
            }
        })
        .collect();
    cats.sort_by(|a, b| b.amount_cents.cmp(&a.amount_cents).then(b.previous_cents.cmp(&a.previous_cents)));

    Ok(ReportDto {
        from: from.to_string(),
        to: to.to_string(),
        months,
        totals: totals(income, expense),
        previous: PreviousPeriod { totals: previous, from: prev_from, to: prev_to },
        net_worth: dashboard::net_worth_history(ctx, from, to)?,
        categories: cats,
    })
}

/// Percentage in es-ES style with one decimal: `12,5 %`.
fn pct(r: f64) -> String {
    let tenths = js_round(r * 1000.0);
    let sign = if tenths < 0 { "-" } else { "" };
    let abs = tenths.unsigned_abs();
    format!("{sign}{},{} %", abs / 10, abs % 10)
}

/// The report as CSV rows (es-ES number format).
pub fn to_rows(report: &ReportDto) -> Vec<Vec<String>> {
    let mut rows: Vec<Vec<String>> = vec![msg::REPORT_MONTHS_HEADER.iter().map(|s| s.to_string()).collect()];
    for m in &report.months {
        let nw = report.net_worth.iter().find(|n| n.month == m.month).map_or(0, |n| n.net_worth_cents);
        rows.push(vec![
            msg::month_name(&m.month),
            cents_to_input(m.totals.income_cents),
            cents_to_input(m.totals.expense_cents),
            cents_to_input(m.totals.net_cents),
            pct(m.totals.savings_rate),
            cents_to_input(nw),
        ]);
    }
    rows.push(vec![
        msg::TOTAL.to_string(),
        cents_to_input(report.totals.income_cents),
        cents_to_input(report.totals.expense_cents),
        cents_to_input(report.totals.net_cents),
        pct(report.totals.savings_rate),
        String::new(),
    ]);
    rows.push(Vec::new());
    rows.push(msg::REPORT_CATEGORIES_HEADER.iter().map(|s| s.to_string()).collect());
    for c in &report.categories {
        rows.push(vec![c.name.clone(), cents_to_input(c.amount_cents), pct(c.share), cents_to_input(c.previous_cents)]);
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::pct;

    #[test]
    fn formats_percentages() {
        assert_eq!(pct(0.125), "12,5 %");
        assert_eq!(pct(1.0), "100,0 %");
        assert_eq!(pct(-0.0333), "-3,3 %");
        assert_eq!(pct(0.0), "0,0 %");
    }
}
