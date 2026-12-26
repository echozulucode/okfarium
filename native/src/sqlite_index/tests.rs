use super::*;
use std::{
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicU64, Ordering},
};

static NEXT: AtomicU64 = AtomicU64::new(0);
const DATE: &str = "2026-12-05";

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!(
            "okfarium-store-{}-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_micros(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        fs::create_dir(dir.join("bundle")).unwrap();
        fs::create_dir(dir.join("cache")).unwrap();
        fs::write(
            dir.join("bundle/index.md"),
            "---\nokf_version: '0.3'\n---\n# Notes\n- [Page](page.md)\n",
        )
        .unwrap();
        set_body(&dir, "baseline observation");
        Self(dir)
    }
    fn store(&self) -> Store {
        open(&self.0)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn set_body(dir: &Path, body: &str) {
    fs::write(dir.join("bundle/page.md"), format!(
        "---\ntype: Procedure\ntitle: Page\ndescription: Synthetic procedure\n---\n# Page\n\n{body}\n"
    )).unwrap();
}
fn open(dir: &Path) -> Store {
    Store::new(&dir.join("cache"), &dir.join("bundle")).unwrap()
}
struct Worker(Child);
impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
fn worker(dir: &Path, role: &str, i: usize) -> Worker {
    Worker(
        Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "sqlite_index::tests::worker_entry",
                "--nocapture",
            ])
            .env("OKF_STORE_TEST_DIR", dir)
            .env("OKF_STORE_TEST_ROLE", role)
            .env("OKF_STORE_TEST_ID", i.to_string())
            .stdin(Stdio::null())
            .spawn()
            .unwrap(),
    )
}
fn wait_for(path: &Path) {
    let end = Instant::now() + Duration::from_secs(15);
    while !path.exists() {
        assert!(
            Instant::now() < end,
            "test marker timed out: {}",
            path.display()
        );
        thread::sleep(Duration::from_millis(25));
    }
}

#[test]
fn production_store_uses_fixed_sqlite_in_wal_mode() {
    let fixture = Fixture::new();
    let store = fixture.store();
    store
        .ensure_with(|| Input::capture(&store.root, DATE.into()))
        .unwrap();
    let conn = store.connection(false).unwrap();
    let (version, source_id, mode): (String, String, String) = conn
        .query_row(
            "SELECT sqlite_version(), sqlite_source_id(), journal_mode FROM pragma_journal_mode",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .unwrap();
    println!("SQLite {version} ({source_id}), journal mode {mode}");
    // Keep the mainline WAL-reset fix; this project does not use a backport line.
    assert!(rusqlite::version_number() >= 3_051_003, "SQLite {version}");
    assert_eq!(mode, "wal");
}

#[test]
fn worker_entry() {
    let Some(path) = std::env::var_os("OKF_STORE_TEST_DIR") else {
        return;
    };
    let dir = PathBuf::from(path);
    let role = std::env::var("OKF_STORE_TEST_ROLE").unwrap();
    let id = std::env::var("OKF_STORE_TEST_ID").unwrap();
    let store = open(&dir);
    if role == "cold" {
        fs::write(dir.join(format!("ready-{id}")), "").unwrap();
        wait_for(&dir.join("go"));
        let result = store
            .ensure_with(|| {
                fs::write(dir.join(format!("capture-{id}")), "").unwrap();
                thread::sleep(Duration::from_millis(275));
                Input::capture(&store.root, DATE.into())
            })
            .unwrap();
        let hit = store
            .search(Some(&result.snapshot.generation), "baseline observation", 2)
            .unwrap();
        assert_eq!(hit["results"][0]["path"], "page.md");
        fs::write(
            dir.join(format!("result-{id}")),
            serde_json::to_vec(&result).unwrap(),
        )
        .unwrap();
    } else {
        let _guard = store.writer_lock().unwrap();
        let input = Input::capture(&store.root, DATE.into()).unwrap();
        store
            .publish(input, |_| {
                fs::write(dir.join("precommit"), "").unwrap();
                thread::sleep(Duration::from_secs(30));
                Err("Intentional test stall.".into())
            })
            .unwrap();
    }
}

#[test]
fn eight_processes_capture_once_and_get_the_same_generation() {
    let f = Fixture::new();
    assert!(f.store().current().unwrap().is_none());
    assert_eq!(fs::read_dir(f.0.join("cache")).unwrap().count(), 0);
    let mut children: Vec<_> = (0..8).map(|i| worker(&f.0, "cold", i)).collect();
    for i in 0..8 {
        wait_for(&f.0.join(format!("ready-{i}")));
    }
    fs::write(f.0.join("go"), "").unwrap();
    let mut expected = None;
    for i in 0..8 {
        wait_for(&f.0.join(format!("result-{i}")));
        assert!(children[i].0.wait().unwrap().success());
        let v: Value =
            serde_json::from_slice(&fs::read(f.0.join(format!("result-{i}"))).unwrap()).unwrap();
        let generation = &v["snapshot"]["generation"];
        assert_eq!(
            expected.get_or_insert_with(|| generation.clone()),
            generation
        );
    }
    assert_eq!(
        (0..8)
            .filter(|i| f.0.join(format!("capture-{i}")).exists())
            .count(),
        1
    );
    let warm = f
        .store()
        .ensure_with(|| panic!("warm access cannot capture Markdown"))
        .unwrap();
    assert!(!warm.built);
    assert_eq!(
        warm.snapshot.generation,
        expected.unwrap().as_str().unwrap()
    );
}

#[test]
fn killed_writer_preserves_current_and_releases_the_build_lock() {
    let f = Fixture::new();
    let store = f.store();
    let a = store.ensure(DATE).unwrap().snapshot;
    set_body(&f.0, "revised observation\n\n[Home](index.md)");
    let mut child = worker(&f.0, "crash", 0);
    wait_for(&f.0.join("precommit"));
    assert_eq!(store.current().unwrap().unwrap(), a);
    assert_eq!(store.search(None, "revised", 5).unwrap()["total"], 0);
    child.0.kill().unwrap();
    assert!(!child.0.wait().unwrap().success());
    assert_eq!(store.current().unwrap().unwrap(), a);
    let b = store.refresh(DATE).unwrap().snapshot;
    assert_ne!(b.generation, a.generation);
    assert_eq!(store.search(None, "revised", 5).unwrap()["total"], 1);
    assert_eq!(
        store.graph(None).unwrap()["snapshot"]["generation"],
        b.generation
    );
    assert_eq!(
        store.graph(None).unwrap()["links"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        store.review(None).unwrap()["snapshot"]["generation"],
        b.generation
    );
    assert!(
        store.read(Some(&a.generation), "page.md").unwrap()["content"]
            .as_str()
            .unwrap()
            .contains("baseline")
    );
    set_body(&f.0, "third observation");
    store.refresh(DATE).unwrap();
    assert!(
        store
            .read(Some(&a.generation), "page.md")
            .unwrap_err()
            .contains("unavailable")
    );
}

#[test]
fn sqlite_full_rolls_back_publication() {
    let f = Fixture::new();
    let store = f.store();
    let a = store.ensure(DATE).unwrap().snapshot;
    set_body(&f.0, "revised observation");
    let guard = store.writer_lock().unwrap();
    let input = Input::capture(&store.root, DATE.into()).unwrap();
    let error = store.publish(input, |conn| {
        let pages: i64 = conn.query_row("PRAGMA page_count",[],|r|r.get(0)).map_err(db_error)?;
        conn.pragma_update(None,"max_page_count",pages).map_err(db_error)?;
        conn.execute_batch("CREATE TABLE fault_space (payload BLOB); INSERT INTO fault_space VALUES (zeroblob(4194304));")
            .map_err(db_error)
    }).unwrap_err();
    assert_eq!(error, "Not enough space to publish the local index.");
    drop(guard);
    assert_eq!(store.current().unwrap().unwrap(), a);
    assert_eq!(store.search(None, "revised", 5).unwrap()["total"], 0);
    assert!(store.refresh(DATE).unwrap().built);
}

#[test]
fn incomplete_refresh_and_unavailable_root_do_not_serve_new_content() {
    let f = Fixture::new();
    let store = f.store();
    let a = store.ensure(DATE).unwrap().snapshot;
    fs::write(f.0.join("bundle/bad.md"), [0xff]).unwrap();
    assert!(store.refresh(DATE).unwrap_err().contains("Incomplete"));
    assert_eq!(store.current().unwrap().unwrap(), a);
    fs::rename(f.0.join("bundle"), f.0.join("renamed")).unwrap();
    assert!(
        store
            .read(None, "page.md")
            .unwrap_err()
            .contains("unavailable")
    );
}

#[test]
fn unrelated_databases_and_source_roots_stay_isolated() {
    let f = Fixture::new();
    assert!(Store::new(&f.0.join("bundle"), &f.0.join("bundle")).is_err());
    let a = f.store();
    a.ensure(DATE).unwrap();
    let b_root = f.0.join("other");
    fs::create_dir(&b_root).unwrap();
    fs::write(b_root.join("page.md"), "# Other\n\nSeparate content.").unwrap();
    let b = Store::new(&f.0.join("cache"), &b_root).unwrap();
    assert_ne!(a.db, b.db);
    {
        let conn = Connection::open(&b.db).unwrap();
        conn.execute_batch("CREATE TABLE unrelated (a TEXT);")
            .unwrap();
    }
    assert!(b.ensure(DATE).unwrap_err().contains("incompatible"));
    let existing = Connection::open(&b.db).unwrap();
    assert!(existing.prepare("SELECT a FROM unrelated").is_ok());
}

#[test]
fn killed_first_build_leaves_no_published_generation_and_is_retryable() {
    let f = Fixture::new();
    let store = f.store();
    let mut child = worker(&f.0, "crash", 0);
    wait_for(&f.0.join("precommit"));
    assert!(store.current().unwrap().is_none());
    assert!(
        store
            .read(None, "page.md")
            .unwrap_err()
            .contains("unavailable")
    );
    child.0.kill().unwrap();
    assert!(!child.0.wait().unwrap().success());
    assert!(store.current().unwrap().is_none());
    assert!(store.ensure(DATE).unwrap().built);
    assert_eq!(store.search(None, "baseline", 2).unwrap()["total"], 1);
}

#[test]
fn incomplete_first_capture_refresh_protection_and_recovery() {
    let fixture = Fixture::new();
    let store = fixture.store();
    let root = fixture.0.join("bundle");
    let refresh = || {
        store
            .refresh(DATE)
            .and_then(|v| store.receipt(Some(&v.snapshot.generation)))
    };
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

#[test]
fn relevance_survives_folder_renames_and_retained_generations() {
    let f = Fixture::new();
    let root = f.0.join("bundle");
    let store = f.store();
    let questions = ["calibration drift", "pressure valve", "coolant leak"];
    for dir in ["alpha", "zulu"] {
        fs::create_dir(root.join(dir)).unwrap()
    }
    let put = |name: &str, title: &str, body: &str| {
        fs::write(
            root.join(name),
            format!("---\ntype: Note\ntitle: {title}\n---\n# {title}\n{body}"),
        )
        .unwrap()
    };
    for i in 0..6 {
        put(
            &format!("alpha/{i}.md"),
            "Passing mention",
            &questions.join(" "),
        );
    }
    for (i, q) in questions.iter().enumerate() {
        put(
            &format!("zulu/{i}.md"),
            &format!("Guide {i}"),
            &format!("{q} {q} {q}"),
        )
    }
    put("exact.md", "Calibration Drift", "A short note");
    let mut previous = None;
    for folder in ["zulu", "aardvark"] {
        let input = Input::capture(&root, DATE.into()).unwrap();
        let generation = store.refresh(DATE).unwrap().snapshot.generation;
        let large = store.exact_graph();
        let graph = large.refresh(DATE, || Ok(())).unwrap().manifest.generation;
        for (i, q) in questions.iter().enumerate() {
            let direct = input.search(q, 100).unwrap();
            let indexed = store.search(Some(&generation), q, 100).unwrap();
            assert_eq!(direct["results"], indexed["results"]);
            let expected = direct["results"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v["path"].as_str().unwrap())
                .collect::<Vec<_>>();
            if i == 0 {
                assert_eq!(expected[0], "exact.md")
            }
            assert_eq!(expected[usize::from(i == 0)], format!("{folder}/{i}.md"));
            for hits in [
                store.library_candidates(&generation, q).unwrap(),
                large.library_candidates(&graph, q).unwrap(),
            ] {
                assert_eq!(
                    hits.iter().map(|h| h.path.as_str()).collect::<Vec<_>>(),
                    expected
                )
            }
        }
        if let Some(old) = previous.as_deref() {
            assert_eq!(
                store.search(Some(old), questions[1], 1).unwrap()["results"][0]["path"],
                "zulu/1.md"
            );
        } else {
            fs::rename(root.join("zulu"), root.join("aardvark")).unwrap();
        }
        previous = Some(generation);
    }
}

#[test]
fn compact_library_session_metadata_has_no_legacy_cap_and_matches_both_stores() {
    let f = Fixture::new();
    let root = f.0.join("bundle");
    let store = f.store();
    let graph = store.exact_graph();
    for i in 0..239 {
        fs::write(
            root.join(format!("item-{i:03}.md")),
            format!("---\ntype: Note\ntitle: Entry {i}\n---\nfixture-needle in {i}"),
        )
        .unwrap();
    }
    let generation = store.ensure(DATE).unwrap().snapshot.generation;
    let graph_generation = graph.ensure(DATE).unwrap().manifest.generation;
    for (query, expected) in [("", 241), ("needle", 239), ("notpresent", 0)] {
        let mut ordinary = store
            .library_catalog_candidates(&generation, query, || true)
            .unwrap();
        let mut large = graph
            .library_catalog_candidates(&graph_generation, query, || true)
            .unwrap();
        assert_eq!(ordinary.len(), expected);
        assert_eq!(large.len(), expected);
        ordinary.sort_by(|a, b| a.path.cmp(&b.path));
        large.sort_by(|a, b| a.path.cmp(&b.path));
        assert_eq!(ordinary, large);
        if query == "needle" {
            assert_eq!(
                store.library_candidates(&generation, query).unwrap().len(),
                100
            );
            assert_eq!(
                graph
                    .library_candidates(&graph_generation, query)
                    .unwrap()
                    .len(),
                100
            );
            let paths = ordinary
                .iter()
                .take(50)
                .map(|h| h.path.clone())
                .collect::<Vec<_>>();
            let bodies = store.library_files_at(&generation, &paths).unwrap();
            assert_eq!(bodies.len(), 50);
            assert_eq!(
                bodies.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(),
                paths.iter().map(String::as_str).collect::<Vec<_>>()
            );
        }
    }
    assert!(
        store
            .library_catalog_candidates(&generation, "needle", || false)
            .is_err()
    );
    assert!(
        graph
            .library_catalog_candidates(&graph_generation, "needle", || false)
            .is_err()
    );
}

#[test]
fn category_display_names_use_the_pinned_index() {
    let fixture = Fixture::new();
    let store = fixture.store();
    let graph = store.exact_graph();
    let dir = fixture.0.join("bundle/ai-tools");
    fs::create_dir(&dir).unwrap();
    fs::create_dir(dir.join("sub")).unwrap();
    fs::write(dir.join("sub/index.md"), "## Nested **title**").unwrap();
    let mut old = None;
    for (body, expected) in [
        ("---\ntitle: AI and CLI\n---\n# Other", "AI and CLI"),
        ("## Using **AI** and SQL", "Using AI and SQL"),
    ] {
        fs::write(dir.join("index.md"), body).unwrap();
        let id = store.refresh(DATE).unwrap().snapshot.generation;
        let gid = graph.refresh(DATE, || Ok(())).unwrap().manifest.generation;
        assert_eq!(store.category_titles(&id).unwrap()["ai-tools"], expected);
        assert_eq!(graph.category_titles(&gid).unwrap()["ai-tools"], expected);
        assert_eq!(
            store.folder_titles(&id).unwrap()["ai-tools/sub"],
            "Nested title"
        );
        assert_eq!(
            graph.folder_titles(&gid).unwrap()["ai-tools/sub"],
            "Nested title"
        );
        assert!(
            !store
                .category_titles(&id)
                .unwrap()
                .contains_key("ai-tools/sub")
        );
        assert!(
            !graph
                .category_titles(&gid)
                .unwrap()
                .contains_key("ai-tools/sub")
        );
        if let Some(previous) = old.as_deref() {
            assert_eq!(
                store.category_titles(previous).unwrap()["ai-tools"],
                "AI and CLI"
            )
        }
        old = Some(id);
    }
    assert!(crate::category_title("ai-tools/index.md", "plain text").is_none());
    assert!(crate::category_title("ai-tools/sub/index.md", "# Nested").is_none());
}
