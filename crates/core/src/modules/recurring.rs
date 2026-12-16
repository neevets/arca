//! Recurring income and expenses, including bills, with a due-date calendar and a monthly
//! forecast.

use std::collections::HashMap;

use rusqlite::{params, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::dates::{
    day_of_month, month_end, month_start, monthly_equivalent, next_occurrence, occurrences_between, Frequency,
};
use crate::db::Ctx;
use crate::error::{AppError, Result};
use crate::input;
use crate::messages as msg;
use crate::modules::{accounts, categories, transactions};

/// Safety limit when catching up on overdue occurrences.
const MAX_CATCH_UP: usize = 400;

pub const BILL_TYPES: &[&str] =
    &["rent", "electricity", "water", "gas", "internet", "phone", "transport", "insurance", "subscription", "other"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringDto {
    pub id: i64,
    pub name: String,
    pub kind: String,
    pub amount_cents: i64,
    pub account_id: i64,
    pub account_name: String,
    pub category_id: Option<i64>,
    pub category_name: Option<String>,
    pub frequency: Frequency,
    pub interval: i64,
    pub start_date: String,
    pub next_due_date: String,
    pub end_date: Option<String>,
    pub is_bill: bool,
    pub bill_type: Option<String>,
    pub auto_register: bool,
    pub notes: Option<String>,
    pub active: bool,
    pub monthly_equivalent_cents: i64,
    pub overdue: bool,
    pub finished: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringInput {
    pub name: String,
    pub kind: String,
    pub amount_cents: i64,
    pub account_id: i64,
    pub category_id: Option<i64>,
    pub frequency: Frequency,
    pub interval: i64,
    pub start_date: String,
    pub end_date: Option<String>,
    pub is_bill: bool,
    pub bill_type: Option<String>,
    pub auto_register: bool,
    pub notes: Option<String>,
}

impl RecurringInput {
    pub fn validated(self) -> Result<Self> {
        let v = Self {
            name: input::name("name", &self.name)?,
            kind: input::one_of("kind", &self.kind, &["income", "expense"])?,
            amount_cents: input::positive_cents("amountCents", self.amount_cents)?,
            account_id: input::id("accountId", self.account_id)?,
            category_id: self.category_id.map(|v| input::id("categoryId", v)).transpose()?,
            frequency: self.frequency,
            interval: input::int_range("interval", self.interval, 1, 24)?,
            start_date: input::date("startDate", &self.start_date)?,
            end_date: input::opt_date("endDate", self.end_date.as_deref())?,
            is_bill: self.is_bill,
            bill_type: self.bill_type.as_deref().map(|t| input::one_of("billType", t, BILL_TYPES)).transpose()?,
            auto_register: self.auto_register,
            notes: input::notes(self.notes.as_deref())?,
        };
        if v.end_date.as_deref().is_some_and(|end| end < v.start_date.as_str()) {
            return Err(AppError::field("endDate", msg::END_AFTER_START));
        }
        Ok(v)
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterOverride {
    pub amount_cents: Option<i64>,
    pub date: Option<String>,
    pub account_id: Option<i64>,
}

impl RegisterOverride {
    pub fn validated(self) -> Result<Self> {
        Ok(Self {
            amount_cents: self.amount_cents.map(|v| input::positive_cents("amountCents", v)).transpose()?,
            date: input::opt_date("date", self.date.as_deref())?,
            account_id: self.account_id.map(|v| input::id("accountId", v)).transpose()?,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CalendarStatus {
    Paid,
    Pending,
    Overdue,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEntry {
    pub recurring_id: Option<i64>,
    pub debt_id: Option<i64>,
    pub name: String,
    pub date: String,
    pub amount_cents: i64,
    pub kind: String,
    pub is_bill: bool,
    pub bill_type: Option<String>,
    pub status: CalendarStatus,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForecastDto {
    pub month: String,
    pub expected_income_cents: i64,
    pub expected_expense_cents: i64,
    pub paid_expense_cents: i64,
    pub pending_expense_cents: i64,
    pub entries: Vec<CalendarEntry>,
    /// Average monthly cost of all active bills.
    pub monthly_bills_cents: i64,
}

// Repository --------------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct RecurringRow {
    id: i64,
    name: String,
    kind: String,
    amount_cents: i64,
    account_id: i64,
    account_name: String,
    category_id: Option<i64>,
    category_name: Option<String>,
    frequency: Frequency,
    interval: i64,
    start_date: String,
    next_due_date: String,
    end_date: Option<String>,
    is_bill: bool,
    bill_type: Option<String>,
    auto_register: bool,
    notes: Option<String>,
    active: bool,
}

impl RecurringRow {
    fn finished(&self) -> bool {
        self.end_date.as_deref().is_some_and(|end| self.next_due_date.as_str() > end)
    }
}

const SELECT: &str = "SELECT r.id, r.name, r.kind, r.amount_cents, r.account_id, a.name, r.category_id, c.name,
        r.frequency, r.interval, r.start_date, r.next_due_date, r.end_date, r.is_bill, r.bill_type,
        r.auto_register, r.notes, r.active
    FROM recurring_items r
    JOIN accounts a ON a.id = r.account_id
    LEFT JOIN categories c ON c.id = r.category_id";

fn map_row(r: &Row<'_>) -> rusqlite::Result<RecurringRow> {
    let frequency: String = r.get(8)?;
    Ok(RecurringRow {
        id: r.get(0)?,
        name: r.get(1)?,
        kind: r.get(2)?,
        amount_cents: r.get(3)?,
        account_id: r.get(4)?,
        account_name: r.get(5)?,
        category_id: r.get(6)?,
        category_name: r.get(7)?,
        frequency: Frequency::parse(&frequency).unwrap_or(Frequency::Monthly),
        interval: r.get(9)?,
        start_date: r.get(10)?,
        next_due_date: r.get(11)?,
        end_date: r.get(12)?,
        is_bill: r.get(13)?,
        bill_type: r.get(14)?,
        auto_register: r.get(15)?,
        notes: r.get(16)?,
        active: r.get(17)?,
    })
}

fn rows(ctx: &Ctx, filter: &str, params: impl rusqlite::Params) -> Result<Vec<RecurringRow>> {
    let sql = format!("{SELECT} {filter}");
    let mut stmt = ctx.conn.prepare(&sql)?;
    let out = stmt.query_map(params, map_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(out)
}

fn list_rows(ctx: &Ctx, is_bill: Option<bool>) -> Result<Vec<RecurringRow>> {
    match is_bill {
        None => rows(ctx, "ORDER BY r.next_due_date, r.name", []),
        Some(b) => rows(ctx, "WHERE r.is_bill = ?1 ORDER BY r.next_due_date, r.name", [b]),
    }
}

fn find(ctx: &Ctx, id: i64) -> Result<Option<RecurringRow>> {
    let sql = format!("{SELECT} WHERE r.id = ?1");
    Ok(ctx.conn.query_row(&sql, [id], map_row).optional()?)
}

fn require(ctx: &Ctx, id: i64) -> Result<RecurringRow> {
    find(ctx, id)?.ok_or_else(|| AppError::not_found("el pago recurrente"))
}

// Service -----------------------------------------------------------------------------------

fn to_dto(r: RecurringRow, today: &str) -> RecurringDto {
    let finished = r.finished();
    RecurringDto {
        monthly_equivalent_cents: monthly_equivalent(r.amount_cents, r.frequency, r.interval),
        overdue: r.active && !finished && r.next_due_date.as_str() < today,
        finished,
        id: r.id,
        name: r.name,
        kind: r.kind,
        amount_cents: r.amount_cents,
        account_id: r.account_id,
        account_name: r.account_name,
        category_id: r.category_id,
        category_name: r.category_name,
        frequency: r.frequency,
        interval: r.interval,
        start_date: r.start_date,
        next_due_date: r.next_due_date,
        end_date: r.end_date,
        is_bill: r.is_bill,
        bill_type: r.bill_type,
        auto_register: r.auto_register,
        notes: r.notes,
        active: r.active,
    }
}

pub fn get(ctx: &Ctx, id: i64) -> Result<RecurringDto> {
    Ok(to_dto(require(ctx, id)?, &ctx.today()))
}

pub fn list(ctx: &Ctx, is_bill: Option<bool>) -> Result<Vec<RecurringDto>> {
    let today = ctx.today();
    Ok(list_rows(ctx, is_bill)?.into_iter().map(|r| to_dto(r, &today)).collect())
}

fn validate(ctx: &Ctx, input: &RecurringInput) -> Result<()> {
    accounts::require_active(ctx, input.account_id)?;
    if let Some(cat) = input.category_id {
        categories::require_usable(ctx, cat, &input.kind)?;
    }
    if input.is_bill && input.kind != "expense" {
        return Err(AppError::rule(msg::BILL_MUST_BE_EXPENSE));
    }
    Ok(())
}

pub fn create(ctx: &Ctx, input: &RecurringInput) -> Result<RecurringDto> {
    validate(ctx, input)?;
    let id = ctx.tx(|| {
        ctx.conn.execute(
            "INSERT INTO recurring_items (name, kind, amount_cents, account_id, category_id, frequency, interval,
                start_date, next_due_date, end_date, is_bill, bill_type, auto_register, notes)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                input.name,
                input.kind,
                input.amount_cents,
                input.account_id,
                input.category_id,
                input.frequency.as_str(),
                input.interval,
                input.start_date,
                input.end_date,
                input.is_bill,
                if input.is_bill { input.bill_type.as_deref() } else { None },
                input.auto_register,
                input.notes
            ],
        )?;
        let id = ctx.last_id();
        if input.auto_register {
            process_due(ctx);
        }
        Ok(id)
    })?;
    get(ctx, id)
}

pub fn update(ctx: &Ctx, id: i64, input: &RecurringInput) -> Result<RecurringDto> {
    let current = require(ctx, id)?;
    validate(ctx, input)?;
    ctx.tx(|| {
        // When the schedule changes, the next due date is recomputed from the new start
        // without registering again what was already paid.
        let mut next_due = current.next_due_date.clone();
        if input.start_date != current.start_date
            || input.frequency != current.frequency
            || input.interval != current.interval
        {
            next_due = input.start_date.clone();
            let anchor = day_of_month(&input.start_date);
            while next_due < current.next_due_date {
                next_due = next_occurrence(&next_due, input.frequency, input.interval, anchor);
            }
        }
        ctx.conn.execute(
            "UPDATE recurring_items SET name = ?1, kind = ?2, amount_cents = ?3, account_id = ?4, category_id = ?5,
                frequency = ?6, interval = ?7, start_date = ?8, next_due_date = ?9, end_date = ?10, is_bill = ?11,
                bill_type = ?12, auto_register = ?13, notes = ?14
             WHERE id = ?15",
            params![
                input.name,
                input.kind,
                input.amount_cents,
                input.account_id,
                input.category_id,
                input.frequency.as_str(),
                input.interval,
                input.start_date,
                next_due,
                input.end_date,
                input.is_bill,
                if input.is_bill { input.bill_type.as_deref() } else { None },
                input.auto_register,
                input.notes,
                id
            ],
        )?;
        if input.auto_register {
            process_due(ctx);
        }
        Ok(())
    })?;
    get(ctx, id)
}

pub fn delete(ctx: &Ctx, id: i64) -> Result<()> {
    require(ctx, id)?;
    ctx.conn.execute("DELETE FROM recurring_items WHERE id = ?1", [id])?;
    Ok(())
}

pub fn set_active(ctx: &Ctx, id: i64, active: bool) -> Result<()> {
    require(ctx, id)?;
    ctx.conn.execute("UPDATE recurring_items SET active = ?1 WHERE id = ?2", params![active, id])?;
    Ok(())
}

fn advance(ctx: &Ctx, r: &RecurringRow) -> Result<()> {
    let next = next_occurrence(&r.next_due_date, r.frequency, r.interval, day_of_month(&r.start_date));
    ctx.conn.execute("UPDATE recurring_items SET next_due_date = ?1 WHERE id = ?2", params![next, r.id])?;
    Ok(())
}

/// Marks the next occurrence as paid: creates the transaction and advances the date.
pub fn register_next(ctx: &Ctx, id: i64, o: &RegisterOverride) -> Result<()> {
    ctx.tx(|| {
        let r = require(ctx, id)?;
        if r.finished() {
            return Err(AppError::rule(msg::RECURRING_FINISHED));
        }
        transactions::create(
            ctx,
            &transactions::MovementInput {
                kind: r.kind.clone(),
                account_id: o.account_id.unwrap_or(r.account_id),
                amount_cents: o.amount_cents.unwrap_or(r.amount_cents),
                date: o.date.clone().unwrap_or_else(|| r.next_due_date.clone()),
                category_id: r.category_id,
                description: r.name.clone(),
                notes: None,
            },
            Some(r.id),
        )?;
        advance(ctx, &r)
    })
}

pub fn skip_next(ctx: &Ctx, id: i64) -> Result<()> {
    ctx.tx(|| advance(ctx, &require(ctx, id)?))
}

/// Registers the automatic occurrences due up to today. Idempotent: each transaction is
/// created in the same database transaction that advances the next date. Returns how many
/// transactions were created. One broken item (an archived account, say) never blocks the
/// others.
pub fn process_due(ctx: &Ctx) -> usize {
    let today = ctx.today();
    let due = match rows(ctx, "WHERE r.active = 1 AND r.auto_register = 1 AND r.next_due_date <= ?1", [&today]) {
        Ok(rows) => rows,
        Err(e) => {
            eprintln!("[arca] could not list due recurring items: {}", e.message);
            return 0;
        }
    };
    let mut created = 0;
    for item in due {
        let result = ctx.tx(|| {
            let mut count = 0;
            let mut r = item.clone();
            while count < MAX_CATCH_UP && r.next_due_date <= today {
                if r.finished() {
                    break;
                }
                register_next(ctx, r.id, &RegisterOverride::default())?;
                count += 1;
                r = require(ctx, r.id)?;
            }
            Ok(count)
        });
        match result {
            Ok(n) => created += n,
            Err(e) => eprintln!("[arca] could not register recurring item {}: {}", item.id, e.message),
        }
    }
    created
}

fn sort_entries(entries: &mut [CalendarEntry]) {
    entries.sort_by(|a, b| a.date.cmp(&b.date).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
}

/// Occurrences of the month: paid (with a transaction) and pending (projected).
pub fn calendar(ctx: &Ctx, month: &str) -> Result<Vec<CalendarEntry>> {
    let from = month_start(month);
    let to = month_end(month);
    let today = ctx.today();
    let all = list_rows(ctx, None)?;
    let by_id: HashMap<i64, &RecurringRow> = all.iter().map(|r| (r.id, r)).collect();
    let mut entries = Vec::new();

    let mut stmt = ctx.conn.prepare(
        "SELECT recurring_id, date, amount_cents FROM transactions
         WHERE recurring_id IS NOT NULL AND date >= ?1 AND date <= ?2",
    )?;
    let registered = stmt
        .query_map([&from, &to], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (recurring_id, date, amount) in registered {
        let Some(r) = by_id.get(&recurring_id) else { continue };
        entries.push(CalendarEntry {
            recurring_id: Some(r.id),
            debt_id: None,
            name: r.name.clone(),
            date,
            amount_cents: amount.abs(),
            kind: r.kind.clone(),
            is_bill: r.is_bill,
            bill_type: r.bill_type.clone(),
            status: CalendarStatus::Paid,
        });
    }
    for r in all.iter().filter(|r| r.active) {
        let dates = occurrences_between(
            &r.next_due_date,
            r.frequency,
            r.interval,
            day_of_month(&r.start_date),
            &from,
            &to,
            r.end_date.as_deref(),
            500,
        );
        for date in dates {
            let status = if date < today { CalendarStatus::Overdue } else { CalendarStatus::Pending };
            entries.push(CalendarEntry {
                recurring_id: Some(r.id),
                debt_id: None,
                name: r.name.clone(),
                date,
                amount_cents: r.amount_cents,
                kind: r.kind.clone(),
                is_bill: r.is_bill,
                bill_type: r.bill_type.clone(),
                status,
            });
        }
    }
    sort_entries(&mut entries);
    Ok(entries)
}

pub fn forecast(ctx: &Ctx, month: &str, extra: Vec<CalendarEntry>) -> Result<ForecastDto> {
    let mut entries = calendar(ctx, month)?;
    entries.extend(extra);
    entries.sort_by(|a, b| a.date.cmp(&b.date));
    let sum =
        |f: &dyn Fn(&CalendarEntry) -> bool| -> i64 { entries.iter().filter(|e| f(e)).map(|e| e.amount_cents).sum() };
    let monthly_bills_cents = list_rows(ctx, Some(true))?
        .iter()
        .filter(|r| r.active && !r.finished())
        .map(|r| monthly_equivalent(r.amount_cents, r.frequency, r.interval))
        .sum();
    Ok(ForecastDto {
        month: month.to_string(),
        expected_income_cents: sum(&|e| e.kind == "income"),
        expected_expense_cents: sum(&|e| e.kind == "expense"),
        paid_expense_cents: sum(&|e| e.kind == "expense" && e.status == CalendarStatus::Paid),
        pending_expense_cents: sum(&|e| e.kind == "expense" && e.status != CalendarStatus::Paid),
        monthly_bills_cents,
        entries,
    })
}
