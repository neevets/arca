//! The database is encrypted with a random 256-bit "data key". The keystore file keeps that
//! key wrapped in one of these ways:
//! - `os`: encrypted by the operating system (DPAPI on Windows).
//! - `password`: AES-256-GCM with a key derived from the master password (scrypt).
//! - `none`: plain. Only when the OS offers no protection; the UI warns about it.
//!
//! Switching modes only re-wraps the data key: the database itself is not re-encrypted.

use std::fs;
use std::path::Path;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use super::aead::{derive_key, open, random_bytes, seal, ScryptParams, Sealed};
use crate::error::{AppError, Result};
use crate::messages as msg;

pub type DataKey = Zeroizing<[u8; 32]>;

/// OS-level secret protection (DPAPI on Windows). Implemented by the desktop shell.
pub trait OsProtector: Send + Sync {
    fn is_available(&self) -> bool;
    /// Mechanism name; `unavailable` means there is no real protection.
    fn backend(&self) -> String;
    fn encrypt(&self, plain: &[u8]) -> Result<Vec<u8>>;
    fn decrypt(&self, cipher: &[u8]) -> Result<Zeroizing<Vec<u8>>>;
}

/// Used where the platform offers nothing (and in tests).
pub struct NoProtector;

impl OsProtector for NoProtector {
    fn is_available(&self) -> bool {
        false
    }
    fn backend(&self) -> String {
        "unavailable".into()
    }
    fn encrypt(&self, _: &[u8]) -> Result<Vec<u8>> {
        Err(AppError::internal(msg::OS_CANNOT_UNWRAP))
    }
    fn decrypt(&self, _: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
        Err(AppError::internal(msg::OS_CANNOT_UNWRAP))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KeyProtection {
    Os,
    Password,
    None,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum KeystoreFile {
    Os { version: u32, wrapped: String },
    None { version: u32, key: String },
    Password { version: u32, salt: String, iv: String, tag: String, wrapped: String, kdf: ScryptParams },
}

impl KeystoreFile {
    pub fn mode(&self) -> KeyProtection {
        match self {
            Self::Os { .. } => KeyProtection::Os,
            Self::None { .. } => KeyProtection::None,
            Self::Password { .. } => KeyProtection::Password,
        }
    }
}

const AAD: &[u8] = b"arca-keystore-v1";

pub fn read_keystore(path: &Path) -> Result<Option<KeystoreFile>> {
    if !path.exists() {
        return Ok(None);
    }
    let text = fs::read_to_string(path)?;
    serde_json::from_str(&text).map(Some).map_err(|_| AppError::internal(msg::KEYSTORE_DAMAGED))
}

/// Atomic write: a power cut never leaves a half-written keystore.
pub fn write_keystore(path: &Path, ks: &KeystoreFile) -> Result<()> {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(ks)?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600))?;
    }
    fs::rename(&tmp, path)?;
    Ok(())
}

pub fn new_data_key() -> DataKey {
    Zeroizing::new(random_bytes::<32>())
}

pub fn wrap_with_os(key: &[u8; 32], protector: &dyn OsProtector) -> Result<KeystoreFile> {
    if !protector.is_available() {
        return Ok(KeystoreFile::None { version: 1, key: B64.encode(key) });
    }
    Ok(KeystoreFile::Os { version: 1, wrapped: B64.encode(protector.encrypt(key)?) })
}

pub fn wrap_with_password(key: &[u8; 32], password: &str, kdf: ScryptParams) -> Result<KeystoreFile> {
    let salt = random_bytes::<16>();
    let kek = derive_key(password, &salt, kdf)?;
    let sealed = seal(&kek, key, AAD, None)?;
    Ok(KeystoreFile::Password {
        version: 1,
        salt: B64.encode(salt),
        iv: B64.encode(sealed.iv),
        tag: B64.encode(sealed.tag),
        wrapped: B64.encode(&sealed.ciphertext),
        kdf,
    })
}

fn decode<const N: usize>(value: &str) -> Result<[u8; N]> {
    B64.decode(value).ok().and_then(|v| v.try_into().ok()).ok_or_else(|| AppError::internal(msg::KEYSTORE_DAMAGED))
}

pub fn unwrap_key(ks: &KeystoreFile, protector: &dyn OsProtector, password: Option<&str>) -> Result<DataKey> {
    let bytes: Zeroizing<Vec<u8>> = match ks {
        KeystoreFile::None { key, .. } => {
            Zeroizing::new(B64.decode(key).map_err(|_| AppError::internal(msg::KEYSTORE_DAMAGED))?)
        }
        KeystoreFile::Os { wrapped, .. } => {
            if !protector.is_available() {
                return Err(AppError::internal(msg::OS_CANNOT_UNWRAP));
            }
            let cipher = B64.decode(wrapped).map_err(|_| AppError::internal(msg::KEYSTORE_DAMAGED))?;
            protector.decrypt(&cipher)?
        }
        KeystoreFile::Password { salt, iv, tag, wrapped, kdf, .. } => {
            let password = password.ok_or_else(AppError::locked)?;
            let salt = B64.decode(salt).map_err(|_| AppError::internal(msg::KEYSTORE_DAMAGED))?;
            let kek = derive_key(password, &salt, *kdf)?;
            let sealed = Sealed {
                iv: decode::<12>(iv)?,
                tag: decode::<16>(tag)?,
                ciphertext: B64.decode(wrapped).map_err(|_| AppError::internal(msg::KEYSTORE_DAMAGED))?,
            };
            open(&kek, &sealed, AAD)?
        }
    };
    let arr: [u8; 32] = bytes.as_slice().try_into().map_err(|_| AppError::internal(msg::KEYSTORE_DAMAGED))?;
    Ok(Zeroizing::new(arr))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::crypto::aead::TEST_SCRYPT;
    use crate::error::ErrorCode;

    /// Reversible fake of the OS protector (XOR), to test the `os` mode without an OS.
    pub struct FakeOs(pub bool);

    impl OsProtector for FakeOs {
        fn is_available(&self) -> bool {
            self.0
        }
        fn backend(&self) -> String {
            "fake".into()
        }
        fn encrypt(&self, plain: &[u8]) -> Result<Vec<u8>> {
            Ok(plain.iter().map(|b| b ^ 0x5a).collect())
        }
        fn decrypt(&self, cipher: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
            Ok(Zeroizing::new(cipher.iter().map(|b| b ^ 0x5a).collect()))
        }
    }

    #[test]
    fn wraps_with_os_or_falls_back_to_none() {
        let key = new_data_key();
        let os = wrap_with_os(&key, &FakeOs(true)).unwrap();
        assert_eq!(os.mode(), KeyProtection::Os);
        assert_eq!(*unwrap_key(&os, &FakeOs(true), None).unwrap(), *key);
        assert_eq!(unwrap_key(&os, &FakeOs(false), None).unwrap_err().code, ErrorCode::Internal);
        let none = wrap_with_os(&key, &FakeOs(false)).unwrap();
        assert_eq!(none.mode(), KeyProtection::None);
        assert_eq!(*unwrap_key(&none, &NoProtector, None).unwrap(), *key);
    }

    #[test]
    fn password_mode_requires_the_right_password() {
        let key = new_data_key();
        let ks = wrap_with_password(&key, "contraseña maestra", TEST_SCRYPT).unwrap();
        assert_eq!(unwrap_key(&ks, &NoProtector, None).unwrap_err().code, ErrorCode::Locked);
        assert_eq!(unwrap_key(&ks, &NoProtector, Some("mal")).unwrap_err().code, ErrorCode::WrongPassword);
        assert_eq!(*unwrap_key(&ks, &NoProtector, Some("contraseña maestra")).unwrap(), *key);
        let text = serde_json::to_string(&ks).unwrap();
        assert!(text.contains("\"mode\":\"password\""));
        let back: KeystoreFile = serde_json::from_str(&text).unwrap();
        assert_eq!(back.mode(), KeyProtection::Password);
    }

    #[test]
    fn keystore_file_is_written_atomically() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("keystore.json");
        assert!(read_keystore(&path).unwrap().is_none());
        let ks = wrap_with_os(&new_data_key(), &NoProtector).unwrap();
        write_keystore(&path, &ks).unwrap();
        assert_eq!(read_keystore(&path).unwrap().unwrap().mode(), KeyProtection::None);
        assert!(!dir.path().join("keystore.json.tmp").exists());
    }
}
