//! Net-worth snapshot: accounts, money set aside in pots, and outstanding debt.

use serde::Serialize;

use crate::db::Ctx;
use crate::error::Result;
use crate::modules::{accounts, debts, pots};

/// Date used to include every recorded transaction, future-dated ones too.
pub const END_OF_TIME: &str = "9999-12-31";

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WealthSnapshot {
    /// Sum of all accounts.
    pub assets_cents: i64,
    /// Sum of liquid accounts (checking, cash, savings...).
    pub liquid_cents: i64,
    /// Money set aside for the emergency fund and goals.
    pub reserved_cents: i64,
    /// Liquid minus reserved: what can be spent without touching the pots.
    pub available_cents: i64,
    pub debt_cents: i64,
    /// Assets minus debts. Pots do not add up: their money is already inside the accounts.
    pub net_worth_cents: i64,
}

pub fn snapshot_at(ctx: &Ctx, date: &str) -> Result<WealthSnapshot> {
    let balances = accounts::balances_at(ctx, date)?;
    let assets_cents = balances.iter().map(|b| b.balance_cents).sum();
    let liquid_cents: i64 = balances.iter().filter(|b| b.is_liquid).map(|b| b.balance_cents).sum();
    let reserved_cents = pots::total_reserved(ctx)?;
    let debt_cents = debts::outstanding_at(ctx, date)?;
    Ok(WealthSnapshot {
        assets_cents,
        liquid_cents,
        reserved_cents,
        available_cents: liquid_cents - reserved_cents,
        debt_cents,
        net_worth_cents: assets_cents - debt_cents,
    })
}

/// Current situation, including already recorded future-dated transactions.
pub fn snapshot(ctx: &Ctx) -> Result<WealthSnapshot> {
    snapshot_at(ctx, END_OF_TIME)
}
