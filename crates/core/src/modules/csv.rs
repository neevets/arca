//! CSV export of transactions and reports, and bank-statement import with a preview step.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::OnceLock;
use std::time::Duration;
use web_time::Instant;

use regex::Regex;
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

use crate::dates::{is_iso_date, make_date};
use crate::db::Ctx;
use crate::error::{AppError, Result};
use crate::input;
use crate::messages as msg;
use crate::modules::transactions::{self, Filters, NewTransaction};
use crate::modules::{accounts, categories};
use crate::money::{cents_to_input, parse_money};

pub const MAX_ROWS: usize = 20_000;
const TOKEN_TTL: Duration = Duration::from_secs(30 * 60);
const PREVIEW_ROWS: usize = 21;

// Format ------------------------------------------------------------------------------------

/// Escapes one cell. Text cells starting with = + - @ get an apostrophe so a spreadsheet
/// never runs them as formulas.
pub fn escape_cell(value: &str, is_text: bool) -> String {
    let mut v = value.to_string();
    if is_text && v.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        v.insert(0, '\'');
    }
    if v.contains(['"', ';', '\n', '\r']) {
        v = format!("\"{}\"", v.replace('"', "\"\""));
    }
    v
}

/// CSV with `;` (Spanish Excel) and a UTF-8 BOM so accents read correctly.
pub fn to_csv(rows: &[Vec<String>], numeric_columns: &[usize]) -> String {
    let body = rows
        .iter()
        .enumerate()
        .map(|(r, row)| {
            row.iter()
                .enumerate()
                .map(|(c, cell)| escape_cell(cell, r == 0 || !numeric_columns.contains(&c)))
                .collect::<Vec<_>>()
                .join(";")
        })
        .collect::<Vec<_>>()
        .join("\r\n");
    format!("\u{feff}{body}\r\n")
}

/// Decodes a bank file: UTF-8, or Windows-1252 when it is not valid UTF-8.
pub fn decode_text(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => encoding_rs::WINDOWS_1252.decode(bytes).0.into_owned(),
    }
}

fn parse_with(text: &str, delimiter: u8) -> Vec<Vec<String>> {
    let mut reader =
        csv::ReaderBuilder::new().has_headers(false).flexible(true).delimiter(delimiter).from_reader(text.as_bytes());
    reader
        .records()
        .filter_map(|r| r.ok())
        .map(|r| r.iter().map(|c| c.trim().to_string()).collect::<Vec<_>>())
        .filter(|row| row.iter().any(|c| !c.is_empty()))
        .collect()
}

pub struct ParsedCsv {
    pub rows: Vec<Vec<String>>,
    pub delimiter: char,
}

/// Parses a CSV guessing its delimiter: the candidate that gives the most consistent number
/// of columns (and more than one) over the first rows wins.
pub fn parse_csv(text: &str) -> ParsedCsv {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut best: Option<(u8, usize)> = None;
    for &d in b";,\t|" {
        let sample = parse_with_limit(text, d, 10);
        if sample.is_empty() {
            continue;
        }
        let counts: Vec<usize> = sample.iter().map(|r| r.len()).collect();
        let avg = counts.iter().sum::<usize>() as f64 / counts.len() as f64;
        if avg <= 1.99 {
            continue;
        }
        let delta: usize = counts.windows(2).map(|w| w[0].abs_diff(w[1])).sum();
        if best.is_none_or(|(_, best_delta)| delta < best_delta) {
            best = Some((d, delta));
        }
    }
    let delimiter = best.map_or(b',', |(d, _)| d);
    ParsedCsv { rows: parse_with(text, delimiter), delimiter: delimiter as char }
}

fn parse_with_limit(text: &str, delimiter: u8, limit: usize) -> Vec<Vec<String>> {
    let mut reader =
        csv::ReaderBuilder::new().has_headers(false).flexible(true).delimiter(delimiter).from_reader(text.as_bytes());
    reader
        .records()
        .filter_map(|r| r.ok())
        .map(|r| r.iter().map(|c| c.trim().to_string()).collect::<Vec<_>>())
        .filter(|row| row.iter().any(|c| !c.is_empty()))
        .take(limit)
        .collect()
}

pub const CSV_FIELDS: [&str; 7] = ["date", "description", "amount", "income", "expense", "category", "notes"];

fn header_hints() -> &'static [(&'static str, Regex)] {
    static HINTS: OnceLock<Vec<(&'static str, Regex)>> = OnceLock::new();
    HINTS.get_or_init(|| {
        [
            ("date", r"(?i)^(fecha|f\.?\s*valor|fecha\s*(operaci[oó]n|valor)|date)"),
            ("description", r"(?i)(concepto|descripci[oó]n|description|detalle|movimiento)"),
            ("amount", r"(?i)^(importe|cantidad|amount|monto|valor)$"),
            ("income", r"(?i)(ingreso|haber|abono|cr[eé]dito|income)"),
            ("expense", r"(?i)(gasto|cargo|debe|d[eé]bito|expense)"),
            ("category", r"(?i)(categor[ií]a|category)"),
            ("notes", r"(?i)(notas?|observaciones|notes?|comentario)"),
        ]
        .into_iter()
        .map(|(field, pattern)| (field, Regex::new(pattern).expect("valid header hint")))
        .collect()
    })
}

pub fn suggest_mapping(headers: &[String]) -> BTreeMap<&'static str, usize> {
    let mut mapping = BTreeMap::new();
    let mut used = HashSet::new();
    for (field, re) in header_hints() {
        if let Some(idx) = headers.iter().enumerate().position(|(i, h)| !used.contains(&i) && re.is_match(h)) {
            mapping.insert(*field, idx);
            used.insert(idx);
        }
    }
    if mapping.contains_key("amount") {
        mapping.remove("income");
        mapping.remove("expense");
    }
    mapping
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DateFormat {
    Dmy,
    Ymd,
    Mdy,
}

pub fn suggest_date_format(samples: &[String]) -> DateFormat {
    static YMD: OnceLock<Regex> = OnceLock::new();
    static DMY: OnceLock<Regex> = OnceLock::new();
    let ymd = YMD.get_or_init(|| Regex::new(r"^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}").expect("valid regex"));
    let dmy = DMY.get_or_init(|| Regex::new(r"^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}").expect("valid regex"));
    if samples.iter().any(|s| ymd.is_match(s)) {
        return DateFormat::Ymd;
    }
    for s in samples {
        if let Some(c) = dmy.captures(s) {
            if c[2].parse::<u32>().unwrap_or(0) > 12 {
                return DateFormat::Mdy;
            }
        }
    }
    DateFormat::Dmy
}

/// Converts a bank date to ISO. Accepts / - . as separators and two-digit years.
pub fn parse_date(value: &str, format: DateFormat) -> Option<String> {
    let first = value.trim().split(|c: char| c.is_whitespace() || c == 'T').next()?;
    let parts: Vec<i64> = first.split(['-', '/', '.']).map(|p| p.parse::<i64>().ok()).collect::<Option<_>>()?;
    let [a, b, c] = parts[..] else { return None };
    let (mut y, m, d) = match format {
        DateFormat::Ymd => (a, b, c),
        DateFormat::Dmy => (c, b, a),
        DateFormat::Mdy => (c, a, b),
    };
    if (0..100).contains(&y) {
        y += 2000;
    }
    if !(1..=9999).contains(&y) || !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let iso = make_date(y as i32, m as u32, d as u32);
    is_iso_date(&iso).then_some(iso)
}

/// Case- and accent-insensitive key, like `localeCompare` with `sensitivity: 'base'`.
fn fold(value: &str) -> String {
    value.nfd().filter(|c| !unicode_normalization::char::is_combining_mark(*c)).collect::<String>().to_lowercase()
}

// Export ------------------------------------------------------------------------------------

pub struct ExportedCsv {
    pub csv: String,
    pub count: usize,
}

pub fn export_transactions(ctx: &Ctx, filters: &Filters) -> Result<ExportedCsv> {
    let query = transactions::to_query(ctx, filters)?;
    let items = transactions::query(ctx, &query, MAX_ROWS as i64, 0)?;
    let mut rows: Vec<Vec<String>> = vec![msg::TRANSACTIONS_CSV_HEADER.iter().map(|s| s.to_string()).collect()];
    for t in &items {
        let date = t.date.split('-').rev().collect::<Vec<_>>().join("/");
        rows.push(vec![
            date,
            t.description.clone(),
            t.category_name.clone().unwrap_or_default(),
            t.account_name.clone(),
            msg::kind_label(&t.kind).to_string(),
            cents_to_input(t.amount_cents),
            t.notes.clone().unwrap_or_default(),
        ]);
    }
    Ok(ExportedCsv { csv: to_csv(&rows, &[5]), count: items.len() })
}

// Import ------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CsvPreview {
    pub token: String,
    pub file_name: String,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub total_rows: usize,
    pub delimiter: String,
    pub suggested_mapping: BTreeMap<&'static str, usize>,
    pub suggested_date_format: DateFormat,
}

#[derive(Debug, Clone, Serialize)]
pub struct RowError {
    pub row: usize,
    pub message: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CsvImportResult {
    pub imported: usize,
    pub skipped_duplicates: usize,
    pub errors: Vec<RowError>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ColumnMapping {
    pub date: i64,
    pub description: Option<i64>,
    /// A single signed column (negative = expense)...
    pub amount: Option<i64>,
    /// ...or two separate income and expense columns.
    pub income: Option<i64>,
    pub expense: Option<i64>,
    pub category: Option<i64>,
    pub notes: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CsvImportInput {
    pub token: String,
    pub account_id: i64,
    pub mapping: ColumnMapping,
    pub date_format: DateFormat,
    pub has_header: bool,
    pub skip_duplicates: bool,
}

impl CsvImportInput {
    pub fn validated(self) -> Result<Self> {
        if !input::is_uuid(&self.token) {
            return Err(AppError::field("token", msg::INVALID_DATA));
        }
        let col = |path: &str, v: Option<i64>| v.map(|v| input::int_range(path, v, 0, 200)).transpose();
        let m = self.mapping;
        let mapping = ColumnMapping {
            date: input::int_range("mapping.date", m.date, 0, 200)?,
            description: col("mapping.description", m.description)?,
            amount: col("mapping.amount", m.amount)?,
            income: col("mapping.income", m.income)?,
            expense: col("mapping.expense", m.expense)?,
            category: col("mapping.category", m.category)?,
            notes: col("mapping.notes", m.notes)?,
        };
        if mapping.amount.is_none() && mapping.income.is_none() && mapping.expense.is_none() {
            return Err(AppError::field("mapping.amount", msg::AMOUNT_COLUMN_REQUIRED));
        }
        Ok(Self { account_id: input::id("accountId", self.account_id)?, mapping, ..self })
    }
}

struct Pending {
    rows: Vec<Vec<String>>,
    expires: Instant,
}

/// Files waiting between preview and import. Lives as long as the open session.
#[derive(Default)]
pub struct CsvImports {
    pending: HashMap<String, Pending>,
}

impl CsvImports {
    pub fn preview(&mut self, file_name: &str, text: &str) -> Result<CsvPreview> {
        let ParsedCsv { rows, delimiter } = parse_csv(text);
        if rows.is_empty() {
            return Err(AppError::validation(msg::FILE_EMPTY));
        }
        if rows.len() > MAX_ROWS {
            return Err(AppError::validation(msg::too_many_rows(MAX_ROWS)));
        }
        let now = Instant::now();
        self.pending.retain(|_, p| p.expires >= now);
        let token = uuid::Uuid::new_v4().to_string();
        let headers = rows[0].clone();
        let mapping = suggest_mapping(&headers);
        let date_col = mapping.get("date").copied().unwrap_or(0);
        let samples: Vec<String> =
            rows.iter().skip(1).take(29).map(|r| r.get(date_col).cloned().unwrap_or_default()).collect();
        let preview = CsvPreview {
            token: token.clone(),
            file_name: file_name.to_string(),
            headers,
            rows: rows.iter().take(PREVIEW_ROWS).cloned().collect(),
            total_rows: rows.len(),
            delimiter: delimiter.to_string(),
            suggested_mapping: mapping,
            suggested_date_format: suggest_date_format(&samples),
        };
        self.pending.insert(token, Pending { rows, expires: now + TOKEN_TTL });
        Ok(preview)
    }

    /// Imports every valid row in one transaction; invalid rows are reported.
    pub fn import(&mut self, ctx: &Ctx, input: &CsvImportInput) -> Result<CsvImportResult> {
        let file = self.pending.get(&input.token).ok_or_else(|| AppError::not_found(msg::IMPORT_FILE_GONE))?;
        let account = accounts::require_active(ctx, input.account_id)?;
        let cats = categories::list(ctx, false)?;
        let find_category = |name: &str, kind: &str| {
            let key = fold(name);
            cats.iter().find(|c| c.kind == kind && fold(&c.name) == key).map(|c| c.id)
        };
        let existing_rows = transactions::query(
            ctx,
            &transactions::Query { account_id: Some(account.id), ..Default::default() },
            i64::MAX,
            0,
        )?;
        let mut existing: HashSet<String> = existing_rows
            .iter()
            .map(|t| format!("{}|{}|{}", t.date, t.amount_cents, t.description.to_lowercase()))
            .collect();

        let m = &input.mapping;
        let cell = |row: &[String], i: Option<i64>| -> String {
            i.and_then(|i| row.get(i as usize)).map(|c| c.trim().to_string()).unwrap_or_default()
        };
        let mut result = CsvImportResult::default();
        let skip = usize::from(input.has_header);

        ctx.tx(|| {
            for (i, row) in file.rows.iter().enumerate().skip(skip) {
                let line = i + 1;
                let raw_date = cell(row, Some(m.date));
                let Some(date) = parse_date(&raw_date, input.date_format) else {
                    result.errors.push(RowError { row: line, message: msg::invalid_date_value(&raw_date) });
                    continue;
                };
                let amount = match m.amount {
                    Some(_) => parse_money(&cell(row, m.amount)),
                    None => {
                        let part = |i| {
                            let v = cell(row, i);
                            if v.is_empty() {
                                Some(0)
                            } else {
                                parse_money(&v)
                            }
                        };
                        match (part(m.income), part(m.expense)) {
                            (Some(inc), Some(exp)) => Some(inc.abs() - exp.abs()),
                            _ => None,
                        }
                    }
                };
                let Some(amount) = amount.filter(|&a| a != 0) else {
                    result.errors.push(RowError { row: line, message: msg::INVALID_AMOUNT_OR_ZERO.into() });
                    continue;
                };
                let description: String = cell(row, m.description).chars().take(200).collect();
                let key = format!("{date}|{amount}|{}", description.to_lowercase());
                if input.skip_duplicates && existing.contains(&key) {
                    result.skipped_duplicates += 1;
                    continue;
                }
                let kind = if amount > 0 { "income" } else { "expense" };
                let category_name = cell(row, m.category);
                let notes: String = cell(row, m.notes).chars().take(2000).collect();
                transactions::insert(
                    ctx,
                    &NewTransaction {
                        account_id: account.id,
                        kind,
                        amount_cents: amount,
                        date: &date,
                        category_id: if category_name.is_empty() { None } else { find_category(&category_name, kind) },
                        description: &description,
                        notes: (!notes.is_empty()).then_some(notes.as_str()),
                        ..Default::default()
                    },
                )?;
                existing.insert(key);
                result.imported += 1;
            }
            Ok(())
        })?;
        self.pending.remove(&input.token);
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_formulas_and_quotes() {
        assert_eq!(escape_cell("=SUM(A1)", true), "'=SUM(A1)");
        assert_eq!(escape_cell("-12,50", false), "-12,50");
        assert_eq!(escape_cell("a;b", true), "\"a;b\"");
        assert_eq!(escape_cell("say \"hi\"", true), "\"say \"\"hi\"\"\"");
        let csv = to_csv(&[vec!["A".into(), "B".into()], vec!["x".into(), "-1,00".into()]], &[1]);
        assert_eq!(csv, "\u{feff}A;B\r\nx;-1,00\r\n");
    }

    #[test]
    fn guesses_delimiter_and_skips_blank_lines() {
        let p = parse_csv("\u{feff}Fecha;Concepto;Importe\n01/02/2024; Pan ;-1,20\n\n  \n02/02/2024;Nómina;1.000,00\n");
        assert_eq!(p.delimiter, ';');
        assert_eq!(p.rows.len(), 3);
        assert_eq!(p.rows[1], vec!["01/02/2024", "Pan", "-1,20"]);
        assert_eq!(parse_csv("a,b\n1,2").delimiter, ',');
        assert_eq!(parse_csv("a\tb\n1\t2").delimiter, '\t');
        let quoted = parse_csv("a;b\n\"x;y\";2");
        assert_eq!(quoted.rows[1][0], "x;y");
    }

    #[test]
    fn suggests_mapping() {
        let headers: Vec<String> =
            ["F. Valor", "Concepto", "Importe", "Categoría"].iter().map(|s| s.to_string()).collect();
        let m = suggest_mapping(&headers);
        assert_eq!(m.get("date"), Some(&0));
        assert_eq!(m.get("description"), Some(&1));
        assert_eq!(m.get("amount"), Some(&2));
        assert_eq!(m.get("category"), Some(&3));
        let split: Vec<String> = ["Fecha", "Descripción", "Haber", "Debe"].iter().map(|s| s.to_string()).collect();
        let m = suggest_mapping(&split);
        assert_eq!((m.get("income"), m.get("expense")), (Some(&2), Some(&3)));
    }

    #[test]
    fn parses_dates() {
        assert_eq!(suggest_date_format(&["2024-01-05".into()]), DateFormat::Ymd);
        assert_eq!(suggest_date_format(&["01/25/2024".into()]), DateFormat::Mdy);
        assert_eq!(suggest_date_format(&["25/01/2024".into()]), DateFormat::Dmy);
        assert_eq!(parse_date("5/1/24", DateFormat::Dmy).as_deref(), Some("2024-01-05"));
        assert_eq!(parse_date("2024.01.05 10:00", DateFormat::Ymd).as_deref(), Some("2024-01-05"));
        assert_eq!(parse_date("01/31/2024", DateFormat::Mdy).as_deref(), Some("2024-01-31"));
        assert_eq!(parse_date("31/02/2024", DateFormat::Dmy), None);
        assert_eq!(parse_date("hoy", DateFormat::Dmy), None);
    }

    #[test]
    fn decodes_windows_1252() {
        assert_eq!(decode_text(&[0x4e, 0xf3, 0x6d, 0x69, 0x6e, 0x61]), "Nómina");
        assert_eq!(decode_text("Nómina".as_bytes()), "Nómina");
    }

    #[test]
    fn folds_accents_and_case() {
        assert_eq!(fold("Alimentación"), fold("ALIMENTACION"));
    }
}
