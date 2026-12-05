// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};
#[derive(Clone, Serialize)]
pub struct RepoInfo {
    id: usize,
    name: String,
    root: String,
    count: usize,
    skipped: usize,
    generation: Option<String>,
}
pub struct Repo {
    root: PathBuf,
    name: String,
    docs: Vec<Doc>,
    capture: Option<okfarium_core::CaptureReceipt>,
    #[cfg(windows)]
    cached: Option<(okfarium_core::sqlite_index::Store, String)>,
}
struct Doc {
    path: String,
    title: String,
    body: String,
    search: String,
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
}

fn preview_line(body: &str) -> Option<&str> {
    let mut lines = body.lines();
    if body.lines().next().is_some_and(|line| line.trim() == "---") {
        lines.next();
        if lines.by_ref().find(|line| line.trim() == "---").is_none() {
            return None;
        }
    }
    let mut fence = None;
    for line in lines {
        let line = line.trim();
        if line.starts_with("```") || line.starts_with("~~~") {
            let marker = &line[..3];
            if fence == Some(marker) {
                fence = None;
            } else if fence.is_none() {
                fence = Some(marker);
            }
            continue;
        }
        if fence.is_none() && !line.is_empty() && !line.starts_with('#') && line != "---" {
            return Some(line);
        }
    }
    None
}

pub fn scan(input: &Path) -> Result<Repo, String> {
    load(input, false)
}
pub fn refresh(input: &Path) -> Result<Repo, String> {
    load(input, true)
}
fn load(input: &Path, refresh: bool) -> Result<Repo, String> {
    let root = input
        .canonicalize()
        .map_err(|_| "Bundle folder is unavailable.")?;
    #[cfg(windows)]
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
        let files = store.files(&snapshot.generation)?;
        let mut repo = construct(root, files, None);
        repo.cached = Some((store, snapshot.generation));
        return Ok(repo);
    }
    let _ = refresh;
    let snapshot = okfarium_core::Input::capture(&root, okfarium_core::today())?;
    Ok(construct(root, snapshot.files, snapshot.capture))
}
fn construct(
    root: PathBuf,
    files: Vec<okfarium_core::File>,
    capture: Option<okfarium_core::CaptureReceipt>,
) -> Repo {
    let mut docs = files
        .into_iter()
        .map(|file| {
            let title = okfarium_core::page_title(&file);
            let search = file.content.to_lowercase();
            Doc {
                path: file.path,
                title,
                body: file.content,
                search,
            }
        })
        .collect::<Vec<_>>();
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
        root,
        name,
        docs,
        capture,
        #[cfg(windows)]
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
            name: self.name.clone(),
            root: self.root.to_string_lossy().into_owned(),
            count: self.docs.len(),
            skipped: self.capture.as_ref().map_or(0, |r| r.omitted_count),
            generation: self.generation(),
        }
    }
    fn generation(&self) -> Option<String> {
        #[cfg(windows)]
        if let Some((_, id)) = &self.cached {
            return Some(id.clone());
        }
        None
    }
}
#[derive(Default)]
pub struct Catalog {
    repos: BTreeMap<usize, Repo>,
    next_id: usize,
}
impl Catalog {
    pub fn list(&self) -> Vec<RepoInfo> {
        self.repos.iter().map(|(&id, repo)| repo.info(id)).collect()
    }

    pub fn check_capacity(&self, repo: &Repo) -> Result<(), String> {
        if self.repos.len() >= crate::registry::MAX_BUNDLES
            && !self.repos.values().any(|open| open.root == repo.root)
        {
            return Err(
                "You can open up to eight bundles. Forget one before adding another.".into(),
            );
        }
        Ok(())
    }

    pub fn insert(&mut self, r: Repo) -> Result<RepoInfo, String> {
        self.check_capacity(&r)?;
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
        self.repos.insert(id, r);
        Ok(info)
    }

    pub fn remove(&mut self, id: usize) {
        self.repos.remove(&id);
    }

    pub fn search(&self, query: &str, only: Option<usize>) -> Result<Vec<Entry>, String> {
        let q = query
            .trim()
            .chars()
            .take(180)
            .collect::<String>()
            .to_lowercase();
        let words: Vec<_> = q.split_whitespace().take(12).collect();
        let mut all = Vec::new();
        for (&id, r) in &self.repos {
            if only.is_some_and(|one| id != one) {
                continue;
            }
            #[cfg(windows)]
            if let Some((store, generation)) = &r.cached
                && q.chars().any(char::is_alphanumeric)
            {
                let query: String = q
                    .chars()
                    .scan(0, |n, c| {
                        *n += c.len_utf16();
                        (*n <= 180).then_some(c)
                    })
                    .collect();
                let hits = store.search(Some(generation), &query, 100)?;
                for hit in hits["results"]
                    .as_array()
                    .ok_or("Invalid index search result.")?
                {
                    let title = hit["title"].as_str().unwrap_or_default().to_owned();
                    let path = hit["path"].as_str().unwrap_or_default().to_owned();
                    let tl = title.to_lowercase();
                    let score = if tl == q {
                        5
                    } else if tl.contains(&q) {
                        4
                    } else if path.to_lowercase().contains(&q) {
                        3
                    } else {
                        2
                    };
                    all.push((
                        score,
                        Entry {
                            repo_id: id,
                            repo: r.name.clone(),
                            title,
                            path,
                            line: hit["line"].as_u64().map(|n| n as usize),
                            snippet: hit["snippet"].as_str().unwrap_or_default().to_owned(),
                        },
                    ));
                }
                continue;
            }
            for d in &r.docs {
                let title = d.title.to_lowercase();
                let path = d.path.to_lowercase();
                if !words
                    .iter()
                    .all(|w| title.contains(w) || path.contains(w) || d.search.contains(w))
                {
                    continue;
                }
                let score = if q.is_empty() {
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
                };
                let hit = if q.is_empty() {
                    None
                } else {
                    d.search
                        .lines()
                        .enumerate()
                        .find(|(_, s)| s.contains(&q))
                        .or_else(|| {
                            d.search
                                .lines()
                                .enumerate()
                                .find(|(_, s)| words.iter().any(|w| s.contains(w)))
                        })
                        .map(|(i, _)| i)
                };
                let snippet = hit
                    .and_then(|n| d.body.lines().nth(n))
                    .or_else(|| preview_line(&d.body))
                    .unwrap_or_default()
                    .trim()
                    .chars()
                    .take(210)
                    .collect();
                all.push((
                    score,
                    Entry {
                        repo_id: id,
                        repo: r.name.clone(),
                        path: d.path.clone(),
                        title: d.title.clone(),
                        line: hit.map(|n| n + 1),
                        snippet,
                    },
                ));
            }
        }
        all.sort_by(|(x, a), (y, b)| {
            y.cmp(x)
                .then(a.repo_id.cmp(&b.repo_id))
                .then(a.path.cmp(&b.path))
        });
        Ok(all.into_iter().take(100).map(|(_, e)| e).collect())
    }
    pub fn page_identities(&self, id: usize) -> Result<Value, String> {
        let repo = self
            .repos
            .get(&id)
            .ok_or("Bundle not open in this session")?;
        let entries = repo
            .docs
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
    pub fn stored_graph(&self, id: usize) -> Result<Option<Value>, String> {
        let repo = self
            .repos
            .get(&id)
            .ok_or("Bundle not open in this session")?;
        if repo.docs.len() > 600 {
            return Err(
                "This graph is too large for Desktop. You can still browse and read its pages."
                    .into(),
            );
        }
        #[cfg(windows)]
        if let Some((store, generation)) = &repo.cached {
            return validate_graph(store.graph(Some(generation))?).map(Some);
        }
        Ok(None)
    }
    pub fn graph_snapshot(&self, id: usize) -> Result<okfarium_core::Input, String> {
        let repo = self
            .repos
            .get(&id)
            .ok_or("Bundle not open in this session")?;
        if repo.docs.len() > 600 {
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
        #[cfg(windows)]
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
    if d["omittedOccurrences"].as_u64().unwrap_or(0) > 0
        || pages.len() > 600
        || links.len() > 6500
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
            root: PathBuf::from(name),
            name: name.into(),
            docs: vec![Doc {
                path: "page.md".into(),
                title: "Gate".into(),
                body: format!("First\nGate in {name}"),
                search: format!("first\ngate in {name}"),
            }],
            capture: None,
            #[cfg(windows)]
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
