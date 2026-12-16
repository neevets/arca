//! The few file operations the engine needs. On the desktop they are `std::fs`. In the
//! browser build (wasm32) there is no file system, so files live in memory: the web shell
//! loads the persistent ones (the keystore) at start, saves them through a hook when they
//! change, and hands the files the engine writes for the user to the browser as downloads.
//! The database itself never goes through here: SQLite reaches it through its own VFS.

use std::io;
use std::path::{Path, PathBuf};

#[cfg(not(target_arch = "wasm32"))]
mod imp {
    use super::*;

    pub fn read(path: &Path) -> io::Result<Vec<u8>> {
        std::fs::read(path)
    }

    pub fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
        std::fs::write(path, bytes)
    }

    pub fn create_dir_all(path: &Path) -> io::Result<()> {
        std::fs::create_dir_all(path)
    }

    pub fn remove_file(path: &Path) -> io::Result<()> {
        std::fs::remove_file(path)
    }

    pub fn remove_dir_all(path: &Path) -> io::Result<()> {
        std::fs::remove_dir_all(path)
    }

    pub fn rename(from: &Path, to: &Path) -> io::Result<()> {
        std::fs::rename(from, to)
    }

    pub fn exists(path: &Path) -> bool {
        path.exists()
    }

    pub fn len(path: &Path) -> io::Result<u64> {
        Ok(std::fs::metadata(path)?.len())
    }

    pub fn file_names(dir: &Path) -> io::Result<Vec<String>> {
        Ok(std::fs::read_dir(dir)?
            .filter_map(|e| e.ok())
            .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
            .filter_map(|e| e.file_name().into_string().ok())
            .collect())
    }

    pub fn temp_dir() -> PathBuf {
        std::env::temp_dir()
    }

    /// Writes a file readable only by the current user where the OS supports it.
    pub fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
        #[cfg(unix)]
        {
            use std::io::Write;
            use std::os::unix::fs::OpenOptionsExt;
            let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(path)?;
            f.write_all(bytes)
        }
        #[cfg(not(unix))]
        {
            std::fs::write(path, bytes)
        }
    }
}

#[cfg(target_arch = "wasm32")]
mod imp {
    use super::*;
    use std::collections::BTreeMap;
    use std::sync::{Mutex, MutexGuard, OnceLock};

    type Hook = Box<dyn Fn(&str, Option<&[u8]>) + Send + Sync>;

    struct Persistence {
        root: String,
        hook: Hook,
    }

    static FILES: Mutex<BTreeMap<String, Vec<u8>>> = Mutex::new(BTreeMap::new());
    static PERSIST: OnceLock<Persistence> = OnceLock::new();

    fn files() -> MutexGuard<'static, BTreeMap<String, Vec<u8>>> {
        FILES.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn key(path: &Path) -> String {
        path.to_string_lossy().trim_end_matches('/').to_string()
    }

    fn prefix(dir: &Path) -> String {
        format!("{}/", key(dir))
    }

    fn persist(path: &str, bytes: Option<&[u8]>) {
        if let Some(p) = PERSIST.get() {
            if path.starts_with(&p.root) {
                (p.hook)(path, bytes);
            }
        }
    }

    fn not_found() -> io::Error {
        io::Error::new(io::ErrorKind::NotFound, "not found")
    }

    pub fn read(path: &Path) -> io::Result<Vec<u8>> {
        files().get(&key(path)).cloned().ok_or_else(not_found)
    }

    pub fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
        let k = key(path);
        persist(&k, Some(bytes));
        files().insert(k, bytes.to_vec());
        Ok(())
    }

    pub fn create_dir_all(_path: &Path) -> io::Result<()> {
        Ok(())
    }

    pub fn remove_file(path: &Path) -> io::Result<()> {
        let k = key(path);
        files().remove(&k).ok_or_else(not_found)?;
        persist(&k, None);
        Ok(())
    }

    pub fn remove_dir_all(path: &Path) -> io::Result<()> {
        for (name, _) in take_dir(path) {
            persist(&format!("{}{name}", prefix(path)), None);
        }
        Ok(())
    }

    pub fn rename(from: &Path, to: &Path) -> io::Result<()> {
        let bytes = read(from)?;
        remove_file(from)?;
        write(to, &bytes)
    }

    pub fn exists(path: &Path) -> bool {
        files().contains_key(&key(path))
    }

    pub fn len(path: &Path) -> io::Result<u64> {
        files().get(&key(path)).map(|b| b.len() as u64).ok_or_else(not_found)
    }

    pub fn file_names(dir: &Path) -> io::Result<Vec<String>> {
        let p = prefix(dir);
        Ok(files()
            .keys()
            .filter_map(|k| k.strip_prefix(&p))
            .filter(|rest| !rest.contains('/'))
            .map(str::to_string)
            .collect())
    }

    pub fn temp_dir() -> PathBuf {
        PathBuf::from("/tmp")
    }

    pub fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
        write(path, bytes)
    }

    /// Saves every later change under `root` through `hook` (None when a file goes away).
    /// Set once, by the web shell, before the engine starts.
    pub fn persist_under(root: &str, hook: impl Fn(&str, Option<&[u8]>) + Send + Sync + 'static) {
        let _ = PERSIST.set(Persistence { root: root.to_string(), hook: Box::new(hook) });
    }

    /// Puts a file in memory without saving it again, for files restored at start.
    pub fn load(path: &str, bytes: Vec<u8>) {
        files().insert(path.trim_end_matches('/').to_string(), bytes);
    }

    /// Removes the files directly in `dir` and returns them, oldest name first.
    pub fn take_dir(dir: &Path) -> Vec<(String, Vec<u8>)> {
        let p = prefix(dir);
        let mut all = files();
        let keys: Vec<String> = all.keys().filter(|k| k.starts_with(&p)).cloned().collect();
        keys.into_iter()
            .filter_map(|k| {
                let bytes = all.remove(&k)?;
                Some((k[p.len()..].to_string(), bytes))
            })
            .collect()
    }
}

pub use imp::{
    create_dir_all, exists, file_names, len, read, remove_dir_all, remove_file, rename, temp_dir, write_private,
};
#[cfg(target_arch = "wasm32")]
pub use imp::{load, persist_under, take_dir};

pub fn write(path: impl AsRef<Path>, bytes: impl AsRef<[u8]>) -> io::Result<()> {
    imp::write(path.as_ref(), bytes.as_ref())
}

pub fn read_to_string(path: &Path) -> io::Result<String> {
    String::from_utf8(read(path)?).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}
