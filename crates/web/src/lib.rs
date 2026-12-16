//! Arca in the browser. The engine runs in a dedicated Web Worker: SQLCipher stores the
//! database in the origin-private file system (OPFS) through the `sahpool` VFS, and the few
//! other files the engine keeps (the keystore) are saved there by the worker script.
//!
//! The browser has no synchronous dialogs, so the worker passes the files the user picked
//! along with the call that needs them, and the files the engine saves for the user come
//! back with the reply, to be downloaded.

#![cfg(target_arch = "wasm32")]

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use arca_core::crypto::keystore::NoProtector;
use arca_core::error::Result as CoreResult;
use arca_core::platform::{FileFilter, Platform};
use arca_core::rpc::App;
use arca_core::session::Session;
use js_sys::{Array, Function, Object, Reflect, Uint8Array};
use sqlite_wasm_vfs::sahpool::{install, OpfsSAHPoolCfgBuilder};
use wasm_bindgen::prelude::*;

const DATA_DIR: &str = "/arca";
const PICKED_DIR: &str = "/picked";
const OUT_DIR: &str = "/out";

#[derive(Default)]
struct Pending {
    picked: Vec<PathBuf>,
    open: Option<PathBuf>,
    print: bool,
}

/// What the engine asks of the browser during one call.
#[derive(Default)]
struct WebPlatform {
    pending: Mutex<Pending>,
}

impl WebPlatform {
    fn pending(&self) -> std::sync::MutexGuard<'_, Pending> {
        self.pending.lock().unwrap_or_else(|p| p.into_inner())
    }
}

impl Platform for WebPlatform {
    fn open_files(&self, _: &str, _: Option<&Path>, _: &[FileFilter], multiple: bool) -> Vec<PathBuf> {
        let mut picked = std::mem::take(&mut self.pending().picked);
        if !multiple {
            picked.truncate(1);
        }
        picked
    }

    fn pick_folder(&self, _: &str, _: Option<&Path>) -> Option<PathBuf> {
        None
    }

    fn save_file(&self, _: &str, default_path: &Path, _: &[FileFilter]) -> Option<PathBuf> {
        Some(Path::new(OUT_DIR).join(default_path.file_name()?))
    }

    fn open_path(&self, path: &Path) -> bool {
        self.pending().open = Some(path.to_path_buf());
        true
    }

    fn print_to_pdf(&self, _: &Path) -> CoreResult<()> {
        self.pending().print = true;
        Ok(())
    }

    fn documents_dir(&self) -> PathBuf {
        PathBuf::from(OUT_DIR)
    }

    fn downloads_dir(&self) -> PathBuf {
        PathBuf::from(OUT_DIR)
    }
}

/// The worker's save function, called from the engine's file layer. Workers run one thread.
struct Saver(Function);
unsafe impl Send for Saver {}
unsafe impl Sync for Saver {}

#[wasm_bindgen]
pub struct Engine {
    app: App,
    platform: Arc<WebPlatform>,
}

fn set(target: &Object, key: &str, value: &JsValue) {
    let _ = Reflect::set(target, &JsValue::from_str(key), value);
}

fn file_entry(name: &str, bytes: &[u8]) -> JsValue {
    let entry = Object::new();
    set(&entry, "name", &JsValue::from_str(name));
    set(&entry, "bytes", &Uint8Array::from(bytes).into());
    entry.into()
}

/// Opens the engine. `saved` holds the files the worker kept, as `[path, bytes]` pairs;
/// `save(path, bytes | null)` keeps a changed file. Fails with `IN_USE` when another tab
/// already has the data open.
#[wasm_bindgen]
pub async fn open(saved: Array, save: Function, version: String) -> Result<Engine, JsValue> {
    let cfg = OpfsSAHPoolCfgBuilder::new().vfs_name("arca-opfs").directory(".arca-db").build();
    if let Err(e) = install::<sqlite_wasm_rs::WasmOsCallback>(&cfg, true).await {
        let text = format!("{e:?}");
        let code =
            if text.contains("NoModificationAllowed") || text.contains("InvalidState") { "IN_USE" } else { "STORAGE" };
        return Err(JsValue::from_str(&format!("{code}: {text}")));
    }

    for pair in saved.iter() {
        let pair = Array::from(&pair);
        if let (Some(path), Some(bytes)) = (pair.get(0).as_string(), pair.get(1).dyn_into::<Uint8Array>().ok()) {
            arca_core::fs::load(&path, bytes.to_vec());
        }
    }
    let saver = Saver(save);
    arca_core::fs::persist_under(DATA_DIR, move |path, bytes| {
        let bytes = bytes.map(|b| JsValue::from(Uint8Array::from(b))).unwrap_or(JsValue::NULL);
        let _ = saver.0.call2(&JsValue::NULL, &JsValue::from_str(path), &bytes);
    });

    let platform = Arc::new(WebPlatform::default());
    let session = Session::new(DATA_DIR, Arc::new(NoProtector), version);
    let app = App::new(session, platform.clone());
    // A failed start (for instance damaged data) is reported by session.status.
    let _ = app.start();
    Ok(Engine { app, platform })
}

#[wasm_bindgen]
impl Engine {
    /// Runs one channel. `picked` holds the files the user chose for it, as `{ name, bytes }`.
    /// Returns `{ reply, downloads, open, print }`: the engine's JSON reply, the files to
    /// download, a file to show and whether to print the page.
    pub fn dispatch(&self, channel: &str, input: &str, picked: Array) -> JsValue {
        let mut paths = Vec::new();
        for (i, file) in picked.iter().enumerate() {
            let name = Reflect::get(&file, &"name".into()).ok().and_then(|n| n.as_string()).unwrap_or_default();
            let bytes = Reflect::get(&file, &"bytes".into())
                .ok()
                .and_then(|b| b.dyn_into::<Uint8Array>().ok())
                .map(|b| b.to_vec())
                .unwrap_or_default();
            let path = Path::new(PICKED_DIR).join(i.to_string()).join(sanitize(&name));
            let _ = arca_core::fs::write(&path, bytes);
            paths.push(path);
        }
        *self.platform.pending() = Pending { picked: paths, ..Pending::default() };

        let payload = serde_json::from_str(input).unwrap_or(serde_json::Value::Null);
        let reply = self.app.dispatch(channel, payload);

        let pending = std::mem::take(&mut *self.platform.pending());
        let _ = arca_core::fs::remove_dir_all(Path::new(PICKED_DIR));
        let result = Object::new();
        set(&result, "reply", &JsValue::from_str(&reply.to_string()));
        let downloads = Array::new();
        for (name, bytes) in arca_core::fs::take_dir(Path::new(OUT_DIR)) {
            downloads.push(&file_entry(&name, &bytes));
        }
        set(&result, "downloads", &downloads);
        let open = pending
            .open
            .and_then(|path| {
                let bytes = arca_core::fs::read(&path).ok()?;
                let name = path.file_name()?.to_string_lossy().into_owned();
                if let Some(dir) = path.parent() {
                    let _ = arca_core::fs::remove_dir_all(dir);
                }
                Some(file_entry(&name, &bytes))
            })
            .unwrap_or(JsValue::NULL);
        set(&result, "open", &open);
        set(&result, "print", &JsValue::from_bool(pending.print));
        result.into()
    }

    /// Periodic work: recurring items that fell due.
    pub fn tick(&self) {
        self.app.tick();
    }
}

/// Keeps only the last path component of a browser-provided file name.
fn sanitize(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("").trim();
    if base.is_empty() || base == "." || base == ".." {
        "archivo".to_string()
    } else {
        base.to_string()
    }
}
