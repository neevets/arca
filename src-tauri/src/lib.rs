//! Arca's desktop shell. It is deliberately thin: one window locked to the bundled frontend,
//! one `rpc` command that hands every request to the engine in `arca-core`, and the
//! platform services (dialogs, DPAPI, PDF, self-updates) that the engine asks for.

mod platform;
mod updates;
#[cfg(windows)]
mod windows;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use arca_core::crypto::keystore::OsProtector;
use arca_core::messages as msg;
use arca_core::platform::Platform;
use arca_core::rpc::App;
use arca_core::session::Session;
use serde_json::{json, Value};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder};
use updates::Updates;
use url::Url;

pub(crate) const MAIN_WINDOW: &str = "main";

/// How often recurring items and the automatic backup are checked while the app is open.
const TICK: Duration = Duration::from_secs(5 * 60);

/// The only command the frontend can call. The engine validates the channel and the payload;
/// work runs off the UI thread because it may open native dialogs or hash passwords.
#[tauri::command]
async fn rpc(engine: State<'_, Arc<App>>, channel: String, input: Option<Value>) -> Result<Value, ()> {
    let engine = engine.inner().clone();
    let reply = tauri::async_runtime::spawn_blocking(move || engine.dispatch(&channel, input.unwrap_or(Value::Null)))
        .await
        .unwrap_or_else(|_| json!({ "ok": false, "error": { "code": "INTERNAL", "message": msg::UNEXPECTED } }));
    Ok(reply)
}

/// Navigation stays inside the bundled app; anything else (links, dropped files) is refused.
fn is_app_url(url: &Url) -> bool {
    matches!((url.scheme(), url.host_str()), ("tauri", _) | ("http" | "https", Some("tauri.localhost")))
        || (cfg!(debug_assertions) && matches!((url.scheme(), url.host_str()), ("http", Some("localhost"))))
}

fn os_protector() -> Arc<dyn OsProtector> {
    #[cfg(windows)]
    {
        Arc::new(windows::Dpapi)
    }
    #[cfg(not(windows))]
    {
        Arc::new(arca_core::crypto::keystore::NoProtector)
    }
}

fn data_dir(handle: &AppHandle) -> tauri::Result<PathBuf> {
    #[cfg(feature = "e2e")]
    if let Some(dir) = std::env::var_os("ARCA_USER_DATA_DIR") {
        return Ok(PathBuf::from(dir));
    }
    handle.path().app_data_dir()
}

fn platform(handle: &AppHandle, updates: Arc<Updates>, _data_dir: &std::path::Path) -> Arc<dyn Platform> {
    let native: Arc<dyn Platform> = Arc::new(platform::TauriPlatform::new(handle.clone(), updates));
    #[cfg(feature = "e2e")]
    return Arc::new(arca_core::e2e::ScriptedDialogs::new(native, _data_dir));
    #[cfg(not(feature = "e2e"))]
    native
}

/// End-to-end runs drive the real WebView2 through its DevTools port. Each run gets its own
/// browser profile, since WebView2 shares one browser process per profile and would ignore
/// the arguments of a second launch.
#[cfg(feature = "e2e")]
fn e2e_webview<'a>(
    window: WebviewWindowBuilder<'a, tauri::Wry, tauri::App>,
    dir: &std::path::Path,
) -> WebviewWindowBuilder<'a, tauri::Wry, tauri::App> {
    let window = window.data_directory(dir.join("webview"));
    match std::env::var("ARCA_E2E_CDP_PORT") {
        // The first flag repeats what Tauri passes by default when no arguments are given.
        Ok(port) => window.additional_browser_args(&format!(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
        )),
        Err(_) => window,
    }
}

#[cfg_attr(feature = "e2e", allow(dead_code))]
fn focus_main(handle: &AppHandle) {
    if let Some(window) = handle.get_webview_window(MAIN_WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn run() {
    let builder = tauri::Builder::default();
    // A second launch focuses the open window instead of opening the database twice. End-to-end
    // runs start one copy per test on its own data folder, so a copy still closing must not
    // swallow the next one.
    #[cfg(not(feature = "e2e"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|handle, _, _| focus_main(handle)));
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // Used from Rust only: the window is granted none of its commands.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![rpc])
        .setup(|app| {
            let handle = app.handle().clone();
            let dir = data_dir(&handle)?;
            std::fs::create_dir_all(&dir)?;
            let version = app.package_info().version.to_string();
            let session = Session::new(&dir, os_protector(), version);
            let updates = Updates::new(handle.clone());
            app.manage(updates.clone());
            let engine = Arc::new(App::new(session, platform(&handle, updates, &dir)));
            if let Err(error) = engine.start() {
                // The UI asks `session.status` and shows the problem to the user.
                eprintln!("could not open the data: {}", error.message);
            }
            app.manage(engine.clone());

            std::thread::spawn(move || loop {
                std::thread::sleep(TICK);
                engine.tick();
            });

            let window = WebviewWindowBuilder::new(app, MAIN_WINDOW, WebviewUrl::App("index.html".into()));
            #[cfg(feature = "e2e")]
            let window = e2e_webview(window, &dir);
            window
                .title("Arca")
                .inner_size(1280.0, 820.0)
                .min_inner_size(960.0, 640.0)
                .center()
                .on_navigation(is_app_url)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the app")
        .run(|handle, event| {
            if let RunEvent::Exit = event {
                // Wipes the key from memory and removes temporary copies of attachments.
                handle.state::<Arc<App>>().shutdown();
                // A downloaded version installs now, with the data already closed.
                handle.state::<Arc<Updates>>().install_on_exit();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigation_is_limited_to_the_bundled_app() {
        let ok = |s: &str| is_app_url(&Url::parse(s).unwrap());
        assert!(ok("tauri://localhost/index.html"));
        assert!(ok("http://tauri.localhost/"));
        assert!(!ok("https://example.com/"));
        assert!(!ok("file:///C:/Users/x/Downloads/factura.pdf"));
        assert!(!ok("http://tauri.localhost.evil.com/"));
    }
}
