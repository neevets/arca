//! Screen-lock PIN. It only hides the interface: it does NOT encrypt anything. Stored as a
//! salted scrypt hash; failed attempts are rate limited.

use std::time::Duration;
use web_time::Instant;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use subtle::ConstantTimeEq;

use crate::crypto::aead::random_bytes;
use crate::db::Ctx;
use crate::error::{AppError, Result};
use crate::messages as msg;
use crate::modules::settings;

const LOG_N: u8 = 14;
const MAX_ATTEMPTS: u32 = 5;
const LOCKOUT: Duration = Duration::from_secs(30);

fn scrypt_hash(pin: &str, salt: &[u8], log_n: u8, len: usize) -> Option<Vec<u8>> {
    let params = scrypt::Params::new(log_n, 8, 1, len).ok()?;
    let mut out = vec![0u8; len];
    scrypt::scrypt(pin.as_bytes(), salt, &params, &mut out).ok()?;
    Some(out)
}

pub fn hash_pin(pin: &str) -> String {
    let salt = random_bytes::<16>();
    let hash = scrypt_hash(pin, &salt, LOG_N, 32).expect("valid scrypt parameters");
    format!("scrypt${}${}${}", 1u32 << LOG_N, B64.encode(salt), B64.encode(hash))
}

pub fn check_pin(pin: &str, stored: &str) -> bool {
    let parts: Vec<&str> = stored.split('$').collect();
    let ["scrypt", n, salt, hash] = parts[..] else { return false };
    let Ok(n) = n.parse::<u64>() else { return false };
    if !n.is_power_of_two() || !(2..=(1 << 20)).contains(&n) {
        return false;
    }
    let (Ok(salt), Ok(expected)) = (B64.decode(salt), B64.decode(hash)) else { return false };
    if expected.is_empty() || expected.len() > 64 {
        return false;
    }
    match scrypt_hash(pin, &salt, n.trailing_zeros() as u8, expected.len()) {
        Some(actual) => actual.ct_eq(&expected).into(),
        None => false,
    }
}

pub fn is_valid_pin(pin: &str) -> bool {
    (4..=8).contains(&pin.len()) && pin.bytes().all(|b| b.is_ascii_digit())
}

/// Failed-attempt counter. Lives in memory only, for the open session.
#[derive(Default)]
pub struct PinLock {
    failures: u32,
    locked_until: Option<Instant>,
}

impl PinLock {
    pub fn enabled(ctx: &Ctx) -> Result<bool> {
        Ok(settings::lock(ctx)?.pin_hash.is_some())
    }

    pub fn set_pin(ctx: &Ctx, pin: Option<&str>) -> Result<()> {
        if pin.is_some_and(|p| !is_valid_pin(p)) {
            return Err(AppError::field("pin", msg::PIN_FORMAT));
        }
        let mut lock = settings::lock(ctx)?;
        lock.pin_hash = pin.map(hash_pin);
        settings::set_lock(ctx, &lock)
    }

    pub fn set_auto_lock(ctx: &Ctx, minutes: i64) -> Result<()> {
        let mut lock = settings::lock(ctx)?;
        lock.auto_lock_minutes = minutes;
        settings::set_lock(ctx, &lock)
    }

    pub fn verify(&mut self, ctx: &Ctx, pin: &str, now: Instant) -> Result<bool> {
        let Some(stored) = settings::lock(ctx)?.pin_hash else { return Ok(true) };
        if let Some(until) = self.locked_until.filter(|u| now < *u) {
            let seconds = (until - now).as_millis().div_ceil(1000) as u64;
            return Err(AppError::rule(msg::too_many_pin_attempts(seconds)));
        }
        if check_pin(pin, &stored) {
            self.failures = 0;
            return Ok(true);
        }
        self.failures += 1;
        if self.failures >= MAX_ATTEMPTS {
            self.failures = 0;
            self.locked_until = Some(now + LOCKOUT);
        }
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_and_checks() {
        let h = hash_pin("1234");
        assert!(h.starts_with("scrypt$16384$"));
        assert!(check_pin("1234", &h));
        assert!(!check_pin("1235", &h));
        assert!(!check_pin("1234", "plain$1$2$3"));
        assert!(!check_pin("1234", "scrypt$3$AA==$AA=="));
    }

    #[test]
    fn validates_format() {
        assert!(is_valid_pin("0000"));
        assert!(is_valid_pin("12345678"));
        assert!(!is_valid_pin("123"));
        assert!(!is_valid_pin("12a4"));
    }
}
