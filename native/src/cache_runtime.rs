//! Runtime selection for the Windows and Linux bundle cache. Resolution alone performs no writes.
use crate::{Result, sqlite_index::Store};
use std::{
    fs,
    io::ErrorKind,
    path::{Component, Path, PathBuf},
};

#[derive(Clone, Debug)]
pub struct Cache(PathBuf);

impl Cache {
    pub fn from_env() -> Result<Option<Self>> {
        if std::env::var_os("OKFARIUM_NO_INDEX").is_some_and(|s| s == "1") {
            return Ok(None);
        }
        let root = if let Some(p) = std::env::var_os("OKFARIUM_INDEX_HOME") {
            PathBuf::from(p)
        } else {
            default_path()?
        };
        if !root.is_absolute() || root.components().any(|c| matches!(c, Component::ParentDir)) {
            return Err(
                "Index cache path must be absolute and contain no parent traversal.".into(),
            );
        }
        Ok(Some(Self(root)))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    pub fn open(&self, bundle: &Path, create: bool) -> Result<Option<Store>> {
        let bundle = bundle
            .canonicalize()
            .map_err(|_| "Bundle folder is unavailable.")?;
        if !bundle.is_dir() {
            return Err("Choose a local bundle folder.".into());
        }
        let mut missing = Vec::new();
        let mut existing = self.0.as_path();
        let mut base = loop {
            match fs::symlink_metadata(existing) {
                Ok(_) => {
                    break existing
                        .canonicalize()
                        .map_err(|_| "Index cache path unavailable.")?;
                }
                Err(e) if e.kind() == ErrorKind::NotFound => {
                    missing.push(
                        existing
                            .file_name()
                            .ok_or("Index cache root is unavailable.")?,
                    );
                    existing = existing
                        .parent()
                        .ok_or("Index cache root is unavailable.")?;
                }
                Err(_) => return Err("Index cache path unavailable.".into()),
            }
        };
        crate::sqlite_index::require_local_volume(&base)?;
        while let Some(part) = missing.pop() {
            base.push(part);
        }
        // Refuse to create any cache directory inside the source. Windows supports
        // both case-insensitive and case-sensitive directories; err on the safe side
        // on a prospective path, rather than writing into a differently cased alias.
        let fold = |p: &Path| PathBuf::from(p.to_string_lossy().to_lowercase());
        if fold(&base).starts_with(fold(&bundle)) || fold(&bundle).starts_with(fold(&base)) {
            return Err("Cache and source bundle must be separate directory trees.".into());
        }
        if !base.exists() {
            if !create {
                return Ok(None);
            }
            let mut create = fs::DirBuilder::new();
            create.recursive(true);
            #[cfg(target_os = "linux")]
            {
                use std::os::unix::fs::DirBuilderExt;
                create.mode(0o700);
            }
            create
                .create(&base)
                .map_err(|_| "Could not create private local index directory.")?;
        }
        #[cfg(target_os = "linux")]
        {
            use std::os::unix::fs::MetadataExt;
            let meta =
                fs::metadata(&base).map_err(|_| "Private cache directory is unavailable.")?;
            // SAFETY: geteuid takes no arguments and does not modify process state.
            if meta.uid() != unsafe { libc::geteuid() } || meta.mode() & 0o077 != 0 {
                return Err(
                    "Linux index directory must be owned by this user and private (0700).".into(),
                );
            }
        }
        Store::new(&base, &bundle).map(Some)
    }
}

#[cfg(windows)]
fn default_path() -> Result<PathBuf> {
    crate::cache_path::windows_index_cache_path()
}

#[cfg(target_os = "linux")]
fn default_path() -> Result<PathBuf> {
    let data = std::env::var_os("XDG_CACHE_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| {
            std::env::var_os("HOME")
                .map(PathBuf::from)
                .filter(|p| p.is_absolute())
                .map(|p| p.join(".cache"))
        })
        .ok_or("Set HOME, an absolute XDG_CACHE_HOME, or OKFARIUM_INDEX_HOME.")?;
    Ok(data.join("okfarium").join("index").join("v1"))
}
