// Copyright 2026 EchoZed Labs. SPDX-License-Identifier: Apache-2.0
use okfarium_core::saved::{self, BundleSettings, FILE, MAX_BYTES};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
};

pub struct Registry(PathBuf);

impl Registry {
    pub fn new(directory: PathBuf) -> Result<Self, String> {
        if !directory.is_absolute() {
            return Err("The OKFarium settings folder must be an absolute path.".into());
        }
        Ok(Self(directory))
    }

    pub fn roots(&self) -> Result<Vec<PathBuf>, String> {
        saved::roots(&self.0)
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
            // A move to the discovered root must never widen an existing restriction.
            if !saved::access(&self.0)?.available(old) {
                self.write_access(new, false)?;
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

    pub fn sharing(&self) -> Result<std::collections::BTreeMap<PathBuf, bool>, String> {
        let access = saved::access(&self.0)?;
        Ok(self
            .roots()?
            .into_iter()
            .map(|root| {
                let enabled = access.available(&root);
                (root, enabled)
            })
            .collect())
    }

    pub fn set_sharing(&self, root: &Path, enabled: bool) -> Result<(), String> {
        let _lock = self.lock()?;
        if !self.roots()?.iter().any(|p| p == root) {
            return Err("This folder is no longer saved.".into());
        }
        self.write_access(root, enabled)
    }

    fn write_access(&self, root: &Path, enabled: bool) -> Result<(), String> {
        let mut access = saved::access(&self.0)?;
        if access.available(root) == enabled {
            return Ok(());
        }
        if enabled {
            access.overrides.remove(&saved::id(root));
        } else {
            access.overrides.insert(saved::id(root), false);
        }
        let bytes = serde_json::to_vec_pretty(&access)
            .map_err(|_| "Could not encode sharing preferences.")?;
        self.publish(saved::ACCESS, bytes)
    }

    fn lock(&self) -> Result<File, String> {
        let save_error = |e| format!("Could not lock bundle settings: {e}");
        fs::create_dir_all(&self.0).map_err(save_error)?;
        let lock = writable(&self.0.join("bundles.lock"), false).map_err(save_error)?;
        lock.lock().map_err(save_error)?;
        Ok(lock)
    }

    fn edit(
        &self,
        change: impl FnOnce(&mut Vec<PathBuf>) -> Result<bool, String>,
    ) -> Result<(), String> {
        let _lock = self.lock()?;
        let mut roots = self.roots()?;
        if !change(&mut roots)? {
            return Ok(());
        }
        let bytes = serde_json::to_vec_pretty(&BundleSettings { version: 1, roots })
            .map_err(|_| "Could not encode the bundle list. The file was left unchanged.")?;
        self.publish(FILE, bytes)
    }

    // Both files use the same writer lock and atomic replacement.
    fn publish(&self, name: &str, bytes: Vec<u8>) -> Result<(), String> {
        let save_error = |e| format!("Could not save bundle settings: {e}");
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
        fs::rename(temp, self.0.join(name)).map_err(save_error)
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
    fn switching_access_preserves_v1_and_survives_root_replacement() {
        let home = sandbox();
        let registry = Registry::new(home.clone()).unwrap();
        let parent = home.join("project");
        let nested = parent.join("knowledge");
        registry.remember(&parent).unwrap();
        let original = fs::read(home.join(FILE)).unwrap();
        registry.set_sharing(&parent, false).unwrap();
        assert_eq!(fs::read(home.join(FILE)).unwrap(), original);
        registry.replace(&parent, &nested).unwrap();
        assert!(!registry.sharing().unwrap()[&nested]);
        registry.set_sharing(&nested, true).unwrap();
        assert!(registry.sharing().unwrap()[&nested]);
        assert!(registry.set_sharing(&parent, true).is_err());
        for file in [FILE, saved::ACCESS, "bundles.lock"] {
            fs::remove_file(home.join(file)).unwrap()
        }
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
