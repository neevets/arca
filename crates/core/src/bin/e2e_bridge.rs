//! End-to-end test bridge: serves the built frontend and answers `POST /rpc` with the real
//! engine, so the Playwright suite can run in plain Chromium on any OS. The frontend's Tauri
//! `invoke` is shimmed by the test fixtures to call this endpoint.
//!
//! Usage: `ARCA_USER_DATA_DIR=<dir> arca-e2e-bridge <dist-dir>`; prints
//! `listening on http://127.0.0.1:<port>` once ready. Test-only: never shipped.

use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use arca_core::crypto::keystore::NoProtector;
use arca_core::e2e::{Headless, ScriptedDialogs};
use arca_core::rpc::App;
use arca_core::session::Session;
use serde_json::{json, Value};
use tiny_http::{Header, Method, Request, Response, Server};

const CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; \
img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; \
base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("valid header")
}

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        _ => "application/octet-stream",
    }
}

/// Resolves a URL path inside `root`, refusing anything that climbs out of it.
fn static_file(root: &Path, url: &str) -> PathBuf {
    let path = url.split(['?', '#']).next().unwrap_or("/");
    let relative = Path::new(path.trim_start_matches('/'));
    let safe = relative.components().all(|c| matches!(c, Component::Normal(_)));
    let candidate = root.join(relative);
    if safe && candidate.is_file() {
        candidate
    } else {
        root.join("index.html")
    }
}

fn handle_rpc(app: &App, request: &mut Request) -> Value {
    let mut body = String::new();
    if request.as_reader().read_to_string(&mut body).is_err() {
        return json!({ "ok": false, "error": { "code": "VALIDATION", "message": "Bad request" } });
    }
    let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
    let channel = parsed["channel"].as_str().unwrap_or_default().to_string();
    app.dispatch(&channel, parsed.get("input").cloned().unwrap_or(Value::Null))
}

fn main() {
    let data_dir = PathBuf::from(std::env::var("ARCA_USER_DATA_DIR").expect("ARCA_USER_DATA_DIR is required"));
    let dist = PathBuf::from(std::env::args().nth(1).expect("usage: arca-e2e-bridge <dist-dir>"));
    std::fs::create_dir_all(&data_dir).expect("data folder");

    let headless: Arc<dyn arca_core::platform::Platform> = Arc::new(Headless { home: data_dir.join("home") });
    let platform = Arc::new(ScriptedDialogs::new(headless, &data_dir));
    let session = Session::new(&data_dir, Arc::new(NoProtector), env!("CARGO_PKG_VERSION"));
    let app = Arc::new(App::new(session, platform));
    if let Err(e) = app.start() {
        eprintln!("start failed: {e:?}");
    }

    let ticker = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(60));
        ticker.tick();
    });

    let server = Server::http("127.0.0.1:0").expect("bind");
    let port = server.server_addr().to_ip().expect("ip address").port();
    println!("listening on http://127.0.0.1:{port}");

    for mut request in server.incoming_requests() {
        let response = if *request.method() == Method::Post && request.url() == "/rpc" {
            let reply = handle_rpc(&app, &mut request);
            Response::from_string(reply.to_string()).with_header(header("Content-Type", "application/json"))
        } else if *request.method() == Method::Get {
            let path = static_file(&dist, request.url());
            match std::fs::read(&path) {
                Ok(bytes) => Response::from_data(bytes)
                    .with_header(header("Content-Type", content_type(&path)))
                    .with_header(header("Content-Security-Policy", CSP)),
                Err(_) => Response::from_string("not found").with_status_code(404),
            }
        } else {
            Response::from_string("method not allowed").with_status_code(405)
        };
        let _ = request.respond(response);
    }
}
