fn main() {
    // Only the `rpc` command exists, and the capability file grants nothing else.
    let attributes = tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&["rpc"]));
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
