//! Validation of IPC payloads. Types are checked by `serde`; ranges, lengths and formats by
//! the helpers below. Strings are trimmed the same way the UI expects.

use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::dates::{is_iso_date, is_iso_month};
use crate::error::{AppError, Result};
use crate::messages as msg;
use crate::money::MAX_ABS_CENTS;

/// Deserializes a payload, reporting the failing field path on error.
pub fn parse<T: DeserializeOwned>(value: Value) -> Result<T> {
    serde_path_to_error::deserialize(value).map_err(|err| {
        let path = err.path().to_string();
        let path = if path == "." { String::new() } else { path };
        AppError::field(&path, msg::INVALID_DATA)
    })
}

pub fn trimmed(value: &str) -> String {
    value.trim().to_string()
}

fn len(value: &str) -> usize {
    value.chars().count()
}

/// Required name: trimmed, 1–60 characters.
pub fn name(path: &str, value: &str) -> Result<String> {
    let v = trimmed(value);
    if v.is_empty() {
        return Err(AppError::field(path, msg::NAME_REQUIRED));
    }
    if len(&v) > 60 {
        return Err(AppError::field(path, msg::NAME_TOO_LONG));
    }
    Ok(v)
}

/// Trimmed text with a maximum length.
pub fn text(path: &str, value: &str, max: usize) -> Result<String> {
    let v = trimmed(value);
    if len(&v) > max {
        let message = match path {
            "description" => msg::DESCRIPTION_TOO_LONG,
            "notes" => msg::NOTES_TOO_LONG,
            _ => msg::TEXT_TOO_LONG,
        };
        return Err(AppError::field(path, message));
    }
    Ok(v)
}

pub fn opt_text(path: &str, value: Option<&str>, max: usize) -> Result<Option<String>> {
    value.map(|v| text(path, v, max)).transpose()
}

pub fn description(value: &str) -> Result<String> {
    text("description", value, 200)
}

pub fn notes(value: Option<&str>) -> Result<Option<String>> {
    opt_text("notes", value, 2000)
}

pub fn id(path: &str, value: i64) -> Result<i64> {
    if value <= 0 {
        return Err(AppError::field(path, msg::INVALID_DATA));
    }
    Ok(value)
}

pub fn cents(path: &str, value: i64) -> Result<i64> {
    if value.abs() > MAX_ABS_CENTS {
        return Err(AppError::field(path, msg::AMOUNT_OUT_OF_RANGE));
    }
    Ok(value)
}

pub fn positive_cents(path: &str, value: i64) -> Result<i64> {
    if value <= 0 {
        return Err(AppError::field(path, msg::AMOUNT_POSITIVE));
    }
    cents(path, value)
}

pub fn non_negative_cents(path: &str, value: i64) -> Result<i64> {
    if value < 0 {
        return Err(AppError::field(path, msg::AMOUNT_OUT_OF_RANGE));
    }
    cents(path, value)
}

pub fn int_range(path: &str, value: i64, min: i64, max: i64) -> Result<i64> {
    if value < min || value > max {
        return Err(AppError::field(path, msg::INVALID_NUMBER));
    }
    Ok(value)
}

pub fn date(path: &str, value: &str) -> Result<String> {
    if !is_iso_date(value) {
        return Err(AppError::field(path, msg::INVALID_DATE));
    }
    Ok(value.to_string())
}

pub fn opt_date(path: &str, value: Option<&str>) -> Result<Option<String>> {
    value.map(|v| date(path, v)).transpose()
}

pub fn month(path: &str, value: &str) -> Result<String> {
    if !is_iso_month(value) {
        return Err(AppError::field(path, msg::INVALID_MONTH));
    }
    Ok(value.to_string())
}

pub fn one_of(path: &str, value: &str, allowed: &[&str]) -> Result<String> {
    if !allowed.contains(&value) {
        return Err(AppError::field(path, msg::INVALID_OPTION));
    }
    Ok(value.to_string())
}

pub const COLORS: &[&str] =
    &["slate", "red", "orange", "amber", "lime", "emerald", "teal", "sky", "blue", "indigo", "violet", "pink"];

pub const ICONS: &[&str] = &[
    "tag",
    "home",
    "zap",
    "droplet",
    "flame",
    "wifi",
    "phone",
    "shopping-cart",
    "utensils",
    "coffee",
    "car",
    "bus",
    "fuel",
    "heart-pulse",
    "shield",
    "shirt",
    "film",
    "plane",
    "gift",
    "graduation-cap",
    "baby",
    "dog",
    "dumbbell",
    "book",
    "receipt",
    "briefcase",
    "banknote",
    "piggy-bank",
    "landmark",
    "wrench",
    "sparkles",
];

pub fn color(value: &str) -> Result<String> {
    one_of("color", value, COLORS)
}

pub fn icon(value: &str) -> Result<String> {
    one_of("icon", value, ICONS)
}

pub fn password(path: &str, value: &str) -> Result<String> {
    let n = len(value);
    if n < 8 {
        return Err(AppError::field(path, msg::min_length(8)));
    }
    if n > 256 {
        return Err(AppError::field(path, msg::TEXT_TOO_LONG));
    }
    Ok(value.to_string())
}

pub fn is_uuid(value: &str) -> bool {
    uuid::Uuid::parse_str(value).is_ok() && value.len() == 36
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Debug, Deserialize)]
    #[allow(dead_code)]
    struct Sample {
        amount: i64,
        nested: Nested,
    }
    #[derive(Debug, Deserialize)]
    #[allow(dead_code)]
    struct Nested {
        kind: String,
    }

    #[test]
    fn reports_the_failing_path() {
        let err = parse::<Sample>(serde_json::json!({ "amount": 1.5, "nested": { "kind": "x" } })).unwrap_err();
        assert!(err.details.unwrap().contains_key("amount"));
        let err = parse::<Sample>(serde_json::json!({ "amount": 1, "nested": { "kind": 3 } })).unwrap_err();
        assert!(err.details.unwrap().contains_key("nested.kind"));
    }

    #[test]
    fn validates_scalars() {
        assert_eq!(name("name", "  Banco  ").unwrap(), "Banco");
        assert_eq!(name("name", "   ").unwrap_err().message, msg::NAME_REQUIRED);
        assert!(name("name", &"x".repeat(61)).is_err());
        assert!(positive_cents("a", 0).is_err());
        assert!(cents("a", MAX_ABS_CENTS + 1).is_err());
        assert!(date("d", "2024-02-30").is_err());
        assert!(month("m", "2024-13").is_err());
        assert!(color("purple").is_err());
        assert!(is_uuid("6f9619ff-8b86-4011-b42d-00cf4fc964ff"));
        assert!(!is_uuid("nope"));
    }
}
