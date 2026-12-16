//! Self-updates from the project's GitHub Releases, through Tauri's official updater plugin.
//!
//! The app only ever asks one public address (set in `tauri.conf.json`) whether there is a
//! newer version; nothing about the user or their data is sent. The installer it downloads
//! must carry a signature made with the project's private key, which the plugin checks
//! against the public key built into the app before anything runs.
//!
//! A found version downloads in the background and installs when the app closes, or at once
//! when the user chooses "restart and update".

use std::sync::{Arc, Mutex, MutexGuard};

use arca_core::error::{AppError, Result};
use arca_core::messages as msg;
use arca_core::platform::{UpdateState, UpdateStatus};
use arca_core::rpc::App;
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Only the installed Windows app updates itself: development builds, the end-to-end build and
/// other systems report `Unsupported` and never contact the network.
const SUPPORTED: bool = cfg!(all(windows, not(debug_assertions), not(feature = "e2e")));

struct Inner {
    state: UpdateState,
    version: Option<String>,
    downloaded: Option<(Update, Vec<u8>)>,
}

pub struct Updates {
    handle: AppHandle,
    inner: Mutex<Inner>,
}

impl Updates {
    pub fn new(handle: AppHandle) -> Arc<Self> {
        let state = if SUPPORTED { UpdateState::Idle } else { UpdateState::Unsupported };
        Arc::new(Self { handle, inner: Mutex::new(Inner { state, version: None, downloaded: None }) })
    }

    fn inner(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn status(&self) -> UpdateStatus {
        let inner = self.inner();
        UpdateStatus { state: inner.state, version: inner.version.clone() }
    }

    fn set(&self, state: UpdateState, version: Option<String>) {
        let mut inner = self.inner();
        inner.state = state;
        if version.is_some() {
            inner.version = version;
        }
    }

    /// Starts a check unless one is running or a version is already waiting.
    pub fn check(self: &Arc<Self>) -> UpdateStatus {
        {
            let mut inner = self.inner();
            match inner.state {
                UpdateState::Unsupported | UpdateState::Checking | UpdateState::Downloading | UpdateState::Ready => {
                    return UpdateStatus { state: inner.state, version: inner.version.clone() };
                }
                UpdateState::Idle | UpdateState::UpToDate | UpdateState::Failed => inner.state = UpdateState::Checking,
            }
        }
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            let state = match this.fetch().await {
                Ok(state) => state,
                Err(error) => {
                    eprintln!("update check failed: {error}");
                    UpdateState::Failed
                }
            };
            this.set(state, None);
        });
        self.status()
    }

    async fn fetch(&self) -> tauri_plugin_updater::Result<UpdateState> {
        let handle = self.handle.clone();
        let updater = self
            .handle
            .updater_builder()
            // The installer closes the app right away: close the data cleanly first.
            .on_before_exit(move || handle.state::<Arc<App>>().shutdown())
            .build()?;
        let Some(update) = updater.check().await? else {
            return Ok(UpdateState::UpToDate);
        };
        self.set(UpdateState::Downloading, Some(update.version.clone()));
        // The plugin checks the signature here and refuses a file that does not match.
        let bytes = update.download(|_, _| {}, || {}).await?;
        self.inner().downloaded = Some((update, bytes));
        Ok(UpdateState::Ready)
    }

    /// Installs the waiting version and opens the app again when the installer is done.
    pub fn install_now(&self) -> Result<()> {
        let Some((update, bytes)) = self.inner().downloaded.take() else {
            return Err(AppError::validation(msg::UPDATE_NOT_READY));
        };
        // On success the installer takes over and this process ends inside `install`.
        update.restart_after_install(true).install(&bytes).map_err(|error| {
            eprintln!("update install failed: {error}");
            AppError::internal(msg::UPDATE_FAILED)
        })
    }

    /// Called as the app quits: a waiting version installs quietly, without reopening the app.
    pub fn install_on_exit(&self) {
        if let Some((update, bytes)) = self.inner().downloaded.take() {
            if let Err(error) = update.restart_after_install(false).install(&bytes) {
                eprintln!("update install failed: {error}");
            }
        }
    }
}
