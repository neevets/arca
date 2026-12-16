//! The frontend's channel list (src/shared/ipc/channels.ts) and the engine's must be the same,
//! so no screen calls a channel the engine refuses and no channel goes untyped.

use arca_core::rpc::CHANNELS;
use regex::Regex;

#[test]
fn frontend_and_engine_expose_the_same_channels() {
    let ts = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../src/shared/ipc/channels.ts")).unwrap();
    let frontend: Vec<String> =
        Regex::new(r"'([a-z]+\.[A-Za-z]+)'").unwrap().captures_iter(&ts).map(|c| c[1].to_string()).collect();
    let engine: Vec<String> = CHANNELS.iter().map(|c| c.to_string()).collect();
    assert_eq!(frontend, engine);
}
