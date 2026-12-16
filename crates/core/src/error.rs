//! Application errors. Every failure that reaches the UI is an [`AppError`] with a stable
//! code and a message already written for the end user (see [`crate::messages`]).

use std::collections::BTreeMap;
use std::fmt;

use serde::Serialize;

use crate::messages as msg;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    Validation,
    NotFound,
    Conflict,
    BusinessRule,
    Locked,
    WrongPassword,
    Cancelled,
    Internal,
}

#[derive(Debug, Clone, Serialize)]
pub struct AppError {
    pub code: ErrorCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<BTreeMap<String, String>>,
}

pub type Result<T, E = AppError> = std::result::Result<T, E>;

impl AppError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), details: None }
    }

    pub fn validation(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Validation, message)
    }

    /// Validation error attached to one input field (`path` uses dots: `mapping.amount`).
    pub fn field(path: &str, message: impl Into<String>) -> Self {
        let message = message.into();
        let mut details = BTreeMap::new();
        details.insert(if path.is_empty() { "_".into() } else { path.to_string() }, message.clone());
        Self { code: ErrorCode::Validation, message, details: Some(details) }
    }

    pub fn rule(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::BusinessRule, message)
    }

    /// `what` is the user-facing noun with its article, e.g. "la cuenta".
    pub fn not_found(what: &str) -> Self {
        Self::new(ErrorCode::NotFound, msg::not_found(what))
    }

    pub fn locked() -> Self {
        Self::new(ErrorCode::Locked, msg::ENTER_PASSWORD)
    }

    pub fn wrong_password(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::WrongPassword, message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Internal, message)
    }

    /// Unexpected failure: logs the cause and returns a generic message without internals.
    pub fn unexpected(context: &str, cause: impl fmt::Display) -> Self {
        eprintln!("[arca] unexpected error in {context}: {cause}");
        Self::internal(msg::UNEXPECTED)
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}: {}", self.code, self.message)
    }
}

impl std::error::Error for AppError {}

impl From<rusqlite::Error> for AppError {
    fn from(err: rusqlite::Error) -> Self {
        if let rusqlite::Error::SqliteFailure(e, ref detail) = err {
            if e.code == rusqlite::ErrorCode::ConstraintViolation {
                eprintln!("[arca] database constraint failed: {}", detail.as_deref().unwrap_or(""));
                return Self::validation(msg::INVALID_DATA_TO_SAVE);
            }
        }
        Self::unexpected("database", err)
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        Self::unexpected("file system", err)
    }
}

impl From<serde_json::Error> for AppError {
    fn from(err: serde_json::Error) -> Self {
        Self::unexpected("json", err)
    }
}

/// True when a SQLite error is a foreign-key violation (used to explain blocked deletes).
pub fn is_foreign_key_violation(err: &rusqlite::Error) -> bool {
    matches!(err, rusqlite::Error::SqliteFailure(e, _)
        if e.extended_code.get() == rusqlite::ffi::SQLITE_CONSTRAINT_FOREIGNKEY)
}
