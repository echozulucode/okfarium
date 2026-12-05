use okfarium_core::{File, Input, graph_html, inspect};

fn snapshot(rows: &[(&str, &str)]) -> Input {
    Input {
        files: rows
            .iter()
            .map(|(p, c)| File {
                path: (*p).into(),
                content: (*c).into(),
            })
            .collect(),
        as_of: "2026-12-04".into(),
        declared_revision: None,
        expected_snapshot: None,
        offset: None,
        limit: None,
        capture: None,
    }
}

#[test]
fn snapshot_has_stable_order_and_rejects_ambiguous_paths() {
    let old = snapshot(&[("z.md", "later"), ("a.md", "first")])
        .checked()
        .unwrap();
    let now = snapshot(&[("a.md", "first"), ("z.md", "later")])
        .checked()
        .unwrap();
    assert_eq!(old.digest(), now.digest());
    for path in [
        "../a.md",
        "dir/../a.md",
        "C:/a.md",
        "con.md",
        "a .md.",
        "a\\x.md",
    ] {
        assert!(snapshot(&[(path, "x")]).checked().is_err(), "{path}");
    }
    assert!(
        snapshot(&[("Case.md", "x"), ("case.md", "lower")])
            .checked()
            .is_err()
    );
    let mut changed = snapshot(&[("a.md", "changed")]);
    changed.expected_snapshot = Some(now.digest());
    assert!(changed.checked().is_err());
}

#[test]
fn broken_link_keeps_source_evidence_without_format_error() {
    let input=snapshot(&[
  ("index.md","---\r\nokf_version: \"0.3\"\r\n---\r\n# Root\r\n\r\n- [One](one.md)\r\n"),
  ("one.md","---\ntype: Concept\ntitle: One\ndescription: Example\n---\n# One\n[Missing](missing.md)\n"),
 ]).checked().unwrap();
    let (r, g) = inspect(&input);
    assert_eq!(r["conformant"], true);
    assert_eq!(r["countsByRule"]["link.unresolved"], 1);
    assert_eq!(r["diagnostics"][0]["line"], 7);
    assert_eq!(g["links"][0]["line"], 6);
    assert_eq!(g["links"][0]["excerpt"], "- [One](one.md)");
}

#[test]
fn offline_graph_does_not_interpolate_markup_from_contents() {
    let input=snapshot(&[
  ("index.md","# Root\n- [One](one.md)\n"),
  ("one.md","---\ntype: Concept\ntitle: \"</script><img src=x>\"\ndescription: Example\n---\n# Test\n"),
 ]).checked().unwrap();
    let (_, g) = inspect(&input);
    let html = graph_html(&g).unwrap();
    assert!(!html.contains("<img src=x>"));
    assert!(html.contains("\\u003c/script>"));
    assert!(!html.contains("__HASH__"));
}
