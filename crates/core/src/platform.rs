//! What the engine needs from the desktop shell: native dialogs, opening files with the
//! default app, printing the window to PDF, well-known folders and the app's own updates.
//! The Tauri app implements it; tests use a scripted fake.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::error::{AppError, Result};
use crate::messages as msg;

#[derive(Debug, Clone)]
pub struct FileFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

impl FileFilter {
    pub fn new(name: &str, extensions: &[&str]) -> Self {
        Self { name: name.to_string(), extensions: extensions.iter().map(|e| e.to_string()).collect() }
    }
}

/// Where the app's self-update stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UpdateState {
    /// This copy cannot update itself (development builds, tests, other systems).
    Unsupported,
    /// Nothing has been checked since the app started.
    Idle,
    Checking,
    Downloading,
    /// A new version is downloaded and verified; it installs on restart.
    Ready,
    UpToDate,
    /// The last check failed (usually no connection); the next one tries again.
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub state: UpdateState,
    /// The version found, once there is one.
    pub version: Option<String>,
}

impl UpdateStatus {
    pub fn new(state: UpdateState) -> Self {
        Self { state, version: None }
    }
}

pub trait Platform: Send + Sync {
    /// Native "open" dialog. Empty when cancelled.
    fn open_files(
        &self,
        title: &str,
        default_dir: Option<&Path>,
        filters: &[FileFilter],
        multiple: bool,
    ) -> Vec<PathBuf>;
    /// Native folder picker. None when cancelled.
    fn pick_folder(&self, title: &str, default_dir: Option<&Path>) -> Option<PathBuf>;
    /// Native "save as" dialog. None when cancelled.
    fn save_file(&self, title: &str, default_path: &Path, filters: &[FileFilter]) -> Option<PathBuf>;
    /// Opens a file with its default application. False when no app can open it.
    fn open_path(&self, path: &Path) -> bool;
    /// Prints the app window to an A4 PDF at `path`.
    fn print_to_pdf(&self, path: &Path) -> Result<()>;
    fn documents_dir(&self) -> PathBuf;
    fn downloads_dir(&self) -> PathBuf;
    /// Where the self-update stands. Only the installed app updates itself.
    fn update_status(&self) -> UpdateStatus {
        UpdateStatus::new(UpdateState::Unsupported)
    }
    /// Starts looking for a new version in the background and downloads it when there is
    /// one. Returns at once with the new state.
    fn check_for_update(&self) -> UpdateStatus {
        self.update_status()
    }
    /// Installs the downloaded version and restarts the app. Fails when none is ready.
    fn install_update(&self) -> Result<()> {
        Err(AppError::validation(msg::UPDATE_NOT_READY))
    }
    /// `win32`, `darwin`, `linux` or `web`, as the UI expects.
    fn platform_name(&self) -> &'static str {
        if cfg!(target_arch = "wasm32") {
            return "web";
        }
        match std::env::consts::OS {
            "windows" => "win32",
            "macos" => "darwin",
            other => other,
        }
    }
}
