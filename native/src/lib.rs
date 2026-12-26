use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::HashSet, fs, io::Read, path::Path};
use unicode_normalization::UnicodeNormalization;

#[cfg(windows)]
pub mod cache_path;

#[cfg(all(any(windows, target_os = "linux"), feature = "sqlite-index"))]
pub mod cache_runtime;

#[cfg(feature = "sqlite-index")]
pub mod sqlite_index;

pub mod discovery;
pub mod insights;
mod maintenance;
pub mod ranking;
mod review;
pub mod saved;
pub use maintenance::maintenance_issues;
pub use review::{explorer_html, front as parse_frontmatter, graph_html, inspect, review_html};

pub type Result<T> = std::result::Result<T, String>;
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const FILE_BYTES: usize = 512 * 1024;
const TREE_BYTES: usize = 16 * 1024 * 1024;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct File {
    pub path: String,
    pub content: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    pub files: Vec<File>,
    pub as_of: String,
    pub declared_revision: Option<String>,
    pub expected_snapshot: Option<String>,
    pub offset: Option<usize>,
    pub limit: Option<usize>,
    #[serde(skip)]
    pub capture: Option<CaptureReceipt>,
}
#[derive(Default, Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CaptureReceipt {
    pub omitted_count: usize,
    omissions: Vec<CaptureOmission>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
pub struct CaptureOmission {
    pub path: String,
    pub reason: String,
}
impl CaptureReceipt {
    fn from_omissions(mut omissions: Vec<CaptureOmission>) -> Self {
        omissions.sort();
        Self {
            omitted_count: omissions.len(),
            omissions,
        }
    }
    pub fn summary(&self) -> Value {
        json!({"scope":"local-markdown","status":if self.omitted_count==0 {"complete"}else{"incomplete"},
        "omittedCount":self.omitted_count,"omissions":&self.omissions[..self.omissions.len().min(100)],"omissionsTruncated":self.omitted_count>100})
    }
    pub fn omissions(&self) -> &[CaptureOmission] {
        &self.omissions
    }
    fn refused(&self) -> String {
        let details = self
            .omissions
            .iter()
            .take(100)
            .map(|o| format!("{} ({})", o.path, o.reason))
            .collect::<Vec<_>>()
            .join(", ");
        format!(
            "Incomplete Markdown capture. Previous complete index kept. {} omitted (showing up to 100): {details}",
            self.omitted_count
        )
    }
}

impl Input {
    pub fn capture(path: &Path, as_of: String) -> Result<Self> {
        let root = path
            .canonicalize()
            .map_err(|_| "Could not open local bundle root".to_string())?;
        if !root.is_dir() {
            return Err("Choose a local bundle folder.".into());
        }
        let mut dirs = vec![root.clone()];
        let mut files = vec![];
        let mut entries = 0;
        let mut bytes = 0;
        let mut omitted = Vec::new();
        while let Some(dir) = dirs.pop() {
            if dir
                .canonicalize()
                .map_err(|_| "Bundle directory unavailable".to_string())?
                != dir
            {
                return Err("Bundle directory changed while scanning.".into());
            }
            for entry in
                fs::read_dir(&dir).map_err(|_| "Could not list bundle folder".to_string())?
            {
                let entry = entry.map_err(|_| "Could not read bundle entry".to_string())?;
                entries += 1;
                if entries > 20_000 {
                    return Err("Bundle filesystem entry limit exceeded.".into());
                }
                if entry.file_name().to_string_lossy().starts_with('.') {
                    continue;
                }
                let path = entry.path();
                let rel = path
                    .strip_prefix(&root)
                    .ok()
                    .and_then(|p| p.to_str())
                    .ok_or("Invalid bundle path")?
                    .replace('\\', "/");
                let meta = fs::symlink_metadata(&path)
                    .map_err(|_| "Bundle entry changed while scanning".to_string())?;
                if indirect(&meta) {
                    omitted.push((rel, "indirect-entry"));
                    continue;
                }
                if meta.is_dir() {
                    dirs.push(path);
                    continue;
                }
                if !path
                    .extension()
                    .is_some_and(|x| x.eq_ignore_ascii_case("md"))
                {
                    continue;
                }
                if !meta.is_file() {
                    omitted.push((rel, "not-regular-markdown"));
                    continue;
                }
                if path.canonicalize().ok().as_ref() != Some(&path) {
                    omitted.push((rel, "path-changed-or-unavailable"));
                    continue;
                }
                if meta.len() > FILE_BYTES as u64 {
                    omitted.push((rel, "markdown-size-limit"));
                    continue;
                }
                let content = match read_bounded(&path, FILE_BYTES) {
                    Ok(text) => text,
                    Err(e) => {
                        omitted.push((
                            rel,
                            if e == "File is not UTF-8" {
                                "invalid-markdown-encoding"
                            } else {
                                "unreadable-markdown"
                            },
                        ));
                        continue;
                    }
                };
                bytes += content.len();
                if files.len() >= 4000 || bytes > TREE_BYTES {
                    return Err("Bundle Markdown snapshot limit exceeded.".into());
                }
                files.push(File { path: rel, content });
            }
        }
        if files.is_empty() && omitted.is_empty() {
            return Err("Selected bundle has no eligible Markdown files.".into());
        }
        let capture = CaptureReceipt::from_omissions(
            omitted
                .into_iter()
                .map(|(path, reason)| CaptureOmission {
                    path,
                    reason: reason.to_owned(),
                })
                .collect(),
        );
        Self {
            files,
            as_of,
            declared_revision: None,
            expected_snapshot: None,
            offset: None,
            limit: None,
            capture: Some(capture),
        }
        .checked()
    }
    pub fn capture_receipt(&self) -> Value {
        match &self.capture {
            Some(r) => r.summary(),
            None => json!({"scope":"supplied-files","status":"not-assessed"}),
        }
    }

    pub fn checked(mut self) -> Result<Self> {
        if instant(&self.as_of).is_none() {
            return Err("asOf requires YYYY-MM-DD or an explicit-offset ISO datetime.".into());
        }
        if self.files.len() > 10_000 || self.limit.is_some_and(|n| !(1..=1000).contains(&n)) {
            return Err("Snapshot exceeds file or pagination limit.".into());
        }
        if self
            .declared_revision
            .as_ref()
            .is_some_and(|s| s.trim().is_empty() || s.encode_utf16().count() > 256)
        {
            return Err("Invalid declaredRevision.".into());
        }
        let mut total = 0;
        let mut paths = HashSet::new();
        for f in &self.files {
            total += f.content.len();
            if total > 32 * 1024 * 1024 || f.content.len() > 2 * 1024 * 1024 {
                return Err("Snapshot exceeds byte limits.".into());
            }
            if !safe_path(&f.path) || !paths.insert(f.path.to_lowercase()) {
                return Err(format!(
                    "Unsafe or duplicate bundle path: {}",
                    clip(&f.path, 100)
                ));
            }
        }
        self.files
            .sort_by(|a, b| a.path.encode_utf16().cmp(b.path.encode_utf16()));
        if let Some(expected) = &self.expected_snapshot {
            if expected.len() != 64
                || !expected
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            {
                return Err("expectedSnapshot requires lowercase SHA-256.".into());
            }
            if expected != &self.digest() {
                return Err("Captured snapshot does not match expectedSnapshot.".into());
            }
        }
        Ok(self)
    }
    pub fn digest(&self) -> String {
        let files = self
            .files
            .iter()
            .map(|f| (&f.path, &f.content))
            .collect::<Vec<_>>();
        hash(
            serde_json::to_vec(&files)
                .expect("strings serialize")
                .as_slice(),
        )
    }
    pub fn snapshot(&self) -> Value {
        let mut v = json!({"digest":self.digest(),"fileCount":self.files.len()});
        if let Some(r) = &self.declared_revision {
            v["declaredRevision"] = json!(r);
        }
        v
    }
    pub fn read(&self, path: &str) -> Result<Value> {
        let file = self
            .files
            .iter()
            .find(|f| f.path == path)
            .ok_or("Page not found in captured bundle; use the exact path from search.")?;
        Ok(
            json!({"snapshot": self.snapshot(),"capture":self.capture_receipt(),"path":path,"title":page_title(file),"content":file.content}),
        )
    }
    pub fn search(&self, query: &str, limit: usize) -> Result<Value> {
        if query.trim().is_empty()
            || query.encode_utf16().count() > 180
            || !(1..=100).contains(&limit)
        {
            return Err("Use a query of 1–180 characters and limit of 1–100.".into());
        }
        let ranking = ranking::Query::new(query);
        if ranking.terms.is_empty() {
            return Err("Search requires at least one word or number.".into());
        }
        let q = ranking.text.clone();
        let terms = &ranking.terms;
        let mut hits = vec![];
        for f in &self.files {
            let t = page_title(f);
            let Some(rank) = ranking.score(&t, &f.path, &f.content) else {
                continue;
            };
            let lines = f.content.lines();
            let hit = lines
                .clone()
                .enumerate()
                .find(|(_, line)| line.to_lowercase().contains(&q))
                .or_else(|| {
                    lines
                        .enumerate()
                        .find(|(_, line)| terms.iter().any(|t| line.to_lowercase().contains(t)))
                });
            hits.push((rank,&f.path,json!({"path":f.path,"title":t,"line":hit.map(|(i,_)|i+1),"snippet":hit.map(|(_,s)|clip(s.trim(),240)).unwrap_or_default()})));
        }
        hits.sort_by(|a, b| {
            b.0.cmp(&a.0)
                .then_with(|| a.1.encode_utf16().cmp(b.1.encode_utf16()))
        });
        let total = hits.len();
        Ok(
            json!({"snapshot":self.snapshot(),"capture":self.capture_receipt(),"total":total,"results":hits.into_iter().take(limit).map(|h|h.2).collect::<Vec<_>>() }),
        )
    }
}
pub fn today() -> String {
    Utc::now().date_naive().to_string()
}
pub fn instant(s: &str) -> Option<i64> {
    if s.len() == 10 {
        let d = NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()?;
        if d.to_string() != s {
            return None;
        }
        Some(d.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis())
    } else if s.len() <= 64 {
        DateTime::parse_from_rfc3339(s)
            .ok()
            .map(|d| d.timestamp_millis())
    } else {
        None
    }
}
pub fn hash(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
fn clip(s: &str, max: usize) -> String {
    let mut n = 0;
    let mut end = 0;
    for (i, c) in s.char_indices() {
        n += c.len_utf16();
        if n > max {
            break;
        }
        end = i + c.len_utf8();
    }
    s[..end].to_string()
}
fn safe_path(path: &str) -> bool {
    !path.is_empty()
        && path.encode_utf16().count() <= 512
        && path.nfc().eq(path.chars())
        && !path
            .chars()
            .any(|c| c == '\\' || c == ':' || c.is_ascii_control())
        && path.split('/').all(|s| {
            let first = s.split('.').next().unwrap_or("").to_ascii_lowercase();
            let port = first
                .strip_prefix("com")
                .or_else(|| first.strip_prefix("lpt"));
            !s.is_empty()
                && !s.ends_with(['.', ' '])
                && !matches!(first.as_str(), "con" | "prn" | "aux" | "nul")
                && !port.is_some_and(|r| r.len() == 1 && matches!(r.as_bytes()[0], b'1'..=b'9'))
        })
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
pub fn read_bounded(path: &Path, max: usize) -> Result<String> {
    let meta = fs::symlink_metadata(path).map_err(|_| "File is unavailable".to_string())?;
    if !meta.is_file() || indirect(&meta) || meta.len() > max as u64 {
        return Err("File is indirect, not regular, or exceeds the size limit.".into());
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000); // Open the reparse point itself, not its target.
    }
    let f = options
        .open(path)
        .map_err(|_| "Could not read file".to_string())?;
    let m = f
        .metadata()
        .map_err(|_| "Could not inspect opened file".to_string())?;
    if !m.is_file() || indirect(&m) {
        return Err("Opened file is not a regular file.".into());
    }
    let mut data = Vec::new();
    f.take(max as u64 + 1)
        .read_to_end(&mut data)
        .map_err(|_| "Could not read complete file".to_string())?;
    if data.len() > max {
        return Err("File exceeded size limit while reading.".into());
    }
    let data = String::from_utf8(data).map_err(|_| "File is not UTF-8".to_string())?;
    Ok(data
        .strip_prefix('\u{feff}')
        .map(str::to_owned)
        .unwrap_or(data))
}
/// Only the first directory defines a graph category. Its index supplies a display label.
pub fn category_title(path: &str, raw: &str) -> Option<(String, String)> {
    let key = path.strip_suffix("/index.md")?;
    if key.is_empty() || key.contains('/') {
        return None;
    }
    folder_title(path, raw)
}

/// Every authored folder index may supply a Library tree heading, including
/// nested folders. Graph category/color semantics remain top-level only.
pub fn folder_title(path: &str, raw: &str) -> Option<(String, String)> {
    use pulldown_cmark::{Event, Parser, Tag, TagEnd};
    let key = path.strip_suffix("/index.md")?;
    if key.is_empty() {
        return None;
    }
    let (body, fm, _, _) = parse_frontmatter(raw);
    if let Some(title) = fm["title"]
        .as_str()
        .map(str::trim)
        .filter(|t| !t.is_empty())
    {
        return Some((key.into(), clip(title, 200)));
    }
    let mut heading = false;
    let mut text = String::new();
    for event in Parser::new(body) {
        match event {
            Event::Start(Tag::Heading { .. }) => heading = true,
            Event::Text(t) | Event::Code(t) if heading => text.push_str(&t),
            Event::End(TagEnd::Heading(_)) => break,
            _ => (),
        }
    }
    (!text.trim().is_empty()).then(|| (key.into(), clip(text.trim(), 200)))
}

pub fn page_title(f: &File) -> String {
    let parsed = review::front(&f.content);
    if let Some(x) = parsed
        .1
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|x| !x.is_empty())
    {
        return clip(x, 200);
    }
    for l in f.content.lines() {
        if let Some(t) = l
            .strip_prefix("# ")
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return clip(t, 200);
        }
    }
    clip(&f.path, 200)
}
pub fn load(path: &Path, as_of: Option<String>) -> Result<Input> {
    let p = path
        .canonicalize()
        .map_err(|_| "Input path is unavailable".to_string())?;
    if p.is_dir() {
        return Input::capture(&p, as_of.unwrap_or_else(today));
    }
    if as_of.is_some() {
        return Err("Set asOf inside the supplied snapshot JSON.".into());
    }
    let raw = read_bounded(&p, 64 * 1024 * 1024)?;
    serde_json::from_str::<Input>(&raw)
        .map_err(|e| format!("Invalid snapshot JSON: {e}"))?
        .checked()
}
