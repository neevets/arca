//! Arca's engine: encrypted storage, personal-finance rules and the IPC dispatcher used by
//! the desktop shell. Nothing here depends on the GUI toolkit, so it is fully testable.

pub mod crypto;
pub mod dates;
pub mod db;
#[cfg(feature = "e2e")]
pub mod e2e;
pub mod error;
pub mod fs;
pub mod input;
pub mod messages;
pub mod modules;
pub mod money;
pub mod platform;
pub mod rpc;
pub mod session;
