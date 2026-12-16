//! Income and expense categories, with a single level of subcategories.

use rusqlite::{params, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use crate::dates::now_timestamp;
use crate::db::Ctx;
use crate::error::{AppError, Result};
use crate::input;
use crate::messages as msg;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryDto {
    pub id: i64,
    pub name: String,
    pub kind: String,
    pub parent_id: Option<i64>,
    pub is_essential: bool,
    pub color: String,
    pub icon: String,
    pub sort_order: i64,
    pub archived: bool,
    pub usage_count: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryInput {
    pub name: String,
    pub parent_id: Option<i64>,
    pub is_essential: bool,
    pub color: String,
    pub icon: String,
}

impl CategoryInput {
    pub fn validated(self) -> Result<Self> {
        Ok(Self {
            name: input::name("name", &self.name)?,
            parent_id: self.parent_id.map(|v| input::id("parentId", v)).transpose()?,
            is_essential: self.is_essential,
            color: input::color(&self.color)?,
            icon: input::icon(&self.icon)?,
        })
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCategoryInput {
    #[serde(flatten)]
    pub category: CategoryInput,
    pub kind: String,
}

impl CreateCategoryInput {
    pub fn validated(self) -> Result<Self> {
        Ok(Self {
            category: self.category.validated()?,
            kind: input::one_of("kind", &self.kind, &["income", "expense"])?,
        })
    }
}

const SELECT: &str = "SELECT c.id, c.name, c.kind, c.parent_id, c.is_essential, c.color, c.icon, c.sort_order,
        c.archived_at, count(t.id)
    FROM categories c LEFT JOIN transactions t ON t.category_id = c.id";

fn map_row(r: &Row<'_>) -> rusqlite::Result<CategoryDto> {
    Ok(CategoryDto {
        id: r.get(0)?,
        name: r.get(1)?,
        kind: r.get(2)?,
        parent_id: r.get(3)?,
        is_essential: r.get(4)?,
        color: r.get(5)?,
        icon: r.get(6)?,
        sort_order: r.get(7)?,
        archived: r.get::<_, Option<String>>(8)?.is_some(),
        usage_count: r.get(9)?,
    })
}

pub fn list(ctx: &Ctx, include_archived: bool) -> Result<Vec<CategoryDto>> {
    let filter = if include_archived { "" } else { "WHERE c.archived_at IS NULL" };
    let sql = format!("{SELECT} {filter} GROUP BY c.id ORDER BY c.kind, c.sort_order, c.name");
    let mut stmt = ctx.conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub fn find(ctx: &Ctx, id: i64) -> Result<Option<CategoryDto>> {
    let sql = format!("{SELECT} WHERE c.id = ?1 GROUP BY c.id");
    Ok(ctx.conn.query_row(&sql, [id], map_row).optional()?)
}

pub fn get(ctx: &Ctx, id: i64) -> Result<CategoryDto> {
    find(ctx, id)?.ok_or_else(|| AppError::not_found("la categoría"))
}

/// The category exists, is active and has the expected kind.
pub fn require_usable(ctx: &Ctx, id: i64, kind: &str) -> Result<CategoryDto> {
    let c = get(ctx, id)?;
    if c.archived {
        return Err(AppError::rule(msg::category_archived(&c.name)));
    }
    if c.kind != kind {
        return Err(AppError::rule(msg::category_wrong_kind(&c.name, kind == "expense")));
    }
    Ok(c)
}

fn child_ids(ctx: &Ctx, parent_id: i64) -> Result<Vec<i64>> {
    let mut stmt = ctx.conn.prepare("SELECT id FROM categories WHERE parent_id = ?1")?;
    let rows = stmt.query_map([parent_id], |r| r.get(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// The category id followed by the ids of all its subcategories.
pub fn with_children(ctx: &Ctx, id: i64) -> Result<Vec<i64>> {
    let mut ids = vec![id];
    ids.extend(child_ids(ctx, id)?);
    Ok(ids)
}

/// Top-level category (budgets are grouped by it).
pub fn top_level_of(ctx: &Ctx, id: i64) -> Result<i64> {
    let c = get(ctx, id)?;
    Ok(c.parent_id.unwrap_or(c.id))
}

/// A subcategory is essential when its parent is.
fn essential_for(ctx: &Ctx, input: &CategoryInput) -> Result<bool> {
    match input.parent_id {
        None => Ok(input.is_essential),
        Some(parent) => Ok(get(ctx, parent)?.is_essential),
    }
}

fn validate_parent(ctx: &Ctx, parent_id: Option<i64>, kind: &str, self_id: Option<i64>) -> Result<()> {
    let Some(parent_id) = parent_id else { return Ok(()) };
    if Some(parent_id) == self_id {
        return Err(AppError::rule(msg::CATEGORY_SELF_PARENT));
    }
    let parent = get(ctx, parent_id)?;
    if parent.parent_id.is_some() {
        return Err(AppError::rule(msg::CATEGORY_ONE_LEVEL));
    }
    if parent.kind != kind {
        return Err(AppError::rule(msg::CATEGORY_PARENT_KIND));
    }
    Ok(())
}

pub fn create(ctx: &Ctx, input: &CreateCategoryInput) -> Result<CategoryDto> {
    let c = &input.category;
    validate_parent(ctx, c.parent_id, &input.kind, None)?;
    let essential = essential_for(ctx, c)?;
    ctx.conn.execute(
        "INSERT INTO categories (name, kind, parent_id, is_essential, color, icon, sort_order)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 999)",
        params![c.name, input.kind, c.parent_id, essential, c.color, c.icon],
    )?;
    get(ctx, ctx.last_id())
}

pub fn update(ctx: &Ctx, id: i64, input: &CategoryInput) -> Result<CategoryDto> {
    let current = get(ctx, id)?;
    validate_parent(ctx, input.parent_id, &current.kind, Some(id))?;
    if input.parent_id.is_some() && !child_ids(ctx, id)?.is_empty() {
        return Err(AppError::rule(msg::CATEGORY_PARENT_HAS_CHILDREN));
    }
    ctx.tx(|| {
        let essential = essential_for(ctx, input)?;
        ctx.conn.execute(
            "UPDATE categories SET name = ?1, parent_id = ?2, is_essential = ?3, color = ?4, icon = ?5 WHERE id = ?6",
            params![input.name, input.parent_id, essential, input.color, input.icon, id],
        )?;
        // Subcategories inherit the essential flag of their parent.
        if input.parent_id.is_none() {
            ctx.conn.execute(
                "UPDATE categories SET is_essential = ?1 WHERE parent_id = ?2",
                params![input.is_essential, id],
            )?;
        }
        Ok(())
    })?;
    get(ctx, id)
}

pub fn set_archived(ctx: &Ctx, id: i64, archived: bool) -> Result<()> {
    get(ctx, id)?;
    ctx.tx(|| {
        let archived_at = archived.then(now_timestamp);
        ctx.conn.execute("UPDATE categories SET archived_at = ?1 WHERE id = ?2", params![archived_at, id])?;
        if archived {
            ctx.conn
                .execute("UPDATE categories SET archived_at = ?1 WHERE parent_id = ?2", params![archived_at, id])?;
        }
        Ok(())
    })
}

pub fn delete(ctx: &Ctx, id: i64) -> Result<()> {
    let c = get(ctx, id)?;
    if c.usage_count > 0 {
        return Err(AppError::rule(msg::CATEGORY_HAS_MOVEMENTS));
    }
    if !child_ids(ctx, id)?.is_empty() {
        return Err(AppError::rule(msg::CATEGORY_HAS_CHILDREN));
    }
    ctx.conn.execute("DELETE FROM categories WHERE id = ?1", [id])?;
    Ok(())
}
