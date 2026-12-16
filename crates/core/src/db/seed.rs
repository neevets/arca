//! Default categories created with a new database.

use rusqlite::{params, OptionalExtension};

use super::Ctx;
use crate::error::Result;
use crate::messages::{SeedCategory, EXPENSE_SEED, INCOME_SEED};

pub fn seed_categories(ctx: &Ctx) -> Result<()> {
    ctx.tx(|| {
        insert(ctx, "expense", EXPENSE_SEED)?;
        insert(ctx, "income", INCOME_SEED)
    })
}

fn insert(ctx: &Ctx, kind: &str, list: &[SeedCategory]) -> Result<()> {
    let sql = "INSERT INTO categories (name, kind, icon, color, is_essential, sort_order, system_key, parent_id)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)";
    for (i, c) in list.iter().enumerate() {
        ctx.conn.execute(sql, params![c.name, kind, c.icon, c.color, c.essential, i as i64, c.key, None::<i64>])?;
        let parent = ctx.last_id();
        for (j, child) in c.children.iter().enumerate() {
            ctx.conn
                .execute(sql, params![child, kind, c.icon, c.color, c.essential, j as i64, None::<&str>, parent])?;
        }
    }
    Ok(())
}

/// Id of a seeded category by its stable key (`housing`, `salary`, ...).
pub fn category_id_by_key(ctx: &Ctx, key: &str) -> Result<Option<i64>> {
    Ok(ctx.conn.query_row("SELECT id FROM categories WHERE system_key = ?1", [key], |r| r.get(0)).optional()?)
}
