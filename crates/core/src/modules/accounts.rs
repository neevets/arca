//! Accounts. A balance is never stored: it is the sum of the account's transactions.

use rusqlite::{params, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::dates::now_timestamp;
use crate::db::Ctx;
use crate::error::{is_foreign_key_violation, AppError, Result};
use crate::input;
use crate::messages as msg;
use crate::modules::transactions::{self, NewTransaction};

pub const ACCOUNT_TYPES: &[&str] = &["checking", "cash", "savings", "deposit", "other"];
pub const ADJUSTMENT_REASONS: &[&str] = &["loss", "theft", "error", "other"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountDto {
    pub id: i64,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub is_liquid: bool,
    pub color: String,
    pub sort_order: i64,
    pub archived: bool,
    pub balance_cents: i64,
    pub transaction_count: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountInput {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub is_liquid: bool,
    pub color: String,
}

impl AccountInput {
    pub fn validated(self) -> Result<Self> {
        Ok(Self {
            name: input::name("name", &self.name)?,
            kind: input::one_of("type", &self.kind, ACCOUNT_TYPES)?,
            is_liquid: self.is_liquid,
            color: input::color(&self.color)?,
        })
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAccountInput {
    #[serde(flatten)]
    pub account: AccountInput,
    pub opening_balance_cents: i64,
    pub opening_date: String,
}

impl CreateAccountInput {
    pub fn validated(self) -> Result<Self> {
        Ok(Self {
            account: self.account.validated()?,
            opening_balance_cents: input::cents("openingBalanceCents", self.opening_balance_cents)?,
            opening_date: input::date("openingDate", &self.opening_date)?,
        })
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdjustBalanceInput {
    pub account_id: i64,
    /// `set`: the account ends with this balance; `delta`: add (or subtract) this amount.
    pub mode: String,
    pub amount_cents: i64,
    pub reason: String,
    pub date: String,
    pub notes: Option<String>,
}

impl AdjustBalanceInput {
    pub fn validated(self) -> Result<Self> {
        Ok(Self {
            account_id: input::id("accountId", self.account_id)?,
            mode: input::one_of("mode", &self.mode, &["set", "delta"])?,
            amount_cents: input::cents("amountCents", self.amount_cents)?,
            reason: input::one_of("reason", &self.reason, ADJUSTMENT_REASONS)?,
            date: input::date("date", &self.date)?,
            notes: input::notes(self.notes.as_deref())?,
        })
    }
}

const SELECT: &str = "SELECT a.id, a.name, a.type, a.is_liquid, a.color, a.sort_order, a.archived_at, a.created_at,
        coalesce(sum(t.amount_cents), 0), count(t.id)
    FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id";

fn map_row(r: &Row<'_>) -> rusqlite::Result<AccountDto> {
    Ok(AccountDto {
        id: r.get(0)?,
        name: r.get(1)?,
        kind: r.get(2)?,
        is_liquid: r.get(3)?,
        color: r.get(4)?,
        sort_order: r.get(5)?,
        archived: r.get::<_, Option<String>>(6)?.is_some(),
        created_at: r.get(7)?,
        balance_cents: r.get(8)?,
        transaction_count: r.get(9)?,
    })
}

pub fn list(ctx: &Ctx, include_archived: bool) -> Result<Vec<AccountDto>> {
    let filter = if include_archived { "" } else { "WHERE a.archived_at IS NULL" };
    let sql = format!("{SELECT} {filter} GROUP BY a.id ORDER BY a.sort_order, a.id");
    let mut stmt = ctx.conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub fn find(ctx: &Ctx, id: i64) -> Result<Option<AccountDto>> {
    let sql = format!("{SELECT} WHERE a.id = ?1 GROUP BY a.id");
    Ok(ctx.conn.query_row(&sql, [id], map_row).optional()?)
}

pub fn get(ctx: &Ctx, id: i64) -> Result<AccountDto> {
    find(ctx, id)?.ok_or_else(|| AppError::not_found("la cuenta"))
}

/// Existing, non-archived account: required to record transactions.
pub fn require_active(ctx: &Ctx, id: i64) -> Result<AccountDto> {
    let account = get(ctx, id)?;
    if account.archived {
        return Err(AppError::rule(msg::account_archived(&account.name)));
    }
    Ok(account)
}

pub fn create(ctx: &Ctx, input: &CreateAccountInput) -> Result<AccountDto> {
    ctx.tx(|| {
        let next: i64 =
            ctx.conn.query_row("SELECT coalesce(max(sort_order), -1) + 1 FROM accounts", [], |r| r.get(0))?;
        let a = &input.account;
        ctx.conn.execute(
            "INSERT INTO accounts (name, type, is_liquid, color, sort_order) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![a.name, a.kind, a.is_liquid, a.color, next],
        )?;
        let id = ctx.last_id();
        if input.opening_balance_cents != 0 {
            transactions::insert(
                ctx,
                &NewTransaction {
                    account_id: id,
                    kind: "opening",
                    amount_cents: input.opening_balance_cents,
                    date: &input.opening_date,
                    description: msg::OPENING_BALANCE,
                    ..NewTransaction::default()
                },
            )?;
        }
        get(ctx, id)
    })
}

pub fn update(ctx: &Ctx, id: i64, input: &AccountInput) -> Result<AccountDto> {
    get(ctx, id)?;
    ctx.conn.execute(
        "UPDATE accounts SET name = ?1, type = ?2, is_liquid = ?3, color = ?4 WHERE id = ?5",
        params![input.name, input.kind, input.is_liquid, input.color, id],
    )?;
    get(ctx, id)
}

pub fn set_archived(ctx: &Ctx, id: i64, archived: bool) -> Result<()> {
    get(ctx, id)?;
    let value = archived.then(now_timestamp);
    ctx.conn.execute("UPDATE accounts SET archived_at = ?1 WHERE id = ?2", params![value, id])?;
    Ok(())
}

pub fn delete(ctx: &Ctx, id: i64) -> Result<()> {
    let account = get(ctx, id)?;
    if account.transaction_count > 0 {
        return Err(AppError::rule(msg::ACCOUNT_HAS_MOVEMENTS));
    }
    match ctx.conn.execute("DELETE FROM accounts WHERE id = ?1", [id]) {
        Ok(_) => Ok(()),
        Err(e) if is_foreign_key_violation(&e) => Err(AppError::rule(msg::ACCOUNT_IN_USE)),
        Err(e) => Err(e.into()),
    }
}

pub fn reorder(ctx: &Ctx, ids: &[i64]) -> Result<()> {
    ctx.tx(|| {
        for (i, id) in ids.iter().enumerate() {
            ctx.conn.execute("UPDATE accounts SET sort_order = ?1 WHERE id = ?2", params![i as i64, id])?;
        }
        Ok(())
    })
}

/// Balance adjustment for a loss, theft or error. Earlier transactions are never modified:
/// an adjustment with the difference is added, so it stays in the history.
pub fn adjust_balance(ctx: &Ctx, input: &AdjustBalanceInput) -> Result<()> {
    ctx.tx(|| {
        let account = require_active(ctx, input.account_id)?;
        let delta = if input.mode == "set" { input.amount_cents - account.balance_cents } else { input.amount_cents };
        if delta == 0 {
            return Err(AppError::rule(msg::BALANCE_ALREADY_SET));
        }
        transactions::insert(
            ctx,
            &NewTransaction {
                account_id: account.id,
                kind: "adjustment",
                amount_cents: delta,
                date: &input.date,
                adjustment_reason: Some(&input.reason),
                description: msg::adjustment_label(&input.reason),
                notes: input.notes.as_deref(),
                ..NewTransaction::default()
            },
        )?;
        Ok(())
    })
}

pub struct BalanceAt {
    pub is_liquid: bool,
    pub balance_cents: i64,
}

/// Balance of every account (archived included) at the end of `date`.
pub fn balances_at(ctx: &Ctx, date: &str) -> Result<Vec<BalanceAt>> {
    let mut stmt = ctx.conn.prepare(
        "SELECT a.is_liquid, coalesce(sum(t.amount_cents), 0)
         FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id AND t.date <= ?1
         GROUP BY a.id",
    )?;
    let rows = stmt
        .query_map([date], |r| Ok(BalanceAt { is_liquid: r.get(0)?, balance_cents: r.get(1)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}
