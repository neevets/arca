//! Transactions: income, expenses, transfers between own accounts, opening balances and
//! adjustments. Amounts are signed from the account's point of view.

use rusqlite::types::Value as SqlValue;
use rusqlite::{params, params_from_iter, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::dates::month_of;
use crate::db::Ctx;
use crate::error::{AppError, Result};
use crate::input;
use crate::messages as msg;
use crate::modules::{accounts, budgets, categories};

pub const TRANSACTION_KINDS: &[&str] = &["opening", "income", "expense", "transfer", "adjustment"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransactionDto {
    pub id: i64,
    pub account_id: i64,
    pub account_name: String,
    pub kind: String,
    pub amount_cents: i64,
    pub date: String,
    pub category_id: Option<i64>,
    pub category_name: Option<String>,
    pub category_color: Option<String>,
    pub category_icon: Option<String>,
    pub description: String,
    pub notes: Option<String>,
    pub transfer_id: Option<String>,
    pub counterpart_account_id: Option<i64>,
    pub counterpart_account_name: Option<String>,
    pub adjustment_reason: Option<String>,
    pub recurring_id: Option<i64>,
    pub attachment_count: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filters {
    pub from: Option<String>,
    pub to: Option<String>,
    pub account_id: Option<i64>,
    /// Includes subcategories.
    pub category_id: Option<i64>,
    pub kinds: Option<Vec<String>>,
    pub min_cents: Option<i64>,
    pub max_cents: Option<i64>,
    pub search: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

impl Filters {
    pub fn validated(self) -> Result<Self> {
        if let Some(kinds) = &self.kinds {
            if kinds.len() > 5 {
                return Err(AppError::field("kinds", msg::INVALID_OPTION));
            }
            for k in kinds {
                input::one_of("kinds", k, TRANSACTION_KINDS)?;
            }
        }
        Ok(Self {
            from: input::opt_date("from", self.from.as_deref())?,
            to: input::opt_date("to", self.to.as_deref())?,
            account_id: self.account_id.map(|v| input::id("accountId", v)).transpose()?,
            category_id: self.category_id.map(|v| input::id("categoryId", v)).transpose()?,
            kinds: self.kinds,
            min_cents: self.min_cents.map(|v| input::non_negative_cents("minCents", v)).transpose()?,
            max_cents: self.max_cents.map(|v| input::non_negative_cents("maxCents", v)).transpose()?,
            search: input::opt_text("search", self.search.as_deref(), 100)?,
            limit: Some(input::int_range("limit", self.limit.unwrap_or(100), 1, 500)?),
            offset: Some(input::int_range("offset", self.offset.unwrap_or(0), 0, i64::MAX)?),
        })
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListResult {
    pub items: Vec<TransactionDto>,
    pub total: i64,
    pub income_cents: i64,
    pub expense_cents: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MovementInput {
    pub kind: String,
    pub account_id: i64,
    pub amount_cents: i64,
    pub date: String,
    pub category_id: Option<i64>,
    pub description: String,
    pub notes: Option<String>,
}

impl MovementInput {
    pub fn validated(self) -> Result<Self> {
        Ok(Self {
            kind: input::one_of("kind", &self.kind, &["income", "expense"])?,
            account_id: input::id("accountId", self.account_id)?,
            amount_cents: input::positive_cents("amountCents", self.amount_cents)?,
            date: input::date("date", &self.date)?,
            category_id: self.category_id.map(|v| input::id("categoryId", v)).transpose()?,
            description: input::description(&self.description)?,
            notes: input::notes(self.notes.as_deref())?,
        })
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferInput {
    pub from_account_id: i64,
    pub to_account_id: i64,
    pub amount_cents: i64,
    pub date: String,
    pub description: String,
    pub notes: Option<String>,
}

impl TransferInput {
    pub fn validated(self) -> Result<Self> {
        let v = Self {
            from_account_id: input::id("fromAccountId", self.from_account_id)?,
            to_account_id: input::id("toAccountId", self.to_account_id)?,
            amount_cents: input::positive_cents("amountCents", self.amount_cents)?,
            date: input::date("date", &self.date)?,
            description: input::description(&self.description)?,
            notes: input::notes(self.notes.as_deref())?,
        };
        if v.from_account_id == v.to_account_id {
            return Err(AppError::field("toAccountId", msg::DIFFERENT_ACCOUNTS));
        }
        Ok(v)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetAlert {
    pub category_name: String,
    pub percent: i64,
    pub exceeded: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateMovementResult {
    pub transaction: TransactionDto,
    /// Budgets this operation took to 80 % or above 100 %.
    pub budget_alerts: Vec<BudgetAlert>,
}

/// Row to insert; unset fields take their column defaults.
#[derive(Debug, Default)]
pub struct NewTransaction<'a> {
    pub account_id: i64,
    pub kind: &'a str,
    pub amount_cents: i64,
    pub date: &'a str,
    pub category_id: Option<i64>,
    pub description: &'a str,
    pub notes: Option<&'a str>,
    pub transfer_id: Option<&'a str>,
    pub adjustment_reason: Option<&'a str>,
    pub recurring_id: Option<i64>,
}

pub fn insert(ctx: &Ctx, t: &NewTransaction<'_>) -> Result<i64> {
    ctx.conn.execute(
        "INSERT INTO transactions (account_id, kind, amount_cents, date, category_id, description, notes,
            transfer_id, adjustment_reason, recurring_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            t.account_id,
            t.kind,
            t.amount_cents,
            t.date,
            t.category_id,
            t.description,
            t.notes,
            t.transfer_id,
            t.adjustment_reason,
            t.recurring_id
        ],
    )?;
    Ok(ctx.last_id())
}

const SELECT: &str = "SELECT t.id, t.account_id, a.name, t.kind, t.amount_cents, t.date, t.category_id, c.name,
        c.color, c.icon, t.description, t.notes, t.transfer_id, cp.account_id, cpa.name,
        t.adjustment_reason, t.recurring_id,
        (SELECT count(*) FROM attachments x WHERE x.transaction_id = t.id)
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    LEFT JOIN categories c ON c.id = t.category_id
    LEFT JOIN transactions cp ON cp.transfer_id = t.transfer_id AND cp.id <> t.id
    LEFT JOIN accounts cpa ON cpa.id = cp.account_id";

fn map_row(r: &Row<'_>) -> rusqlite::Result<TransactionDto> {
    Ok(TransactionDto {
        id: r.get(0)?,
        account_id: r.get(1)?,
        account_name: r.get(2)?,
        kind: r.get(3)?,
        amount_cents: r.get(4)?,
        date: r.get(5)?,
        category_id: r.get(6)?,
        category_name: r.get(7)?,
        category_color: r.get(8)?,
        category_icon: r.get(9)?,
        description: r.get(10)?,
        notes: r.get(11)?,
        transfer_id: r.get(12)?,
        counterpart_account_id: r.get(13)?,
        counterpart_account_name: r.get(14)?,
        adjustment_reason: r.get(15)?,
        recurring_id: r.get(16)?,
        attachment_count: r.get(17)?,
    })
}

/// Query after resolving the category to its id plus children.
#[derive(Debug, Default, Clone)]
pub struct Query {
    pub from: Option<String>,
    pub to: Option<String>,
    pub account_id: Option<i64>,
    pub category_ids: Option<Vec<i64>>,
    pub kinds: Option<Vec<String>>,
    pub min_cents: Option<i64>,
    pub max_cents: Option<i64>,
    pub search: Option<String>,
}

fn escape_like(term: &str) -> String {
    term.chars().flat_map(|c| if matches!(c, '\\' | '%' | '_') { vec!['\\', c] } else { vec![c] }).collect()
}

/// WHERE clause and its parameters. Every value is bound, never interpolated.
fn conditions(q: &Query) -> (String, Vec<SqlValue>) {
    let mut c: Vec<String> = Vec::new();
    let mut p: Vec<SqlValue> = Vec::new();
    if let Some(v) = &q.from {
        c.push("t.date >= ?".into());
        p.push(v.clone().into());
    }
    if let Some(v) = &q.to {
        c.push("t.date <= ?".into());
        p.push(v.clone().into());
    }
    if let Some(v) = q.account_id {
        c.push("t.account_id = ?".into());
        p.push(v.into());
    }
    if let Some(ids) = q.category_ids.as_ref().filter(|ids| !ids.is_empty()) {
        c.push(format!("t.category_id IN ({})", vec!["?"; ids.len()].join(",")));
        p.extend(ids.iter().map(|&i| SqlValue::from(i)));
    }
    if let Some(kinds) = q.kinds.as_ref().filter(|k| !k.is_empty()) {
        c.push(format!("t.kind IN ({})", vec!["?"; kinds.len()].join(",")));
        p.extend(kinds.iter().map(|k| SqlValue::from(k.clone())));
    }
    if let Some(v) = q.min_cents {
        c.push("abs(t.amount_cents) >= ?".into());
        p.push(v.into());
    }
    if let Some(v) = q.max_cents {
        c.push("abs(t.amount_cents) <= ?".into());
        p.push(v.into());
    }
    if let Some(term) = q.search.as_ref().filter(|s| !s.is_empty()) {
        let pattern = format!("%{}%", escape_like(term));
        c.push("(t.description LIKE ? ESCAPE '\\' OR t.notes LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')".into());
        for _ in 0..3 {
            p.push(pattern.clone().into());
        }
    }
    let clause = if c.is_empty() { String::new() } else { format!("WHERE {}", c.join(" AND ")) };
    (clause, p)
}

pub fn query(ctx: &Ctx, q: &Query, limit: i64, offset: i64) -> Result<Vec<TransactionDto>> {
    let (clause, mut p) = conditions(q);
    p.push(limit.into());
    p.push(offset.into());
    let sql = format!("{SELECT} {clause} ORDER BY t.date DESC, t.id DESC LIMIT ? OFFSET ?");
    let mut stmt = ctx.conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(p), map_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

fn summarize(ctx: &Ctx, q: &Query) -> Result<(i64, i64, i64)> {
    let (clause, p) = conditions(q);
    let sql = format!(
        "SELECT count(*),
            coalesce(sum(CASE WHEN t.kind = 'income' THEN t.amount_cents END), 0),
            coalesce(sum(CASE WHEN t.kind = 'expense' THEN -t.amount_cents END), 0)
         FROM transactions t LEFT JOIN categories c ON c.id = t.category_id {clause}"
    );
    Ok(ctx.conn.query_row(&sql, params_from_iter(p), |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?)
}

pub fn to_query(ctx: &Ctx, f: &Filters) -> Result<Query> {
    Ok(Query {
        from: f.from.clone(),
        to: f.to.clone(),
        account_id: f.account_id,
        category_ids: f.category_id.map(|id| categories::with_children(ctx, id)).transpose()?,
        kinds: f.kinds.clone(),
        min_cents: f.min_cents,
        max_cents: f.max_cents,
        search: f.search.clone(),
    })
}

pub fn list(ctx: &Ctx, f: &Filters) -> Result<ListResult> {
    let q = to_query(ctx, f)?;
    let items = query(ctx, &q, f.limit.unwrap_or(100), f.offset.unwrap_or(0))?;
    let (total, income_cents, expense_cents) = summarize(ctx, &q)?;
    Ok(ListResult { items, total, income_cents, expense_cents })
}

pub fn find(ctx: &Ctx, id: i64) -> Result<Option<TransactionDto>> {
    let sql = format!("{SELECT} WHERE t.id = ?1");
    Ok(ctx.conn.query_row(&sql, [id], map_row).optional()?)
}

pub fn get(ctx: &Ctx, id: i64) -> Result<TransactionDto> {
    find(ctx, id)?.ok_or_else(|| AppError::not_found("el movimiento"))
}

fn signed(kind: &str, amount: i64) -> i64 {
    if kind == "expense" {
        -amount
    } else {
        amount
    }
}

pub fn create(ctx: &Ctx, input: &MovementInput, recurring_id: Option<i64>) -> Result<CreateMovementResult> {
    ctx.tx(|| {
        accounts::require_active(ctx, input.account_id)?;
        if let Some(cat) = input.category_id {
            categories::require_usable(ctx, cat, &input.kind)?;
        }
        let month = month_of(&input.date);
        let before = match (input.kind.as_str(), input.category_id) {
            ("expense", Some(cat)) => budgets::status_for(ctx, cat, &month)?,
            _ => None,
        };
        let id = insert(
            ctx,
            &NewTransaction {
                account_id: input.account_id,
                kind: &input.kind,
                amount_cents: signed(&input.kind, input.amount_cents),
                date: &input.date,
                category_id: input.category_id,
                description: &input.description,
                notes: input.notes.as_deref(),
                recurring_id,
                ..NewTransaction::default()
            },
        )?;
        let mut budget_alerts = Vec::new();
        if let (Some(before), Some(cat)) = (before, input.category_id) {
            if let Some(after) = budgets::status_for(ctx, cat, &month)? {
                if budgets::escalated(before.status, after.status) {
                    budget_alerts.push(BudgetAlert {
                        category_name: after.name,
                        percent: after.percent,
                        exceeded: after.status == budgets::BudgetStatus::Exceeded,
                    });
                }
            }
        }
        Ok(CreateMovementResult { transaction: get(ctx, id)?, budget_alerts })
    })
}

fn is_debt_payment(ctx: &Ctx, id: i64) -> Result<bool> {
    Ok(ctx
        .conn
        .query_row("SELECT 1 FROM debt_payments WHERE transaction_id = ?1", [id], |_| Ok(()))
        .optional()?
        .is_some())
}

fn assert_not_debt_payment(ctx: &Ctx, id: i64) -> Result<()> {
    if is_debt_payment(ctx, id)? {
        return Err(AppError::rule(msg::IS_DEBT_PAYMENT));
    }
    Ok(())
}

pub fn update(ctx: &Ctx, id: i64, input: &MovementInput) -> Result<TransactionDto> {
    ctx.tx(|| {
        let current = get(ctx, id)?;
        assert_not_debt_payment(ctx, id)?;
        if current.kind != "income" && current.kind != "expense" {
            return Err(AppError::rule(msg::NOT_INCOME_OR_EXPENSE));
        }
        if input.account_id != current.account_id {
            accounts::require_active(ctx, input.account_id)?;
        }
        if let Some(cat) = input.category_id {
            if Some(cat) != current.category_id || input.kind != current.kind {
                categories::require_usable(ctx, cat, &input.kind)?;
            }
        }
        ctx.conn.execute(
            "UPDATE transactions SET account_id = ?1, kind = ?2, amount_cents = ?3, date = ?4, category_id = ?5,
                description = ?6, notes = ?7, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?8",
            params![
                input.account_id,
                input.kind,
                signed(&input.kind, input.amount_cents),
                input.date,
                input.category_id,
                input.description,
                input.notes,
                id
            ],
        )?;
        get(ctx, id)
    })
}

/// Deletes a transaction. For a transfer both legs go at once.
pub fn delete(ctx: &Ctx, id: i64) -> Result<()> {
    ctx.tx(|| {
        let current = get(ctx, id)?;
        assert_not_debt_payment(ctx, id)?;
        match &current.transfer_id {
            Some(tid) => ctx.conn.execute("DELETE FROM transactions WHERE transfer_id = ?1", [tid])?,
            None => ctx.conn.execute("DELETE FROM transactions WHERE id = ?1", [id])?,
        };
        Ok(())
    })
}

/// Deletes a row with no further checks (used by debt payments that own their expense).
pub fn delete_raw(ctx: &Ctx, id: i64) -> Result<()> {
    ctx.conn.execute("DELETE FROM transactions WHERE id = ?1", [id])?;
    Ok(())
}

/// Transfer between own accounts: two linked rows with opposite amounts. It is neither
/// income nor expense and total net worth does not change.
pub fn create_transfer(ctx: &Ctx, input: &TransferInput) -> Result<TransactionDto> {
    ctx.tx(|| {
        let from = accounts::require_active(ctx, input.from_account_id)?;
        let to = accounts::require_active(ctx, input.to_account_id)?;
        let transfer_id = uuid::Uuid::new_v4().to_string();
        let description = if input.description.is_empty() {
            msg::transfer_description(&from.name, &to.name)
        } else {
            input.description.clone()
        };
        let leg = |account_id: i64, amount_cents: i64| NewTransaction {
            account_id,
            kind: "transfer",
            amount_cents,
            date: &input.date,
            description: &description,
            notes: input.notes.as_deref(),
            transfer_id: Some(&transfer_id),
            ..NewTransaction::default()
        };
        let out_id = insert(ctx, &leg(from.id, -input.amount_cents))?;
        insert(ctx, &leg(to.id, input.amount_cents))?;
        get(ctx, out_id)
    })
}

struct Leg {
    id: i64,
    account_id: i64,
    amount_cents: i64,
    description: String,
}

pub fn update_transfer(ctx: &Ctx, transfer_id: &str, input: &TransferInput) -> Result<TransactionDto> {
    ctx.tx(|| {
        let mut stmt = ctx
            .conn
            .prepare("SELECT id, account_id, amount_cents, description FROM transactions WHERE transfer_id = ?1")?;
        let legs: Vec<Leg> = stmt
            .query_map([transfer_id], |r| {
                Ok(Leg { id: r.get(0)?, account_id: r.get(1)?, amount_cents: r.get(2)?, description: r.get(3)? })
            })?
            .collect::<rusqlite::Result<_>>()?;
        let out = legs.iter().find(|l| l.amount_cents < 0);
        let inn = legs.iter().find(|l| l.amount_cents > 0);
        let (Some(out), Some(inn)) = (out, inn) else {
            return Err(AppError::not_found("la transferencia"));
        };
        if legs.len() != 2 {
            return Err(AppError::not_found("la transferencia"));
        }
        if input.from_account_id != out.account_id {
            accounts::require_active(ctx, input.from_account_id)?;
        }
        if input.to_account_id != inn.account_id {
            accounts::require_active(ctx, input.to_account_id)?;
        }
        let description =
            if input.description.is_empty() { out.description.clone() } else { input.description.clone() };
        let sql = "UPDATE transactions SET account_id = ?1, amount_cents = ?2, date = ?3, description = ?4, notes = ?5,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?6";
        ctx.conn.execute(
            sql,
            params![input.from_account_id, -input.amount_cents, input.date, description, input.notes, out.id],
        )?;
        ctx.conn.execute(
            sql,
            params![input.to_account_id, input.amount_cents, input.date, description, input.notes, inn.id],
        )?;
        get(ctx, out.id)
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentDescription {
    pub description: String,
    pub category_id: Option<i64>,
    pub kind: String,
}

pub fn recent_descriptions(ctx: &Ctx, kind: &str) -> Result<Vec<RecentDescription>> {
    let mut stmt = ctx.conn.prepare(
        "SELECT description, category_id FROM transactions
         WHERE kind = ?1 AND description <> ''
         GROUP BY description
         ORDER BY max(date) DESC, max(id) DESC
         LIMIT 30",
    )?;
    let rows = stmt
        .query_map([kind], |r| {
            Ok(RecentDescription { description: r.get(0)?, category_id: r.get(1)?, kind: kind.to_string() })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub struct CategoryAmount {
    pub category_id: Option<i64>,
    pub cents: i64,
}

/// Spending (positive) per category in a date range.
pub fn expenses_by_category(ctx: &Ctx, from: &str, to: &str) -> Result<Vec<CategoryAmount>> {
    let mut stmt = ctx.conn.prepare(
        "SELECT category_id, -sum(amount_cents) FROM transactions
         WHERE kind = 'expense' AND date >= ?1 AND date <= ?2 GROUP BY category_id",
    )?;
    let rows = stmt
        .query_map([from, to], |r| Ok(CategoryAmount { category_id: r.get(0)?, cents: r.get(1)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthFlow {
    pub month: String,
    pub income_cents: i64,
    pub expense_cents: i64,
}

/// Income and expenses per month. Transfers and adjustments do not count.
pub fn monthly_flows(ctx: &Ctx, from: &str, to: &str) -> Result<Vec<MonthFlow>> {
    let mut stmt = ctx.conn.prepare(
        "SELECT substr(date, 1, 7),
            coalesce(sum(CASE WHEN kind = 'income' THEN amount_cents END), 0),
            coalesce(sum(CASE WHEN kind = 'expense' THEN -amount_cents END), 0)
         FROM transactions WHERE date >= ?1 AND date <= ?2
         GROUP BY substr(date, 1, 7) ORDER BY 1",
    )?;
    let rows = stmt
        .query_map([from, to], |r| {
            Ok(MonthFlow { month: r.get(0)?, income_cents: r.get(1)?, expense_cents: r.get(2)? })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// Net change of all accounts per month, to rebuild net worth over time.
pub fn monthly_net_change(ctx: &Ctx) -> Result<Vec<(String, i64)>> {
    let mut stmt = ctx.conn.prepare(
        "SELECT substr(date, 1, 7), sum(amount_cents) FROM transactions GROUP BY substr(date, 1, 7) ORDER BY 1",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub fn count(ctx: &Ctx) -> Result<i64> {
    Ok(ctx.conn.query_row("SELECT count(*) FROM transactions", [], |r| r.get(0))?)
}
