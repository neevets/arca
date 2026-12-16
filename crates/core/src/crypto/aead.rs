//! Established primitives only (RustCrypto): scrypt to derive keys from passwords and
//! AES-256-GCM for authenticated encryption. No home-made cryptography.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;
use zeroize::Zeroizing;

use crate::error::{AppError, Result};
use crate::messages as msg;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[allow(non_snake_case)]
pub struct ScryptParams {
    pub N: u64,
    pub r: u32,
    pub p: u32,
}

/// ~128 MiB and a few hundred milliseconds: a reasonable cost for a desktop app.
pub const DEFAULT_SCRYPT: ScryptParams = ScryptParams { N: 1 << 17, r: 8, p: 1 };
/// Cheap parameters for tests only.
pub const TEST_SCRYPT: ScryptParams = ScryptParams { N: 1 << 10, r: 8, p: 1 };

pub fn derive_key(password: &str, salt: &[u8], params: ScryptParams) -> Result<Zeroizing<[u8; 32]>> {
    if !params.N.is_power_of_two()
        || params.N < 2
        || params.N > (1 << 20)
        || params.r == 0
        || params.r > 32
        || params.p == 0
        || params.p > 16
    {
        return Err(AppError::validation(msg::BACKUP_DAMAGED));
    }
    let log_n = params.N.trailing_zeros() as u8;
    let scrypt_params =
        scrypt::Params::new(log_n, params.r, params.p, 32).map_err(|e| AppError::unexpected("scrypt params", e))?;
    let normalized: String = password.nfc().collect();
    let mut key = Zeroizing::new([0u8; 32]);
    scrypt::scrypt(normalized.as_bytes(), salt, &scrypt_params, key.as_mut())
        .map_err(|e| AppError::unexpected("scrypt", e))?;
    Ok(key)
}

pub struct Sealed {
    pub iv: [u8; 12],
    pub ciphertext: Vec<u8>,
    pub tag: [u8; 16],
}

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut out = [0u8; N];
    rand::rngs::OsRng.fill_bytes(&mut out);
    out
}

/// AES-256-GCM. The IV must be unique per key: a random 96-bit IV by default.
pub fn seal(key: &[u8; 32], plaintext: &[u8], aad: &[u8], iv: Option<[u8; 12]>) -> Result<Sealed> {
    let iv = iv.unwrap_or_else(random_bytes::<12>);
    let cipher = Aes256Gcm::new(key.into());
    let mut out = cipher
        .encrypt(Nonce::from_slice(&iv), Payload { msg: plaintext, aad })
        .map_err(|_| AppError::internal(msg::UNEXPECTED))?;
    let tag_start = out.len() - 16;
    let mut tag = [0u8; 16];
    tag.copy_from_slice(&out[tag_start..]);
    out.truncate(tag_start);
    Ok(Sealed { iv, ciphertext: out, tag })
}

pub fn open(key: &[u8; 32], sealed: &Sealed, aad: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let cipher = Aes256Gcm::new(key.into());
    let mut combined = sealed.ciphertext.clone();
    combined.extend_from_slice(&sealed.tag);
    cipher
        .decrypt(Nonce::from_slice(&sealed.iv), Payload { msg: &combined, aad })
        .map(Zeroizing::new)
        .map_err(|_| AppError::wrong_password(msg::WRONG_PASSWORD_OR_DAMAGED))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seals_and_opens_with_authentication() {
        let key = [1u8; 32];
        let sealed = seal(&key, b"hola", b"aad", None).unwrap();
        assert_eq!(&open(&key, &sealed, b"aad").unwrap()[..], b"hola");
        assert!(open(&key, &sealed, b"other").is_err());
        assert!(open(&[2u8; 32], &sealed, b"aad").is_err());
        let mut tampered = Sealed { iv: sealed.iv, ciphertext: sealed.ciphertext.clone(), tag: sealed.tag };
        tampered.ciphertext[0] ^= 1;
        assert!(open(&key, &tampered, b"aad").is_err());
    }

    #[test]
    fn derives_the_same_key_for_equivalent_unicode() {
        let salt = [3u8; 16];
        let a = derive_key("contrase\u{00f1}a", &salt, TEST_SCRYPT).unwrap();
        let b = derive_key("contrasen\u{0303}a", &salt, TEST_SCRYPT).unwrap();
        assert_eq!(*a, *b);
        let c = derive_key("otra", &salt, TEST_SCRYPT).unwrap();
        assert_ne!(*a, *c);
    }
}
