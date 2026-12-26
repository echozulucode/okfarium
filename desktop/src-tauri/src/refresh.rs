// Copyright 2026 EchoZed Labs. SPDX-License-Identifier: Apache-2.0
//! Nonblocking-workflow primitive for checking an open bundle. Call from a
//! blocking worker, never while holding the catalog or registry mutex.
//!
//! A timestamp inventory is a heuristic, not an assertion about content.
//! An absent, stale, incompatible, corrupt or uncertain receipt takes the
//! existing exact refresh path. Explicit refresh always checks bytes.
use crate::catalog::{self, Repo};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

const POLICY: u32 = 1;
const MAX_ENTRIES: usize = 50_000;
const MAX_RECEIPT: usize = 16 * 1024;
// Periodic exact capture limits the lifetime of a same-size, same-time edit
// that a metadata-only probe cannot distinguish. This is evaluated during
// startup/explicit checks only, not a background timer or file watcher.
const MAX_EXACT_AGE: u64 = 7 * 24 * 60 * 60;
static TEMP_SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum State {
    MetadataUnchanged,
    VerifiedUnchanged,
    Refreshed,
    Incomplete,
    Provisional,
}

pub(crate) struct Outcome {
    pub repo: Option<Repo>,
    pub state: State,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    policy: u32,
    generation: String,
    fingerprint: String,
    exact_at: u64,
}

impl Receipt {
    fn matches(&self, generation: Option<&str>, fingerprint: &str, now: u64) -> bool {
        self.policy == POLICY
            && generation == Some(self.generation.as_str())
            && self.fingerprint == fingerprint
            && now
                .checked_sub(self.exact_at)
                .is_some_and(|age| age < MAX_EXACT_AGE)
    }
}

#[derive(Serialize)]
struct Stamp {
    relative: String,
    kind: &'static str,
    bytes: u64,
    modified_seconds: u64,
    modified_nanos: u32,
    identity: Vec<u64>,
}

#[cfg(windows)]
fn indirect(meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    meta.file_attributes() & 0x400 != 0
}
#[cfg(not(windows))]
fn indirect(meta: &fs::Metadata) -> bool {
    meta.file_type().is_symlink()
}

#[cfg(windows)]
fn identity(meta: &fs::Metadata) -> Vec<u64> {
    use std::os::windows::fs::MetadataExt;
    // Stable std MetadataExt lacks a Windows file index on all supported
    // toolchains. Creation time helps detect replacement; it is not proof.
    vec![meta.creation_time(), u64::from(meta.file_attributes())]
}
#[cfg(unix)]
fn identity(meta: &fs::Metadata) -> Vec<u64> {
    use std::os::unix::fs::MetadataExt;
    vec![
        meta.dev(),
        meta.ino(),
        meta.ctime() as u64,
        meta.ctime_nsec() as u64,
        u64::from(meta.mode()),
    ]
}
#[cfg(not(any(windows, unix)))]
fn identity(_: &fs::Metadata) -> Vec<u64> {
    Vec::new()
}

fn still_current(current: &impl Fn() -> bool) -> Result<(), String> {
    if current() {
        Ok(())
    } else {
        Err("Bundle check cancelled.".into())
    }
}

/// The same visible-tree and case-insensitive Markdown extension rules as the
/// two capture stores. Indirect entries are stamped but never followed; even
/// non-Markdown indirect entries can affect the store's omission receipt.
fn inventory(root: &Path, current: &impl Fn() -> bool) -> Result<String, String> {
    okfarium_core::discovery::check_resolved(root)?;
    let mut dirs = vec![root.to_owned()];
    let mut stamps = Vec::new();
    let mut entries = 0_usize;
    while let Some(dir) = dirs.pop() {
        still_current(current)?;
        okfarium_core::discovery::check_resolved(&dir)?;
        for entry in fs::read_dir(&dir).map_err(|_| "Could not list bundle folder for check.")? {
            still_current(current)?;
            entries += 1;
            if entries > MAX_ENTRIES {
                return Err("Bundle check exceeded inventory entry limit.".into());
            }
            let entry = entry.map_err(|_| "Could not inspect bundle entry for check.")?;
            if entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            let path = entry.path();
            let meta = fs::symlink_metadata(&path)
                .map_err(|_| "Bundle entry changed during metadata check.")?;
            let kind = if indirect(&meta) {
                "indirect"
            } else if meta.is_dir() {
                dirs.push(path);
                continue;
            } else if path
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("md"))
            {
                if meta.is_file() {
                    "markdown"
                } else {
                    "non-regular-markdown"
                }
            } else {
                continue;
            };
            // Do not canonicalize an indirect entry: it may point outside the
            // bundle. All regular file paths must still be our resolved paths.
            if kind != "indirect" && path.canonicalize().ok().as_deref() != Some(&path) {
                return Err("Bundle entry changed during metadata check.".into());
            }
            let relative = path
                .strip_prefix(root)
                .ok()
                .and_then(Path::to_str)
                .ok_or("Invalid bundle path in metadata check.")?
                .replace('\\', "/");
            let modified = meta
                .modified()
                .map_err(|_| "Unable to read bundle timestamp.")?
                .duration_since(UNIX_EPOCH)
                .map_err(|_| "Bundle timestamp predates the supported epoch.")?;
            stamps.push(Stamp {
                relative,
                kind,
                bytes: meta.len(),
                modified_seconds: modified.as_secs(),
                modified_nanos: modified.subsec_nanos(),
                identity: identity(&meta),
            });
        }
    }
    still_current(current)?;
    okfarium_core::discovery::check_resolved(root)?;
    stamps.sort_unstable_by(|a, b| a.relative.cmp(&b.relative));
    let bytes = serde_json::to_vec(&(POLICY, stamps))
        .map_err(|_| "Could not encode bundle metadata inventory.")?;
    Ok(okfarium_core::hash(&bytes))
}

// An explicit refresh always reaches the exact capture even if a previous
// receipt matches every available metadata signal. This matters on filesystems
// with coarse timestamps and after deliberate restoration of mtime.
fn metadata_hit(
    force: bool,
    generation: Option<&str>,
    fingerprint: Option<&str>,
    receipt: Option<&Receipt>,
    now: Option<u64>,
) -> bool {
    !force
        && matches!((fingerprint, receipt, now),
        (Some(fingerprint), Some(receipt), Some(now)) if receipt.matches(generation, fingerprint, now))
}

fn now_secs() -> Option<u64> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs())
}

/// Use the very same validated private cache tree as the SQLite store, never
/// derive a writable path from an untrusted source or change any registry.
#[cfg(any(windows, target_os = "linux"))]
fn receipt_path(root: &Path) -> Result<Option<PathBuf>, String> {
    let Some(cache) = okfarium_core::cache_runtime::Cache::from_env()? else {
        return Ok(None);
    };
    if cache.open(root, false)?.is_none() {
        return Ok(None);
    }
    let base = cache
        .path()
        .canonicalize()
        .map_err(|_| "Private cache directory unavailable.")?;
    okfarium_core::discovery::check_resolved(&base)?;
    Ok(Some(base.join(format!(
        "refresh-v{POLICY}-{}.json",
        okfarium_core::saved::id(root)
    ))))
}

#[cfg(not(any(windows, target_os = "linux")))]
fn receipt_path(_: &Path) -> Result<Option<PathBuf>, String> {
    Ok(None)
}

fn read_receipt(path: &Path) -> Option<Receipt> {
    let parent = path.parent()?;
    okfarium_core::discovery::check_resolved(parent).ok()?;
    // Existing cache metadata is untrusted; refuse symlinks, oversized files,
    // invalid UTF-8 and invalid schema. Any error means exact check is needed.
    let text = okfarium_core::read_bounded(path, MAX_RECEIPT).ok()?;
    serde_json::from_str(&text).ok()
}

fn write_receipt(path: &Path, receipt: &Receipt) -> Result<(), String> {
    let parent = path.parent().ok_or("Missing refresh receipt parent.")?;
    okfarium_core::discovery::check_resolved(parent)?;
    if let Ok(meta) = fs::symlink_metadata(path) {
        if !meta.is_file() || indirect(&meta) {
            return Err("Refresh receipt target is indirect or not regular.".into());
        }
    }
    let bytes = serde_json::to_vec(receipt).map_err(|_| "Could not encode refresh receipt.")?;
    let sequence = TEMP_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let temp = parent.join(format!(
        ".refresh-{}-{sequence}-{}.tmp",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    // A create-new sibling is only our file if this open succeeds.
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut writer = options
        .open(&temp)
        .map_err(|_| "Could not create refresh receipt.")?;
    let result = (|| {
        writer
            .write_all(&bytes)
            .map_err(|_| "Could not write refresh receipt.")?;
        writer
            .sync_all()
            .map_err(|_| "Could not synchronize refresh receipt.")?;
        drop(writer);
        okfarium_core::discovery::check_resolved(parent)?;
        fs::rename(&temp, path).map_err(|_| "Could not publish refresh receipt.")?;
        Ok::<_, String>(())
    })();
    // Clean up only the unique temporary file we created, and only under the
    // still-resolved private cache rather than a replaced ancestor.
    if result.is_err() && okfarium_core::discovery::check_resolved(parent).is_ok() {
        let _ = fs::remove_file(&temp);
    }
    result
}

/// Checks source metadata on a warm startup; force checks actual Markdown
/// bytes even if the timestamp fingerprint has not moved. Exact capture is
/// serialized by the existing per-root SQLite writer lock. The caller owns
/// UI membership checks and a global per-app queue, and should read state.note
/// for provisional/failed checks. A metadata-only hit never rewrites the
/// receipt or claims byte freshness.
pub(crate) fn check(
    root: &Path,
    current_generation: Option<&str>,
    force: bool,
    current: impl Fn() -> bool,
) -> Result<Outcome, String> {
    still_current(&current)?;
    okfarium_core::discovery::check_resolved(root)?;
    let before = inventory(root, &current);
    // Uncertain inventory is not a reason to skip the exact path, but a
    // cancelled scan must not continue to capture or publish a receipt.
    still_current(&current)?;
    let receipt = receipt_path(root)
        .ok()
        .flatten()
        .as_deref()
        .and_then(read_receipt);
    if metadata_hit(
        force,
        current_generation,
        before.as_ref().ok().map(String::as_str),
        receipt.as_ref(),
        now_secs(),
    ) {
        return Ok(Outcome {
            repo: None,
            state: State::MetadataUnchanged,
            note: None,
        });
    }
    still_current(&current)?;
    let repo = catalog::refresh(root)?;
    still_current(&current)?;
    let after = inventory(root, &current);
    still_current(&current)?;
    if !repo.capture_complete() {
        return Ok(Outcome {
            repo: Some(repo),
            state: State::Incomplete,
            note: Some(
                "Only available pages were captured; no complete freshness receipt was recorded."
                    .into(),
            ),
        });
    }
    let fingerprint = match (&before, &after) {
        (Ok(b), Ok(a)) if b == a => a,
        (Ok(_), Ok(_)) => {
            // The legacy exact API may have published an index before this
            // guard sees the move; never adopt it as a freshly verified UI
            // result or establish a metadata baseline. Retry safely.
            return Ok(Outcome {
                repo: None,
                state: State::Provisional,
                note: Some("Source changed during refresh; previous view kept. Refresh again when edits settle.".into()),
            });
        }
        _ => {
            return Ok(Outcome {
                repo: Some(repo),
                state: State::Provisional,
                note: Some("Source was captured, but its before/after metadata could not be checked. No freshness receipt recorded.".into()),
            });
        }
    };
    let generation = repo.generation();
    let same = generation.is_some() && generation.as_deref() == current_generation;
    let mut note = None;
    if let (Some(generation), Some(exact_at)) = (generation, now_secs()) {
        match receipt_path(root) {
            Ok(Some(path)) => {
                if let Err(e) = write_receipt(
                    &path,
                    &Receipt {
                        policy: POLICY,
                        generation,
                        fingerprint: fingerprint.clone(),
                        exact_at,
                    },
                ) {
                    note = Some(format!("{e} The next startup may repeat the exact check."));
                }
            }
            Ok(None) => (),
            Err(e) => note = Some(format!("{e} The next startup may repeat the exact check.")),
        }
    }
    Ok(Outcome {
        repo: Some(repo),
        state: if same {
            State::VerifiedUnchanged
        } else {
            State::Refreshed
        },
        note,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let p = std::env::temp_dir().join(format!(
                "okfarium-refresh-test-{}-{}-{}",
                std::process::id(),
                TEMP_SEQUENCE.fetch_add(1, Ordering::Relaxed),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::create_dir(&p).unwrap();
            Self(p.canonicalize().unwrap())
        }
        fn write(&self, path: &str, bytes: &[u8]) {
            fs::write(self.0.join(path), bytes).unwrap();
        }
        fn inventory(&self) -> String {
            inventory(&self.0, &|| true).unwrap()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            // Owned, uniquely named disposable fixture only. No source/cache
            // environment variables or real saved bundles are used.
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn metadata_detects_changed_added_removed_renamed_markdown() {
        let f = Fixture::new();
        f.write("a.md", b"one");
        let a = f.inventory();
        assert_eq!(a, f.inventory());
        f.write("a.md", b"longer");
        let changed = f.inventory();
        assert_ne!(a, changed);
        f.write("z.MD", b"new");
        let added = f.inventory();
        assert_ne!(changed, added);
        fs::rename(f.0.join("z.MD"), f.0.join("other.md")).unwrap();
        assert_ne!(added, f.inventory());
        fs::remove_file(f.0.join("other.md")).unwrap();
        assert_eq!(changed, f.inventory());
    }
    #[test]
    fn hidden_sources_and_non_markdown_do_not_change_inventory() {
        let f = Fixture::new();
        f.write("a.md", b"one");
        let a = f.inventory();
        fs::create_dir(f.0.join(".hidden")).unwrap();
        f.write(".hidden/private.md", b"excluded");
        f.write("picture.png", b"asset");
        assert_eq!(a, f.inventory());
    }
    #[test]
    fn cancelled_inventory_has_no_result() {
        let f = Fixture::new();
        assert!(inventory(&f.0, &|| false).is_err());
    }
    #[test]
    fn receipt_matches_only_current_generation_recent_stamp_and_policy() {
        let f = Fixture::new();
        f.write("a.md", b"one");
        let hash = f.inventory();
        let r = Receipt {
            policy: POLICY,
            generation: "g1".into(),
            fingerprint: hash.clone(),
            exact_at: 100,
        };
        assert!(r.matches(Some("g1"), &hash, 101));
        assert!(!r.matches(Some("g2"), &hash, 101));
        assert!(!r.matches(None, &hash, 101));
        assert!(!r.matches(Some("g1"), "moved", 101));
        assert!(!r.matches(Some("g1"), &hash, 100 + MAX_EXACT_AGE));
        assert!(!r.matches(Some("g1"), &hash, 99));
    }
    #[test]
    fn force_ignores_even_a_matching_receipt_after_same_size_timestamp_restoration() {
        let f = Fixture::new();
        f.write("a.md", b"one");
        let path = f.0.join("a.md");
        let timestamp = fs::metadata(&path).unwrap().modified().unwrap();
        let previous_hash = f.inventory();
        let r = Receipt {
            policy: POLICY,
            generation: "g1".into(),
            fingerprint: previous_hash.clone(),
            exact_at: 100,
        };
        assert!(metadata_hit(
            false,
            Some("g1"),
            Some(&previous_hash),
            Some(&r),
            Some(101)
        ));
        // Windows can preserve creation and modification time despite a content
        // change of equal length; Unix can reveal the change via ctime. Do not
        // assume every filesystem will reveal it.
        f.write("a.md", b"two");
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_times(fs::FileTimes::new().set_modified(timestamp))
            .unwrap();
        let changed_hash = f.inventory();
        assert_eq!(fs::metadata(&path).unwrap().len(), 3);
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), timestamp);
        assert_eq!(fs::read(&path).unwrap(), b"two");
        assert!(!metadata_hit(
            true,
            Some("g1"),
            Some(&changed_hash),
            Some(&r),
            Some(101)
        ));
        // Even if the timestamp fingerprint remained identical, force still
        // follows the refresh path, not the provisional hit.
        assert!(!metadata_hit(
            true,
            Some("g1"),
            Some(&previous_hash),
            Some(&r),
            Some(101)
        ));
        assert!(!metadata_hit(false, Some("g1"), None, Some(&r), Some(101)));
        assert!(!metadata_hit(
            false,
            Some("g1"),
            Some(&previous_hash),
            None,
            Some(101)
        ));
    }

    #[test]
    fn receipt_write_is_reusable_and_corrupt_receipt_is_not_trusted() {
        let f = Fixture::new();
        let target = f.0.join("receipt.json");
        let r = Receipt {
            policy: POLICY,
            generation: "g1".into(),
            fingerprint: "fp".into(),
            exact_at: 100,
        };
        write_receipt(&target, &r).unwrap();
        assert!(
            read_receipt(&target)
                .unwrap()
                .matches(Some("g1"), "fp", 101)
        );
        let r2 = Receipt {
            generation: "g2".into(),
            ..r
        };
        write_receipt(&target, &r2).unwrap();
        assert!(
            read_receipt(&target)
                .unwrap()
                .matches(Some("g2"), "fp", 101)
        );
        f.write("receipt.json", b"{bad");
        assert!(read_receipt(&target).is_none());
    }
}
