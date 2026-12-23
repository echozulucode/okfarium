//! Read-only access to the Desktop registry. Only Desktop publishes settings.
use crate::{Result, hash};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
};

pub const MAX_BYTES: u64 = 128 * 1024;
pub const FILE: &str = "bundles.json";
pub const ACCESS: &str = "assistant-access.json";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BundleSettings {
    pub version: u32,
    pub roots: Vec<PathBuf>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Access {
    pub version: u32,
    pub overrides: BTreeMap<String, bool>,
}

pub fn directory() -> Result<PathBuf> {
    if let Some(path) = std::env::var_os("OKFARIUM_CONFIG_HOME").filter(|p| !p.is_empty()) {
        let home = PathBuf::from(path);
        if home.is_absolute() {
            return Ok(home);
        }
        return Err("The OKFarium settings folder must be an absolute path.".into());
    }
    #[cfg(windows)]
    let base = dirs::data_local_dir();
    #[cfg(not(windows))]
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| {
            std::env::var_os("HOME")
                .map(PathBuf::from)
                .filter(|p| p.is_absolute())
                .map(|p| p.join(".config"))
        });
    Ok(base
        .ok_or("Could not locate the OKFarium settings folder.")?
        .join("com.echozed.okfarium"))
}

fn read<T: serde::de::DeserializeOwned>(path: &Path) -> Result<Option<T>> {
    let fail = "Could not read saved bundle settings. The file was left unchanged.";
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Ok(m) if m.is_file() && !crate::indirect(&m) => (),
        _ => return Err(fail.into()),
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(|_| fail)?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| fail)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Saved bundle settings are too large. The file was left unchanged.".into());
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| fail.into())
}

pub fn roots(home: &Path) -> Result<Vec<PathBuf>> {
    let Some(settings) = read::<BundleSettings>(&home.join(FILE))? else {
        return Ok(vec![]);
    };
    if settings.version != 1 || settings.roots.iter().any(|root| !root.is_absolute()) {
        return Err("Saved bundle settings are not supported. The file was left unchanged.".into());
    }
    Ok(settings.roots)
}

pub fn access(home: &Path) -> Result<Access> {
    let settings = read::<Access>(&home.join(ACCESS))?.unwrap_or_else(|| Access {
        version: 1,
        overrides: BTreeMap::new(),
    });
    if settings.version != 1 {
        return Err("Unsupported assistant access settings.".into());
    }
    Ok(settings)
}

// Hash the registration itself so an offline folder retains its ID. This is an
// identifier only. Each request must independently check current membership.
pub fn id(root: &Path) -> String {
    format!("saved-{}", hash(root.as_os_str().as_encoded_bytes()))
}

impl Access {
    // New and pre-upgrade registrations are shared unless the user opted out for this folder.
    pub fn available(&self, root: &Path) -> bool {
        self.overrides.get(&id(root)).copied().unwrap_or(true)
    }
}

pub fn shared() -> Result<Vec<(String, PathBuf)>> {
    let home = directory()?;
    let roots = roots(&home)?;
    let access = access(&home)?;
    let mut seen = std::collections::HashSet::new();
    Ok(roots
        .into_iter()
        .filter(|p| access.available(p))
        .map(|root| (id(&root), root))
        .filter(|(id, _)| seen.insert(id.clone()))
        .collect())
}
