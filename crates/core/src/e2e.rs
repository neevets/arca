//! Test-only replacements for native dialogs, used by the end-to-end suite both with the HTTP
//! bridge and with the real desktop build (`e2e` feature). Never compiled into a release.
//!
//! Dialogs read their answer from `e2e-dialogs.json` in the data folder, which the Playwright
//! fixtures write: `{ "open": "C:\\file.csv", "save": "C:\\out.pdf", "folder": "C:\\dir" }`.
//! A missing key means "cancelled"; the folder picker falls back to `open`.
//!
//! `"update": "9.9.9"` pretends that version was published: a check finds and "downloads" it
//! and installing it writes the version to `e2e-update-installed` instead of restarting.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::Deserialize;

use crate::error::{AppError, Result};
use crate::messages as msg;
use crate::platform::{FileFilter, Platform, UpdateState, UpdateStatus};

pub const DIALOGS_FILE: &str = "e2e-dialogs.json";
pub const UPDATE_INSTALLED_FILE: &str = "e2e-update-installed";

#[derive(Debug, Default, Deserialize)]
struct Answers {
    open: Option<PathBuf>,
    save: Option<PathBuf>,
    folder: Option<PathBuf>,
    update: Option<String>,
}

/// Wraps a platform and answers its dialogs from the fixtures' file.
pub struct ScriptedDialogs {
    inner: Arc<dyn Platform>,
    file: PathBuf,
    installed_file: PathBuf,
    /// The pretend update, once a check has found it.
    found: Mutex<Option<String>>,
}

impl ScriptedDialogs {
    pub fn new(inner: Arc<dyn Platform>, data_dir: &Path) -> Self {
        Self {
            inner,
            file: data_dir.join(DIALOGS_FILE),
            installed_file: data_dir.join(UPDATE_INSTALLED_FILE),
            found: Mutex::new(None),
        }
    }

    fn found(&self) -> std::sync::MutexGuard<'_, Option<String>> {
        self.found.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn answers(&self) -> Answers {
        std::fs::read(&self.file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }
}

impl Platform for ScriptedDialogs {
    fn open_files(&self, _: &str, _: Option<&Path>, _: &[FileFilter], _: bool) -> Vec<PathBuf> {
        self.answers().open.into_iter().collect()
    }
    fn pick_folder(&self, _: &str, _: Option<&Path>) -> Option<PathBuf> {
        let answers = self.answers();
        answers.folder.or(answers.open)
    }
    fn save_file(&self, _: &str, _: &Path, _: &[FileFilter]) -> Option<PathBuf> {
        self.answers().save
    }
    fn open_path(&self, path: &Path) -> bool {
        self.inner.open_path(path)
    }
    fn print_to_pdf(&self, path: &Path) -> Result<()> {
        self.inner.print_to_pdf(path)
    }
    fn documents_dir(&self) -> PathBuf {
        self.inner.documents_dir()
    }
    fn downloads_dir(&self) -> PathBuf {
        self.inner.downloads_dir()
    }
    fn update_status(&self) -> UpdateStatus {
        match (self.found().clone(), self.answers().update) {
            (Some(version), _) => UpdateStatus { state: UpdateState::Ready, version: Some(version) },
            (None, Some(_)) => UpdateStatus::new(UpdateState::Idle),
            (None, None) => self.inner.update_status(),
        }
    }
    fn check_for_update(&self) -> UpdateStatus {
        match self.answers().update {
            Some(version) => {
                *self.found() = Some(version);
                self.update_status()
            }
            None => self.inner.check_for_update(),
        }
    }
    fn install_update(&self) -> Result<()> {
        if self.answers().update.is_none() {
            return self.inner.install_update();
        }
        let version = self.found().take().ok_or_else(|| AppError::validation(msg::UPDATE_NOT_READY))?;
        std::fs::write(&self.installed_file, version)?;
        Ok(())
    }
}

/// Platform for the HTTP bridge, where there is no window: files are "opened" by doing
/// nothing and the PDF is a placeholder. The real printing is covered on Windows CI.
pub struct Headless {
    pub home: PathBuf,
}

impl Platform for Headless {
    fn open_files(&self, _: &str, _: Option<&Path>, _: &[FileFilter], _: bool) -> Vec<PathBuf> {
        Vec::new()
    }
    fn pick_folder(&self, _: &str, _: Option<&Path>) -> Option<PathBuf> {
        None
    }
    fn save_file(&self, _: &str, _: &Path, _: &[FileFilter]) -> Option<PathBuf> {
        None
    }
    fn open_path(&self, path: &Path) -> bool {
        path.exists()
    }
    fn print_to_pdf(&self, path: &Path) -> Result<()> {
        std::fs::write(path, b"%PDF-1.7\n% e2e bridge placeholder\n")?;
        Ok(())
    }
    fn documents_dir(&self) -> PathBuf {
        self.home.join("Documentos")
    }
    fn downloads_dir(&self) -> PathBuf {
        self.home.join("Descargas")
    }
}
