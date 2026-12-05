//! Side-effect-free path resolution for the Windows shared index.
use std::path::PathBuf;

pub const WINDOWS_APP_ID: &str = "com.echozed.okfarium";

/// Resolves the per-user cache path. Does not open or create any directory.
/// A future cache writer must separately verify local-drive and directory safety.
#[cfg(windows)]
pub fn windows_index_cache_path() -> crate::Result<PathBuf> {
    let base = dirs::data_local_dir()
        .filter(|p| p.is_absolute())
        .ok_or_else(|| "Windows Local AppData is unavailable.".to_string())?;
    Ok(base
        .join(WINDOWS_APP_ID)
        .join("cache")
        .join("okf-index")
        .join("v1"))
}
