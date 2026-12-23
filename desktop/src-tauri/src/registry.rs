// Copyright 2026 EchoZed Labs. SPDX-License-Identifier: Apache-2.0
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

const MAX_BYTES: u64 = 128 * 1024;
const FILE: &str = "bundles.json";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct BundleSettings {
    version: u32,
    roots: Vec<PathBuf>,
}

pub struct Registry(PathBuf);

impl Registry {
    pub fn new(directory: PathBuf) -> Result<Self, String> {
        if !directory.is_absolute() {
            return Err("The OKFarium settings folder must be an absolute path.".into());
        }
        Ok(Self(directory))
    }

    pub fn roots(&self) -> Result<Vec<PathBuf>, String> {
        let file = match File::open(self.0.join(FILE)) {
            Ok(file) => file,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(format!("Could not read saved bundles: {e}")),
        };
        let mut bytes = Vec::new();
        file.take(MAX_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| format!("Could not read saved bundles: {e}"))?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("Saved bundle settings are too large. The file was left unchanged.".into());
        }
        let settings: BundleSettings = serde_json::from_slice(&bytes)
            .map_err(|_| "Saved bundle settings could not be read. The file was left unchanged.")?;
        if settings.version != 1 || settings.roots.iter().any(|root| !root.is_absolute()) {
            return Err(
                "Saved bundle settings are not supported. The file was left unchanged.".into(),
            );
        }
        Ok(settings.roots)
    }

    pub fn remember(&self, root: &Path) -> Result<(), String> {
        if !root.is_absolute() {
            return Err("Only absolute bundle folder paths can be saved.".into());
        }
        self.edit(|roots| {
            if roots.iter().any(|p| p == root) {
                return Ok(false);
            }
            roots.push(root.to_owned());
            Ok(true)
        })
    }

    pub fn replace(&self, old: &Path, new: &Path) -> Result<(), String> {
        self.edit(|roots| {
            if !roots.iter().any(|p| p == old) {
                return Err("Saved folder changed.".into());
            }
            roots.retain(|p| p != old);
            if !roots.iter().any(|p| p == new) {
                roots.push(new.to_owned())
            }
            Ok(true)
        })
    }

    pub fn forget(&self, root: &Path) -> Result<(), String> {
        self.edit(|roots| {
            let count = roots.len();
            roots.retain(|p| p != root);
            Ok(roots.len() != count)
        })
    }

    fn edit(
        &self,
        change: impl FnOnce(&mut Vec<PathBuf>) -> Result<bool, String>,
    ) -> Result<(), String> {
        let save_error = |e| format!("Could not save the bundle list: {e}");
        fs::create_dir_all(&self.0).map_err(save_error)?;
        // Serialize edits across app processes. Publish by rename so readers never see a partial file.
        let lock = writable(&self.0.join("bundles.lock"), false).map_err(save_error)?;
        lock.lock().map_err(save_error)?;
        let mut roots = self.roots()?;
        if !change(&mut roots)? {
            return Ok(());
        }
        let bytes = serde_json::to_vec_pretty(&BundleSettings { version: 1, roots })
            .map_err(|_| "Could not encode the bundle list. The file was left unchanged.")?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err(
                "The saved bundle list would be too large. The file was left unchanged.".into(),
            );
        }
        let temp = self.0.join("bundles.pending");
        match fs::remove_file(&temp) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(save_error(e)),
        }
        let mut staged = writable(&temp, true).map_err(save_error)?;
        staged.write_all(&bytes).map_err(save_error)?;
        staged.sync_all().map_err(save_error)?;
        drop(staged);
        fs::rename(temp, self.0.join(FILE)).map_err(save_error)
    }
}

fn writable(path: &Path, exclusive: bool) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.read(true).write(true);
    if exclusive {
        options.create_new(true);
    } else {
        options.create(true).truncate(false);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    static NEXT: AtomicUsize = AtomicUsize::new(0);

    fn sandbox() -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "okfarium-settings-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&root).unwrap();
        root
    }

    #[test]
    fn remembers_and_forgets_across_instances_even_when_folder_is_missing() {
        let home = sandbox();
        let missing = home.join("Offline ü bundle");
        Registry::new(home.clone())
            .unwrap()
            .remember(&missing)
            .unwrap();
        let registry = Registry::new(home.clone()).unwrap();
        registry.remember(&missing).unwrap();
        assert_eq!(registry.roots().unwrap(), [missing.clone()]);
        registry.forget(&missing).unwrap();
        assert!(
            Registry::new(home.clone())
                .unwrap()
                .roots()
                .unwrap()
                .is_empty()
        );
        fs::remove_file(home.join(FILE)).unwrap();
        fs::remove_file(home.join("bundles.lock")).unwrap();
        fs::remove_dir(home).unwrap();
    }

    #[test]
    fn replace_only_an_existing_registration_and_merge_duplicates() {
        let home = sandbox();
        let registry = Registry::new(home.clone()).unwrap();
        let parent = home.join("project");
        let inner = parent.join("knowledge");
        registry.remember(&parent).unwrap();
        registry.remember(&inner).unwrap();
        assert_eq!(registry.roots().unwrap(), [parent.clone(), inner.clone()]);
        registry.replace(&parent, &inner).unwrap();
        assert!(registry.replace(&parent, &parent).is_err());
        assert_eq!(registry.roots().unwrap(), [inner]);
        fs::remove_file(home.join(FILE)).unwrap();
        fs::remove_file(home.join("bundles.lock")).unwrap();
        fs::remove_dir(home).unwrap();
    }

    #[test]
    fn one_hundred_roots_restore_without_truncation() {
        let home = sandbox();
        let registry = Registry::new(home.clone()).unwrap();
        let expected = (0..100)
            .map(|i| home.join(format!("bundle-{i:03}")))
            .collect::<Vec<_>>();
        for path in &expected {
            registry.remember(path).unwrap();
        }
        registry.remember(&expected[99]).unwrap();
        assert_eq!(
            Registry::new(home.clone()).unwrap().roots().unwrap(),
            expected
        );
        registry.forget(&expected[9]).unwrap();
        let actual = registry.roots().unwrap();
        assert_eq!(actual.len(), 99);
        assert_eq!(actual.last(), expected.last());
        fs::remove_file(home.join(FILE)).unwrap();
        fs::remove_file(home.join("bundles.lock")).unwrap();
        fs::remove_dir(home).unwrap();
    }

    #[test]
    fn concurrent_adds_merge_and_unsupported_settings_are_not_overwritten() {
        let home = sandbox();
        std::thread::scope(|scope| {
            for name in ["A", "B"] {
                let registry = Registry::new(home.clone()).unwrap();
                let root = home.join(name);
                scope.spawn(move || registry.remember(&root).unwrap());
            }
        });
        assert_eq!(
            Registry::new(home.clone()).unwrap().roots().unwrap().len(),
            2
        );
        let future = r#"{"version":99,"roots":[]}"#;
        fs::write(home.join(FILE), future).unwrap();
        assert!(
            Registry::new(home.clone())
                .unwrap()
                .remember(&home.join("C"))
                .is_err()
        );
        assert_eq!(fs::read_to_string(home.join(FILE)).unwrap(), future);
        fs::remove_file(home.join(FILE)).unwrap();
        fs::remove_file(home.join("bundles.lock")).unwrap();
        fs::remove_dir(home).unwrap();
    }
}
