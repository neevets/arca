//! Dates are local calendar dates stored as ISO text `YYYY-MM-DD`; months as `YYYY-MM`.
//! ISO text sorts chronologically, so comparisons use plain string ordering.

use chrono::{Datelike, Duration, NaiveDate};
use serde::{Deserialize, Serialize};

pub fn is_iso_date(value: &str) -> bool {
    value.len() == 10 && value.as_bytes()[4] == b'-' && value.as_bytes()[7] == b'-' && parse(value).is_some()
}

pub fn is_iso_month(value: &str) -> bool {
    let b = value.as_bytes();
    if value.len() != 7 || b[4] != b'-' || !b.iter().enumerate().all(|(i, c)| i == 4 || c.is_ascii_digit()) {
        return false;
    }
    matches!(value[5..].parse::<u32>(), Ok(1..=12))
}

fn parse(date: &str) -> Option<NaiveDate> {
    if !date.bytes().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return None;
    }
    NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()
}

fn date(value: &str) -> NaiveDate {
    parse(value).unwrap_or_else(|| panic!("invalid ISO date: {value}"))
}

fn fmt(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

fn split_month(month: &str) -> (i32, u32) {
    let (y, m) = month.split_at(4);
    (y.parse().unwrap_or(1970), m[1..].parse().unwrap_or(1))
}

pub fn make_date(year: i32, month: u32, day: u32) -> String {
    format!("{year:04}-{month:02}-{day:02}")
}

pub fn days_in_month(year: i32, month: u32) -> u32 {
    let (ny, nm) = if month == 12 { (year + 1, 1) } else { (year, month + 1) };
    NaiveDate::from_ymd_opt(ny, nm, 1).and_then(|d| d.pred_opt()).map(|d| d.day()).unwrap_or(28)
}

pub fn today_local() -> String {
    fmt(chrono::Local::now().date_naive())
}

/// UTC timestamp with milliseconds, as stored in `*_at` columns.
pub fn now_timestamp() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

pub fn month_of(date: &str) -> String {
    date[..7].to_string()
}

pub fn add_months_to_month(month: &str, n: i32) -> String {
    let (y, m) = split_month(month);
    let total = y * 12 + (m as i32 - 1) + n;
    format!("{:04}-{:02}", total.div_euclid(12), total.rem_euclid(12) + 1)
}

pub fn month_start(month: &str) -> String {
    format!("{month}-01")
}

pub fn month_end(month: &str) -> String {
    let (y, m) = split_month(month);
    make_date(y, m, days_in_month(y, m))
}

/// Consecutive months from `from` to `to`, both included.
pub fn months_between(from: &str, to: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut m = from.to_string();
    while m.as_str() <= to {
        out.push(m.clone());
        m = add_months_to_month(&m, 1);
    }
    out
}

pub fn add_days(value: &str, n: i64) -> String {
    fmt(date(value) + Duration::days(n))
}

/// Adds months keeping the anchor day and clamping to the last day of the target month.
pub fn add_months_anchored(value: &str, n: i32, anchor_day: Option<u32>) -> String {
    let d = date(value);
    let target = add_months_to_month(&format!("{:04}-{:02}", d.year(), d.month()), n);
    let (ty, tm) = split_month(&target);
    make_date(ty, tm, anchor_day.unwrap_or(d.day()).min(days_in_month(ty, tm)))
}

pub fn day_of_month(value: &str) -> u32 {
    date(value).day()
}

pub fn diff_days(from: &str, to: &str) -> i64 {
    (date(to) - date(from)).num_days()
}

/// Calendar months between two months (`to - from`).
pub fn diff_months(from: &str, to: &str) -> i32 {
    let (y1, m1) = split_month(from);
    let (y2, m2) = split_month(to);
    (y2 - y1) * 12 + (m2 as i32 - m1 as i32)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Frequency {
    Weekly,
    Monthly,
    Quarterly,
    Yearly,
}

impl Frequency {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Weekly => "weekly",
            Self::Monthly => "monthly",
            Self::Quarterly => "quarterly",
            Self::Yearly => "yearly",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "weekly" => Some(Self::Weekly),
            "monthly" => Some(Self::Monthly),
            "quarterly" => Some(Self::Quarterly),
            "yearly" => Some(Self::Yearly),
            _ => None,
        }
    }
}

/// Next due date of a recurrence anchored to its start day.
pub fn next_occurrence(value: &str, frequency: Frequency, interval: i64, anchor_day: u32) -> String {
    let interval = interval as i32;
    match frequency {
        Frequency::Weekly => add_days(value, 7 * interval as i64),
        Frequency::Monthly => add_months_anchored(value, interval, Some(anchor_day)),
        Frequency::Quarterly => add_months_anchored(value, 3 * interval, Some(anchor_day)),
        Frequency::Yearly => add_months_anchored(value, 12 * interval, Some(anchor_day)),
    }
}

/// Due dates within `[from, to]`, starting at `next`.
#[allow(clippy::too_many_arguments)]
pub fn occurrences_between(
    next: &str,
    frequency: Frequency,
    interval: i64,
    anchor_day: u32,
    from: &str,
    to: &str,
    end_date: Option<&str>,
    limit: usize,
) -> Vec<String> {
    let mut out = Vec::new();
    let mut cursor = next.to_string();
    while cursor.as_str() <= to && out.len() < limit {
        if end_date.is_some_and(|end| cursor.as_str() > end) {
            break;
        }
        if cursor.as_str() >= from {
            out.push(cursor.clone());
        }
        cursor = next_occurrence(&cursor, frequency, interval, anchor_day);
    }
    out
}

/// Monthly equivalent of a recurring amount (for forecasts).
pub fn monthly_equivalent(amount: i64, frequency: Frequency, interval: i64) -> i64 {
    use crate::money::div_round;
    match frequency {
        Frequency::Weekly => div_round(amount * 52, 12 * interval),
        Frequency::Monthly => div_round(amount, interval),
        Frequency::Quarterly => div_round(amount, 3 * interval),
        Frequency::Yearly => div_round(amount, 12 * interval),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_iso_values() {
        assert!(is_iso_date("2024-02-29"));
        assert!(!is_iso_date("2023-02-29"));
        assert!(!is_iso_date("2024-13-01"));
        assert!(!is_iso_date("2024-1-01"));
        assert!(!is_iso_date("+024-01-01"));
        assert!(is_iso_month("2024-12"));
        assert!(!is_iso_month("2024-00"));
        assert!(!is_iso_month("2024-1"));
    }

    #[test]
    fn month_arithmetic() {
        assert_eq!(add_months_to_month("2024-12", 1), "2025-01");
        assert_eq!(add_months_to_month("2024-01", -1), "2023-12");
        assert_eq!(add_months_to_month("2024-01", -13), "2022-12");
        assert_eq!(month_end("2024-02"), "2024-02-29");
        assert_eq!(months_between("2024-11", "2025-02"), ["2024-11", "2024-12", "2025-01", "2025-02"]);
        assert_eq!(diff_months("2024-11", "2025-02"), 3);
    }

    #[test]
    fn anchored_months_clamp_to_month_end() {
        assert_eq!(add_months_anchored("2024-01-31", 1, None), "2024-02-29");
        assert_eq!(add_months_anchored("2024-02-29", 1, Some(31)), "2024-03-31");
        assert_eq!(next_occurrence("2024-01-31", Frequency::Monthly, 1, 31), "2024-02-29");
        assert_eq!(next_occurrence("2024-02-29", Frequency::Monthly, 1, 31), "2024-03-31");
        assert_eq!(next_occurrence("2024-02-29", Frequency::Yearly, 1, 29), "2025-02-28");
        assert_eq!(next_occurrence("2024-06-01", Frequency::Weekly, 2, 1), "2024-06-15");
    }

    #[test]
    fn occurrences_respect_range_and_end() {
        let all = occurrences_between("2024-01-15", Frequency::Monthly, 1, 15, "2024-03-01", "2024-05-31", None, 500);
        assert_eq!(all, ["2024-03-15", "2024-04-15", "2024-05-15"]);
        let ended = occurrences_between(
            "2024-01-15",
            Frequency::Monthly,
            1,
            15,
            "2024-01-01",
            "2024-12-31",
            Some("2024-02-20"),
            500,
        );
        assert_eq!(ended, ["2024-01-15", "2024-02-15"]);
    }

    #[test]
    fn monthly_equivalents_and_days() {
        assert_eq!(monthly_equivalent(1000, Frequency::Weekly, 1), 4333);
        assert_eq!(monthly_equivalent(1200, Frequency::Yearly, 1), 100);
        assert_eq!(monthly_equivalent(3000, Frequency::Quarterly, 1), 1000);
        assert_eq!(diff_days("2024-02-28", "2024-03-01"), 2);
        assert_eq!(add_days("2024-12-31", 1), "2025-01-01");
    }
}
