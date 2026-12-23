use super::*;
use crate::{Input, inspect};
use std::path::PathBuf;

const DATE: &str = "2026-12-05";

struct Fixture(PathBuf);
impl Fixture {
    fn new(version: &str) -> Self {
        use std::sync::atomic::{AtomicUsize, Ordering};
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let root = std::env::temp_dir().join(format!(
            "okfarium-exact-test-{}-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_micros(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&root).unwrap();
        fs::create_dir(root.join("bundle")).unwrap();
        fs::create_dir(root.join("bundle/topics")).unwrap();
        fs::create_dir(root.join("cache")).unwrap();
        let f = Self(root);
        f.put(
            "index.md",
            &format!("---\nokf_version: '{version}'\n---\n# Root\n- [A](topics/a.md)\n"),
        );
        f.put("topics/index.md", "# Topics\n- [A](a.md)\n");
        f.put("b.md", "---\ntype: Idea\n---\n# Bee\n");
        f.put("c.md", "---\ntype: Idea\n---\n# Sea\n");
        f.put("plain.md", "# Plain prose, not a concept\n");
        f.put(
            "log.md",
            "# Update Log\n## 2026-11-05\n- [A](topics/a.md)\n",
        );
        f.set_article("Original");
        f
    }
    fn put(&self, path: &str, body: &str) {
        fs::write(self.0.join("bundle").join(path), body).unwrap();
    }
    fn set_article(&self, name: &str) {
        self.put("topics/a.md",&format!("---\ntype: Idea\ntitle: Contents\nresource: b.md\nsuperseded_by: /b.md\nsources:\n  - resource: /b.md\n---\n# Ignore title\n{name} [B](/b.md#any) and [the same B](/b.md).\r\n[Also B](/b.md)\n[Then C](/c.md)\n[Self](a.md)\n[Topics](./)\n[Empty](/plain.md)\n[Missing](missing.md)\n[Bad](%zz)\n[Outside](../../outside.md)\n[Remote](https://example.com)\n"));
    }
    fn store(&self) -> GraphStore {
        Store::new(&self.0.join("cache"), &self.0.join("bundle"))
            .unwrap()
            .exact_graph()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn page_all<T>(mut get: impl FnMut(Option<&str>) -> ReadResult<Page<T>>) -> Vec<T> {
    let mut all = Vec::new();
    let mut cursor = None;
    loop {
        let part = get(cursor.as_deref()).unwrap();
        assert!(!part.rows.is_empty() || part.next_cursor.is_none());
        all.extend(part.rows);
        cursor = part.next_cursor;
        if cursor.is_none() {
            return all;
        }
    }
}

#[test]
fn exact_matches_legacy_projection_and_all_evidence_in_both_profiles() {
    for version in ["0.2", "0.3"] {
        let f = Fixture::new(version);
        let input = Input::capture(&f.0.join("bundle"), DATE.into()).unwrap();
        let (_, legacy) = inspect(&input);
        let store = f.store();
        assert!(store.current().unwrap().is_none());
        let manifest = store.ensure(DATE).unwrap().manifest;
        let g = &manifest.generation;
        assert!(manifest.complete);
        assert_eq!(manifest.content_digest, input.digest());
        assert_eq!(manifest.markdown_files, 7);
        assert_eq!(manifest.concepts, 3);
        assert_eq!(manifest.navigation_pages, 2);
        assert_eq!(manifest.log_files, 1);
        assert_eq!(manifest.other_files, 1);
        assert_eq!(manifest.resolved_to_unprojected, 1);
        assert_eq!(
            manifest.occurrences as usize,
            legacy["links"].as_array().unwrap().len()
        );
        let pages = page_all(|cursor| store.pages(g, cursor, 2));
        assert_eq!(&pages, legacy["pages"].as_array().unwrap());
        let edges = page_all(|cursor| store.edges(g, cursor, 2));
        assert_eq!(edges.len(), manifest.directed_edges as usize);
        for e in edges {
            let expected = legacy["links"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|l| l["from"] == e.from && l["to"] == e.to && l["kind"] == e.kind)
                .collect::<Vec<_>>();
            let found = page_all(|cursor| store.evidence(g, e.id, cursor, 1));
            assert_eq!(found.len(), expected.len());
            assert_eq!(found.len(), e.occurrences as usize);
            for (a, b) in found.iter().zip(expected) {
                assert_eq!(a.line as u64, b["line"].as_u64().unwrap());
                assert_eq!(a.field.as_deref(), b["field"].as_str());
                assert_eq!(a.excerpt, b["excerpt"]);
                assert_eq!(a.excerpt_truncated, b["excerptTruncated"]);
                assert_eq!(a.source_sha256, b["sourceSha256"]);
            }
        }
        assert!(!store.ensure(DATE).unwrap().source_checked);
        assert!(rusqlite::version_number() >= 3_051_003);
    }
}

#[test]
fn generation_switch_pins_edges_articles_and_cursors_and_expires_explicitly() {
    let f = Fixture::new("0.3");
    let s = f.store();
    let a = s.ensure(DATE).unwrap().manifest.generation;
    let first = s
        .neighbors(&a, "topics/a.md", Direction::Outgoing, None, 1)
        .unwrap();
    let cursor = first.next_cursor.as_deref();
    let old = s
        .neighbors(&a, "topics/a.md", Direction::Outgoing, cursor, 1)
        .unwrap()
        .rows[0]
        .to
        .clone();
    let edge = page_all(|c| s.neighbors(&a, "topics/a.md", Direction::Outgoing, c, 2))
        .into_iter()
        .find(|e| e.to == "b.md" && e.kind == "reference")
        .unwrap()
        .id;
    let before = s.evidence(&a, edge, None, 2).unwrap().rows[0]
        .excerpt
        .clone();
    assert!(before.contains("Original"));
    let b_text = "---\ntype: Idea\ntitle: Contents\n---\n# Updated\nNew evidence [B](/b.md).\n[Root](/index.md)\n[Self](a.md)\n";
    f.put("topics/a.md", b_text);
    let mut read_during_stage = false;
    let b = s
        .refresh(DATE, || {
            assert_eq!(s.current()?.unwrap().generation, a);
            read_during_stage = true;
            Ok(())
        })
        .unwrap()
        .manifest
        .generation;
    assert!(read_during_stage);
    assert_ne!(a, b);
    let first_b = s
        .neighbors(&b, "topics/a.md", Direction::Outgoing, None, 1)
        .unwrap();
    assert!(
        s.evidence(&b, first_b.rows[0].id, None, 1).unwrap().rows[0]
            .excerpt
            .contains("New evidence")
    );
    assert_eq!(
        s.neighbors(&a, "topics/a.md", Direction::Outgoing, cursor, 1)
            .unwrap()
            .rows[0]
            .to,
        old
    );
    assert_eq!(
        s.evidence(&a, edge, None, 2).unwrap().rows[0].excerpt,
        before
    );
    assert!(
        s.article(&a, "topics/a.md")
            .unwrap()
            .unwrap()
            .content
            .contains("Original")
    );
    assert_eq!(
        s.article(&b, "topics/a.md").unwrap().unwrap().content,
        b_text
    );
    assert!(matches!(
        s.neighbors(&b, "topics/a.md", Direction::Outgoing, cursor, 1),
        Err(ReadError::InvalidCursor)
    ));
    assert!(matches!(
        s.neighbors(&a, "topics/a.md", Direction::Incoming, cursor, 1),
        Err(ReadError::InvalidCursor)
    ));
    f.set_article("Third");
    s.refresh(DATE, || Ok(())).unwrap();
    assert!(matches!(
        s.neighbors(&a, "topics/a.md", Direction::Outgoing, cursor, 1),
        Err(ReadError::GenerationExpired)
    ));
}

#[test]
fn cancellation_and_incomplete_capture_do_not_replace_the_last_good_generation() {
    let f = Fixture::new("0.3");
    let s = f.store();
    let initial = s.ensure(DATE).unwrap().manifest;
    f.set_article("New");
    let mut checks = 0;
    let canceled = s.refresh(DATE, || {
        checks += 1;
        if checks == 17 {
            Err("test cancel".into())
        } else {
            Ok(())
        }
    });
    assert_eq!(canceled.unwrap_err(), "test cancel");
    assert_eq!(s.current().unwrap(), Some(initial.clone()));
    f.put("large.md", &"x".repeat(FILE_BYTES + 1));
    assert!(
        s.refresh(DATE, || Ok(()))
            .unwrap_err()
            .contains("markdown-size-limit")
    );
    assert_eq!(s.current().unwrap(), Some(initial));
}

#[test]
fn sqlite_full_during_staging_does_not_replace_last_good_generation() {
    let f = Fixture::new("0.3");
    let s = f.store();
    let initial = s.ensure(DATE).unwrap().manifest;
    let conn = s.reader().unwrap().unwrap();
    let pages = conn
        .query_row("PRAGMA page_count", [], |r| r.get::<_, u32>(0))
        .unwrap();
    drop(conn);
    f.put(
        "large.md",
        &format!(
            "---\ntype: Idea\n---\n# Large\n\n{}",
            "x".repeat(256 * 1024)
        ),
    );
    let error = s.build(DATE, true, pages, || Ok(())).unwrap_err();
    assert!(error.contains("disk or storage limit"), "{error}");
    assert_eq!(s.current().unwrap(), Some(initial));
}

#[test]
fn killed_writer_never_publishes_staged_rows() {
    use std::{
        process::{Command, Stdio},
        thread,
        time::{Duration, Instant},
    };
    let f = Fixture::new("0.3");
    let s = f.store();
    let initial = s.ensure(DATE).unwrap().manifest;
    f.set_article("Replacement");
    // Hand the child a unique temporary directory, never a real or configured bundle.
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "sqlite_index::graph::tests::process_worker"])
        .env("OKF_TEST_GRAPH_PROCESS_DIR", &f.0)
        .stdin(Stdio::null())
        .spawn()
        .unwrap();
    let until = Instant::now() + Duration::from_secs(10);
    while !f.0.join("ready").is_file() && Instant::now() < until {
        thread::sleep(Duration::from_millis(20));
    }
    let staged = f.0.join("ready").is_file();
    let during = s.current();
    let killed = child.kill();
    child.wait().unwrap();
    killed.unwrap();
    assert!(staged);
    assert_eq!(during.unwrap(), Some(initial.clone()));
    assert_eq!(s.current().unwrap(), Some(initial.clone()));
    let b = s.refresh(DATE, || Ok(())).unwrap().manifest;
    assert_ne!(initial, b);
}

#[test]
fn process_worker() {
    let Some(root) = std::env::var_os("OKF_TEST_GRAPH_PROCESS_DIR").map(PathBuf::from) else {
        return;
    };
    let store = Store::new(&root.join("cache"), &root.join("bundle"))
        .unwrap()
        .exact_graph();
    let mut checks = 0;
    store
        .refresh(DATE, || {
            checks += 1;
            if checks == 17 {
                fs::write(root.join("ready"), "ready").unwrap();
                std::thread::sleep(std::time::Duration::from_secs(60));
            }
            Ok(())
        })
        .unwrap();
}

#[test]
fn concurrent_cold_callers_share_one_completed_build() {
    use std::{sync::Barrier, thread};
    let f = Fixture::new("0.3");
    let start = Barrier::new(5);
    thread::scope(|work| {
        let jobs = (0..4)
            .map(|_| {
                let s = f.store();
                let start = &start;
                work.spawn(move || {
                    start.wait();
                    s.ensure(DATE).unwrap()
                })
            })
            .collect::<Vec<_>>();
        start.wait();
        let builds = jobs
            .into_iter()
            .map(|t| t.join().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(builds.iter().filter(|b| b.built).count(), 1);
        assert!(builds.iter().all(|b| b.manifest == builds[0].manifest));
    });
}

#[test]
fn changing_source_during_first_capture_leaves_no_published_generation() {
    let f = Fixture::new("0.3");
    let store = f.store();
    let mut checks = 0;
    let failed = store.refresh(DATE, || {
        checks += 1;
        if checks == 15 {
            f.put(
                "b.md",
                "---\ntype: Idea\n---\n# Revised after enumeration\n",
            );
        }
        Ok(())
    });
    assert!(
        failed
            .unwrap_err()
            .contains("source changed during capture")
    );
    assert!(store.current().unwrap().is_none());
    let recovered = store.ensure(DATE).unwrap();
    assert!(recovered.built);
    assert!(
        store
            .article(&recovered.manifest.generation, "b.md")
            .unwrap()
            .unwrap()
            .content
            .contains("Revised")
    );
}

#[test]
fn library_fts_is_generation_bound_and_supports_prefixes() {
    let f = Fixture::new("0.3");
    let store = f.store();
    let a = store.ensure(DATE).unwrap().manifest.generation;
    let hits = store.library_files(&a, "orig").unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].path, "topics/a.md");
    assert!(hits[0].content.contains("Original"));
    f.set_article("Replacement");
    let b = store.refresh(DATE, || Ok(())).unwrap().manifest.generation;
    assert!(store.library_files(&b, "orig").unwrap().is_empty());
    assert_eq!(
        store.library_files(&b, "replac").unwrap()[0].path,
        "topics/a.md"
    );
    assert_eq!(store.library_files(&a, "orig").unwrap().len(), 1);
    f.set_article("Final");
    let c = store.refresh(DATE, || Ok(())).unwrap().manifest.generation;
    assert!(matches!(
        store.library_files(&a, "orig"),
        Err(ReadError::GenerationExpired)
    ));
    assert_eq!(store.library_files(&c, "final").unwrap().len(), 1);
    assert_eq!(store.library_count(&c).unwrap(), 5);
    assert_eq!(store.library_files(&c, "").unwrap()[0].path, "index.md");
}

#[test]
fn incomplete_first_capture_refresh_protection_and_recovery() {
    let fixture = Fixture::new("0.3");
    let store = fixture.store();
    let root = fixture.0.join("bundle");
    let refresh = || store.refresh(DATE, || Ok(())).map(|v| v.manifest.capture);
    fs::write(root.join("huge.md"), vec![b'x'; 524289]).unwrap();
    fs::write(root.join("bad.md"), [255]).unwrap();
    let first = refresh().unwrap();
    assert_eq!(first.omitted_count, 2);
    assert_eq!(first.omissions()[0].reason, "invalid-markdown-encoding");
    assert_eq!(first.omissions()[1].reason, "markdown-size-limit");
    fs::remove_file(root.join("huge.md")).unwrap();
    assert_eq!(refresh().unwrap().omitted_count, 1);
    fs::write(root.join("bad.md"), "# Repaired").unwrap();
    assert_eq!(refresh().unwrap().omitted_count, 0);
    let good = store.current().unwrap().unwrap().generation;
    fs::write(root.join("bad.md"), [255]).unwrap();
    assert!(refresh().unwrap_err().contains("bad.md"));
    assert_eq!(store.current().unwrap().unwrap().generation, good);
    fs::write(root.join("bad.md"), "# Fixed again").unwrap();
    assert_eq!(refresh().unwrap().omitted_count, 0);
}
