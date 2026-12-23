// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::Arc,
};
#[derive(Clone, Serialize)]
pub struct RepoInfo {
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
    search: String,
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
    if let Ok(store) = crate::large_graph::store(&root, false)
        && let Ok(Some(graph)) = store.current()
        && (graph.markdown_files > 4000
            || graph.markdown_bytes > 16 * 1024 * 1024
            || !graph.complete)
    {
        return load_large(root, refresh);
    }
    match load_legacy(root.clone(), refresh) {
        Err(error)
            if matches!(
                error.as_str(),
                "Bundle filesystem entry limit exceeded."
                    | "Bundle Markdown snapshot limit exceeded."
            ) =>
        {
            load_large(root, refresh)
        }
        other => other,
    }
}

fn load_large(root: PathBuf, refresh: bool) -> Result<Repo, String> {
    let store = crate::large_graph::store(&root, true)?;
    let manifest = if refresh {
        store.refresh(&okfarium_core::today(), || Ok(()))?
    } else {
        store.ensure(&okfarium_core::today())?
    }
    .manifest;
    let count = store
        .library_count(&manifest.generation)
        .map_err(|e| e.to_string())?;
    let name = store
        .article(&manifest.generation, "index.md")
        .map_err(|e| e.to_string())?
        .and_then(|a| a.metadata["title"].as_str().map(str::to_owned))
        .unwrap_or_else(|| bundle_name(&root));
    Ok(Repo {
        notice: None,
        root,
        name,
        docs: Vec::new(),
        count,
        capture: Some(manifest.capture.clone()),
        large: Some(manifest),
        #[cfg(any(windows, target_os = "linux"))]
        cached: None,
    })
}
fn bundle_name(root: &Path) -> String {
    root.file_name()
        .and_then(|p| p.to_str())
        .unwrap_or("Local bundle")
        .into()
}

fn load_legacy(root: PathBuf, refresh: bool) -> Result<Repo, String> {
    #[cfg(any(windows, target_os = "linux"))]
    if let Some(cache) = okfarium_core::cache_runtime::Cache::from_env()? {
        let store = cache
            .open(&root, true)?
            .ok_or("Could not open local index.")?;
        let snapshot = if refresh {
            store.refresh(&okfarium_core::today())?
        } else {
            store.ensure(&okfarium_core::today())?
        }
        .snapshot;
        let name = store
            .bundle_title(&snapshot.generation)?
            .unwrap_or_else(|| bundle_name(&root));
        return Ok(Repo {
            notice: None,
            root,
            name,
            docs: Vec::new(),
            count: snapshot.file_count as usize,
            capture: Some(store.receipt(Some(&snapshot.generation))?),
            large: None,
            cached: Some((store, snapshot.generation)),
        });
    }
    let _ = refresh;
    let snapshot = okfarium_core::Input::capture(&root, okfarium_core::today())?;
    Ok(construct(root, snapshot.files, snapshot.capture))
}
fn doc_from_file(file: okfarium_core::File) -> Doc {
    let title = okfarium_core::page_title(&file);
    let search = file.content.to_lowercase();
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
        search,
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
    fn generation(&self) -> Option<String> {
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
        let words: Vec<_> = q.split_whitespace().take(12).collect();
        let mut all = Vec::<(u8, usize, String)>::new();
        let rank = |d: &Doc| {
            let title = d.title.to_lowercase();
            let path = d.path.to_lowercase();
            if q.is_empty() {
                (d.path == "index.md") as u8
            } else if title == q {
                5
            } else if title.contains(&q) {
                4
            } else if path.contains(&q) {
                3
            } else if d.search.contains(&q) {
                2
            } else {
                1
            }
        };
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
                all.extend(
                    r.docs
                        .iter()
                        .filter(|d| {
                            let title = d.title.to_lowercase();
                            let path = d.path.to_lowercase();
                            words.iter().all(|w| {
                                title.contains(w) || path.contains(w) || d.search.contains(w)
                            })
                        })
                        .map(|d| (rank(d), id, d.path.clone())),
                );
            }
            all.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));
            all.truncate(100);
        }
        // Only read and parse the bodies of global winners. One transaction per
        // contributing bundle, so result memory does not scale with catalog size.
        let mut groups = BTreeMap::<usize, Vec<(u8, String)>>::new();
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
    #[test]
    fn repo_identity_and_exact_snapshot_paths() {
        let repo = |name: &str| Repo {
            notice: None,
            root: PathBuf::from(name),
            name: name.into(),
            docs: vec![Doc {
                path: "page.md".into(),
                title: "Gate".into(),
                body: format!("First\nGate in {name}"),
                search: format!("first\ngate in {name}"),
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
