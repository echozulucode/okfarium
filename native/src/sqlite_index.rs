//! Shared, rebuildable SQLite index for local bundle consumers.
use crate::{Input, Result, hash, review::inspect_for_index};
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    fs::{self, File, OpenOptions, TryLockError},
    io::ErrorKind,
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};

pub mod graph;

const SCHEMA: i64 = 1;
const APP_ID: i64 = 0x4f4b4649; // OKFI
const PIPELINE: &str = "okfarium-markdown-review/2";
const CAPTURE: &str = "explicit-local-markdown/1";
const WAIT: Duration = Duration::from_secs(5);
const NOT_FOUND: &str = "Index snapshot unavailable; it was not retained or has not been built.";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub generation: String,
    pub digest: String,
    pub file_count: u32,
    pub as_of: String,
    pub indexed_at: String,
}

#[derive(Debug, Serialize)]
pub struct EnsureResult {
    pub snapshot: Snapshot,
    pub built: bool,
}

#[derive(Clone)]
pub struct Store {
    root: PathBuf,
    db: PathBuf,
    lock: PathBuf,
}

#[derive(Debug)]
pub struct LibraryCandidate {
    pub path: String,
    pub score: i64,
}

/// Compact metadata only, used by a Desktop-owned search session. Article
/// bodies are never transferred by this query.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LibraryCatalogCandidate {
    pub path: String,
    pub title: String,
    pub score: i64,
}

fn register_rank(conn: &Connection, query: &str) -> rusqlite::Result<()> {
    use rusqlite::functions::FunctionFlags;
    let ranking = crate::ranking::Query::new(query);
    conn.create_scalar_function(
        "page_rank",
        3,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        move |ctx| {
            Ok(ranking
                .score(
                    ctx.get_raw(0).as_str()?,
                    ctx.get_raw(1).as_str()?,
                    ctx.get_raw(2).as_str()?,
                )
                .unwrap_or(0))
        },
    )
}

fn folder_titles(
    conn: &Connection,
    seq: i64,
    sql: &str,
) -> rusqlite::Result<std::collections::BTreeMap<String, String>> {
    let mut stmt = conn.prepare(sql)?;
    let mut rows = stmt.query([seq])?;
    let mut titles = std::collections::BTreeMap::new();
    while let Some(row) = rows.next()? {
        if let Some((key, title)) =
            crate::folder_title(&row.get::<_, String>(0)?, &row.get::<_, String>(1)?)
        {
            titles.insert(key, title);
        }
    }
    Ok(titles)
}

fn library_phrase(query: &str) -> String {
    query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .take(12)
        .map(|s| format!("\"{s}\"*"))
        .collect::<Vec<_>>()
        .join(" AND ")
}

fn db_error(e: rusqlite::Error) -> String {
    use rusqlite::ErrorCode::*;
    match e.sqlite_error_code() {
        Some(DatabaseBusy | DatabaseLocked) => "Index busy; retry shortly.".into(),
        Some(DiskFull) => "Not enough space to publish the local index.".into(),
        Some(DatabaseCorrupt | NotADatabase) => {
            "Local index is invalid; preserve it for inspection or explicitly rebuild.".into()
        }
        _ => "Local index operation failed.".into(),
    }
}
fn json_error(_: serde_json::Error) -> String {
    "Could not encode or read the local index record.".into()
}

impl Store {
    /// Select one authorized bundle and an existing, private local cache directory.
    /// This operation does not create/open the database or scan Markdown.
    pub fn new(cache: &Path, bundle: &Path) -> Result<Self> {
        let root = canonical_directory(bundle, "Bundle folder is unavailable.")?;
        let cache = canonical_directory(cache, "Private cache directory is unavailable.")?;
        if cache.starts_with(&root) || root.starts_with(&cache) {
            return Err("Cache and source bundle must be separate directory trees.".into());
        }
        require_local_volume(&cache)?;
        let identity = root.to_str().ok_or("Bundle path is not valid Unicode.")?;
        let key = hash(format!("{SCHEMA}\0{PIPELINE}\0{CAPTURE}\0{identity}").as_bytes());
        Ok(Self {
            root,
            db: cache.join(format!("{key}.sqlite3")),
            lock: cache.join(format!("{key}.lock")),
        })
    }

    /// Reopen the published index without capture. The returned as-of belongs
    /// to that generation; a warm hit is not a freshness assertion.
    pub fn ensure(&self, as_of_for_cold_build: &str) -> Result<EnsureResult> {
        self.ensure_with(|| Input::capture(&self.root, as_of_for_cold_build.into()))
    }

    fn ensure_with(&self, capture: impl FnOnce() -> Result<Input>) -> Result<EnsureResult> {
        if let Some(snapshot) = self.current()? {
            return Ok(EnsureResult {
                snapshot,
                built: false,
            });
        }
        let _guard = self.writer_lock()?;
        if let Some(snapshot) = self.current()? {
            return Ok(EnsureResult {
                snapshot,
                built: false,
            });
        }
        self.publish(capture()?, |_| Ok(()))
    }

    /// Full source-verified rebuild for the store layer. Refresh orchestration,
    /// partial-update optimization and user-facing freshness status are follow-ons.
    pub fn refresh(&self, as_of: &str) -> Result<EnsureResult> {
        self.check_root()?;
        let _guard = self.writer_lock()?;
        self.publish(Input::capture(&self.root, as_of.into())?, |_| Ok(()))
    }

    pub fn current(&self) -> Result<Option<Snapshot>> {
        self.check_root()?;
        let Some(conn) = self.reader()? else {
            return Ok(None);
        };
        conn.query_row(
            "SELECT key,digest,file_count,as_of,indexed_at FROM generation ORDER BY seq DESC LIMIT 1",
            [],
            read_snapshot,
        ).optional().map_err(db_error)
    }

    pub fn category_titles(
        &self,
        generation: &str,
    ) -> Result<std::collections::BTreeMap<String, String>> {
        Ok(self
            .folder_titles(generation)?
            .into_iter()
            .filter(|(key, _)| !key.contains('/'))
            .collect())
    }

    pub fn folder_titles(
        &self,
        generation: &str,
    ) -> Result<std::collections::BTreeMap<String, String>> {
        self.query(Some(generation), |c, seq, _, _| {
            folder_titles(
                c,
                seq,
                "SELECT path,body FROM file WHERE generation=?1 AND path GLOB '*/index.md'",
            )
        })
    }

    /// Listing needs only the root title, even for a large index page or receipt.
    pub fn bundle_title(&self, generation: &str) -> Result<Option<String>> {
        self.check_root()?;
        let Some(conn) = self.reader()? else {
            return Ok(None);
        };
        conn.query_row("SELECT f.title FROM file f JOIN generation g ON f.generation=g.seq WHERE g.key=?1 AND f.path='index.md' AND f.title<>'index.md'",[generation],|row|row.get(0)).optional().map_err(db_error)
    }

    /// Read the exact captured bytes, not the source working tree.
    pub fn read(&self, generation: Option<&str>, path: &str) -> Result<Value> {
        self.query(generation, |conn, seq, snapshot, receipt| {
            let result = conn.query_row(
                "SELECT title,body FROM file WHERE generation=?1 AND path=?2",
                params![seq,path],
                |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?)),
            ).optional()?;
            Ok(result.map(|(title, content)| json!({
                "snapshot":snapshot, "capture":receipt.summary(), "path":path, "title":title, "content":content
            })))
        })?.ok_or("Page not found in captured bundle; use the exact path from search.".into())
    }

    /// Word-prefix search with quoted terms, bound SQL parameters and deterministic ties.
    pub fn search(&self, generation: Option<&str>, query: &str, limit: usize) -> Result<Value> {
        if query.encode_utf16().count() > 180 || !(1..=100).contains(&limit) {
            return Err("Use a query of 1-180 characters and limit of 1-100.".into());
        }
        let terms: Vec<_> = query
            .split(|c: char| !c.is_alphanumeric())
            .filter(|s| !s.is_empty())
            .take(12)
            .collect();
        if terms.is_empty() {
            return Err("Search requires at least one word or number.".into());
        }
        let lower = query.trim().to_lowercase();
        let tokens: Vec<_> = terms.iter().map(|s| s.to_lowercase()).collect();
        let phrase = terms
            .iter()
            // The wildcard must be outside the FTS5 quotes to mark a prefix.
            .map(|s| format!("\"{s}\"*"))
            .collect::<Vec<_>>()
            .join(" AND ");
        self.query(generation, |conn, seq, snapshot, receipt| {
            register_rank(conn,query)?;
            let total: i64 = conn.query_row(
                "SELECT count(*) FROM file_fts WHERE file_fts MATCH ?1 AND generation=?2",
                params![phrase,seq], |r| r.get(0),
            )?;
            let mut q = conn.prepare(
                "SELECT f.path,f.title,f.body FROM file_fts JOIN file f ON f.id=file_fts.rowid
                 WHERE file_fts MATCH ?1 AND file_fts.generation=?2
                 ORDER BY page_rank(f.title,f.path,f.body) DESC, f.path LIMIT ?3",
            )?;
            let rows = q.query_map(params![phrase,seq,limit as u32], |r| {
                let path: String = r.get(0)?;
                let title: String = r.get(1)?;
                let body: String = r.get(2)?;

                let hit = body.lines().enumerate().find(|(_,s)| s.to_lowercase().contains(&lower))
                    .or_else(|| body.lines().enumerate().find(|(_,s)| {
                        let line = s.to_lowercase();
                        tokens.iter().any(|t| line.contains(t))
                    }));
                Ok(json!({"path":path,"title":title,"line":hit.map(|(i,_)|i+1),
                    "snippet":hit.map(|(_,s)| crate::clip(s.trim(),240)).unwrap_or_default()}))
            })?.collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(json!({"snapshot":snapshot,"capture":receipt.summary(),"total":total,"results":rows}))
        })
    }

    pub fn graph(&self, generation: Option<&str>) -> Result<Value> {
        self.projection(generation, "SELECT graph FROM generation WHERE seq=?1")
    }

    pub fn review(&self, generation: Option<&str>) -> Result<Value> {
        self.review_page(generation, 0, 100)
    }

    pub fn maintenance_issues(
        &self,
        generation: &str,
        offset: usize,
        limit: Option<usize>,
    ) -> Result<Value> {
        let report = self.projection(
            Some(generation),
            "SELECT report FROM generation WHERE seq=?1",
        )?;
        let receipt = self.receipt(Some(generation))?;
        Ok(crate::maintenance::from_review(
            report,
            receipt.omissions(),
            offset,
            limit,
        ))
    }

    pub fn review_page(
        &self,
        generation: Option<&str>,
        offset: usize,
        limit: usize,
    ) -> Result<Value> {
        if !(1..=1000).contains(&limit) {
            return Err("Review limit must be between 1 and 1000.".into());
        }
        let mut report =
            self.projection(generation, "SELECT report FROM generation WHERE seq=?1")?;
        let all = report["diagnostics"]
            .as_array_mut()
            .ok_or("Invalid cached review.")?;
        let total = all.len();
        report["diagnostics"] = json!(
            std::mem::take(all)
                .into_iter()
                .skip(offset)
                .take(limit)
                .collect::<Vec<_>>()
        );
        let next = offset.saturating_add(limit);
        report["pagination"] = json!({"offset":offset,"limit":limit,"total":total,"nextOffset":(next<total).then_some(next)});
        Ok(report)
    }

    /// Rank bounded candidates without transferring article bodies. Body reads are
    /// batched only for the global winners from all selected bundles.
    pub fn library_candidates(
        &self,
        generation: &str,
        query: &str,
    ) -> Result<Vec<LibraryCandidate>> {
        let phrase = library_phrase(query);
        self.query(Some(generation), |conn, seq, _, _| {
            register_rank(conn, query)?;
            let rank = if query.is_empty() {
                "(path='index.md')"
            } else {
                "page_rank(title,path,body)"
            };
            let sql = if phrase.is_empty() {
                format!(
                    "SELECT path,{rank} AS score FROM file WHERE generation=?1
                 AND (?2='' OR instr(lower(path || ' ' || title || ' ' || body),lower(?2))>0)
                 ORDER BY score DESC,path LIMIT 100"
                )
            } else {
                format!(
                    "SELECT path,{rank} AS score FROM file_fts
                 WHERE generation=?1 AND file_fts MATCH ?2 ORDER BY score DESC,path LIMIT 100"
                )
            };
            let mut stmt = conn.prepare(&sql)?;
            let term = if phrase.is_empty() { query } else { &phrase };
            let mut rows = stmt.query(params![seq, term])?;
            let mut hits = Vec::new();
            while let Some(r) = rows.next()? {
                hits.push(LibraryCandidate {
                    path: r.get(0)?,
                    score: r.get(1)?,
                });
            }
            Ok(hits)
        })
    }

    /// Enumerate one generation's matching identities without the legacy
    /// top-100 cap. With an empty query no body is selected or ranked. A
    /// caller keeps only one compact session and materializes bounded pages.
    pub fn library_catalog_candidates(
        &self,
        generation: &str,
        query: &str,
        current: impl Fn() -> bool,
    ) -> Result<Vec<LibraryCatalogCandidate>> {
        let phrase = library_phrase(query);
        let result = self.query(Some(generation), |conn, seq, _, _| {
            register_rank(conn, query)?;
            let sql = if query.is_empty() {
                "SELECT path,title,(path='index.md') FROM file WHERE generation=?1 AND ?2=''"
            } else if phrase.is_empty() {
                "SELECT path,title,page_rank(title,path,body) FROM file WHERE generation=?1
                 AND instr(lower(path || ' ' || title || ' ' || body),lower(?2))>0"
            } else {
                "SELECT path,title,page_rank(title,path,body) FROM file_fts
                 WHERE generation=?1 AND file_fts MATCH ?2"
            };
            let mut stmt = conn.prepare(sql)?;
            let term = if phrase.is_empty() { query } else { &phrase };
            let mut rows = stmt.query(params![seq, term])?;
            let mut hits = Vec::new();
            while let Some(row) = rows.next()? {
                if hits.len() % 128 == 0 && !current() {
                    return Err(rusqlite::Error::ExecuteReturnedResults);
                }
                hits.push(LibraryCatalogCandidate {
                    path: row.get(0)?,
                    title: row.get(1)?,
                    score: row.get(2)?,
                });
            }
            Ok(hits)
        });
        if !current() {
            return Err("Search superseded.".into());
        }
        result
    }

    pub fn library_files_at(&self, generation: &str, paths: &[String]) -> Result<Vec<crate::File>> {
        if paths.len() > 100 {
            return Err("Too many library articles requested.".into());
        }
        self.query(Some(generation), |conn, seq, _, _| {
            let mut stmt = conn.prepare("SELECT body FROM file WHERE generation=?1 AND path=?2")?;
            paths
                .iter()
                .map(|path| {
                    Ok(crate::File {
                        path: path.clone(),
                        content: stmt.query_row(params![seq, path], |r| r.get(0))?,
                    })
                })
                .collect()
        })
    }

    /// Reopen a pinned generation for analyses that need the original frontmatter.
    pub fn analysis_input(&self, generation: &str) -> Result<Input> {
        let (as_of, capture) = self.query(Some(generation), |_, _, snapshot, receipt| {
            Ok((snapshot.as_of, receipt))
        })?;
        Ok(Input {
            files: self.files(generation)?,
            as_of,
            capture: Some(capture),
            declared_revision: None,
            expected_snapshot: None,
            limit: None,
            offset: None,
        })
    }

    pub fn files(&self, generation: &str) -> Result<Vec<crate::File>> {
        self.query(Some(generation), |conn, seq, _, _| {
            let mut q =
                conn.prepare("SELECT path,body FROM file WHERE generation=?1 ORDER BY sort_order")?;
            q.query_map([seq], |r| {
                Ok(crate::File {
                    path: r.get(0)?,
                    content: r.get(1)?,
                })
            })?
            .collect()
        })
    }

    fn projection(&self, generation: Option<&str>, sql: &str) -> Result<Value> {
        let (snapshot, text) = self.query(generation, |conn, seq, snapshot, _| {
            let text: String = conn.query_row(sql, [seq], |r| r.get(0))?;
            Ok((snapshot, text))
        })?;
        let mut result: Value = serde_json::from_str(&text).map_err(json_error)?;
        result["snapshot"]["generation"] = json!(snapshot.generation);
        Ok(result)
    }

    pub fn receipt(&self, generation: Option<&str>) -> Result<crate::CaptureReceipt> {
        self.query(generation, |_, _, _, receipt| Ok(receipt))
    }

    fn query<T>(
        &self,
        generation: Option<&str>,
        f: impl FnOnce(&Connection, i64, Snapshot, crate::CaptureReceipt) -> rusqlite::Result<T>,
    ) -> Result<T> {
        self.check_root()?;
        let Some(mut conn) = self.reader()? else {
            return Err(NOT_FOUND.into());
        };
        let tx = conn.transaction().map_err(db_error)?;
        let row = tx
            .query_row(
                "SELECT key,digest,file_count,as_of,indexed_at,seq,capture FROM generation
             WHERE ?1 IS NULL OR key=?1 ORDER BY seq DESC LIMIT 1",
                [generation],
                |r| {
                    Ok((
                        r.get::<_, i64>(5)?,
                        read_snapshot(r)?,
                        r.get::<_, String>(6)?,
                    ))
                },
            )
            .optional()
            .map_err(db_error)?
            .ok_or(NOT_FOUND)?;
        let receipt: crate::CaptureReceipt = serde_json::from_str(&row.2).map_err(json_error)?;
        f(&tx, row.0, row.1, receipt).map_err(db_error)
    }

    /// Must be called with the process-owned writer lock. The pre-commit hook is
    /// private and exists to exercise failure and process-death boundaries in tests.
    fn publish(
        &self,
        input: Input,
        before_commit: impl FnOnce(&Connection) -> Result<()>,
    ) -> Result<EnsureResult> {
        self.check_root()?;
        let capture = input.capture.as_ref().ok_or("Expected a local capture.")?;
        if capture.omitted_count > 0
            && self.current()?.is_some()
            && self.receipt(None)?.omitted_count == 0
        {
            return Err(capture.refused());
        }
        let mut receipt = input.capture_receipt();
        receipt["omissions"] = json!(capture.omissions());
        receipt["omissionsTruncated"] = json!(false);
        let digest = input.digest();
        let generation = hash(
            &serde_json::to_vec(&(PIPELINE, &input.as_of, &digest, &receipt))
                .map_err(json_error)?,
        );
        if let Some(snapshot) = self.current()?.filter(|s| s.generation == generation) {
            return Ok(EnsureResult {
                snapshot,
                built: false,
            });
        }
        let (report, graph) = inspect_for_index(&input);
        let indexed_at = chrono::Utc::now().to_rfc3339();
        let snapshot = Snapshot {
            generation,
            digest,
            file_count: input.files.len() as u32,
            as_of: input.as_of,
            indexed_at,
        };
        self.check_root()?;
        let mut conn = self.connection(true)?;
        let initialized = schema(&conn)?;
        let wal: String = conn
            .query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0))
            .map_err(db_error)?;
        if wal != "wal" {
            return Err("Local index requires SQLite WAL.".into());
        }
        conn.execute_batch("PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;")
            .map_err(db_error)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(db_error)?;

        if !initialized {
            tx.execute_batch(DDL).map_err(db_error)?;
        }
        // If content reverted, make the retained generation current without duplicating it.
        // A fresh publication sequence is represented by moving its prior rows out first.
        if let Some(old) = tx
            .query_row(
                "SELECT seq FROM generation WHERE key=?1",
                [&snapshot.generation],
                |r| r.get::<_, i64>(0),
            )
            .optional()
            .map_err(db_error)?
        {
            forget(&tx, old).map_err(db_error)?;
        }
        tx.execute(
            "INSERT INTO generation (key,digest,file_count,as_of,indexed_at,capture,report,graph)
                    VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![
                snapshot.generation,
                snapshot.digest,
                snapshot.file_count,
                snapshot.as_of,
                snapshot.indexed_at,
                receipt.to_string(),
                report.to_string(),
                graph.to_string()
            ],
        )
        .map_err(db_error)?;
        let seq = tx.last_insert_rowid();
        {
            let mut file = tx.prepare("INSERT INTO file (generation,path,title,body,digest,sort_order) VALUES (?1,?2,?3,?4,?5,?6)").map_err(db_error)?;
            let mut fts = tx.prepare("INSERT INTO file_fts (rowid,generation,path,title,body) VALUES (?1,?2,?3,?4,?5)").map_err(db_error)?;
            for (idx, f) in input.files.iter().enumerate() {
                let title = crate::page_title(f);
                file.execute(params![
                    seq,
                    f.path,
                    title,
                    f.content,
                    hash(f.content.as_bytes()),
                    idx as u32
                ])
                .map_err(db_error)?;
                fts.execute(params![
                    tx.last_insert_rowid(),
                    seq,
                    f.path,
                    title,
                    f.content
                ])
                .map_err(db_error)?;
            }
        }
        let excess = {
            let mut q = tx
                .prepare("SELECT seq FROM generation ORDER BY seq DESC LIMIT -1 OFFSET 2")
                .map_err(db_error)?;
            q.query_map([], |r| r.get::<_, i64>(0))
                .map_err(db_error)?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(db_error)?
        };
        for old in excess {
            forget(&tx, old).map_err(db_error)?;
        }
        before_commit(&tx)?;
        tx.commit().map_err(db_error)?;
        Ok(EnsureResult {
            snapshot,
            built: true,
        })
    }

    fn check_root(&self) -> Result<()> {
        if canonical_directory(&self.root, "Bundle folder is unavailable.")? != self.root
            || fs::read_dir(&self.root).is_err()
        {
            return Err("Bundle folder is unavailable; cached content was not served.".into());
        }
        Ok(())
    }

    fn check_cache_files(&self) -> Result<()> {
        let parent = self.db.parent().ok_or("Cache path is invalid.")?;
        if canonical_directory(parent, "Private cache directory is unavailable.")? != parent {
            return Err("Private cache directory changed.".into());
        }
        check_regular_or_missing(&self.db)?;
        check_regular_or_missing(&self.db.with_extension("sqlite3-wal"))?;
        check_regular_or_missing(&self.db.with_extension("sqlite3-shm"))?;
        check_regular_or_missing(&self.db.with_extension("sqlite3-journal"))
    }

    fn connection(&self, write: bool) -> Result<Connection> {
        self.check_cache_files()?;
        let flags = if write {
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE
        } else {
            OpenFlags::SQLITE_OPEN_READ_ONLY
        };
        let conn = Connection::open_with_flags(&self.db, flags | OpenFlags::SQLITE_OPEN_NOFOLLOW)
            .map_err(db_error)?;
        conn.busy_timeout(WAIT).map_err(db_error)?;
        conn.execute_batch("PRAGMA trusted_schema=OFF;")
            .map_err(db_error)?;
        Ok(conn)
    }

    fn reader(&self) -> Result<Option<Connection>> {
        self.check_cache_files()?;
        match fs::symlink_metadata(&self.db) {
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("Local index is unavailable.".into()),
            Ok(_) => {}
        }
        let conn = self.connection(false)?;
        if !schema(&conn)? {
            return Ok(None);
        }
        Ok(Some(conn))
    }

    fn writer_lock(&self) -> Result<File> {
        self.check_cache_files()?;
        check_regular_or_missing(&self.lock)?;
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.custom_flags(0x00200000);
        }
        let file = options
            .open(&self.lock)
            .map_err(|_| "Could not open the index build lock.")?;
        let meta = file
            .metadata()
            .map_err(|_| "Index build lock is unavailable.")?;
        if !meta.is_file() || crate::indirect(&meta) {
            return Err("Index build lock must be a regular file.".into());
        }
        let start = Instant::now();
        loop {
            match file.try_lock() {
                Ok(()) => return Ok(file),
                Err(TryLockError::WouldBlock) if start.elapsed() < WAIT => {
                    thread::sleep(Duration::from_millis(25))
                }
                Err(TryLockError::WouldBlock) => {
                    return Err("Indexing in another process; retry shortly.".into());
                }
                Err(TryLockError::Error(_)) => {
                    return Err("Could not coordinate the index build.".into());
                }
            }
        }
    }
}

fn canonical_directory(path: &Path, error: &str) -> Result<PathBuf> {
    if !path.is_absolute() {
        return Err("Index requires absolute cache and source paths.".into());
    }
    let path = path.canonicalize().map_err(|_| error.to_string())?;
    if !path.is_dir() {
        return Err(error.into());
    }
    Ok(path)
}
fn check_regular_or_missing(path: &Path) -> Result<()> {
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_file() && !crate::indirect(&m) => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        _ => Err("Index files must be regular files in the private cache.".into()),
    }
}
#[cfg(windows)]
pub(crate) fn require_local_volume(path: &Path) -> Result<()> {
    use std::{
        os::windows::ffi::OsStrExt,
        path::{Component, Prefix},
    };
    use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
    let mut parts = path.components();
    let Some(Component::Prefix(prefix)) = parts.next() else {
        return Err("Index cache requires a local fixed drive.".into());
    };
    let disk = match prefix.kind() {
        Prefix::Disk(d) | Prefix::VerbatimDisk(d) => d,
        _ => return Err("Index cache requires a local fixed drive.".into()),
    };
    let drive = std::ffi::OsString::from(format!("{}:\\", char::from(disk)));
    let wide: Vec<_> = drive.encode_wide().chain(Some(0)).collect();
    // SAFETY: drive is an owned NUL-terminated root path for the duration of the call.
    if unsafe { GetDriveTypeW(wide.as_ptr()) } != 3 {
        return Err("Index cache requires a local fixed drive.".into());
    }
    Ok(())
}
#[cfg(target_os = "linux")]
pub(crate) fn require_local_volume(path: &Path) -> Result<()> {
    use std::{ffi::CString, mem::MaybeUninit, os::unix::ffi::OsStrExt};
    let c = CString::new(path.as_os_str().as_bytes()).map_err(|_| "Invalid cache path.")?;
    let mut buf = MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: the input is NUL-terminated and the output is writable libc statfs storage.
    if unsafe { libc::statfs(c.as_ptr(), buf.as_mut_ptr()) } != 0 {
        return Err("Could not identify the cache filesystem.".into());
    }
    // SAFETY: successful statfs initialized the result.
    let fs = unsafe { buf.assume_init() }.f_type as u32;
    // ext, xfs, btrfs, tmpfs, overlay, zfs. Reject unknown, network and FUSE
    // volumes rather than relying on WAL semantics they may not provide.
    if !matches!(
        fs,
        0x0000ef53 | 0x58465342 | 0x9123683e | 0x01021994 | 0x794c7630 | 0x2fc12fc1
    ) {
        return Err("Linux index requires local storage; use a local container volume or OKFARIUM_NO_INDEX=1.".into());
    }
    Ok(())
}

#[cfg(not(any(windows, target_os = "linux")))]
fn require_local_volume(_: &Path) -> Result<()> {
    Err("Persistent indexing is supported on Windows and Linux.".into())
}
fn schema(conn: &Connection) -> Result<bool> {
    // A single statement observes one consistent SQLite snapshot during first publish.
    let (id, ver, count): (i64, i64, i64) = conn
        .query_row(
            "SELECT application_id,user_version,(SELECT count(*) FROM sqlite_schema)
         FROM pragma_application_id(),pragma_user_version()",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(db_error)?;
    match (id, ver, count) {
        (APP_ID, SCHEMA, _) => Ok(true),
        (0, 0, 0) => Ok(false),
        _ => Err("Index has an incompatible schema; do not overwrite it.".into()),
    }
}
fn forget(conn: &Connection, seq: i64) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM file_fts WHERE generation=?1", [seq])?;
    conn.execute("DELETE FROM generation WHERE seq=?1", [seq])?;
    Ok(())
}
fn read_snapshot(r: &rusqlite::Row<'_>) -> rusqlite::Result<Snapshot> {
    Ok(Snapshot {
        generation: r.get(0)?,
        digest: r.get(1)?,
        file_count: r.get(2)?,
        as_of: r.get(3)?,
        indexed_at: r.get(4)?,
    })
}

const DDL: &str = "
CREATE TABLE generation (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, digest TEXT NOT NULL,
    file_count INTEGER NOT NULL, as_of TEXT NOT NULL, indexed_at TEXT NOT NULL,
    capture TEXT NOT NULL, report TEXT NOT NULL, graph TEXT NOT NULL
);
CREATE TABLE file (
    id INTEGER PRIMARY KEY, generation INTEGER NOT NULL REFERENCES generation(seq) ON DELETE CASCADE,
    path TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL,
    sort_order INTEGER NOT NULL, UNIQUE(generation,path)
);
CREATE VIRTUAL TABLE file_fts USING fts5(generation UNINDEXED,path,title,body);
PRAGMA application_id=1330333257;
PRAGMA user_version=1;
";

#[cfg(all(test, any(windows, target_os = "linux")))]
mod tests;
