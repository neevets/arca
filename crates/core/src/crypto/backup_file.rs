//! Backup file format:
//!   "ARCABK01" | u32 BE header length | JSON header | ciphertext | GCM tag (16 bytes)
//! The header is authenticated as AAD, so it cannot be altered without decryption failing.
//! The payload is gzip-compressed before encryption.

use std::io::{Read, Write};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use serde::{Deserialize, Serialize};

use super::aead::{derive_key, open, random_bytes, seal, ScryptParams, Sealed};
use crate::error::{AppError, Result};
use crate::messages as msg;

const MAGIC: &[u8; 8] = b"ARCABK01";
const TAG_LENGTH: usize = 16;
pub const MIN_BACKUP_PASSWORD: usize = 8;
/// Upper bound for the decompressed payload, to refuse decompression bombs.
const MAX_PAYLOAD: u64 = 2 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Kdf {
    pub name: String,
    #[serde(rename = "N")]
    pub n: u64,
    pub r: u32,
    pub p: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupHeader {
    pub format: u32,
    pub kdf: Kdf,
    pub salt: String,
    pub iv: String,
    pub created_at: String,
    pub app_version: String,
    pub schema_version: i64,
}

pub struct BackupMeta<'a> {
    pub app_version: &'a str,
    pub schema_version: i64,
    pub created_at: &'a str,
}

pub fn encrypt_backup(payload: &[u8], password: &str, meta: BackupMeta<'_>, kdf: ScryptParams) -> Result<Vec<u8>> {
    if password.chars().count() < MIN_BACKUP_PASSWORD {
        return Err(AppError::validation(msg::backup_password_too_short(MIN_BACKUP_PASSWORD)));
    }
    let salt = random_bytes::<16>();
    let key = derive_key(password, &salt, kdf)?;
    let iv = random_bytes::<12>();
    let header = BackupHeader {
        format: 1,
        kdf: Kdf { name: "scrypt".into(), n: kdf.N, r: kdf.r, p: kdf.p },
        salt: B64.encode(salt),
        iv: B64.encode(iv),
        created_at: meta.created_at.to_string(),
        app_version: meta.app_version.to_string(),
        schema_version: meta.schema_version,
    };
    let header_bytes = serde_json::to_vec(&header)?;
    let mut gz = GzEncoder::new(Vec::new(), Compression::default());
    gz.write_all(payload)?;
    let compressed = gz.finish()?;
    let sealed = seal(&key, &compressed, &header_bytes, Some(iv))?;

    let mut out = Vec::with_capacity(MAGIC.len() + 4 + header_bytes.len() + sealed.ciphertext.len() + TAG_LENGTH);
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(header_bytes.len() as u32).to_be_bytes());
    out.extend_from_slice(&header_bytes);
    out.extend_from_slice(&sealed.ciphertext);
    out.extend_from_slice(&sealed.tag);
    Ok(out)
}

pub struct ParsedBackup<'a> {
    pub header: BackupHeader,
    pub header_bytes: &'a [u8],
    pub body: &'a [u8],
}

pub fn read_backup_header(file: &[u8]) -> Result<ParsedBackup<'_>> {
    if file.len() < MAGIC.len() + 4 + TAG_LENGTH || &file[..MAGIC.len()] != MAGIC {
        return Err(AppError::validation(msg::NOT_A_BACKUP));
    }
    let len = u32::from_be_bytes(file[8..12].try_into().expect("4 bytes")) as usize;
    let start = MAGIC.len() + 4;
    if len > 64 * 1024 || start + len + TAG_LENGTH > file.len() {
        return Err(AppError::validation(msg::BACKUP_DAMAGED));
    }
    let header_bytes = &file[start..start + len];
    let header: BackupHeader =
        serde_json::from_slice(header_bytes).map_err(|_| AppError::validation(msg::BACKUP_DAMAGED))?;
    if header.format != 1 || header.kdf.name != "scrypt" {
        return Err(AppError::validation(msg::BACKUP_DAMAGED));
    }
    Ok(ParsedBackup { header, header_bytes, body: &file[start + len..] })
}

pub fn decrypt_backup(file: &[u8], password: &str) -> Result<(BackupHeader, Vec<u8>)> {
    let parsed = read_backup_header(file)?;
    let h = &parsed.header;
    let salt = B64.decode(&h.salt).map_err(|_| AppError::validation(msg::BACKUP_DAMAGED))?;
    let iv: [u8; 12] = B64
        .decode(&h.iv)
        .ok()
        .and_then(|v| v.try_into().ok())
        .ok_or_else(|| AppError::validation(msg::BACKUP_DAMAGED))?;
    let key = derive_key(password, &salt, ScryptParams { N: h.kdf.n, r: h.kdf.r, p: h.kdf.p })?;
    let split = parsed.body.len() - TAG_LENGTH;
    let mut tag = [0u8; 16];
    tag.copy_from_slice(&parsed.body[split..]);
    let sealed = Sealed { iv, ciphertext: parsed.body[..split].to_vec(), tag };
    let compressed = open(&key, &sealed, parsed.header_bytes)?;
    let mut payload = Vec::new();
    GzDecoder::new(&compressed[..])
        .take(MAX_PAYLOAD)
        .read_to_end(&mut payload)
        .map_err(|_| AppError::validation(msg::BACKUP_DAMAGED))?;
    Ok((parsed.header.clone(), payload))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::aead::TEST_SCRYPT;
    use crate::error::ErrorCode;

    fn meta() -> BackupMeta<'static> {
        BackupMeta { app_version: "0.1.0", schema_version: 1, created_at: "2024-06-15T10:00:00.000Z" }
    }

    #[test]
    fn round_trips_and_rejects_wrong_password_or_tampering() {
        let file = encrypt_backup(b"{\"datos\":1}", "frase segura", meta(), TEST_SCRYPT).unwrap();
        assert!(file.starts_with(MAGIC));
        let (header, payload) = decrypt_backup(&file, "frase segura").unwrap();
        assert_eq!(payload, b"{\"datos\":1}");
        assert_eq!(header.schema_version, 1);
        assert_eq!(decrypt_backup(&file, "otra frase").unwrap_err().code, ErrorCode::WrongPassword);

        // The header is authenticated: changing it breaks decryption.
        let mut tampered = file.clone();
        let pos = tampered.windows(5).position(|w| w == b"0.1.0").unwrap();
        tampered[pos] = b'9';
        assert!(decrypt_backup(&tampered, "frase segura").is_err());
    }

    #[test]
    fn rejects_short_passwords_and_foreign_files() {
        assert_eq!(encrypt_backup(b"x", "corta", meta(), TEST_SCRYPT).unwrap_err().code, ErrorCode::Validation);
        assert_eq!(
            decrypt_backup(b"not a backup at all, really", "frase segura").unwrap_err().message,
            msg::NOT_A_BACKUP
        );
    }
}
