//! Exact, paged graph generations. This cache is separate from the legacy search/review cache.
use super::{Store, db_error};
use crate::{
    FILE_BYTES, Result, hash, indirect, instant, read_bounded, review::ProjectionPolicy, safe_path,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rusqlite::{Connection, ErrorCode, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{collections::HashSet, fs, path::Path, time::Instant};

const APP_ID: i64 = 0x4f4b4647; // OKFG
const SCHEMA: u32 = 2;
const POLICY: &str = "okfarium-exact-local-graph/1";
const MAX_FILES: usize = 12_000;
const MAX_ENTRIES: usize = 50_000;
const MAX_BYTES: usize = 192 * 1024 * 1024;
const MAX_REFERENCES: usize = 500_000;
const MAX_OCCURRENCES: usize = 300_000;
const MAX_PAGE: u32 = 200;
const MAX_DB_PAGES: u32 = 196_608;

pub struct GraphStore(Store);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub schema_version: String,
    pub generation: String,
    pub content_digest: String,
    pub declared_version: Option<String>,
    pub sqlite_source_id: String,
    pub as_of: String,
    pub markdown_files: u32,
    pub markdown_bytes: u64,
    pub concepts: u32,
    pub navigation_pages: u32,
    pub log_files: u32,
    pub other_files: u32,
    pub directed_edges: u32,
    pub concept_edges: u32,
    pub occurrences: u32,
    pub navigation_occurrences: u32,
    pub invalid_local_references: u32,
    pub resolved_to_unprojected: u32,
    pub complete: bool,
    #[serde(default)]
    pub capture: crate::CaptureReceipt,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Build {
    pub manifest: Manifest,
    pub built: bool,
    // A cache hit is not evidence that the source tree hasn't changed.
    pub source_checked: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub phase_ms: Option<BuildTimings>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildTimings {
    inventory: u64,
    stage: u64,
    verify: u64,
    resolve: u64,
    consolidate: u64,
    publish: u64,
}

fn since(start: Instant) -> u64 {
    start.elapsed().as_millis() as u64
}

#[derive(Debug, PartialEq, Eq)]
pub enum ReadError {
    GenerationExpired,
    InvalidCursor,
    InvalidRequest,
    Cache(String),
}
impl std::fmt::Display for ReadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::GenerationExpired => {
                f.write_str("Graph generation expired or does not belong to this bundle.")
            }
            Self::InvalidCursor => {
                f.write_str("Graph cursor does not match this generation or query.")
            }
            Self::InvalidRequest => f.write_str("Invalid graph page request."),
            Self::Cache(error) => f.write_str(error),
        }
    }
}
impl std::error::Error for ReadError {}
impl From<String> for ReadError {
    fn from(s: String) -> Self {
        Self::Cache(s)
    }
}
impl From<rusqlite::Error> for ReadError {
    fn from(e: rusqlite::Error) -> Self {
        Self::Cache(graph_error(e))
    }
}

type ReadResult<T> = std::result::Result<T, ReadError>;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Direction {
    Incoming,
    Outgoing,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page<T> {
    pub generation: String,
    pub rows: Vec<T>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Edge {
    pub id: i64,
    pub from: String,
    pub to: String,
    pub kind: String,
    pub occurrences: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    pub id: i64,
    pub line: u32,
    pub field: Option<String>,
    pub excerpt: String,
    pub excerpt_truncated: bool,
    pub source_sha256: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Article {
    pub generation: String,
    pub metadata: Value,
    pub content: String,
    pub source_sha256: String,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
enum Scope<'a> {
    Edges,
    Neighbors(Direction, #[serde(borrow)] &'a str),
    Evidence(i64),
    Pages,
}

fn graph_error(e: rusqlite::Error) -> String {
    if e.sqlite_error_code() == Some(ErrorCode::DiskFull) {
        "Graph cache disk or storage limit reached; previous generation was not replaced.".into()
    } else {
        db_error(e)
    }
}

fn current_schema(conn: &Connection) -> Result<bool> {
    let (id, version, tables): (i64, u32, u32) = conn
        .query_row(
            "SELECT application_id,user_version,(SELECT count(*) FROM sqlite_schema)
         FROM pragma_application_id(),pragma_user_version()",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(graph_error)?;
    match (id, version, tables) {
        (APP_ID, SCHEMA, _) => Ok(true),
        (0, 0, 0) => Ok(false),
        _ => Err("Incompatible graph cache; the application will not overwrite it.".into()),
    }
}

impl Store {
    /// Uses the same authorized bundle and private, local cache root.
    pub fn exact_graph(&self) -> GraphStore {
        GraphStore(Store {
            root: self.root.clone(),
            db: self.db.with_extension("graph-v2.sqlite3"),
            lock: self.lock.with_extension("graph-v2.lock"),
        })
    }
}

impl GraphStore {
    fn reader(&self) -> Result<Option<Connection>> {
        self.0.check_root()?;
        self.0.check_cache_files()?;
        if !self
            .0
            .db
            .try_exists()
            .map_err(|_| "Graph cache could not be checked.")?
        {
            return Ok(None);
        }
        let conn = self.0.connection(false)?;
        Ok(current_schema(&conn)?.then_some(conn))
    }

    pub fn current(&self) -> Result<Option<Manifest>> {
        let Some(conn) = self.reader()? else {
            return Ok(None);
        };
        latest(&conn)
    }

    pub fn ensure(&self, as_of: &str) -> Result<Build> {
        self.build(as_of, false, MAX_DB_PAGES, || Ok(()))
    }

    /// The callback can return an error to cancel. A canceled build publishes nothing.
    pub fn refresh(&self, as_of: &str, check: impl FnMut() -> Result<()>) -> Result<Build> {
        self.build(as_of, true, MAX_DB_PAGES, check)
    }

    fn build(
        &self,
        as_of: &str,
        refresh: bool,
        db_pages: u32,
        mut check: impl FnMut() -> Result<()>,
    ) -> Result<Build> {
        if instant(as_of).is_none() {
            return Err("Invalid graph as-of date.".into());
        }
        if !refresh && let Some(manifest) = self.current()? {
            return Ok(Build {
                manifest,
                built: false,
                source_checked: false,
                phase_ms: None,
            });
        }
        let _lock = self.0.writer_lock()?;
        if !refresh && let Some(manifest) = self.current()? {
            return Ok(Build {
                manifest,
                built: false,
                source_checked: false,
                phase_ms: None,
            });
        }
        check()?;
        self.0.check_root()?;
        let start = Instant::now();
        let (inventory_before, excluded) = inventory(&self.0.root, &mut check)?;
        let mut omissions = excluded.clone();
        let mut timings = BuildTimings {
            inventory: since(start),
            ..Default::default()
        };
        let start = Instant::now();
        let mut paths = inventory_before.iter().map(|f| &f.path).collect::<Vec<_>>();
        let mut conn = self.0.connection(true)?;
        let initialized = current_schema(&conn)?;
        // One writer; readers use short transactions and never pin a WAL snapshot between pages.
        let mode: String = conn
            .query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0))
            .map_err(graph_error)?;
        if mode != "wal" {
            return Err("Graph cache requires SQLite WAL.".into());
        }
        conn.execute_batch(
            "PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
            PRAGMA cache_size=-16384; PRAGMA temp_store=FILE;",
        )
        .map_err(graph_error)?;
        conn.pragma_update(None, "max_page_count", db_pages)
            .map_err(graph_error)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(graph_error)?;
        if !initialized {
            tx.execute_batch(DDL).map_err(graph_error)?;
        }
        // There is never a committed row with this sentinel; staged rows are invisible.
        tx.execute(
            "INSERT INTO revision(key,manifest) VALUES ('staging','')",
            [],
        )
        .map_err(graph_error)?;
        let seq = tx.last_insert_rowid();
        let mut bytes = 0;
        let mut digest = Sha256::new();
        digest.update(b"[");
        {
            let mut file = tx
                .prepare("INSERT INTO source(rev,path,body,sha) VALUES (?1,?2,?3,?4)")
                .map_err(graph_error)?;
            stage_sources(
                &self.0.root,
                &paths,
                &mut omissions,
                &mut check,
                |i, rel, content, source_hash| {
                    bytes += content.len();
                    if bytes > MAX_BYTES {
                        return Err("Graph Markdown byte limit exceeded (192 MiB).".into());
                    }
                    if i > 0 {
                        digest.update(b",");
                    }
                    // Preserve the small snapshot's canonical content digest without buffering it.
                    digest.update(
                        serde_json::to_vec(&(rel, &content))
                            .map_err(|_| "Graph digest encoding failed.")?,
                    );
                    file.execute(params![seq, rel, content, source_hash])
                        .map_err(graph_error)?;
                    Ok(())
                },
            )?;
        }
        timings.stage = since(start);
        let start = Instant::now();
        if inventory(&self.0.root, &mut check)? != (inventory_before.clone(), excluded) {
            return Err(
                "Graph source changed during capture; retry when edits have settled.".into(),
            );
        }
        let capture = crate::CaptureReceipt::from_omissions(omissions);
        if capture.omitted_count > 0 {
            if latest(&tx)?.is_some_and(|m| m.complete) {
                return Err(capture.refused());
            }
            let skipped = capture
                .omissions()
                .iter()
                .map(|o| o.path.as_str())
                .collect::<HashSet<_>>();
            paths.retain(|p| !skipped.contains(p.as_str()));
        }
        digest.update(b"]");
        let content_digest = digest
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        // Bind identity as well as content: a cursor from another bundle cannot address this cache.
        let mut key = hash(
            format!(
                "{POLICY}\0{}\0{as_of}\0{content_digest}",
                self.0.db.file_name().unwrap_or_default().to_string_lossy()
            )
            .as_bytes(),
        );
        if capture.omitted_count > 0 {
            key = hash(
                &serde_json::to_vec(&(key, &capture))
                    .map_err(|_| "Could not encode graph omissions.")?,
            )
        }
        timings.verify = since(start);
        if let Some(manifest) = latest(&tx)?.filter(|m| m.generation == key) {
            return Ok(Build {
                manifest,
                built: false,
                source_checked: true,
                phase_ms: Some(timings),
            });
        }
        let start = Instant::now();
        let root_index: Option<String> = tx
            .query_row(
                "SELECT body FROM source WHERE rev=?1 AND path='index.md'",
                [seq],
                |r| r.get(0),
            )
            .optional()
            .map_err(graph_error)?;
        let policy = ProjectionPolicy::new(root_index.as_deref());
        drop(root_index);
        let targets = paths.iter().map(|s| s.as_str()).collect();
        let mut refs = 0;
        let mut occurrences = 0;
        let mut invalid = 0;
        {
            let mut read = tx
                .prepare("SELECT body FROM source WHERE rev=?1 AND path=?2")
                .map_err(graph_error)?;
            let mut page = tx
                .prepare("INSERT INTO page(rev,id,path,kind,metadata) VALUES (?1,?2,?3,?4,?5)")
                .map_err(graph_error)?;
            let mut library = tx
                .prepare("INSERT INTO library_fts(rev,path,title,body) VALUES (?1,?2,?3,?4)")
                .map_err(graph_error)?;
            let mut occurrence = tx
                .prepare(
                    "INSERT INTO occurrence(rev,id,src,dst,kind,line,field,excerpt,truncated)
                    VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                )
                .map_err(graph_error)?;
            for (i, rel) in paths.iter().enumerate() {
                check()?;
                let body: String = read
                    .query_row(params![seq, rel], |r| r.get(0))
                    .map_err(graph_error)?;
                let doc = policy.source(rel, &body);
                if let Some(metadata) = doc.page() {
                    library
                        .execute(params![
                            seq,
                            rel,
                            metadata["title"].as_str().unwrap_or(rel),
                            body
                        ])
                        .map_err(graph_error)?;
                    page.execute(params![
                        seq,
                        (i + 1) as u32,
                        rel,
                        metadata["kind"].as_str(),
                        metadata.to_string()
                    ])
                    .map_err(graph_error)?;
                }
                let mut lines = None;
                doc.references(
                    &targets,
                    |link| {
                        let Some((target, kind, line, field)) = link else {
                            refs += 1;
                            return if refs <= MAX_REFERENCES {
                                Ok(())
                            } else {
                                Err("Graph reference limit exceeded (500,000 examined).".into())
                            };
                        };
                        occurrences += 1;
                        if occurrences > MAX_OCCURRENCES {
                            return Err(
                                "Graph occurrence limit exceeded (300,000 candidates).".into()
                            );
                        }
                        let excerpt = lines
                            .get_or_insert_with(|| body.lines().collect::<Vec<_>>())
                            .get(line.saturating_sub(1))
                            .copied()
                            .unwrap_or_default();
                        occurrence
                            .execute(params![
                                seq,
                                occurrences as u32,
                                rel,
                                target,
                                kind,
                                line as u32,
                                field,
                                crate::clip(excerpt, 512),
                                excerpt.encode_utf16().count() > 512
                            ])
                            .map_err(graph_error)?;
                        Ok(())
                    },
                    || invalid += 1,
                )?;
            }
        }
        check()?;
        timings.resolve = since(start);
        let start = Instant::now();
        let not_projected = tx
            .execute(
                "DELETE FROM occurrence AS o WHERE rev=?1
            AND NOT EXISTS (SELECT 1 FROM page p WHERE p.rev=o.rev AND p.path=o.dst)",
                [seq],
            )
            .map_err(graph_error)?;
        tx.execute("INSERT INTO edge(rev,id,src,dst,kind,occurrences)
            SELECT rev,row_number() OVER (ORDER BY src,dst,kind),src,dst,kind,count(*) FROM occurrence WHERE rev=?1 GROUP BY src,dst,kind
            ORDER BY src,dst,kind", [seq]).map_err(graph_error)?;
        let count = |sql: &str| {
            tx.query_row(sql, [seq], |r| r.get::<_, u32>(0))
                .map_err(graph_error)
        };
        let concepts = count("SELECT count(*) FROM page WHERE rev=?1 AND kind='concept'")?;
        let navigation_pages = count("SELECT count(*) FROM page WHERE rev=?1 AND kind='index'")?;
        let log_files = paths
            .iter()
            .filter(|s| s.rsplit('/').next() == Some("log.md"))
            .count() as u32;
        let directed_edges = count("SELECT count(*) FROM edge WHERE rev=?1")?;
        let concept_edges = count("SELECT count(*) FROM edge e JOIN page a ON a.rev=e.rev AND a.path=e.src
            JOIN page b ON b.rev=e.rev AND b.path=e.dst WHERE e.rev=?1 AND a.kind='concept' AND b.kind='concept'")?;
        let manifest = Manifest {
            schema_version: POLICY.into(),
            generation: key,
            content_digest,
            declared_version: policy.version,
            as_of: as_of.into(),
            sqlite_source_id: tx
                .query_row("SELECT sqlite_source_id()", [], |r| r.get(0))
                .map_err(graph_error)?,
            markdown_files: paths.len() as u32,
            markdown_bytes: bytes as u64,
            concepts,
            navigation_pages,
            log_files,
            other_files: paths.len() as u32 - concepts - navigation_pages - log_files,
            directed_edges,
            concept_edges,
            occurrences: (occurrences - not_projected) as u32,
            navigation_occurrences: count(
                "SELECT count(*) FROM occurrence WHERE rev=?1 AND kind='contents'",
            )?,
            invalid_local_references: invalid,
            resolved_to_unprojected: not_projected as u32,
            complete: capture.omitted_count == 0,
            capture,
        };
        // On content reversion, reuse the deterministic key. IDs are generation-local
        // but use stable ordering and restart from one per generation (see DDL).
        tx.execute(
            "DELETE FROM library_fts WHERE rev IN (SELECT seq FROM revision WHERE key=?1)",
            [&manifest.generation],
        )
        .map_err(graph_error)?;
        tx.execute("DELETE FROM revision WHERE key=?1", [&manifest.generation])
            .map_err(graph_error)?;
        tx.execute(
            "UPDATE revision SET key=?1,manifest=?2 WHERE seq=?3",
            params![
                manifest.generation,
                serde_json::to_string(&manifest).map_err(|_| "Graph manifest encoding failed.")?,
                seq
            ],
        )
        .map_err(graph_error)?;
        tx.execute("DELETE FROM library_fts WHERE rev IN (SELECT seq FROM revision ORDER BY seq DESC LIMIT -1 OFFSET 2)", []).map_err(graph_error)?;
        tx.execute(
            "DELETE FROM revision WHERE seq IN
            (SELECT seq FROM revision ORDER BY seq DESC LIMIT -1 OFFSET 2)",
            [],
        )
        .map_err(graph_error)?;
        check()?;
        timings.consolidate = since(start);
        let start = Instant::now();
        tx.commit().map_err(graph_error)?;
        drop(conn); // Include the last-connection checkpoint in storage timing.
        timings.publish = since(start);
        Ok(Build {
            manifest,
            built: true,
            source_checked: true,
            phase_ms: Some(timings),
        })
    }

    fn read<T>(
        &self,
        generation: &str,
        f: impl FnOnce(&Connection, i64) -> ReadResult<T>,
    ) -> ReadResult<T> {
        if generation.len() != 64
            || !generation
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9'|b'a'..=b'f'))
        {
            return Err(ReadError::InvalidRequest);
        }
        let Some(mut conn) = self.reader()? else {
            return Err(ReadError::GenerationExpired);
        };
        let tx = conn.transaction()?;
        let seq = tx
            .query_row("SELECT seq FROM revision WHERE key=?1", [generation], |r| {
                r.get(0)
            })
            .optional()?
            .ok_or(ReadError::GenerationExpired)?;
        f(&tx, seq)
    }

    /// Stream one committed graph to a local layout builder without reopening
    /// SQLite for every page or pulling full Markdown into the layout process.
    pub fn visit_topology(
        &self,
        generation: &str,
        mut page: impl FnMut(&str, &str) -> ReadResult<()>,
        mut edge: impl FnMut(Option<Edge>) -> ReadResult<()>,
    ) -> ReadResult<()> {
        self.read(generation, |conn, rev| {
            {
                let mut stmt = conn.prepare(
                    "SELECT path,metadata FROM page WHERE rev=?1 AND kind='concept' ORDER BY id",
                )?;
                let mut rows = stmt.query([rev])?;
                while let Some(r) = rows.next()? {
                    let metadata = parse(
                        r.get_ref(1)?
                            .as_str()
                            .map_err(|_| ReadError::InvalidRequest)?,
                    )?;
                    page(
                        r.get_ref(0)?
                            .as_str()
                            .map_err(|_| ReadError::InvalidRequest)?,
                        metadata["title"]
                            .as_str()
                            .ok_or(ReadError::InvalidRequest)?,
                    )?;
                }
            }
            edge(None)?;
            let mut stmt = conn
                .prepare("SELECT id,src,dst,kind,occurrences FROM edge WHERE rev=?1 ORDER BY id")?;
            let mut rows = stmt.query_map([rev], |r| {
                Ok(Edge {
                    id: r.get(0)?,
                    from: r.get(1)?,
                    to: r.get(2)?,
                    kind: r.get(3)?,
                    occurrences: r.get(4)?,
                })
            })?;
            rows.try_for_each(|row| edge(Some(row?)))
        })
    }

    pub fn edges(
        &self,
        generation: &str,
        cursor: Option<&str>,
        limit: u32,
    ) -> ReadResult<Page<Edge>> {
        self.edge_page(generation, Scope::Edges, cursor, limit)
    }

    pub fn edge(&self, generation: &str, id: i64) -> ReadResult<Option<Edge>> {
        if id < 1 {
            return Err(ReadError::InvalidRequest);
        }
        self.read(generation, |conn, rev| {
            Ok(conn
                .query_row(
                    "SELECT id,src,dst,kind,occurrences FROM edge WHERE rev=?1 AND id=?2",
                    params![rev, id],
                    |r| {
                        Ok(Edge {
                            id: r.get(0)?,
                            from: r.get(1)?,
                            to: r.get(2)?,
                            kind: r.get(3)?,
                            occurrences: r.get(4)?,
                        })
                    },
                )
                .optional()?)
        })
    }

    pub fn neighbors(
        &self,
        generation: &str,
        path: &str,
        direction: Direction,
        cursor: Option<&str>,
        limit: u32,
    ) -> ReadResult<Page<Edge>> {
        if !safe_path(path) {
            return Err(ReadError::InvalidRequest);
        }
        self.edge_page(generation, Scope::Neighbors(direction, path), cursor, limit)
    }

    fn edge_page(
        &self,
        generation: &str,
        scope: Scope<'_>,
        cursor: Option<&str>,
        limit: u32,
    ) -> ReadResult<Page<Edge>> {
        let after = decode(generation, &scope, cursor, limit)?;
        self.read(generation, |conn, rev| {
            let dir = match scope {
                Scope::Neighbors(Direction::Outgoing, path) => Some(("src", path)),
                Scope::Neighbors(Direction::Incoming, path) => Some(("dst", path)),
                _ => None,
            };
            let mut sql =
                "SELECT id,src,dst,kind,occurrences FROM edge WHERE rev=?1 AND id>?2".to_string();
            if let Some((col, _)) = dir {
                sql.push_str(&format!(" AND {col}=?4"));
            }
            sql.push_str(" ORDER BY id LIMIT ?3");
            let mut stmt = conn.prepare(&sql)?;
            let map = |r: &rusqlite::Row<'_>| {
                Ok(Edge {
                    id: r.get(0)?,
                    from: r.get(1)?,
                    to: r.get(2)?,
                    kind: r.get(3)?,
                    occurrences: r.get(4)?,
                })
            };
            let rows = if let Some((_, path)) = dir {
                stmt.query_map(params![rev, after, limit + 1, path], map)?
                    .collect::<rusqlite::Result<Vec<_>>>()?
            } else {
                stmt.query_map(params![rev, after, limit + 1], map)?
                    .collect::<rusqlite::Result<Vec<_>>>()?
            };
            finish(generation, &scope, limit, rows, |e| e.id)
        })
    }

    pub fn evidence(
        &self,
        generation: &str,
        edge: i64,
        cursor: Option<&str>,
        limit: u32,
    ) -> ReadResult<Page<Evidence>> {
        if edge < 1 {
            return Err(ReadError::InvalidRequest);
        }
        let scope = Scope::Evidence(edge);
        let after = decode(generation, &scope, cursor, limit)?;
        self.read(generation, |conn, rev| {
            let mut stmt = conn.prepare("SELECT o.id,o.line,o.field,o.excerpt,o.truncated,s.sha
                FROM edge e JOIN occurrence o ON o.rev=e.rev AND o.src=e.src AND o.dst=e.dst AND o.kind=e.kind
                JOIN source s ON s.rev=o.rev AND s.path=o.src
                WHERE e.rev=?1 AND e.id=?2 AND o.id>?3 ORDER BY o.id LIMIT ?4")?;
            let rows = stmt.query_map(params![rev,edge,after,limit+1], |r| Ok(Evidence {
                id:r.get(0)?, line:r.get(1)?, field:r.get(2)?, excerpt:r.get(3)?,
                excerpt_truncated:r.get(4)?, source_sha256:r.get(5)?,
            }))?.collect::<rusqlite::Result<Vec<_>>>()?;
            finish(generation, &scope, limit, rows, |e|e.id)
        })
    }

    pub fn pages(
        &self,
        generation: &str,
        cursor: Option<&str>,
        limit: u32,
    ) -> ReadResult<Page<Value>> {
        let scope = Scope::Pages;
        let after = decode(generation, &scope, cursor, limit)?;
        self.read(generation, |conn, rev| {
            let mut stmt = conn.prepare(
                "SELECT id,metadata FROM page WHERE rev=?1 AND id>?2 ORDER BY id LIMIT ?3",
            )?;
            let rows = stmt
                .query_map(params![rev, after, limit + 1], |r| {
                    Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
                })?
                .map(|r| {
                    let (id, s) = r?;
                    Ok((id, parse(&s)?))
                })
                .collect::<ReadResult<Vec<_>>>()?;
            let result = finish(generation, &scope, limit, rows, |(id, _)| *id)?;
            Ok(Page {
                generation: result.generation,
                rows: result.rows.into_iter().map(|(_, m)| m).collect(),
                next_cursor: result.next_cursor,
            })
        })
    }

    pub fn library_candidates(
        &self,
        generation: &str,
        query: &str,
    ) -> ReadResult<Vec<super::LibraryCandidate>> {
        let phrase = super::library_phrase(query);
        self.read(generation,|conn,rev|{
            super::register_rank(conn,query)?;
            let rank=if query.is_empty(){"(path='index.md')"}else{"page_rank(title,path,body)"};
            let sql=if phrase.is_empty(){
                format!("SELECT path,{rank} AS score FROM library_fts WHERE rev=?1 AND
                    (?2='' OR instr(lower(path || ' ' || title || ' ' || body),lower(?2))>0)
                    ORDER BY score DESC,path LIMIT 100")
            }else{
                format!("SELECT path,{rank} AS score FROM library_fts WHERE rev=?1 AND library_fts MATCH ?2
                    ORDER BY score DESC,path LIMIT 100")
            };
            let mut stmt=conn.prepare(&sql)?;
            let term=if phrase.is_empty(){query}else{&phrase};
            let mut rows=stmt.query(params![rev,term])?;
            let mut hits=Vec::new();
            while let Some(r)=rows.next()?{hits.push(super::LibraryCandidate{path:r.get(0)?,score:r.get(1)?});}
            Ok(hits)
        })
    }

    /// Identical metadata-only query contract to the ordinary index, pinned
    /// to one retained graph revision. Ranking is performed once per session.
    pub fn library_catalog_candidates(
        &self,
        generation: &str,
        query: &str,
        current: impl Fn() -> bool,
    ) -> ReadResult<Vec<super::LibraryCatalogCandidate>> {
        let phrase = super::library_phrase(query);
        self.read(generation, |conn, rev| {
            super::register_rank(conn, query)?;
            let sql = if query.is_empty() {
                "SELECT path,title,(path='index.md') FROM library_fts WHERE rev=?1 AND ?2=''"
            } else if phrase.is_empty() {
                "SELECT path,title,page_rank(title,path,body) FROM library_fts WHERE rev=?1
                 AND instr(lower(path || ' ' || title || ' ' || body),lower(?2))>0"
            } else {
                "SELECT path,title,page_rank(title,path,body) FROM library_fts
                 WHERE rev=?1 AND library_fts MATCH ?2"
            };
            let mut stmt = conn.prepare(sql)?;
            let term = if phrase.is_empty() { query } else { &phrase };
            let mut rows = stmt.query(params![rev, term])?;
            let mut hits = Vec::new();
            while let Some(row) = rows.next()? {
                if hits.len() % 128 == 0 && !current() {
                    return Err(ReadError::InvalidRequest);
                }
                hits.push(super::LibraryCatalogCandidate {
                    path: row.get(0)?,
                    title: row.get(1)?,
                    score: row.get(2)?,
                });
            }
            Ok(hits)
        })
    }

    pub fn library_files_at(
        &self,
        generation: &str,
        paths: &[String],
    ) -> ReadResult<Vec<crate::File>> {
        if paths.len() > 100 {
            return Err(ReadError::InvalidRequest);
        }
        self.read(generation,|conn,rev|{
            let mut stmt=conn.prepare("SELECT s.body FROM page p JOIN source s USING(rev,path) WHERE p.rev=?1 AND p.path=?2")?;
            paths.iter().map(|path|Ok(crate::File{path:path.clone(),
                content:stmt.query_row(params![rev,path],|r|r.get(0))?})).collect()
        })
    }

    #[cfg(test)]
    fn library_files(&self, generation: &str, query: &str) -> ReadResult<Vec<crate::File>> {
        let paths = self
            .library_candidates(generation, query)?
            .into_iter()
            .map(|x| x.path)
            .collect::<Vec<_>>();
        self.library_files_at(generation, &paths)
    }

    pub fn category_titles(
        &self,
        generation: &str,
    ) -> ReadResult<std::collections::BTreeMap<String, String>> {
        Ok(self
            .folder_titles(generation)?
            .into_iter()
            .filter(|(key, _)| !key.contains('/'))
            .collect())
    }

    pub fn folder_titles(
        &self,
        generation: &str,
    ) -> ReadResult<std::collections::BTreeMap<String, String>> {
        self.read(generation, |c, rev| {
            Ok(super::folder_titles(
                c,
                rev,
                "SELECT path,body FROM source WHERE rev=?1 AND path GLOB '*/index.md'",
            )?)
        })
    }

    pub fn library_count(&self, generation: &str) -> ReadResult<usize> {
        self.read(generation, |conn, rev| {
            Ok(
                conn.query_row("SELECT count(*) FROM page WHERE rev=?1", [rev], |r| {
                    r.get::<_, u32>(0)
                })? as usize,
            )
        })
    }

    pub fn article(&self, generation: &str, path: &str) -> ReadResult<Option<Article>> {
        if !safe_path(path) {
            return Err(ReadError::InvalidRequest);
        }
        self.read(generation, |conn, rev| {
            let row: Option<(String,String,String)> = conn.query_row(
                "SELECT p.metadata,s.body,s.sha FROM page p JOIN source s USING(rev,path) WHERE p.rev=?1 AND p.path=?2",
                params![rev,path], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?)),
            ).optional()?;
            row.map(|(m,content,source_sha256)| Ok(Article{generation:generation.into(),
                metadata:parse(&m)?,content,source_sha256})).transpose()
        })
    }
}

fn parse(s: &str) -> ReadResult<Value> {
    serde_json::from_str(s).map_err(|_| ReadError::Cache("Invalid cached graph page.".into()))
}

fn decode(g: &str, scope: &Scope<'_>, cursor: Option<&str>, limit: u32) -> ReadResult<i64> {
    if !(1..=MAX_PAGE).contains(&limit) {
        return Err(ReadError::InvalidRequest);
    }
    let Some(cursor) = cursor else { return Ok(0) };
    if cursor.len() > 4096 {
        return Err(ReadError::InvalidCursor);
    }
    let bytes = URL_SAFE_NO_PAD
        .decode(cursor)
        .map_err(|_| ReadError::InvalidCursor)?;
    let (key, query, after): (String, Scope<'_>, i64) =
        serde_json::from_slice(&bytes).map_err(|_| ReadError::InvalidCursor)?;
    if key != g || &query != scope || after < 1 {
        return Err(ReadError::InvalidCursor);
    }
    Ok(after)
}

fn finish<T>(
    g: &str,
    scope: &Scope<'_>,
    limit: u32,
    mut rows: Vec<T>,
    id: impl Fn(&T) -> i64,
) -> ReadResult<Page<T>> {
    let next_cursor = if rows.len() > limit as usize {
        rows.pop();
        Some(
            URL_SAFE_NO_PAD.encode(
                serde_json::to_vec(&(g, scope, id(rows.last().unwrap())))
                    .map_err(|_| ReadError::InvalidCursor)?,
            ),
        )
    } else {
        None
    };
    Ok(Page {
        generation: g.into(),
        rows,
        next_cursor,
    })
}

fn latest(conn: &Connection) -> Result<Option<Manifest>> {
    let m: Option<String> = conn
        .query_row(
            "SELECT manifest FROM revision WHERE key<>'staging'
        ORDER BY seq DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(graph_error)?;
    m.map(|s| {
        let v: Manifest = serde_json::from_str(&s).map_err(|_| "Invalid cached graph manifest.")?;
        if v.schema_version != POLICY {
            return Err("Invalid graph manifest schema.".into());
        }
        Ok(v)
    })
    .transpose()
}

#[derive(Clone, PartialEq, Eq)]
struct SourceEntry {
    path: String,
    len: u64,
    modified: std::time::SystemTime,
}

// Filesystem I/O can block per file on a fresh tree. Keep a bounded number
// of independent reads in flight, but consume them in canonical order on
// the single SQLite writer. Channels are scoped to this capture; returning
// on failure drops receivers and unblocks workers before joining them.
fn stage_sources(
    root: &Path,
    paths: &[&String],
    omissions: &mut Vec<crate::CaptureOmission>,
    check: &mut impl FnMut() -> Result<()>,
    mut stage: impl FnMut(usize, &str, String, String) -> Result<()>,
) -> Result<()> {
    std::thread::scope(|scope| {
        let workers = paths.len().clamp(1, 8);
        let mut receivers = Vec::with_capacity(workers);
        for worker in 0..workers {
            let (send, recv) = std::sync::mpsc::sync_channel(1);
            receivers.push(recv);
            scope.spawn(move || {
                for rel in paths.iter().skip(worker).step_by(workers) {
                    let captured = read_source(root, rel);
                    if send.send(captured).is_err() {
                        break;
                    }
                }
            });
        }
        let mut staged = 0;
        for (i, rel) in paths.iter().enumerate() {
            check()?;
            match receivers[i % workers]
                .recv()
                .map_err(|_| "Graph source reader stopped unexpectedly.")?
            {
                Ok((content, hash)) => {
                    stage(staged, rel, content, hash)?;
                    staged += 1
                }
                Err(reason) => omissions.push(crate::CaptureOmission {
                    path: rel.to_string(),
                    reason,
                }),
            }
        }
        Ok(())
    })
}

fn read_source(root: &Path, rel: &str) -> Result<(String, String)> {
    let path = root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
    if path.canonicalize().ok().as_ref() != Some(&path) {
        return Err("path-changed-or-unavailable".into());
    }
    let content = read_bounded(&path, FILE_BYTES).map_err(|e| {
        if e == "File is not UTF-8" {
            "invalid-markdown-encoding"
        } else {
            "unreadable-markdown"
        }
    })?;
    let digest = hash(content.as_bytes());
    Ok((content, digest))
}

fn inventory(
    root: &Path,
    check: &mut impl FnMut() -> Result<()>,
) -> Result<(Vec<SourceEntry>, Vec<crate::CaptureOmission>)> {
    let mut excluded = vec![];
    let mut files = Vec::new();
    let mut folded = HashSet::new();
    let mut dirs = vec![root.to_path_buf()];
    let mut entries = 0;
    while let Some(dir) = dirs.pop() {
        if dir.canonicalize().ok().as_ref() != Some(&dir) {
            return Err("Graph source directory changed while scanning.".into());
        }
        for entry in fs::read_dir(dir).map_err(|_| "Could not list graph source directory.")? {
            check()?;
            entries += 1;
            if entries > MAX_ENTRIES {
                return Err("Graph filesystem entry limit exceeded (50,000).".into());
            }
            let entry = entry.map_err(|_| "Could not inspect graph source directory.")?;
            if entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            let path = entry.path();
            let rel = path
                .strip_prefix(root)
                .ok()
                .and_then(Path::to_str)
                .ok_or("Invalid graph path.")?
                .replace('\\', "/");
            let meta =
                fs::symlink_metadata(&path).map_err(|_| "Graph source changed during scan.")?;
            if indirect(&meta) {
                excluded.push(crate::CaptureOmission {
                    path: rel,
                    reason: "indirect-entry".into(),
                });
                continue;
            }
            if meta.is_dir() {
                dirs.push(path);
                continue;
            }
            if !path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("md"))
            {
                continue;
            }
            if !meta.is_file() || meta.len() > FILE_BYTES as u64 {
                excluded.push(crate::CaptureOmission {
                    path: rel,
                    reason: if meta.is_file() {
                        "markdown-size-limit"
                    } else {
                        "not-regular-markdown"
                    }
                    .into(),
                });
                continue;
            }
            if !safe_path(&rel) || !folded.insert(rel.to_lowercase()) {
                return Err(format!(
                    "Unsafe or duplicate graph path: {}",
                    crate::clip(&rel, 100)
                ));
            }
            if files.len() >= MAX_FILES {
                return Err("Graph Markdown file limit exceeded (12,000).".into());
            }
            files.push(SourceEntry {
                path: rel,
                len: meta.len(),
                modified: meta
                    .modified()
                    .map_err(|_| "Could not check graph source timestamp.")?,
            });
        }
    }
    if files.is_empty() && excluded.is_empty() {
        return Err("No eligible Markdown for the graph.".into());
    }
    files.sort_unstable_by(|a, b| a.path.encode_utf16().cmp(b.path.encode_utf16()));
    excluded.sort();
    Ok((files, excluded))
}

const DDL: &str = "
CREATE TABLE revision(seq INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, manifest TEXT NOT NULL);
CREATE TABLE source(rev INTEGER NOT NULL REFERENCES revision ON DELETE CASCADE,
 path TEXT NOT NULL, body TEXT NOT NULL, sha TEXT NOT NULL, PRIMARY KEY(rev,path)) WITHOUT ROWID;
CREATE TABLE page(rev INTEGER NOT NULL REFERENCES revision ON DELETE CASCADE, id INTEGER NOT NULL,
 path TEXT NOT NULL, kind TEXT NOT NULL, metadata TEXT NOT NULL,
 PRIMARY KEY(rev,id), UNIQUE(rev,path)) WITHOUT ROWID;
CREATE VIRTUAL TABLE library_fts USING fts5(rev UNINDEXED,path,title,body);
CREATE TABLE edge(rev INTEGER NOT NULL REFERENCES revision ON DELETE CASCADE, id INTEGER NOT NULL,
 src TEXT NOT NULL, dst TEXT NOT NULL, kind TEXT NOT NULL, occurrences INTEGER NOT NULL,
 PRIMARY KEY(rev,id)) WITHOUT ROWID;
CREATE INDEX edge_out ON edge(rev,src,id);
CREATE INDEX edge_in ON edge(rev,dst,id);
CREATE TABLE occurrence(rev INTEGER NOT NULL REFERENCES revision ON DELETE CASCADE, id INTEGER NOT NULL,
 src TEXT NOT NULL, dst TEXT NOT NULL, kind TEXT NOT NULL, line INTEGER NOT NULL,
 field TEXT, excerpt TEXT NOT NULL, truncated INTEGER NOT NULL,
 PRIMARY KEY(rev,id)) WITHOUT ROWID;
CREATE INDEX evidence_edge ON occurrence(rev,src,dst,kind,id);
PRAGMA application_id=1330333255;
PRAGMA user_version=2;
";

#[cfg(all(test, any(windows, target_os = "linux")))]
#[path = "graph_tests.rs"]
mod tests;
