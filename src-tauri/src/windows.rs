//! Windows-only pieces: protecting the data key with DPAPI and printing the WebView2 page
//! to PDF. Both use the operating system's own implementations; nothing is hand-rolled.

use std::path::Path;
use std::sync::mpsc::Sender;

use arca_core::crypto::keystore::OsProtector;
use arca_core::error::{AppError, Result};
use arca_core::messages as msg;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Controller, ICoreWebView2Environment, ICoreWebView2Environment6, ICoreWebView2_7,
    COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT,
};
use webview2_com::PrintToPdfCompletedHandler;
use windows::Win32::Foundation::{LocalFree, HLOCAL};
use windows::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};
use windows_core::{Interface, HSTRING, PCWSTR};
use zeroize::Zeroizing;

/// Extra entropy so other programs of the same user cannot unwrap the key by calling DPAPI
/// on the keystore without knowing it belongs to Arca.
const ENTROPY: &[u8] = b"es.arca.finanzas/keystore/v1";

/// DPAPI, scoped to the current Windows user.
pub struct Dpapi;

fn blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
    CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 }
}

/// Copies a DPAPI output buffer, wipes it and frees it.
///
/// # Safety
/// `out` must be a buffer allocated by DPAPI and not freed yet.
unsafe fn take(out: CRYPT_INTEGER_BLOB) -> Zeroizing<Vec<u8>> {
    let len = out.cbData as usize;
    let copy = Zeroizing::new(unsafe { std::slice::from_raw_parts(out.pbData, len) }.to_vec());
    unsafe {
        std::ptr::write_bytes(out.pbData, 0, len);
        LocalFree(Some(HLOCAL(out.pbData.cast())));
    }
    copy
}

impl OsProtector for Dpapi {
    fn is_available(&self) -> bool {
        true
    }

    fn backend(&self) -> String {
        "dpapi".into()
    }

    fn encrypt(&self, plain: &[u8]) -> Result<Vec<u8>> {
        let (input, entropy) = (blob(plain), blob(ENTROPY));
        let mut out = CRYPT_INTEGER_BLOB::default();
        unsafe {
            CryptProtectData(&input, PCWSTR::null(), Some(&entropy), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)
                .map_err(|_| AppError::internal(msg::OS_CANNOT_UNWRAP))?;
            Ok(take(out).to_vec())
        }
    }

    fn decrypt(&self, cipher: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
        let (input, entropy) = (blob(cipher), blob(ENTROPY));
        let mut out = CRYPT_INTEGER_BLOB::default();
        unsafe {
            CryptUnprotectData(&input, None, Some(&entropy), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)
                .map_err(|_| AppError::internal(msg::OS_CANNOT_UNWRAP))?;
            Ok(take(out))
        }
    }
}

/// Starts printing the current page to an A4 PDF at `path`. Must run on the UI thread;
/// `done` receives whether the file was written.
pub fn print_to_pdf(
    controller: &ICoreWebView2Controller,
    environment: &ICoreWebView2Environment,
    path: &Path,
    done: Sender<bool>,
) -> windows_core::Result<()> {
    unsafe {
        let webview: ICoreWebView2_7 = controller.CoreWebView2()?.cast()?;
        let settings = environment.cast::<ICoreWebView2Environment6>()?.CreatePrintSettings()?;
        settings.SetOrientation(COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT)?;
        // A4, in inches.
        settings.SetPageWidth(8.27)?;
        settings.SetPageHeight(11.69)?;
        settings.SetShouldPrintBackgrounds(true)?;
        let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, ok| {
            let _ = done.send(result.is_ok() && ok);
            Ok(())
        }));
        webview.PrintToPdf(&HSTRING::from(path.as_os_str()), &settings, &handler)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dpapi_round_trip() {
        let key = [7u8; 32];
        let wrapped = Dpapi.encrypt(&key).unwrap();
        assert_ne!(&wrapped[..], &key[..]);
        assert_eq!(&Dpapi.decrypt(&wrapped).unwrap()[..], &key[..]);
        // Tampered data is rejected by the OS.
        let mut tampered = wrapped.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 1;
        assert!(Dpapi.decrypt(&tampered).is_err());
    }
}
