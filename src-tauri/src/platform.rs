//! The engine's view of the desktop: native dialogs, the default app for a file, PDF printing,
//! well-known folders and self-updates, implemented with Tauri and its official plugins.

use std::path::{Path, PathBuf};
use std::sync::Arc;
#[cfg(windows)]
use std::time::Duration;

use arca_core::error::{AppError, Result};
use arca_core::messages as msg;
use arca_core::platform::{FileFilter, Platform, UpdateStatus};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};
use tauri_plugin_opener::OpenerExt;

use crate::updates::Updates;
use crate::MAIN_WINDOW;

pub struct TauriPlatform {
    handle: AppHandle,
    updates: Arc<Updates>,
}

impl TauriPlatform {
    pub fn new(handle: AppHandle, updates: Arc<Updates>) -> Self {
        Self { handle, updates }
    }

    /// A dialog that is modal to the main window.
    fn dialog(&self, title: &str, filters: &[FileFilter]) -> FileDialogBuilder<tauri::Wry> {
        let mut builder = self.handle.dialog().file().set_title(title);
        if let Some(window) = self.handle.get_webview_window(MAIN_WINDOW) {
            builder = builder.set_parent(&window);
        }
        for filter in filters {
            let extensions: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
            builder = builder.add_filter(&filter.name, &extensions);
        }
        builder
    }

    fn home(&self) -> PathBuf {
        self.handle.path().home_dir().unwrap_or_else(|_| std::env::temp_dir())
    }
}

impl Platform for TauriPlatform {
    fn open_files(
        &self,
        title: &str,
        default_dir: Option<&Path>,
        filters: &[FileFilter],
        multiple: bool,
    ) -> Vec<PathBuf> {
        let mut builder = self.dialog(title, filters);
        if let Some(dir) = default_dir.filter(|d| d.is_dir()) {
            builder = builder.set_directory(dir);
        }
        let picked =
            if multiple { builder.blocking_pick_files() } else { builder.blocking_pick_file().map(|f| vec![f]) };
        picked.unwrap_or_default().into_iter().filter_map(|f| f.into_path().ok()).collect()
    }

    fn pick_folder(&self, title: &str, default_dir: Option<&Path>) -> Option<PathBuf> {
        let mut builder = self.dialog(title, &[]);
        if let Some(dir) = default_dir.filter(|d| d.is_dir()) {
            builder = builder.set_directory(dir);
        }
        builder.blocking_pick_folder().and_then(|f| f.into_path().ok())
    }

    fn save_file(&self, title: &str, default_path: &Path, filters: &[FileFilter]) -> Option<PathBuf> {
        let mut builder = self.dialog(title, filters);
        if let Some(dir) = default_path.parent().filter(|d| d.is_dir()) {
            builder = builder.set_directory(dir);
        }
        if let Some(name) = default_path.file_name() {
            builder = builder.set_file_name(name.to_string_lossy());
        }
        builder.blocking_save_file().and_then(|f| f.into_path().ok())
    }

    fn open_path(&self, path: &Path) -> bool {
        self.handle.opener().open_path(path.to_string_lossy(), None::<&str>).is_ok()
    }

    #[cfg(windows)]
    fn print_to_pdf(&self, path: &Path) -> Result<()> {
        let window =
            self.handle.get_webview_window(MAIN_WINDOW).ok_or_else(|| AppError::internal(msg::PDF_NOT_SUPPORTED))?;
        let (tx, rx) = std::sync::mpsc::channel();
        let target = path.to_path_buf();
        window
            .with_webview(move |webview| {
                if crate::windows::print_to_pdf(&webview.controller(), &webview.environment(), &target, tx.clone())
                    .is_err()
                {
                    let _ = tx.send(false);
                }
            })
            .map_err(|_| AppError::internal(msg::PDF_NOT_SUPPORTED))?;
        match rx.recv_timeout(Duration::from_secs(120)) {
            Ok(true) => Ok(()),
            _ => Err(AppError::internal(msg::PDF_NOT_SUPPORTED)),
        }
    }

    #[cfg(not(windows))]
    fn print_to_pdf(&self, _: &Path) -> Result<()> {
        Err(AppError::internal(msg::PDF_NOT_SUPPORTED))
    }

    fn documents_dir(&self) -> PathBuf {
        self.handle.path().document_dir().unwrap_or_else(|_| self.home())
    }

    fn downloads_dir(&self) -> PathBuf {
        self.handle.path().download_dir().unwrap_or_else(|_| self.home())
    }

    fn update_status(&self) -> UpdateStatus {
        self.updates.status()
    }

    fn check_for_update(&self) -> UpdateStatus {
        self.updates.check()
    }

    fn install_update(&self) -> Result<()> {
        self.updates.install_now()
    }
}
