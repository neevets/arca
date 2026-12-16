//! What the engine needs from the desktop shell: native dialogs, opening files with the
//! default app, printing the window to PDF and well-known folders. The Tauri app implements
//! it; tests use a scripted fake.

use std::path::{Path, PathBuf};

use crate::error::Result;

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
    /// `win32`, `darwin` or `linux`, as the UI expects.
    fn platform_name(&self) -> &'static str {
        match std::env::consts::OS {
            "windows" => "win32",
            "macos" => "darwin",
            other => other,
        }
    }
}
