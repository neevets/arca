//! Debts (loans, mortgages, cards...) with payments split into interest and principal.

use rusqlite::{params, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::dates::{
    add_months_anchored, add_months_to_month, days_in_month, make_date, month_end, month_of, month_start, now_timestamp,
};
use crate::db::{seed, Ctx};
use crate::error::{AppError, Result};
use crate::input;
use crate::messages as msg;
use crate::modules::recurring::{CalendarEntry, CalendarStatus};
use crate::modules::{accounts, transactions};
use crate::money::js_round;

pub const DEBT_KINDS: &[&str] = &["loan", "mortgage", "credit_card", "personal", "other"];

// Domain ------------------------------------------------------------------------------------

/// Interest of one month with the nominal annual rate in basis points (French amortization).
pub fn monthly_interest(outstanding_cents: i64, rate_bps: i64) -> i64 {
    if outstanding_cents <= 0 || rate_bps <= 0 {
        return 0;
    }
    js_round(outstanding_cents as f64 * rate_bps as f64 / 10_000.0 / 12.0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Split {
    pub interest_cents: i64,
    pub principal_cents: i64,
}

/// Splits a payment between interest and principal.
pub fn split_payment(amount_cents: i64, outstanding_cents: i64, rate_bps: i64) -> Split {
    let interest_cents = amount_cents.min(monthly_interest(outstanding_cents, rate_bps));
    Split { interest_cents, principal_cents: amount_cents - interest_cents }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PayoffPlan {
    pub months: i64,
    pub total_interest_cents: i64,
}

/// Simulates month by month with a fixed payment (rounded to the cent each month). None
/// when the payment does not cover the interest: the debt would never be paid off.
pub fn payoff_plan(outstanding_cents: i64, rate_bps: i64, payment_cents: i64) -> Option<PayoffPlan> {
    if outstanding_cents <= 0 {
        return Some(PayoffPlan { months: 0, total_interest_cents: 0 });
    }
    if payment_cents <= 0 {
        return None;
    }
    let mut balance = outstanding_cents;
    let mut total_interest_cents = 0;
    for month in 1..=1200 {
        let interest = monthly_interest(balance, rate_bps);
        if payment_cents <= interest {
            return None;
        }
        total_interest_cents += interest;
        balance = balance + interest - payment_cents;
        if balance <= 0 {
            return Some(PayoffPlan { months: month, total_interest_cents });
        }
    }
    None
}

/// Next due date from the due day. When a payment exists in the current month (or later),
/// the next one is due the month after that payment.
pub fn next_due_date(due_day: u32, today: &str, last_payment_date: Option<&str>) -> String {
    let mut month = month_of(today);
    if let Some(last) = last_payment_date {
        if month_of(last) >= month {
            month = add_months_to_month(&month_of(last), 1);
        }
    }
    let y: i32 = month[0..4].parse().unwrap_or(1970);
    let m: u32 = month[5..7].parse().unwrap_or(1);
    make_date(y, m, due_day.min(days_in_month(y, m)))
}

pub fn payoff_date(first_due: &str, months: i64, due_day: u32) -> Option<String> {
    (months > 0).then(|| add_months_anchored(first_due, (months - 1) as i32, Some(due_day)))
}

// DTOs and inputs ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebtDto {
    pub id: i64,
    pub name: String,
    pub lender: Option<String>,
    pub kind: String,
    pub initial_balance_cents: i64,
    pub outstanding_cents: i64,
    pub interest_rate_bps: i64,
    pub monthly_payment_cents: i64,
    pub start_date: String,
    pub due_day: i64,
    pub account_id: Option<i64>,
    pub notes: Option<String>,
    pub paid_principal_cents: i64,
    pub paid_interest_cents: i64,
    pub next_due_date: Option<String>,
    pub overdue: bool,
    pub monthly_interest_cents: i64,
    pub remaining_months: Option<i64>,
    pub payoff_date: Option<String>,
    pub remaining_interest_cents: Option<i64>,
    /// The payment does not cover the interest.
    pub payment_too_low: bool,
    pub progress: f64,
    pub paid_off: bool,
    pub archived: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebtPaymentDto {
    pub id: i64,
    pub debt_id: i64,
    pub date: String,
    pub amount_cents: i64,
    pub principal_cents: i64,
    pub interest_cents: i64,
    pub transaction_id: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebtInput {
    pub name: String,
    pub lender: Option<String>,
    pub kind: String,
    pub initial_balance_cents: i64,
    /// Nominal annual rate in basis points: 3.5 % = 350.
    pub interest_rate_bps: i64,
    pub monthly_payment_cents: i64,
    pub start_date: String,
    pub due_day: i64,
    pub account_id: Option<i64>,
    pub notes: Option<String>,
}

impl DebtInput {
    pub fn validated(self) -> Result<Self> {
        Ok(Self {
            name: input::name("name", &self.name)?,
            lender: input::opt_text("lender", self.lender.as_deref(), 60)?,
            kind: input::one_of("kind", &self.kind, DEBT_KINDS)?,
            initial_balance_cents: input::positive_cents("initialBalanceCents", self.initial_balance_cents)?,
            interest_rate_bps: input::int_range("interestRateBps", self.interest_rate_bps, 0, 10_000)?,
            monthly_payment_cents: input::non_negative_cents("monthlyPaymentCents", self.monthly_payment_cents)?,
            start_date: input::date("startDate", &self.start_date)?,
            due_day: input::int_range("dueDay", self.due_day, 1, 31)?,
            account_id: self.account_id.map(|v| input::id("accountId", v)).transpose()?,
            notes: input::notes(self.notes.as_deref())?,
        })
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebtPaymentInput {
    pub debt_id: i64,
    pub date: String,
    pub amount_cents: i64,
    /// None: computed from the interest rate.
    pub interest_cents: Option<i64>,
    /// When set, the payment is also recorded as an expense in that account.
    pub account_id: Option<i64>,
}

impl DebtPaymentInput {
    pub fn validated(self) -> Result<Self> {
        Ok(Self {
            debt_id: input::id("debtId", self.debt_id)?,
            date: input::date("date", &self.date)?,
            amount_cents: input::positive_cents("amountCents", self.amount_cents)?,
            interest_cents: self.interest_cents.map(|v| input::non_negative_cents("interestCents", v)).transpose()?,
            account_id: self.account_id.map(|v| input::id("accountId", v)).transpose()?,
        })
    }
}

// Repository --------------------------------------------------------------------------------

struct DebtRow {
    id: i64,
    name: String,
    lender: Option<String>,
    kind: String,
    initial_balance_cents: i64,
    interest_rate_bps: i64,
    monthly_payment_cents: i64,
    start_date: String,
    due_day: i64,
    account_id: Option<i64>,
    notes: Option<String>,
    archived_at: Option<String>,
    paid_principal_cents: i64,
    paid_interest_cents: i64,
    last_payment_date: Option<String>,
}

const SELECT: &str = "SELECT d.id, d.name, d.lender, d.kind, d.initial_balance_cents, d.interest_rate_bps,
        d.monthly_payment_cents, d.start_date, d.due_day, d.account_id, d.notes, d.archived_at,
        coalesce(sum(p.principal_cents), 0), coalesce(sum(p.interest_cents), 0), max(p.date)
    FROM debts d LEFT JOIN debt_payments p ON p.debt_id = d.id";

fn map_row(r: &Row<'_>) -> rusqlite::Result<DebtRow> {
    Ok(DebtRow {
        id: r.get(0)?,
        name: r.get(1)?,
        lender: r.get(2)?,
        kind: r.get(3)?,
        initial_balance_cents: r.get(4)?,
        interest_rate_bps: r.get(5)?,
        monthly_payment_cents: r.get(6)?,
        start_date: r.get(7)?,
        due_day: r.get(8)?,
        account_id: r.get(9)?,
        notes: r.get(10)?,
        archived_at: r.get(11)?,
        paid_principal_cents: r.get(12)?,
        paid_interest_cents: r.get(13)?,
        last_payment_date: r.get(14)?,
    })
}

fn map_payment(r: &Row<'_>) -> rusqlite::Result<DebtPaymentDto> {
    Ok(DebtPaymentDto {
        id: r.get(0)?,
        debt_id: r.get(1)?,
        date: r.get(2)?,
        amount_cents: r.get(3)?,
        principal_cents: r.get(4)?,
        interest_cents: r.get(5)?,
        transaction_id: r.get(6)?,
    })
}

const PAYMENT_COLUMNS: &str = "id, debt_id, date, amount_cents, principal_cents, interest_cents, transaction_id";

fn payment_rows(ctx: &Ctx, debt_id: i64) -> Result<Vec<DebtPaymentDto>> {
    let sql = format!("SELECT {PAYMENT_COLUMNS} FROM debt_payments WHERE debt_id = ?1 ORDER BY date DESC, id DESC");
    let mut stmt = ctx.conn.prepare(&sql)?;
    let rows = stmt.query_map([debt_id], map_payment)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// Total outstanding debt at the end of `date`.
pub fn outstanding_at(ctx: &Ctx, date: &str) -> Result<i64> {
    let registered: i64 = ctx.conn.query_row(
        "SELECT coalesce(sum(initial_balance_cents), 0) FROM debts WHERE start_date <= ?1",
        [date],
        |r| r.get(0),
    )?;
    let paid: i64 = ctx.conn.query_row(
        "SELECT coalesce(sum(p.principal_cents), 0) FROM debt_payments p JOIN debts d ON d.id = p.debt_id
         WHERE p.date <= ?1 AND d.start_date <= ?1",
        [date],
        |r| r.get(0),
    )?;
    Ok((registered - paid).max(0))
}

// Service -----------------------------------------------------------------------------------

fn to_dto(d: DebtRow, today: &str) -> DebtDto {
    let outstanding_cents = (d.initial_balance_cents - d.paid_principal_cents).max(0);
    let paid_off = outstanding_cents == 0;
    let due_day = d.due_day as u32;
    let due = (!paid_off && d.monthly_payment_cents > 0)
        .then(|| next_due_date(due_day, today, d.last_payment_date.as_deref()));
    let plan =
        if paid_off { None } else { payoff_plan(outstanding_cents, d.interest_rate_bps, d.monthly_payment_cents) };
    DebtDto {
        overdue: due.as_deref().is_some_and(|due| due < today),
        monthly_interest_cents: monthly_interest(outstanding_cents, d.interest_rate_bps),
        remaining_months: plan.map(|p| p.months),
        payoff_date: match (plan, due.as_deref()) {
            (Some(p), Some(due)) => payoff_date(due, p.months, due_day),
            _ => None,
        },
        remaining_interest_cents: plan.map(|p| p.total_interest_cents),
        payment_too_low: !paid_off && d.monthly_payment_cents > 0 && plan.is_none(),
        progress: js_round(d.paid_principal_cents as f64 / d.initial_balance_cents as f64 * 1000.0) as f64 / 1000.0,
        paid_off,
        archived: d.archived_at.is_some(),
        next_due_date: due,
        id: d.id,
        name: d.name,
        lender: d.lender,
        kind: d.kind,
        initial_balance_cents: d.initial_balance_cents,
        outstanding_cents,
        interest_rate_bps: d.interest_rate_bps,
        monthly_payment_cents: d.monthly_payment_cents,
        start_date: d.start_date,
        due_day: d.due_day,
        account_id: d.account_id,
        notes: d.notes,
        paid_principal_cents: d.paid_principal_cents,
        paid_interest_cents: d.paid_interest_cents,
    }
}

pub fn list(ctx: &Ctx, include_archived: bool) -> Result<Vec<DebtDto>> {
    let filter = if include_archived { "" } else { "WHERE d.archived_at IS NULL" };
    let sql = format!("{SELECT} {filter} GROUP BY d.id ORDER BY d.id");
    let mut stmt = ctx.conn.prepare(&sql)?;
    let today = ctx.today();
    let rows = stmt.query_map([], map_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows.into_iter().map(|d| to_dto(d, &today)).collect())
}

pub fn get(ctx: &Ctx, id: i64) -> Result<DebtDto> {
    let sql = format!("{SELECT} WHERE d.id = ?1 GROUP BY d.id");
    let row = ctx.conn.query_row(&sql, [id], map_row).optional()?;
    row.map(|d| to_dto(d, &ctx.today())).ok_or_else(|| AppError::not_found("la deuda"))
}

pub fn create(ctx: &Ctx, input: &DebtInput) -> Result<DebtDto> {
    if let Some(account) = input.account_id {
        accounts::require_active(ctx, account)?;
    }
    ctx.conn.execute(
        "INSERT INTO debts (name, lender, kind, initial_balance_cents, interest_rate_bps, monthly_payment_cents,
            start_date, due_day, account_id, notes)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            input.name,
            input.lender,
            input.kind,
            input.initial_balance_cents,
            input.interest_rate_bps,
            input.monthly_payment_cents,
            input.start_date,
            input.due_day,
            input.account_id,
            input.notes
        ],
    )?;
    get(ctx, ctx.last_id())
}

pub fn update(ctx: &Ctx, id: i64, input: &DebtInput) -> Result<DebtDto> {
    let current = get(ctx, id)?;
    if let Some(account) = input.account_id.filter(|&a| Some(a) != current.account_id) {
        accounts::require_active(ctx, account)?;
    }
    if input.initial_balance_cents < current.paid_principal_cents {
        return Err(AppError::rule(msg::debt_initial_below_paid(current.paid_principal_cents)));
    }
    ctx.conn.execute(
        "UPDATE debts SET name = ?1, lender = ?2, kind = ?3, initial_balance_cents = ?4, interest_rate_bps = ?5,
            monthly_payment_cents = ?6, start_date = ?7, due_day = ?8, account_id = ?9, notes = ?10
         WHERE id = ?11",
        params![
            input.name,
            input.lender,
            input.kind,
            input.initial_balance_cents,
            input.interest_rate_bps,
            input.monthly_payment_cents,
            input.start_date,
            input.due_day,
            input.account_id,
            input.notes,
            id
        ],
    )?;
    get(ctx, id)
}

pub fn delete(ctx: &Ctx, id: i64) -> Result<()> {
    get(ctx, id)?;
    ctx.conn.execute("DELETE FROM debts WHERE id = ?1", [id])?;
    Ok(())
}

pub fn set_archived(ctx: &Ctx, id: i64, archived: bool) -> Result<()> {
    get(ctx, id)?;
    ctx.conn.execute("UPDATE debts SET archived_at = ?1 WHERE id = ?2", params![archived.then(now_timestamp), id])?;
    Ok(())
}

pub fn payments(ctx: &Ctx, debt_id: i64) -> Result<Vec<DebtPaymentDto>> {
    get(ctx, debt_id)?;
    payment_rows(ctx, debt_id)
}

pub fn suggest_split(ctx: &Ctx, debt_id: i64, amount_cents: i64) -> Result<Split> {
    let d = get(ctx, debt_id)?;
    Ok(split_payment(amount_cents, d.outstanding_cents, d.interest_rate_bps))
}

/// Records a payment. The principal part reduces the debt; when an account is given, the
/// whole payment is also recorded there as an expense (money leaves the account).
pub fn add_payment(ctx: &Ctx, input: &DebtPaymentInput) -> Result<DebtPaymentDto> {
    ctx.tx(|| {
        let debt = get(ctx, input.debt_id)?;
        if debt.paid_off {
            return Err(AppError::rule(msg::DEBT_PAID_OFF));
        }
        let split = match input.interest_cents {
            None => split_payment(input.amount_cents, debt.outstanding_cents, debt.interest_rate_bps),
            Some(interest) => Split { interest_cents: interest, principal_cents: input.amount_cents - interest },
        };
        if split.principal_cents < 0 {
            return Err(AppError::rule(msg::INTEREST_ABOVE_PAYMENT));
        }
        if split.principal_cents > debt.outstanding_cents {
            return Err(AppError::rule(msg::payment_exceeds_outstanding(debt.outstanding_cents)));
        }

        let mut transaction_id = None;
        if let Some(account) = input.account_id {
            accounts::require_active(ctx, account)?;
            let description = msg::debt_payment_description(&debt.name);
            transaction_id = Some(transactions::insert(
                ctx,
                &transactions::NewTransaction {
                    account_id: account,
                    kind: "expense",
                    amount_cents: -input.amount_cents,
                    date: &input.date,
                    category_id: seed::category_id_by_key(ctx, "debts")?,
                    description: &description,
                    ..Default::default()
                },
            )?);
        }
        ctx.conn.execute(
            "INSERT INTO debt_payments (debt_id, date, amount_cents, principal_cents, interest_cents, transaction_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                debt.id,
                input.date,
                input.amount_cents,
                split.principal_cents,
                split.interest_cents,
                transaction_id
            ],
        )?;
        let id = ctx.last_id();
        if split.principal_cents == debt.outstanding_cents {
            ctx.conn.execute("UPDATE debts SET paid_off_at = ?1 WHERE id = ?2", params![now_timestamp(), debt.id])?;
        }
        let sql = format!("SELECT {PAYMENT_COLUMNS} FROM debt_payments WHERE id = ?1");
        Ok(ctx.conn.query_row(&sql, [id], map_payment)?)
    })
}

/// Deletes a payment and, if it created one, its expense too.
pub fn delete_payment(ctx: &Ctx, id: i64) -> Result<()> {
    ctx.tx(|| {
        let sql = format!("SELECT {PAYMENT_COLUMNS} FROM debt_payments WHERE id = ?1");
        let p =
            ctx.conn.query_row(&sql, [id], map_payment).optional()?.ok_or_else(|| AppError::not_found("el pago"))?;
        ctx.conn.execute("DELETE FROM debt_payments WHERE id = ?1", [id])?;
        if let Some(tid) = p.transaction_id {
            transactions::delete_raw(ctx, tid)?;
        }
        ctx.conn.execute("UPDATE debts SET paid_off_at = NULL WHERE id = ?1", [p.debt_id])?;
        Ok(())
    })
}

/// Paid and pending instalments of the month for the due-date calendar.
pub fn calendar(ctx: &Ctx, month: &str) -> Result<Vec<CalendarEntry>> {
    let from = month_start(month);
    let to = month_end(month);
    let today = ctx.today();
    let mut entries = Vec::new();
    for d in list(ctx, false)? {
        for p in payment_rows(ctx, d.id)? {
            if p.date >= from && p.date <= to {
                entries.push(CalendarEntry {
                    recurring_id: None,
                    debt_id: Some(d.id),
                    name: d.name.clone(),
                    date: p.date,
                    amount_cents: p.amount_cents,
                    kind: "expense".into(),
                    is_bill: true,
                    bill_type: None,
                    status: CalendarStatus::Paid,
                });
            }
        }
        if let Some(due) = d.next_due_date.as_ref().filter(|due| **due >= from && **due <= to) {
            entries.push(CalendarEntry {
                recurring_id: None,
                debt_id: Some(d.id),
                name: d.name.clone(),
                date: due.clone(),
                amount_cents: d.monthly_payment_cents,
                kind: "expense".into(),
                is_bill: true,
                bill_type: None,
                status: if *due < today { CalendarStatus::Overdue } else { CalendarStatus::Pending },
            });
        }
    }
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interest_and_split() {
        assert_eq!(monthly_interest(1_200_000, 500), 5000);
        assert_eq!(monthly_interest(0, 500), 0);
        assert_eq!(split_payment(20_000, 1_200_000, 500), Split { interest_cents: 5000, principal_cents: 15_000 });
        assert_eq!(split_payment(3000, 1_200_000, 500), Split { interest_cents: 3000, principal_cents: 0 });
    }

    #[test]
    fn payoff_simulation() {
        assert_eq!(payoff_plan(100_000, 0, 10_000), Some(PayoffPlan { months: 10, total_interest_cents: 0 }));
        assert_eq!(payoff_plan(1_200_000, 500, 5000), None);
        assert_eq!(payoff_plan(0, 500, 0), Some(PayoffPlan { months: 0, total_interest_cents: 0 }));
        let p = payoff_plan(1_200_000, 500, 100_000).unwrap();
        assert_eq!(p.months, 13);
        assert!(p.total_interest_cents > 0);
    }

    #[test]
    fn due_dates() {
        assert_eq!(next_due_date(31, "2024-02-10", None), "2024-02-29");
        assert_eq!(next_due_date(5, "2024-02-10", Some("2024-02-03")), "2024-03-05");
        assert_eq!(next_due_date(5, "2024-02-10", Some("2024-01-05")), "2024-02-05");
        assert_eq!(payoff_date("2024-01-31", 2, 31).as_deref(), Some("2024-02-29"));
        assert_eq!(payoff_date("2024-01-31", 0, 31), None);
    }
}
