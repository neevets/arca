//! Test-only replacements for native dialogs, used by the end-to-end suite both with the HTTP
//! bridge and with the real desktop build (`e2e` feature). Never compiled into a release.
//!
//! Dialogs read their answer from `e2e-dialogs.json` in the data folder, which the Playwright
//! fixtures write: `{ "open": "C:\\file.csv", "save": "C:\\out.pdf", "folder": "C:\\dir" }`.
//! A missing key means "cancelled"; the folder picker falls back to `open`.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Deserialize;

use crate::error::Result;
use crate::platform::{FileFilter, Platform};

pub const DIALOGS_FILE: &str = "e2e-dialogs.json";

#[derive(Debug, Default, Deserialize)]
struct Answers {
    open: Option<PathBuf>,
    save: Option<PathBuf>,
    folder: Option<PathBuf>,
}

/// Wraps a platform and answers its dialogs from the fixtures' file.
pub struct ScriptedDialogs {
    inner: Arc<dyn Platform>,
    file: PathBuf,
}

impl ScriptedDialogs {
    pub fn new(inner: Arc<dyn Platform>, data_dir: &Path) -> Self {
        Self { inner, file: data_dir.join(DIALOGS_FILE) }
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
