//! Pots: the emergency fund and savings goals. Money in a pot never leaves its account; it
//! is only reserved, so it is never counted twice.

use std::collections::HashSet;

use rusqlite::{params, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::dates::{
    add_days, add_months_anchored, add_months_to_month, diff_months, month_end, month_of, month_start, now_timestamp,
};
use crate::db::Ctx;
use crate::error::{AppError, Result};
use crate::input;
use crate::messages as msg;
use crate::modules::{budgets, categories, settings, transactions, wealth};
use crate::money::js_round;

fn round3(x: f64) -> f64 {
    js_round(x * 1000.0) as f64 / 1000.0
}

// Domain ------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EssentialSource {
    Manual,
    History,
    Budgets,
    None,
}

/// Monthly essential spending: the manual value if any; otherwise the average of recent
/// complete months that have data; with no history, the sum of essential budgets.
pub fn essential_monthly(
    manual_cents: Option<i64>,
    history_totals: &[i64],
    essential_budgets_cents: i64,
) -> (i64, EssentialSource) {
    if let Some(v) = manual_cents {
        return (v, EssentialSource::Manual);
    }
    let with_data: Vec<i64> = history_totals.iter().copied().filter(|&v| v > 0).collect();
    if !with_data.is_empty() {
        let sum: i64 = with_data.iter().sum();
        return (js_round(sum as f64 / with_data.len() as f64), EssentialSource::History);
    }
    if essential_budgets_cents > 0 {
        return (essential_budgets_cents, EssentialSource::Budgets);
    }
    (0, EssentialSource::None)
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct EmergencyProgress {
    pub target_cents: i64,
    pub progress: f64,
    pub months_covered: f64,
    pub remaining_cents: i64,
}

pub fn emergency_progress(balance_cents: i64, essential_monthly_cents: i64, target_months: i64) -> EmergencyProgress {
    let target_cents = essential_monthly_cents * target_months;
    let progress = if target_cents > 0 { (balance_cents as f64 / target_cents as f64).clamp(0.0, 1.0) } else { 0.0 };
    let months_covered = if essential_monthly_cents > 0 {
        (balance_cents.max(0) * 10 / essential_monthly_cents) as f64 / 10.0
    } else {
        0.0
    };
    EmergencyProgress {
        target_cents,
        progress: round3(progress),
        months_covered,
        remaining_cents: (target_cents - balance_cents).max(0),
    }
}

pub struct GoalProjectionInput<'a> {
    pub target_cents: i64,
    pub balance_cents: i64,
    pub planned_monthly_cents: Option<i64>,
    /// Average monthly net contribution lately (used when there is no plan).
    pub recent_monthly_cents: i64,
    pub target_date: Option<&'a str>,
    pub today: &'a str,
}

#[derive(Debug, Clone, PartialEq)]
pub struct GoalProjection {
    pub progress: f64,
    pub remaining_cents: i64,
    pub completed: bool,
    pub estimated_date: Option<String>,
    pub required_monthly_cents: Option<i64>,
    pub on_track: Option<bool>,
}

fn ceil_div(a: i64, b: i64) -> i64 {
    (a + b - 1) / b
}

pub fn project_goal(i: &GoalProjectionInput<'_>) -> GoalProjection {
    let remaining_cents = (i.target_cents - i.balance_cents).max(0);
    let progress = round3((i.balance_cents as f64 / i.target_cents as f64).clamp(0.0, 1.0));
    if remaining_cents == 0 {
        return GoalProjection {
            progress: 1.0,
            remaining_cents: 0,
            completed: true,
            estimated_date: None,
            required_monthly_cents: None,
            on_track: Some(true),
        };
    }
    let pace = i.planned_monthly_cents.unwrap_or(i.recent_monthly_cents.max(0));
    let estimated_date = (pace > 0).then(|| add_months_anchored(i.today, ceil_div(remaining_cents, pace) as i32, None));
    let required_monthly_cents = i.target_date.map(|target| {
        if target < i.today {
            remaining_cents
        } else {
            let months_left = diff_months(&month_of(i.today), &month_of(target)).max(1) as i64;
            ceil_div(remaining_cents, months_left)
        }
    });
    let on_track = i.target_date.map(|target| estimated_date.as_deref().is_some_and(|e| e <= target));
    GoalProjection { progress, remaining_cents, completed: false, estimated_date, required_monthly_cents, on_track }
}

// DTOs and inputs ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PotMovementDto {
    pub id: i64,
    pub pot_id: i64,
    pub amount_cents: i64,
    pub date: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmergencyFundDto {
    pub pot_id: Option<i64>,
    pub account_id: Option<i64>,
    pub balance_cents: i64,
    pub target_months: i64,
    pub essential_monthly_cents: i64,
    pub essential_source: EssentialSource,
    pub target_cents: i64,
    /// 0..1
    pub progress: f64,
    /// Months of essential spending the fund covers (one decimal).
    pub months_covered: f64,
    pub remaining_cents: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalDto {
    pub id: i64,
    pub name: String,
    pub target_cents: i64,
    pub target_date: Option<String>,
    pub planned_monthly_cents: Option<i64>,
    pub account_id: Option<i64>,
    pub color: String,
    pub icon: String,
    pub balance_cents: i64,
    pub progress: f64,
    pub remaining_cents: i64,
    pub estimated_date: Option<String>,
    pub required_monthly_cents: Option<i64>,
    pub on_track: Option<bool>,
    pub completed: bool,
    pub archived: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalInput {
    pub name: String,
    pub target_cents: i64,
    pub target_date: Option<String>,
    pub planned_monthly_cents: Option<i64>,
    pub account_id: Option<i64>,
    pub color: String,
    pub icon: String,
}

impl GoalInput {
    pub fn validated(self) -> Result<Self> {
        Ok(Self {
            name: input::name("name", &self.name)?,
            target_cents: input::positive_cents("targetCents", self.target_cents)?,
            target_date: input::opt_date("targetDate", self.target_date.as_deref())?,
            planned_monthly_cents: self
                .planned_monthly_cents
                .map(|v| input::positive_cents("plannedMonthlyCents", v))
                .transpose()?,
            account_id: self.account_id.map(|v| input::id("accountId", v)).transpose()?,
            color: input::color(&self.color)?,
            icon: input::icon(&self.icon)?,
        })
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PotMovementInput {
    pub pot_id: i64,
    /// Positive: contribution; negative: withdrawal.
    pub amount_cents: i64,
    pub date: String,
    pub note: Option<String>,
}

impl PotMovementInput {
    pub fn validated(self) -> Result<Self> {
        let amount_cents = input::cents("amountCents", self.amount_cents)?;
        if amount_cents == 0 {
            return Err(AppError::field("amountCents", msg::AMOUNT_NOT_ZERO));
        }
        Ok(Self {
            pot_id: input::id("potId", self.pot_id)?,
            amount_cents,
            date: input::date("date", &self.date)?,
            note: input::opt_text("note", self.note.as_deref(), 200)?,
        })
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigureEmergencyInput {
    pub target_months: i64,
    pub essential_monthly_override_cents: Option<i64>,
    pub account_id: Option<i64>,
}

impl ConfigureEmergencyInput {
    pub fn validated(self) -> Result<Self> {
        Ok(Self {
            target_months: input::int_range("targetMonths", self.target_months, 1, 24)?,
            essential_monthly_override_cents: self
                .essential_monthly_override_cents
                .map(|v| input::non_negative_cents("essentialMonthlyOverrideCents", v))
                .transpose()?,
            account_id: self.account_id.map(|v| input::id("accountId", v)).transpose()?,
        })
    }
}

// Repository --------------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct PotRow {
    pub id: i64,
    pub kind: String,
    pub name: String,
    pub target_cents: Option<i64>,
    pub target_date: Option<String>,
    pub planned_monthly_cents: Option<i64>,
    pub account_id: Option<i64>,
    pub color: String,
    pub icon: String,
    pub archived_at: Option<String>,
}

const POT_COLUMNS: &str =
    "id, kind, name, target_cents, target_date, planned_monthly_cents, account_id, color, icon, archived_at";

fn map_pot(r: &Row<'_>) -> rusqlite::Result<PotRow> {
    Ok(PotRow {
        id: r.get(0)?,
        kind: r.get(1)?,
        name: r.get(2)?,
        target_cents: r.get(3)?,
        target_date: r.get(4)?,
        planned_monthly_cents: r.get(5)?,
        account_id: r.get(6)?,
        color: r.get(7)?,
        icon: r.get(8)?,
        archived_at: r.get(9)?,
    })
}

fn find_pot(ctx: &Ctx, id: i64) -> Result<Option<PotRow>> {
    let sql = format!("SELECT {POT_COLUMNS} FROM pots WHERE id = ?1");
    Ok(ctx.conn.query_row(&sql, [id], map_pot).optional()?)
}

fn balance(ctx: &Ctx, pot_id: i64) -> Result<i64> {
    Ok(ctx.conn.query_row(
        "SELECT coalesce(sum(amount_cents), 0) FROM pot_movements WHERE pot_id = ?1",
        [pot_id],
        |r| r.get(0),
    )?)
}

pub fn total_reserved(ctx: &Ctx) -> Result<i64> {
    Ok(ctx.conn.query_row("SELECT coalesce(sum(amount_cents), 0) FROM pot_movements", [], |r| r.get(0))?)
}

/// Net contribution since `from_date` (to estimate the saving pace).
fn net_since(ctx: &Ctx, pot_id: i64, from_date: &str) -> Result<i64> {
    Ok(ctx.conn.query_row(
        "SELECT coalesce(sum(amount_cents), 0) FROM pot_movements WHERE pot_id = ?1 AND date >= ?2",
        params![pot_id, from_date],
        |r| r.get(0),
    )?)
}

fn insert_movement(ctx: &Ctx, pot_id: i64, amount_cents: i64, date: &str, note: Option<&str>) -> Result<i64> {
    ctx.conn.execute(
        "INSERT INTO pot_movements (pot_id, amount_cents, date, note) VALUES (?1, ?2, ?3, ?4)",
        params![pot_id, amount_cents, date, note],
    )?;
    Ok(ctx.last_id())
}

fn map_movement(r: &Row<'_>) -> rusqlite::Result<PotMovementDto> {
    Ok(PotMovementDto { id: r.get(0)?, pot_id: r.get(1)?, amount_cents: r.get(2)?, date: r.get(3)?, note: r.get(4)? })
}

fn find_movement(ctx: &Ctx, id: i64) -> Result<Option<PotMovementDto>> {
    Ok(ctx
        .conn
        .query_row("SELECT id, pot_id, amount_cents, date, note FROM pot_movements WHERE id = ?1", [id], map_movement)
        .optional()?)
}

// Service -----------------------------------------------------------------------------------

pub fn ensure_emergency_pot(ctx: &Ctx) -> Result<PotRow> {
    let sql = format!("SELECT {POT_COLUMNS} FROM pots WHERE kind = 'emergency'");
    if let Some(pot) = ctx.conn.query_row(&sql, [], map_pot).optional()? {
        return Ok(pot);
    }
    ctx.conn.execute(
        "INSERT INTO pots (kind, name, color, icon) VALUES ('emergency', ?1, 'emerald', 'shield')",
        [msg::EMERGENCY_FUND_NAME],
    )?;
    find_pot(ctx, ctx.last_id())?.ok_or_else(|| AppError::internal(msg::UNEXPECTED))
}

/// Spending in essential categories for each of the last 3 complete months.
fn essential_history(ctx: &Ctx) -> Result<Vec<i64>> {
    let essential: HashSet<i64> = categories::list(ctx, true)?
        .into_iter()
        .filter(|c| c.kind == "expense" && c.is_essential)
        .map(|c| c.id)
        .collect();
    let current = month_of(&ctx.today());
    (1..=3)
        .map(|n| {
            let m = add_months_to_month(&current, -n);
            Ok(transactions::expenses_by_category(ctx, &month_start(&m), &month_end(&m))?
                .into_iter()
                .filter(|r| r.category_id.is_some_and(|id| essential.contains(&id)))
                .map(|r| r.cents)
                .sum())
        })
        .collect()
}

pub fn essential_monthly_now(ctx: &Ctx) -> Result<(i64, EssentialSource)> {
    Ok(essential_monthly(
        settings::essential_override(ctx)?,
        &essential_history(ctx)?,
        budgets::essential_budget_total(ctx, &month_of(&ctx.today()))?,
    ))
}

pub fn emergency(ctx: &Ctx) -> Result<EmergencyFundDto> {
    let pot = ensure_emergency_pot(ctx)?;
    let balance_cents = balance(ctx, pot.id)?;
    let target_months = settings::emergency_target_months(ctx)?;
    let (essential_cents, source) = essential_monthly_now(ctx)?;
    let p = emergency_progress(balance_cents, essential_cents, target_months);
    Ok(EmergencyFundDto {
        pot_id: Some(pot.id),
        account_id: pot.account_id,
        balance_cents,
        target_months,
        essential_monthly_cents: essential_cents,
        essential_source: source,
        target_cents: p.target_cents,
        progress: p.progress,
        months_covered: p.months_covered,
        remaining_cents: p.remaining_cents,
    })
}

pub fn configure_emergency(ctx: &Ctx, input: &ConfigureEmergencyInput) -> Result<EmergencyFundDto> {
    ctx.tx(|| {
        settings::set_emergency_target_months(ctx, input.target_months)?;
        settings::set_essential_override(ctx, input.essential_monthly_override_cents)?;
        let pot = ensure_emergency_pot(ctx)?;
        ctx.conn.execute("UPDATE pots SET account_id = ?1 WHERE id = ?2", params![input.account_id, pot.id])?;
        Ok(())
    })?;
    emergency(ctx)
}

fn to_goal(ctx: &Ctx, pot: PotRow) -> Result<GoalDto> {
    let balance_cents = balance(ctx, pot.id)?;
    let today = ctx.today();
    let recent = net_since(ctx, pot.id, &add_days(&today, -90))?;
    let p = project_goal(&GoalProjectionInput {
        target_cents: pot.target_cents.unwrap_or(1),
        balance_cents,
        planned_monthly_cents: pot.planned_monthly_cents,
        recent_monthly_cents: js_round(recent as f64 / 3.0),
        target_date: pot.target_date.as_deref(),
        today: &today,
    });
    Ok(GoalDto {
        id: pot.id,
        name: pot.name,
        target_cents: pot.target_cents.unwrap_or(0),
        target_date: pot.target_date,
        planned_monthly_cents: pot.planned_monthly_cents,
        account_id: pot.account_id,
        color: pot.color,
        icon: pot.icon,
        balance_cents,
        progress: p.progress,
        remaining_cents: p.remaining_cents,
        estimated_date: p.estimated_date,
        required_monthly_cents: p.required_monthly_cents,
        on_track: p.on_track,
        completed: p.completed,
        archived: pot.archived_at.is_some(),
    })
}

pub fn goals(ctx: &Ctx, include_archived: bool) -> Result<Vec<GoalDto>> {
    let filter = if include_archived { "" } else { "AND archived_at IS NULL" };
    let sql = format!("SELECT {POT_COLUMNS} FROM pots WHERE kind = 'goal' {filter} ORDER BY id");
    let mut stmt = ctx.conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_pot)?.collect::<rusqlite::Result<Vec<_>>>()?;
    rows.into_iter().map(|p| to_goal(ctx, p)).collect()
}

fn require_pot(ctx: &Ctx, id: i64) -> Result<PotRow> {
    find_pot(ctx, id)?.ok_or_else(|| AppError::not_found("el apartado"))
}

fn require_goal(ctx: &Ctx, id: i64) -> Result<PotRow> {
    let pot = require_pot(ctx, id)?;
    if pot.kind != "goal" {
        return Err(AppError::not_found("el objetivo"));
    }
    Ok(pot)
}

pub fn create_goal(ctx: &Ctx, input: &GoalInput) -> Result<GoalDto> {
    ctx.conn.execute(
        "INSERT INTO pots (kind, name, target_cents, target_date, planned_monthly_cents, account_id, color, icon)
         VALUES ('goal', ?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            input.name,
            input.target_cents,
            input.target_date,
            input.planned_monthly_cents,
            input.account_id,
            input.color,
            input.icon
        ],
    )?;
    to_goal(ctx, require_goal(ctx, ctx.last_id())?)
}

pub fn update_goal(ctx: &Ctx, id: i64, input: &GoalInput) -> Result<GoalDto> {
    require_goal(ctx, id)?;
    ctx.conn.execute(
        "UPDATE pots SET name = ?1, target_cents = ?2, target_date = ?3, planned_monthly_cents = ?4, account_id = ?5,
            color = ?6, icon = ?7 WHERE id = ?8",
        params![
            input.name,
            input.target_cents,
            input.target_date,
            input.planned_monthly_cents,
            input.account_id,
            input.color,
            input.icon,
            id
        ],
    )?;
    to_goal(ctx, require_goal(ctx, id)?)
}

/// Archiving a goal releases its money: it becomes available again.
pub fn set_goal_archived(ctx: &Ctx, id: i64, archived: bool) -> Result<()> {
    ctx.tx(|| {
        let pot = require_goal(ctx, id)?;
        let bal = balance(ctx, id)?;
        if archived && bal != 0 {
            insert_movement(ctx, id, -bal, &ctx.today(), Some(msg::GOAL_RELEASED_ON_ARCHIVE))?;
        }
        let archived_at = archived.then(now_timestamp);
        ctx.conn.execute("UPDATE pots SET archived_at = ?1 WHERE id = ?2", params![archived_at, pot.id])?;
        Ok(())
    })
}

pub fn delete_goal(ctx: &Ctx, id: i64) -> Result<()> {
    require_goal(ctx, id)?;
    ctx.conn.execute("DELETE FROM pots WHERE id = ?1", [id])?;
    Ok(())
}

pub fn movements(ctx: &Ctx, pot_id: i64) -> Result<Vec<PotMovementDto>> {
    require_pot(ctx, pot_id)?;
    let mut stmt = ctx.conn.prepare(
        "SELECT id, pot_id, amount_cents, date, note FROM pot_movements WHERE pot_id = ?1 ORDER BY date DESC, id DESC",
    )?;
    let rows = stmt.query_map([pot_id], map_movement)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// Contribution (positive) or withdrawal (negative). Money does not move between accounts,
/// it is only reserved: you cannot reserve more than is available nor withdraw more than
/// the pot holds.
pub fn add_movement(ctx: &Ctx, input: &PotMovementInput) -> Result<PotMovementDto> {
    ctx.tx(|| {
        let pot = require_pot(ctx, input.pot_id)?;
        if pot.archived_at.is_some() {
            return Err(AppError::rule(msg::GOAL_ARCHIVED));
        }
        if input.amount_cents > 0 {
            let available = wealth::snapshot(ctx)?.available_cents;
            if input.amount_cents > available {
                return Err(AppError::rule(if available > 0 {
                    msg::only_available_to_reserve(available)
                } else {
                    msg::NOTHING_AVAILABLE_TO_RESERVE.to_string()
                }));
            }
        } else {
            let bal = balance(ctx, pot.id)?;
            if -input.amount_cents > bal {
                return Err(AppError::rule(msg::only_reserved_here(bal)));
            }
        }
        let id = insert_movement(ctx, pot.id, input.amount_cents, &input.date, input.note.as_deref())?;
        find_movement(ctx, id)?.ok_or_else(|| AppError::not_found("la aportación"))
    })
}

pub fn delete_movement(ctx: &Ctx, id: i64) -> Result<()> {
    ctx.tx(|| {
        let m = find_movement(ctx, id)?.ok_or_else(|| AppError::not_found("el movimiento del apartado"))?;
        if m.amount_cents < 0 {
            // Undoing a withdrawal reserves that money again: it must be available.
            if -m.amount_cents > wealth::snapshot(ctx)?.available_cents {
                return Err(AppError::rule(msg::CANNOT_UNDO_WITHDRAWAL));
            }
        } else if balance(ctx, m.pot_id)? - m.amount_cents < 0 {
            return Err(AppError::rule(msg::POT_WOULD_GO_NEGATIVE));
        }
        ctx.conn.execute("DELETE FROM pot_movements WHERE id = ?1", [id])?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn essential_monthly_priority() {
        assert_eq!(essential_monthly(Some(5), &[100], 50), (5, EssentialSource::Manual));
        assert_eq!(essential_monthly(None, &[0, 100, 201], 50), (151, EssentialSource::History));
        assert_eq!(essential_monthly(None, &[0, 0, 0], 50), (50, EssentialSource::Budgets));
        assert_eq!(essential_monthly(None, &[], 0), (0, EssentialSource::None));
    }

    #[test]
    fn emergency_progress_values() {
        let p = emergency_progress(150_000, 100_000, 6);
        assert_eq!(p.target_cents, 600_000);
        assert_eq!(p.progress, 0.25);
        assert_eq!(p.months_covered, 1.5);
        assert_eq!(p.remaining_cents, 450_000);
        assert_eq!(emergency_progress(-10, 100, 6).months_covered, 0.0);
        assert_eq!(emergency_progress(10, 0, 6).progress, 0.0);
    }

    #[test]
    fn goal_projection() {
        let base = GoalProjectionInput {
            target_cents: 120_000,
            balance_cents: 20_000,
            planned_monthly_cents: Some(30_000),
            recent_monthly_cents: 0,
            target_date: Some("2024-06-30"),
            today: "2024-01-31",
        };
        let p = project_goal(&base);
        assert_eq!(p.remaining_cents, 100_000);
        assert_eq!(p.estimated_date.as_deref(), Some("2024-05-31"));
        assert_eq!(p.required_monthly_cents, Some(20_000));
        assert_eq!(p.on_track, Some(true));

        let none = project_goal(&GoalProjectionInput { planned_monthly_cents: None, ..base });
        assert_eq!(none.estimated_date, None);
        assert_eq!(none.on_track, Some(false));

        let late = project_goal(&GoalProjectionInput { target_date: Some("2023-12-01"), ..base });
        assert_eq!(late.required_monthly_cents, Some(100_000));

        let done = project_goal(&GoalProjectionInput { balance_cents: 130_000, ..base });
        assert!(done.completed && done.progress == 1.0);
    }
}
