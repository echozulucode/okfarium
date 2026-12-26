// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
use serde::Serialize;
use serde_json::Value;
use std::{
    cmp::Ordering,
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
    sync::Arc,
};
#[derive(Clone, Serialize)]
pub struct RepoInfo {
    categories: BTreeMap<String, String>,
    id: usize,
    name: String,
    root: String,
    count: usize,
    skipped: usize,
    omissions: Vec<okfarium_core::CaptureOmission>,
    notice: Option<String>,
    generation: Option<String>,
}
pub struct Repo {
    categories: BTreeMap<String, String>,
    pub notice: Option<String>,
    root: PathBuf,
    name: String,
    docs: Vec<Doc>,
    count: usize,
    capture: Option<okfarium_core::CaptureReceipt>,
    large: Option<okfarium_core::sqlite_index::graph::Manifest>,
    #[cfg(any(windows, target_os = "linux"))]
    cached: Option<(okfarium_core::sqlite_index::Store, String)>,
}
struct Doc {
    path: String,
    title: String,
    body: String,
    tags: Vec<String>,
    description: String,
    body_line: usize,
}
#[derive(Serialize)]
pub struct PageIdentity<'a> {
    path: &'a str,
    title: &'a str,
    id: Option<&'a str>,
}
#[derive(Serialize)]
pub struct Entry {
    repo_id: usize,
    repo: String,
    path: String,
    title: String,
    line: Option<usize>,
    snippet: String,
    tags: Vec<String>,
    matched: bool,
}

fn card_entry(repo_id: usize, repo: &str, doc: &Doc, q: &str) -> Entry {
    let tokens: Vec<_> = q
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .take(12)
        .collect();
    let mut fence = None;
    let mut comment = false;
    let mut preview = "";
    let mut best = None;
    let mut best_score = 0;
    for (i, line) in doc
        .body
        .lines()
        .enumerate()
        .skip(doc.body_line.saturating_sub(1))
    {
        let line = line.trim();
        if line.starts_with("```") || line.starts_with("~~~") {
            let mark = &line[..3];
            if fence == Some(mark) {
                fence = None;
            } else if fence.is_none() {
                fence = Some(mark);
            }
            continue;
        }
        if comment || line.starts_with("<!--") {
            comment = !line.contains("-->");
            continue;
        }
        if fence.is_some() || line.is_empty() || line.starts_with('#') || line == "---" {
            continue;
        }
        if preview.is_empty() {
            preview = line;
        }
        if tokens.is_empty() {
            break;
        }
        let lower = line.to_lowercase();
        let hits = tokens.iter().filter(|word| lower.contains(**word)).count();
        let score = hits
            + if lower.contains(q) {
                tokens.len() + 1
            } else {
                0
            };
        if score > best_score {
            best = Some((i + 1, line, lower));
            best_score = score;
            if best_score == 2 * tokens.len() + 1 {
                break;
            }
        }
    }
    let (line, snippet) = if let Some((line, text, lower)) = best {
        let hit = lower
            .find(q)
            .or_else(|| tokens.iter().filter_map(|w| lower.find(*w)).min())
            .unwrap_or(0);
        let start = lower[..hit].chars().count().saturating_sub(110);
        let mut chars = text.chars().skip(start);
        let mut excerpt: String = chars.by_ref().take(360).collect();
        if chars.next().is_some() {
            excerpt.push('…');
        }
        if start > 0 {
            excerpt.insert(0, '…');
        }
        (Some(line), excerpt)
    } else {
        let fallback = if doc.description.is_empty() {
            preview
        } else {
            &doc.description
        };
        (None, fallback.chars().take(270).collect())
    };
    Entry {
        repo_id,
        repo: repo.to_owned(),
        path: doc.path.clone(),
        title: doc.title.clone(),
        line,
        snippet,
        tags: doc.tags.clone(),
        matched: line.is_some(),
    }
}

pub fn scan(input: &Path) -> Result<Repo, String> {
    load(input, false)
}
pub fn refresh(input: &Path) -> Result<Repo, String> {
    okfarium_core::discovery::check_resolved(input)?;
    load(input, true)
}
fn load(input: &Path, refresh: bool) -> Result<Repo, String> {
    let root = input
        .canonicalize()
        .map_err(|_| "Bundle folder is unavailable.")?;
    #[cfg(any(windows, target_os = "linux"))]
    if let Some(cache) = okfarium_core::cache_runtime::Cache::from_env()? {
        let store = cache
            .open(&root, true)?
            .ok_or("Could not open local index.")?;
        return load_indexed(root, &store, refresh);
    }
    let _ = refresh;
    let snapshot = okfarium_core::Input::capture(&root, okfarium_core::today())?;
    Ok(construct(root, snapshot.files, snapshot.capture))
}

#[cfg(any(windows, target_os = "linux"))]
fn load_indexed(
    root: PathBuf,
    ordinary: &okfarium_core::sqlite_index::Store,
    refresh: bool,
) -> Result<Repo, String> {
    let graph = ordinary.exact_graph();
    if let Ok(Some(manifest)) = graph.current()
        && (manifest.markdown_files > 4000
            || manifest.markdown_bytes > 16 * 1024 * 1024
            || !manifest.complete)
    {
        if manifest.complete {
            return load_large_indexed(root, ordinary, refresh);
        }
        // A first graph rebuild can be incomplete even though the separate
        // ordinary store already holds complete data. Prefer that retained
        // generation at startup. On an explicit check, try ordinary capture
        // again first: the bundle may have become small enough to fit.
        let Some(mut previous) = complete_ordinary(ordinary, &root)? else {
            return load_large_indexed(root, ordinary, refresh);
        };
        if !refresh {
            previous.notice = Some(format!(
                "Large bundle capture omitted {} item(s). Retained the previous complete snapshot; refresh to retry.",
                manifest.capture.omitted_count
            ));
            return Ok(previous);
        }
    }
    let snapshot = if refresh {
        ordinary.refresh(&okfarium_core::today())
    } else {
        ordinary.ensure(&okfarium_core::today())
    };
    match snapshot {
        Ok(result) => ordinary_repo(root, ordinary, result.snapshot),
        Err(error)
            if matches!(
                error.as_str(),
                "Bundle filesystem entry limit exceeded."
                    | "Bundle Markdown snapshot limit exceeded."
            ) =>
        {
            load_large_indexed(root, ordinary, refresh)
        }
        Err(error) => Err(error),
    }
}

#[cfg(any(windows, target_os = "linux"))]
fn complete_ordinary(
    store: &okfarium_core::sqlite_index::Store,
    root: &Path,
) -> Result<Option<Repo>, String> {
    let Some(snapshot) = store.current()? else {
        return Ok(None);
    };
    if store.receipt(Some(&snapshot.generation))?.omitted_count != 0 {
        return Ok(None);
    }
    ordinary_repo(root.to_owned(), store, snapshot).map(Some)
}

#[cfg(any(windows, target_os = "linux"))]
fn load_large_indexed(
    root: PathBuf,
    ordinary: &okfarium_core::sqlite_index::Store,
    refresh: bool,
) -> Result<Repo, String> {
    let store = ordinary.exact_graph();
    let manifest = if refresh {
        store.refresh(&okfarium_core::today(), || Ok(()))?
    } else {
        store.ensure(&okfarium_core::today())?
    }
    .manifest;
    if !manifest.complete
        && let Some(mut previous) = complete_ordinary(ordinary, &root)?
    {
        let note = format!(
            "Large bundle capture omitted {} item(s). Retained the previous complete snapshot; refresh to retry.",
            manifest.capture.omitted_count
        );
        if refresh {
            // Even if the first incomplete graph generation was committed,
            // it must never shadow a retained complete ordinary generation.
            return Err(note);
        }
        previous.notice = Some(note);
        return Ok(previous);
    }
    let count = store
        .library_count(&manifest.generation)
        .map_err(|e| e.to_string())?;
    let name = store
        .article(&manifest.generation, "index.md")
        .map_err(|e| e.to_string())?
        .and_then(|a| a.metadata["title"].as_str().map(str::to_owned))
        .unwrap_or_else(|| bundle_name(&root));
    Ok(Repo {
        categories: store
            .folder_titles(&manifest.generation)
            .map_err(|e| e.to_string())?,
        notice: None,
        root,
        name,
        docs: Vec::new(),
        count,
        capture: Some(manifest.capture.clone()),
        large: Some(manifest),
        cached: None,
    })
}
fn bundle_name(root: &Path) -> String {
    root.file_name()
        .and_then(|p| p.to_str())
        .unwrap_or("Local bundle")
        .into()
}

#[cfg(any(windows, target_os = "linux"))]
fn ordinary_repo(
    root: PathBuf,
    store: &okfarium_core::sqlite_index::Store,
    snapshot: okfarium_core::sqlite_index::Snapshot,
) -> Result<Repo, String> {
    let name = store
        .bundle_title(&snapshot.generation)?
        .unwrap_or_else(|| bundle_name(&root));
    Ok(Repo {
        categories: store.folder_titles(&snapshot.generation)?,
        notice: None,
        root,
        name,
        docs: Vec::new(),
        count: snapshot.file_count as usize,
        capture: Some(store.receipt(Some(&snapshot.generation))?),
        large: None,
        cached: Some((store.clone(), snapshot.generation)),
    })
}

fn doc_from_file(file: okfarium_core::File) -> Doc {
    let title = okfarium_core::page_title(&file);
    let (_, front, body_line, _) = okfarium_core::parse_frontmatter(&file.content);
    let mut tag_keys = std::collections::HashSet::new();
    let tags = front["tags"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|tag| !tag.is_empty())
        .filter(|tag| tag_keys.insert(tag.to_lowercase()))
        .take(32)
        .map(|tag| tag.chars().take(64).collect())
        .collect();
    let description = front["description"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .chars()
        .take(270)
        .collect();
    Doc {
        path: file.path,
        title,
        body: file.content,
        tags,
        description,
        body_line,
    }
}
fn construct(
    root: PathBuf,
    files: Vec<okfarium_core::File>,
    capture: Option<okfarium_core::CaptureReceipt>,
) -> Repo {
    let mut docs = files.into_iter().map(doc_from_file).collect::<Vec<_>>();
    docs.sort_unstable_by(|a, b| a.path.cmp(&b.path));
    let name = docs
        .iter()
        .find(|d| d.path == "index.md")
        .map(|doc| doc.title.clone())
        .unwrap_or_else(|| {
            root.file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("Local bundle")
                .to_owned()
        });
    Repo {
        categories: docs
            .iter()
            .filter_map(|d| okfarium_core::folder_title(&d.path, &d.body))
            .collect(),
        notice: None,
        root,
        name,
        count: docs.len(),
        docs,
        capture,
        large: None,
        #[cfg(any(windows, target_os = "linux"))]
        cached: None,
    }
}
#[cfg(test)]
pub fn fixture_repo(path: &Path) -> Repo {
    let root = path.canonicalize().unwrap();
    let input = okfarium_core::Input::capture(&root, okfarium_core::today()).unwrap();
    construct(root, input.files, input.capture)
}

impl Repo {
    pub fn root(&self) -> &Path {
        &self.root
    }

    fn info(&self, id: usize) -> RepoInfo {
        RepoInfo {
            categories: self
                .categories
                .iter()
                .filter(|(key, _)| !key.contains('/'))
                .map(|(key, title)| (key.clone(), title.clone()))
                .collect(),
            id,
            notice: self.notice.clone(),
            name: self.name.clone(),
            root: self.root.to_string_lossy().into_owned(),
            count: self.count,
            omissions: self
                .capture
                .as_ref()
                .map(|r| r.omissions().to_vec())
                .unwrap_or_default(),
            skipped: self.capture.as_ref().map_or(0, |r| r.omitted_count),
            generation: self.generation(),
        }
    }
    pub(crate) fn capture_complete(&self) -> bool {
        self.capture.as_ref().is_some_and(|r| r.omitted_count == 0)
    }
    pub(crate) fn generation(&self) -> Option<String> {
        if let Some(large) = &self.large {
            return Some(large.generation.clone());
        }
        #[cfg(any(windows, target_os = "linux"))]
        if let Some((_, id)) = &self.cached {
            return Some(id.clone());
        }
        None
    }
}
#[derive(Default, Clone)]
pub struct Catalog {
    repos: BTreeMap<usize, Arc<Repo>>,
    next_id: usize,
}
impl Catalog {
    pub fn list(&self) -> Vec<RepoInfo> {
        self.repos.iter().map(|(&id, repo)| repo.info(id)).collect()
    }

    pub fn insert(&mut self, r: Repo) -> Result<RepoInfo, String> {
        let id = self
            .repos
            .iter()
            .find_map(|(&id, open)| (open.root == r.root).then_some(id))
            .unwrap_or_else(|| {
                let id = self.next_id;
                self.next_id += 1;
                id
            });
        let info = r.info(id);
        self.repos.insert(id, Arc::new(r));
        Ok(info)
    }

    pub fn remove(&mut self, id: usize) {
        self.repos.remove(&id);
    }

    pub(crate) fn generation_for(&self, id: usize) -> Result<Option<String>, String> {
        self.repos
            .get(&id)
            .map(|r| r.generation())
            .ok_or_else(|| "Bundle not open in this session".into())
    }

    pub(crate) fn capture_complete_for(&self, id: usize) -> Result<bool, String> {
        self.repos
            .get(&id)
            .map(|r| r.capture_complete())
            .ok_or_else(|| "Bundle not open in this session".into())
    }

    pub(crate) fn id_for_root(&self, root: &Path) -> Option<usize> {
        self.repos
            .iter()
            .find_map(|(&id, repo)| (repo.root() == root).then_some(id))
    }

    /// Catalog identity used by a paged library search. Cached content with
    /// the same generation survives a harmless refresh. Direct captures
    /// must be the same immutable in-memory Repo, not merely the same path.
    pub fn same_library_snapshot(&self, other: &Self, only: Option<usize>) -> bool {
        let ids: Vec<_> = self
            .repos
            .keys()
            .copied()
            .filter(|id| only.is_none_or(|one| one == *id))
            .collect();
        let other_ids: Vec<_> = other
            .repos
            .keys()
            .copied()
            .filter(|id| only.is_none_or(|one| one == *id))
            .collect();
        ids == other_ids
            && ids.iter().all(|id| {
                let a = &self.repos[id];
                let b = &other.repos[id];
                Arc::ptr_eq(a, b)
                    || (a.root == b.root
                        && a.generation().is_some_and(|generation| {
                            b.generation().as_deref() == Some(generation.as_str())
                        }))
            })
    }

    #[cfg(test)]
    pub fn search(&self, query: &str, only: Option<usize>) -> Result<Vec<Entry>, String> {
        self.search_cancellable(query, only, || true)
    }
    pub fn search_cancellable(
        &self,
        query: &str,
        only: Option<usize>,
        current: impl Fn() -> bool,
    ) -> Result<Vec<Entry>, String> {
        let q = query
            .trim()
            .chars()
            .scan(0, |n, c| {
                *n += c.len_utf16();
                (*n <= 180).then_some(c)
            })
            .collect::<String>()
            .to_lowercase();
        let ranking = okfarium_core::ranking::Query::new(&q);
        let mut all = Vec::<(i64, usize, String)>::new();
        for (&id, r) in &self.repos {
            if !current() {
                return Err("Search superseded.".into());
            }
            if only.is_some_and(|one| id != one) {
                continue;
            }
            let mut indexed = None;
            if let Some(large) = &r.large {
                indexed = Some(
                    crate::large_graph::store(&r.root, false)?
                        .library_candidates(&large.generation, &q)
                        .map_err(|e| e.to_string())?,
                );
            }
            #[cfg(any(windows, target_os = "linux"))]
            if let Some((store, generation)) = &r.cached {
                indexed = Some(store.library_candidates(generation, &q)?);
            }
            if let Some(hits) = indexed {
                all.extend(hits.into_iter().map(|h| (h.score, id, h.path)));
            } else {
                all.extend(r.docs.iter().filter_map(|d| {
                    ranking
                        .score(&d.title, &d.path, &d.body)
                        .map(|score| (score, id, d.path.clone()))
                }));
            }
            all.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));
            all.truncate(100);
        }
        // Only read and parse the bodies of global winners. One transaction per
        // contributing bundle, so result memory does not scale with catalog size.
        let mut groups = BTreeMap::<usize, Vec<(i64, String)>>::new();
        for (score, id, path) in all {
            groups.entry(id).or_default().push((score, path));
        }
        let mut results = Vec::new();
        for (id, items) in groups {
            if !current() {
                return Err("Search superseded.".into());
            }
            let r = &self.repos[&id];
            let paths = items.iter().map(|(_, p)| p.clone()).collect::<Vec<_>>();
            let mut indexed = None;
            if let Some(large) = &r.large {
                indexed = Some(
                    crate::large_graph::store(&r.root, false)?
                        .library_files_at(&large.generation, &paths)
                        .map_err(|e| e.to_string())?,
                );
            }
            #[cfg(any(windows, target_os = "linux"))]
            if let Some((store, generation)) = &r.cached {
                indexed = Some(store.library_files_at(generation, &paths)?);
            }
            if let Some(files) = indexed {
                for ((score, _), file) in items.into_iter().zip(files) {
                    results.push((score, card_entry(id, &r.name, &doc_from_file(file), &q)));
                }
            } else {
                for (score, path) in items {
                    let d = r
                        .docs
                        .iter()
                        .find(|d| d.path == path)
                        .ok_or("Indexed page not found.")?;
                    results.push((score, card_entry(id, &r.name, d, &q)));
                }
            }
        }
        results.sort_by(|(x, a), (y, b)| {
            y.cmp(x)
                .then(a.repo_id.cmp(&b.repo_id))
                .then(a.path.cmp(&b.path))
        });
        Ok(results.into_iter().map(|(_, e)| e).collect())
    }

    pub fn page_identities(&self, id: usize) -> Result<Value, String> {
        let repo = self
            .repos
            .get(&id)
            .ok_or("Bundle not open in this session")?;
        if let Some(large) = &repo.large {
            let store = crate::large_graph::store(&repo.root, false)?;
            let mut entries = Vec::new();
            crate::large_graph::for_each_page(&store, &large.generation, |p| entries.push(p))?;
            return serde_json::to_value(entries).map_err(|e| e.to_string());
        }
        #[cfg(any(windows, target_os = "linux"))]
        let owned = repo
            .cached
            .as_ref()
            .map(|(store, generation)| {
                store
                    .files(generation)
                    .map(|files| files.into_iter().map(doc_from_file).collect::<Vec<_>>())
            })
            .transpose()?;
        #[cfg(not(any(windows, target_os = "linux")))]
        let owned: Option<Vec<Doc>> = None;
        let entries = owned
            .as_deref()
            .unwrap_or(&repo.docs)
            .iter()
            .map(|doc| {
                let mut lines = doc.body.lines();
                let id = if lines.next().map(str::trim) == Some("---") {
                    lines
                        .take_while(|line| !matches!(line.trim(), "---" | "..."))
                        .find_map(|line| {
                            line.strip_prefix("id:")
                                .map(|value| value.trim().trim_matches(['\'', '"']))
                        })
                        .filter(|value| value.starts_with("okf://") && value.len() <= 1024)
                } else {
                    None
                };
                PageIdentity {
                    path: &doc.path,
                    title: &doc.title,
                    id,
                }
            })
            .collect::<Vec<_>>();
        serde_json::to_value(entries).map_err(|e| e.to_string())
    }

    pub fn root(&self, id: usize) -> Result<PathBuf, String> {
        self.repos
            .get(&id)
            .map(|r| r.root.clone())
            .ok_or_else(|| "Bundle not open in this session".into())
    }
    pub fn prefers_tiled(&self, id: usize) -> Result<bool, String> {
        let repo = self
            .repos
            .get(&id)
            .ok_or("Bundle not open in this session")?;
        Ok(repo.large.is_some() || repo.count > 600)
    }
    pub fn stored_graph(&self, id: usize) -> Result<Option<Value>, String> {
        let repo = self
            .repos
            .get(&id)
            .ok_or("Bundle not open in this session")?;
        if repo.count > 600 {
            return Err(
                "This graph is too large for Desktop. You can still browse and read its pages."
                    .into(),
            );
        }
        #[cfg(any(windows, target_os = "linux"))]
        if let Some((store, generation)) = &repo.cached {
            return Ok(Some(store.graph(Some(generation))?));
        }
        Ok(None)
    }
    pub fn graph_snapshot(&self, id: usize) -> Result<okfarium_core::Input, String> {
        let repo = self
            .repos
            .get(&id)
            .ok_or("Bundle not open in this session")?;
        if repo.count > 600 {
            return Err(
                "This graph is too large for Desktop. You can still browse and read its pages."
                    .into(),
            );
        }
        Ok(okfarium_core::Input {
            files: repo
                .docs
                .iter()
                .map(|d| okfarium_core::File {
                    path: d.path.clone(),
                    content: d.body.clone(),
                })
                .collect(),
            as_of: okfarium_core::today(),
            declared_revision: None,
            expected_snapshot: None,
            offset: None,
            limit: Some(1000),
            capture: repo.capture.clone(),
        })
    }
    pub fn read(&self, id: usize, path: &str) -> Option<String> {
        let repo = self.repos.get(&id)?;
        if let Some(large) = &repo.large {
            return crate::large_graph::store(&repo.root, false)
                .ok()?
                .article(&large.generation, path)
                .ok()?
                .map(|v| v.content);
        }
        #[cfg(any(windows, target_os = "linux"))]
        if let Some((store, generation)) = &repo.cached {
            return store
                .read(Some(generation), path)
                .ok()?
                .get("content")?
                .as_str()
                .map(str::to_owned);
        }
        let docs = &repo.docs;
        let i = docs.binary_search_by(|d| d.path.as_str().cmp(path)).ok()?;
        Some(docs[i].body.clone())
    }
}
// Paged Library keeps one compact rank session and reads article bodies only
// for this page. No database transaction, file handle or source scan survives
// a request. The Arc-backed catalog snapshot is immutable and inexpensive.
#[derive(Default)]
pub struct LibraryPager {
    serial: u64,
    session: Option<LibrarySession>,
}
#[derive(Clone, Serialize)]
pub struct LibraryGroup {
    key: String,
    label: String,
    count: usize,
    repo_id: usize,
    category_key: Option<String>,
    parent_key: Option<String>,
    depth: usize,
    #[serde(skip)]
    parent_index: Option<usize>,
}
#[derive(Serialize)]
pub struct LibraryEntry {
    #[serde(flatten)]
    entry: Entry,
    group_key: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryPage {
    entries: Vec<LibraryEntry>,
    total: usize,
    next_cursor: Option<String>,
    groups: Vec<LibraryGroup>,
}
struct LibrarySession {
    serial: u64,
    catalog: Catalog,
    query: String,
    only: Option<usize>,
    grouped: bool,
    hits: Vec<SessionHit>,
    groups: Vec<LibraryGroup>,
}
struct DraftHit {
    repo_id: usize,
    path: String,
    title_key: String,
    score: i64,
    group: Option<usize>,
}
struct SessionHit {
    repo_id: usize,
    path: String,
    group: Option<usize>,
}

fn library_query(query: &str) -> String {
    query
        .trim()
        .chars()
        .scan(0, |n, c| {
            *n += c.len_utf16();
            (*n <= 180).then_some(c)
        })
        .collect::<String>()
        .to_lowercase()
}

// Input is case-folded once, not during each sort comparison. Compare digit
// runs without integer conversion/overflow; leading zeros are a stable tie.
fn natural_cmp(left: &str, right: &str) -> Ordering {
    let (mut a, mut b) = (left.as_bytes(), right.as_bytes());
    while !a.is_empty() && !b.is_empty() {
        if a[0].is_ascii_digit() && b[0].is_ascii_digit() {
            let ae = a
                .iter()
                .position(|c| !c.is_ascii_digit())
                .unwrap_or(a.len());
            let be = b
                .iter()
                .position(|c| !c.is_ascii_digit())
                .unwrap_or(b.len());
            let (x, y) = (&a[..ae], &b[..be]);
            let sx = &x[x.iter().position(|c| *c != b'0').unwrap_or(x.len())..];
            let sy = &y[y.iter().position(|c| *c != b'0').unwrap_or(y.len())..];
            let order = sx
                .len()
                .cmp(&sy.len())
                .then(sx.cmp(sy))
                .then(x.len().cmp(&y.len()));
            if order != Ordering::Equal {
                return order;
            }
            a = &a[ae..];
            b = &b[be..];
        } else {
            let order = a[0].cmp(&b[0]);
            if order != Ordering::Equal {
                return order;
            }
            a = &a[1..];
            b = &b[1..];
        }
    }
    a.len().cmp(&b.len())
}

fn folder_label(repo: &Repo, folder: &str) -> String {
    if let Some(title) = repo.categories.get(folder) {
        return title.clone();
    }
    let name = folder
        .rsplit('/')
        .next()
        .unwrap_or(folder)
        .replace(['-', '_'], " ");
    let mut chars = name.chars();
    chars
        .next()
        .map(|first| first.to_uppercase().chain(chars).collect())
        .unwrap_or(name)
}

// Groups are synthesized from actual relative folder paths, never from
// ambiguous display labels. Every hit belongs to its direct parent folder;
// ancestors can exist as headers even when they contain no direct hit.
fn library_group_path(
    repo_id: usize,
    repo: &Repo,
    folder: &str,
    all_bundles: bool,
    group_map: &mut BTreeMap<(usize, String), usize>,
    groups: &mut Vec<LibraryGroup>,
) -> Option<usize> {
    if let Some(&group) = group_map.get(&(repo_id, folder.to_owned())) {
        return Some(group);
    }
    let mut parent = None;
    if all_bundles {
        let id = *group_map
            .entry((repo_id, String::new()))
            .or_insert_with(|| {
                groups.push(LibraryGroup {
                    key: format!("bundle:{repo_id}"),
                    label: repo.name.clone(),
                    count: 0,
                    repo_id,
                    category_key: None,
                    parent_key: None,
                    depth: 0,
                    parent_index: None,
                });
                groups.len() - 1
            });
        parent = Some(id);
    }
    let mut path = String::new();
    for segment in folder.split('/').filter(|s| !s.is_empty()) {
        if !path.is_empty() {
            path.push('/');
        }
        path.push_str(segment);
        let id = *group_map.entry((repo_id, path.clone())).or_insert_with(|| {
            groups.push(LibraryGroup {
                key: format!("folder:{repo_id}:{path}"),
                label: folder_label(repo, &path),
                count: 0,
                repo_id,
                category_key: Some(path.clone()),
                parent_key: parent.map(|p| groups[p].key.clone()),
                depth: parent.map_or(0, |p| groups[p].depth + 1),
                parent_index: parent,
            });
            groups.len() - 1
        });
        parent = Some(id);
    }
    parent
}

const STALE_LIBRARY: &str = "Library results expired or changed; restart the search.";

impl LibraryPager {
    pub fn page(
        &mut self,
        catalog: &Catalog,
        query: &str,
        only: Option<usize>,
        grouped: bool,
        cursor: Option<&str>,
        limit: usize,
        current: impl Fn() -> bool,
    ) -> Result<LibraryPage, String> {
        if !(1..=100).contains(&limit) {
            return Err("Use a Library page size from 1 to 100.".into());
        }
        if only.is_some_and(|id| !catalog.repos.contains_key(&id)) {
            return Err("Bundle not open in this session".into());
        }
        if !current() {
            return Err("Search superseded.".into());
        }
        let query = library_query(query);
        let offset = match cursor {
            None => {
                // Only one ranked session retained; changing query cannot
                // keep an unbounded history of metadata or old snapshots.
                self.session = None;
                self.serial = self
                    .serial
                    .checked_add(1)
                    .ok_or("Library session counter exhausted.")?;
                self.session = Some(LibrarySession::build(
                    self.serial,
                    catalog,
                    query,
                    only,
                    grouped,
                    &current,
                )?);
                0
            }
            Some(cursor) => {
                if cursor.len() > 64 {
                    return Err(STALE_LIBRARY.into());
                }
                let mut parts = cursor.split(':');
                let (Some("v1"), Some(serial), Some(offset), None) =
                    (parts.next(), parts.next(), parts.next(), parts.next())
                else {
                    return Err(STALE_LIBRARY.into());
                };
                let (Ok(serial), Ok(offset)) = (serial.parse::<u64>(), offset.parse::<usize>())
                else {
                    return Err(STALE_LIBRARY.into());
                };
                let session = self.session.as_ref().ok_or(STALE_LIBRARY)?;
                if serial != session.serial
                    || query != session.query
                    || only != session.only
                    || grouped != session.grouped
                    || !catalog.same_library_snapshot(&session.catalog, only)
                    || offset == 0
                    || offset >= session.hits.len()
                {
                    return Err(STALE_LIBRARY.into());
                }
                offset
            }
        };
        let session = self.session.as_ref().ok_or(STALE_LIBRARY)?;
        session.materialize(offset, limit, &current)
    }
}

impl LibrarySession {
    fn build(
        serial: u64,
        catalog: &Catalog,
        query: String,
        only: Option<usize>,
        grouped: bool,
        current: &impl Fn() -> bool,
    ) -> Result<Self, String> {
        use okfarium_core::sqlite_index::LibraryCatalogCandidate;
        let ranking = okfarium_core::ranking::Query::new(&query);
        let mut drafts = Vec::new();
        let mut group_map = BTreeMap::<(usize, String), usize>::new();
        let mut groups: Vec<LibraryGroup> = Vec::new();
        for (&id, repo) in &catalog.repos {
            if only.is_some_and(|one| one != id) {
                continue;
            }
            if !current() {
                return Err("Search superseded.".into());
            }
            let mut indexed = None;
            if let Some(large) = &repo.large {
                let result = crate::large_graph::store(&repo.root, false)?
                    .library_catalog_candidates(&large.generation, &query, current);
                if !current() {
                    return Err("Search superseded.".into());
                }
                indexed = Some(result.map_err(|e| e.to_string())?);
            }
            #[cfg(any(windows, target_os = "linux"))]
            if let Some((store, generation)) = &repo.cached {
                indexed = Some(store.library_catalog_candidates(generation, &query, current)?);
            }
            let mut add = |hit: LibraryCatalogCandidate| {
                let group = if grouped {
                    let folder = hit.path.rsplit_once('/').map_or("", |(path, _)| path);
                    let group = library_group_path(
                        id,
                        repo,
                        folder,
                        only.is_none(),
                        &mut group_map,
                        &mut groups,
                    );
                    let mut ancestor = group;
                    while let Some(index) = ancestor {
                        groups[index].count += 1;
                        ancestor = groups[index].parent_index;
                    }
                    group
                } else {
                    None
                };
                drafts.push(DraftHit {
                    repo_id: id,
                    path: hit.path,
                    title_key: if grouped && query.is_empty() {
                        hit.title.to_lowercase()
                    } else {
                        String::new()
                    },
                    score: hit.score,
                    group,
                });
            };
            if let Some(hits) = indexed {
                for (index, hit) in hits.into_iter().enumerate() {
                    if index % 128 == 0 && !current() {
                        return Err("Search superseded.".into());
                    }
                    add(hit);
                }
            } else {
                for (index, doc) in repo.docs.iter().enumerate() {
                    if index % 128 == 0 && !current() {
                        return Err("Search superseded.".into());
                    }
                    if let Some(score) = ranking.score(&doc.title, &doc.path, &doc.body) {
                        add(LibraryCatalogCandidate {
                            path: doc.path.clone(),
                            title: doc.title.clone(),
                            score,
                        });
                    }
                }
            }
        }
        let keys = groups
            .iter()
            .map(|g| g.label.to_lowercase())
            .collect::<Vec<_>>();
        let mut children = BTreeMap::<Option<usize>, Vec<usize>>::new();
        for (id, group) in groups.iter().enumerate() {
            children.entry(group.parent_index).or_default().push(id);
        }
        for siblings in children.values_mut() {
            siblings.sort_by(|&a, &b| {
                natural_cmp(&keys[a], &keys[b])
                    .then(
                        catalog.repos[&groups[a].repo_id]
                            .root
                            .cmp(&catalog.repos[&groups[b].repo_id].root),
                    )
                    .then(groups[a].key.cmp(&groups[b].key))
            });
        }
        // Depth-first preorder keeps each subtree contiguous across cursor
        // pages. Direct root cards (None) precede selected-bundle folder groups.
        let mut group_order = Vec::with_capacity(groups.len());
        let mut stack = children.remove(&None).unwrap_or_default();
        stack.reverse();
        while let Some(group) = stack.pop() {
            group_order.push(group);
            if let Some(descendants) = children.remove(&Some(group)) {
                stack.extend(descendants.into_iter().rev());
            }
        }
        let mut group_ranks = vec![0; groups.len()];
        for (rank, &id) in group_order.iter().enumerate() {
            group_ranks[id] = rank;
        }
        drafts.sort_unstable_by(|a, b| {
            a.group
                .map(|g| group_ranks[g])
                .cmp(&b.group.map(|g| group_ranks[g]))
                .then_with(|| {
                    if grouped && query.is_empty() {
                        natural_cmp(&a.title_key, &b.title_key)
                    } else {
                        b.score.cmp(&a.score)
                    }
                })
                .then(
                    catalog.repos[&a.repo_id]
                        .root
                        .cmp(&catalog.repos[&b.repo_id].root),
                )
                .then(a.path.cmp(&b.path))
        });
        if !current() {
            return Err("Search superseded.".into());
        }
        Ok(Self {
            serial,
            catalog: catalog.clone(),
            query,
            only,
            grouped,
            hits: drafts
                .into_iter()
                .map(|h| SessionHit {
                    repo_id: h.repo_id,
                    path: h.path,
                    group: h.group,
                })
                .collect(),
            groups,
        })
    }

    fn materialize(
        &self,
        offset: usize,
        limit: usize,
        current: &impl Fn() -> bool,
    ) -> Result<LibraryPage, String> {
        let end = offset.saturating_add(limit).min(self.hits.len());
        let hits = &self.hits[offset..end];
        let mut by_repo = BTreeMap::<usize, Vec<usize>>::new();
        let mut entries: Vec<Option<LibraryEntry>> = (0..hits.len()).map(|_| None).collect();
        let mut group_seen = BTreeSet::new();
        let mut page_groups = Vec::new();
        for (index, hit) in hits.iter().enumerate() {
            by_repo.entry(hit.repo_id).or_default().push(index);
            // Include complete ancestor metadata even on a continuation
            // whose first hit is several folders deep.
            let mut ancestor = hit.group;
            let mut chain = Vec::new();
            while let Some(group) = ancestor {
                if !group_seen.insert(group) {
                    break;
                }
                chain.push(group);
                ancestor = self.groups[group].parent_index;
            }
            page_groups.extend(chain.into_iter().rev().map(|g| self.groups[g].clone()));
        }
        for (id, indexes) in by_repo {
            if !current() {
                return Err("Search superseded.".into());
            }
            let repo = &self.catalog.repos[&id];
            let paths = indexes
                .iter()
                .map(|&i| hits[i].path.clone())
                .collect::<Vec<_>>();
            let mut indexed = None;
            if let Some(large) = &repo.large {
                indexed = Some(
                    crate::large_graph::store(&repo.root, false)?
                        .library_files_at(&large.generation, &paths)
                        .map_err(|e| match e {
                            okfarium_core::sqlite_index::graph::ReadError::GenerationExpired => {
                                STALE_LIBRARY.into()
                            }
                            other => other.to_string(),
                        })?,
                );
            }
            #[cfg(any(windows, target_os = "linux"))]
            if let Some((store, generation)) = &repo.cached {
                indexed = Some(
                    store
                        .library_files_at(generation, &paths)
                        .map_err(|error| {
                            if error.contains("Index snapshot unavailable") {
                                STALE_LIBRARY.into()
                            } else {
                                error
                            }
                        })?,
                );
            }
            let wrap = |i: usize, entry: Entry| LibraryEntry {
                entry,
                group_key: hits[i].group.map(|g| self.groups[g].key.clone()),
            };
            if let Some(files) = indexed {
                if files.len() != paths.len() {
                    return Err("Library page is incomplete; restart the search.".into());
                }
                for (i, file) in indexes.into_iter().zip(files) {
                    if file.path != hits[i].path {
                        return Err("Library page identity changed; restart the search.".into());
                    }
                    entries[i] = Some(wrap(
                        i,
                        card_entry(id, &repo.name, &doc_from_file(file), &self.query),
                    ));
                }
            } else {
                for i in indexes {
                    let doc = repo
                        .docs
                        .binary_search_by(|d| d.path.as_str().cmp(&hits[i].path))
                        .ok()
                        .and_then(|pos| repo.docs.get(pos))
                        .ok_or("Indexed page not found.")?;
                    entries[i] = Some(wrap(i, card_entry(id, &repo.name, doc, &self.query)));
                }
            }
        }
        if !current() {
            return Err("Search superseded.".into());
        }
        Ok(LibraryPage {
            entries: entries
                .into_iter()
                .map(|e| e.ok_or("Library page is incomplete.".into()))
                .collect::<Result<_, String>>()?,
            total: self.hits.len(),
            next_cursor: (end < self.hits.len()).then(|| format!("v1:{}:{end}", self.serial)),
            groups: page_groups,
        })
    }
}

pub fn read_graph(path: &Path) -> Result<Value, String> {
    let raw = okfarium_core::read_bounded(path, 8 * 1024 * 1024)?;
    validate_graph(serde_json::from_str(&raw).map_err(|e| e.to_string())?)
}

pub fn tiled_cutoff(d: &Value) -> bool {
    d["omittedOccurrences"].as_u64().unwrap_or(0) > 0
        || d["pages"].as_array().is_some_and(|p| p.len() > 600)
        || d["links"].as_array().is_some_and(|p| p.len() > 6500)
}
pub fn validate_graph(d: Value) -> Result<Value, String> {
    let has_str = |v: &Value, k: &str| v[k].as_str().is_some();
    if !matches!(d["schemaVersion"].as_str(), Some("okfarium-graph/1"))
        || !has_str(&d, "name")
        || !has_str(&d, "provenance")
    {
        return Err("Choose a graph exported by a compatible version of OKFarium.".into());
    }
    let pages = d["pages"].as_array().ok_or("Missing graph pages")?;
    let links = d["links"].as_array().ok_or("Missing graph links")?;
    // The shared layout is interactive, but intentionally bounded in this pilot.
    if tiled_cutoff(&d)
        || !pages.iter().all(|p| {
            ["path", "title", "kind", "type"]
                .iter()
                .all(|k| has_str(p, k))
        })
        || !links.iter().all(|e| {
            ["from", "to", "kind", "excerpt"]
                .iter()
                .all(|k| has_str(e, k))
                && e["line"].as_u64().is_some()
        })
    {
        return Err("This saved graph is too large or has an unsupported format.".into());
    }
    Ok(d)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn page_fixture(name: &str, n: usize) -> Repo {
        let mut files = vec![
            okfarium_core::File {
                path: "index.md".into(),
                content: format!("---\ntitle: {name}\nokf_version: '0.3'\n---\n# {name}"),
            },
            okfarium_core::File {
                path: "raw/index.md".into(),
                content: "---\ntitle: Useful group 10\n---\n# Unused".into(),
            },
            okfarium_core::File {
                path: "other/index.md".into(),
                content: "---\ntitle: Useful group 2\n---\n# Unused".into(),
            },
        ];
        for i in 0..n {
            files.push(okfarium_core::File {
                path: format!("{}/{i:04}.md", if i % 2 == 0 { "raw" } else { "other" }),
                content: format!(
                    "---\ntype: Note\ntitle: {}\n---\n# Item\nAll have the token.",
                    if i == n - 1 && name == "Bundle 10" {
                        "token".into()
                    } else {
                        format!("Document {i}")
                    }
                ),
            });
        }
        construct(PathBuf::from(name), files, None)
    }

    #[test]
    fn paged_library_browses_all_results_and_keeps_global_group_counts() {
        let mut catalog = Catalog::default();
        // Deliberately reverse natural order and use identical page paths.
        catalog.insert(page_fixture("Bundle 10", 143)).unwrap();
        catalog.insert(page_fixture("Bundle 2", 175)).unwrap();
        let mut pager = LibraryPager::default();
        let mut cursor = None;
        let mut seen = BTreeSet::new();
        let mut bundle_order = Vec::new();
        let mut groups = BTreeMap::new();
        loop {
            let page = pager
                .page(&catalog, "", None, true, cursor.as_deref(), 37, || true)
                .unwrap();
            assert_eq!(page.total, 324);
            assert!(page.entries.len() <= 37);
            for g in page.groups {
                if g.parent_key.is_none() {
                    assert_eq!(g.count, if g.repo_id == 0 { 146 } else { 178 });
                    assert!(g.category_key.is_none());
                    assert_eq!(g.depth, 0);
                } else {
                    assert_eq!(g.depth, 1);
                    assert!(g.category_key.is_some());
                    assert!(groups.contains_key(g.parent_key.as_ref().unwrap()));
                }
                groups.insert(g.key.clone(), g.label);
            }
            for e in page.entries {
                assert!(seen.insert((e.entry.repo_id, e.entry.path)));
                assert!(groups.contains_key(e.group_key.as_ref().unwrap()));
                if bundle_order.last() != Some(&e.entry.repo_id) {
                    bundle_order.push(e.entry.repo_id);
                }
            }
            cursor = page.next_cursor;
            if cursor.is_none() {
                break;
            }
        }
        assert_eq!(bundle_order, vec![1, 0]);
        assert_eq!(seen.len(), 324);
        let page = pager
            .page(&catalog, "", Some(0), true, None, 100, || true)
            .unwrap();
        assert_eq!(page.total, 146);
        assert_eq!(
            page.groups
                .iter()
                .map(|g| g.label.as_str())
                .collect::<Vec<_>>(),
            vec!["Useful group 2", "Useful group 10"]
        );
        assert_eq!(page.groups.iter().map(|g| g.count).sum::<usize>(), 145);
        assert!(
            page.groups
                .iter()
                .all(|g| g.parent_key.is_none() && g.depth == 0)
        );
        let shape = serde_json::to_value(page).unwrap();
        assert!(shape["entries"][0]["repo_id"].is_number());
        assert!(shape["entries"][0]["group_key"].is_null());
        assert!(shape["entries"][1]["group_key"].is_string());
        assert!(shape["nextCursor"].is_string());
    }

    #[test]
    fn nested_library_groups_preserve_ancestors_and_depth_across_pages() {
        let mut files = vec![
            okfarium_core::File {
                path: "index.md".into(),
                content: "# Bundle".into(),
            },
            okfarium_core::File {
                path: "root-note.md".into(),
                content: "---\ntype: Note\n---\n# Root".into(),
            },
            okfarium_core::File {
                path: "alpha/index.md".into(),
                content: "## Authored alpha".into(),
            },
            okfarium_core::File {
                path: "alpha/deep/index.md".into(),
                content: "## Authored deep".into(),
            },
        ];
        for i in 0..5 {
            files.push(okfarium_core::File {
                path: format!("alpha/deep/third-level/page-{i}.md"),
                content: format!("---\ntype: Note\n---\n# Article {i}"),
            });
        }
        files.push(okfarium_core::File {
            path: "beta/note.md".into(),
            content: "---\ntype: Note\n---\n# Last".into(),
        });
        let mut catalog = Catalog::default();
        catalog
            .insert(construct(PathBuf::from("Bundle"), files, None))
            .unwrap();
        let mut pager = LibraryPager::default();
        for only in [None, Some(0)] {
            let mut cursor = None;
            let mut seen = Vec::new();
            loop {
                let page = pager
                    .page(&catalog, "", only, true, cursor.as_deref(), 2, || true)
                    .unwrap();
                let groups: BTreeMap<_, _> =
                    page.groups.iter().map(|g| (g.key.as_str(), g)).collect();
                for e in &page.entries {
                    if e.entry.path.starts_with("alpha/deep/third-level/") {
                        let leaf = groups[e.group_key.as_deref().unwrap()];
                        assert_eq!(leaf.label, "Third level");
                        assert_eq!(leaf.depth, if only.is_some() { 2 } else { 3 });
                        let parent = groups[leaf.parent_key.as_deref().unwrap()];
                        assert_eq!(parent.label, "Authored deep");
                        let alpha = groups[parent.parent_key.as_deref().unwrap()];
                        assert_eq!(alpha.label, "Authored alpha");
                        if only.is_none() {
                            assert_eq!(
                                groups[alpha.parent_key.as_deref().unwrap()].label,
                                "Bundle"
                            );
                        } else {
                            assert!(alpha.parent_key.is_none());
                        }
                    }
                    seen.push(e.entry.path.clone());
                }
                cursor = page.next_cursor;
                if cursor.is_none() {
                    break;
                }
            }
            assert_eq!(seen.len(), 10);
            assert_eq!(seen.iter().collect::<BTreeSet<_>>().len(), 10);
            assert!(seen[..2].contains(&"index.md".to_owned()));
            assert!(seen[..2].contains(&"root-note.md".to_owned()));
            assert_eq!(seen.last().unwrap(), "beta/note.md");
        }
    }

    #[test]
    fn paged_relevance_and_stale_cursor_are_scope_and_query_bound() {
        let mut catalog = Catalog::default();
        catalog.insert(page_fixture("Bundle 10", 121)).unwrap();
        catalog.insert(page_fixture("Bundle 2", 133)).unwrap();
        let mut pager = LibraryPager::default();
        let page = pager
            .page(&catalog, "TOKEN", None, false, None, 100, || true)
            .unwrap();
        assert_eq!(page.total, 254);
        assert_eq!(page.entries[0].entry.title, "token");
        assert!(page.entries.iter().all(|e| e.group_key.is_none()));
        assert!(page.groups.is_empty());
        let cursor = page.next_cursor.unwrap();
        for bad in [
            "v2:1:100",
            "v1:1:99999",
            "v1:1:0",
            "garbage",
            "v1:1:100:bad",
        ] {
            assert!(
                pager
                    .page(&catalog, "token", None, false, Some(bad), 100, || true)
                    .is_err()
            );
        }
        assert!(
            pager
                .page(&catalog, "wrong", None, false, Some(&cursor), 100, || true)
                .is_err()
        );
        assert!(
            pager
                .page(
                    &catalog,
                    "token",
                    Some(0),
                    false,
                    Some(&cursor),
                    100,
                    || true
                )
                .is_err()
        );
        assert!(
            pager
                .page(&catalog, "token", None, true, Some(&cursor), 100, || true)
                .is_err()
        );
        assert!(
            pager
                .page(&catalog, "token", None, false, Some(&cursor), 101, || true)
                .is_err()
        );
        let second = pager
            .page(&catalog, "token", None, false, Some(&cursor), 100, || true)
            .unwrap();
        assert_eq!(second.entries.len(), 100);
        let last = pager
            .page(
                &catalog,
                "token",
                None,
                false,
                second.next_cursor.as_deref(),
                100,
                || true,
            )
            .unwrap();
        assert_eq!(last.entries.len(), 54);
        assert!(last.next_cursor.is_none());
        let mut seen = BTreeSet::new();
        for e in page
            .entries
            .into_iter()
            .chain(second.entries)
            .chain(last.entries)
        {
            assert!(seen.insert((e.entry.repo_id, e.entry.path)));
        }
        assert_eq!(seen.len(), 254);
        let old_catalog = catalog.clone();
        // A direct scope refresh changes snapshot identity even if title/path are unchanged.
        catalog.insert(page_fixture("Bundle 10", 121)).unwrap();
        assert!(!catalog.same_library_snapshot(&old_catalog, None));
        assert!(catalog.same_library_snapshot(&old_catalog, Some(1)));
        assert!(
            pager
                .page(&catalog, "token", None, false, Some(&cursor), 100, || true)
                .is_err()
        );
        assert!(
            pager
                .page(&catalog, "token", None, false, None, 100, || false)
                .is_err()
        );
        let fresh = pager
            .page(&catalog, "absent", None, false, None, 50, || true)
            .unwrap();
        assert_eq!(fresh.total, 0);
        assert!(fresh.next_cursor.is_none());
        assert!(
            pager
                .page(&catalog, "token", None, false, Some(&cursor), 100, || true)
                .is_err()
        );
    }

    #[test]
    fn natural_order_handles_large_numbers_without_overflow() {
        assert_eq!(natural_cmp("device 2", "device 10"), Ordering::Less);
        assert_eq!(natural_cmp("device 2", "device 002"), Ordering::Less);
        assert_eq!(
            natural_cmp(
                "device 99999999999999999999999999999",
                "device 100000000000000000000000000000"
            ),
            Ordering::Less
        );
        assert_eq!(natural_cmp("same", "same"), Ordering::Equal);
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn incomplete_first_large_store_never_shadows_complete_ordinary_on_refresh_or_restore() {
        use std::{
            fs,
            time::{SystemTime, UNIX_EPOCH},
        };
        let base = std::env::temp_dir().join(format!(
            "okf-catalog-fallback-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&base).unwrap();
        struct Cleanup(PathBuf);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let _cleanup = Cleanup(base.clone());
        let root = base.join("bundle");
        let cache = base.join("cache");
        let cache2 = base.join("new-cache");
        for dir in [&root, &cache, &cache2] {
            fs::create_dir(dir).unwrap();
        }
        let root = root.canonicalize().unwrap();
        let put = |value: &str| {
            fs::write(
                root.join("page.md"),
                format!("---\ntype: Note\ntitle: Page\n---\n{value}"),
            )
            .unwrap()
        };
        put("Old complete source");
        let ordinary = okfarium_core::sqlite_index::Store::new(&cache, &root).unwrap();
        let prior = ordinary
            .ensure(&okfarium_core::today())
            .unwrap()
            .snapshot
            .generation;
        // A new large capture can occur independently of Desktop, or when
        // an ordinary refresh exceeds its file/byte cutoff. Exercise the
        // identical large-store commit path directly, without a 4001-file
        // fixture: invalid UTF-8 yields a partial first generation.
        put("Edited source");
        fs::write(root.join("bad.md"), [255]).unwrap();
        let graph = ordinary.exact_graph();
        let partial = graph.ensure(&okfarium_core::today()).unwrap().manifest;
        assert!(!partial.complete);
        assert!(load_large_indexed(root.clone(), &ordinary, true).is_err());
        assert!(load_indexed(root.clone(), &ordinary, true).is_err());
        let restored = load_indexed(root.clone(), &ordinary, false).unwrap();
        assert_eq!(restored.generation().as_deref(), Some(prior.as_str()));
        assert!(restored.capture_complete());
        assert!(
            restored
                .notice
                .as_deref()
                .unwrap()
                .contains("previous complete")
        );
        assert_eq!(ordinary.current().unwrap().unwrap().generation, prior);
        let mut catalog = Catalog::default();
        catalog.insert(restored).unwrap();
        assert!(catalog.capture_complete_for(0).unwrap());
        assert!(
            catalog
                .read(0, "page.md")
                .unwrap()
                .contains("Old complete source")
        );
        // A bundle with no prior complete capture still opens available data.
        let fresh = okfarium_core::sqlite_index::Store::new(&cache2, &root).unwrap();
        assert!(
            !fresh
                .exact_graph()
                .ensure(&okfarium_core::today())
                .unwrap()
                .manifest
                .complete
        );
        let incomplete = load_indexed(root.clone(), &fresh, false).unwrap();
        assert!(!incomplete.capture_complete());
        assert!(incomplete.large.is_some());
        // Repair lets an explicit ordinary refresh replace the stale view,
        // and restart must retain that new complete generation.
        fs::remove_file(root.join("bad.md")).unwrap();
        let fixed = load_indexed(root.clone(), &ordinary, true).unwrap();
        assert!(fixed.capture_complete());
        let fixed_id = fixed.generation().unwrap();
        assert_ne!(fixed_id, prior);
        let reopened = load_indexed(root, &ordinary, false).unwrap();
        assert_eq!(reopened.generation().as_deref(), Some(fixed_id.as_str()));
    }

    #[test]
    fn repo_identity_and_exact_snapshot_paths() {
        let repo = |name: &str| Repo {
            categories: Default::default(),
            notice: None,
            root: PathBuf::from(name),
            name: name.into(),
            docs: vec![Doc {
                path: "page.md".into(),
                title: "Gate".into(),
                body: format!("First\nGate in {name}"),
                tags: Vec::new(),
                description: String::new(),
                body_line: 1,
            }],
            count: 1,
            capture: None,
            large: None,
            #[cfg(any(windows, target_os = "linux"))]
            cached: None,
        };
        let mut c = Catalog::default();
        c.insert(repo("alpha")).unwrap();
        c.insert(repo("beta")).unwrap();
        assert_eq!(c.search("gate", None).unwrap().len(), 2);
        assert_eq!(c.search("gate beta", Some(1)).unwrap()[0].line, Some(2));
        assert!(c.read(1, "../page.md").is_none());
        assert!(c.read(1, "Page.md").is_none());
        assert_eq!(c.read(1, "page.md").unwrap(), "First\nGate in beta");
    }
}
