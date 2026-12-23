use super::{Input, Result, clip, hash, instant};
use base64::{Engine, engine::general_purpose::STANDARD};
use percent_encoding::percent_decode_str;
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use regex::Regex;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    sync::LazyLock,
};

const MAX_LINKS: usize = 25_000;
const TEMPLATE: &str = include_str!("../../src/core/full-graph.html");
static SCHEME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-zA-Z][a-zA-Z0-9+.-]*:").unwrap());
static WIKI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[\[([^\[\]\r\n]+)\]\]").unwrap());
static PCT_BAD: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"%(?:[^a-fA-F0-9]|[a-fA-F0-9](?:[^a-fA-F0-9]|$)|$)").unwrap());
static SOURCE_PATH: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\.[a-zA-Z0-9]{1,10}(?:[?#].*)?$").unwrap());

fn nonempty(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| !s.trim().is_empty())
}

pub fn front(raw: &str) -> (&str, Value, usize, Option<(&'static str, usize)>) {
    let raw = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let start = if raw.starts_with("---\r\n") {
        5
    } else if raw.starts_with("---\n") {
        4
    } else {
        return (raw, json!({}), 1, None);
    };
    let mut offset = start;
    for line in raw[start..].split_inclusive('\n') {
        if line.trim_end_matches(['\r', '\n']) == "---" {
            let yaml = &raw[start..offset];
            let end = offset + line.len();
            let body = &raw[end..];
            let line = raw[..end].bytes().filter(|&b| b == b'\n').count() + 1;
            // Refuse excessive YAML alias/anchor syntax before deserialization; no user-defined tags.
            if yaml.bytes().filter(|b| matches!(b, b'&' | b'*')).count() > 128 {
                return (
                    body,
                    json!({}),
                    line,
                    Some(("okf.frontmatter.alias_limit", 2)),
                );
            }
            match serde_yaml_ng::from_str::<serde_yaml_ng::Value>(yaml) {
                Ok(serde_yaml_ng::Value::Mapping(m)) => {
                    fn valid(v: &serde_yaml_ng::Value, depth: usize) -> bool {
                        if depth > 64 {
                            return false;
                        }
                        match v {
                            serde_yaml_ng::Value::Tagged(_) => false,
                            serde_yaml_ng::Value::Mapping(m) => {
                                m.values().all(|x| valid(x, depth + 1))
                            }
                            serde_yaml_ng::Value::Sequence(s) => {
                                s.iter().all(|x| valid(x, depth + 1))
                            }
                            _ => true,
                        }
                    }
                    let v = serde_yaml_ng::Value::Mapping(m);
                    if valid(&v, 0) {
                        if let Ok(fm) = serde_json::to_value(v) {
                            return (body, fm, line, None);
                        }
                    }
                }
                Err(e) => {
                    return (
                        body,
                        json!({}),
                        line,
                        Some((
                            "okf.frontmatter.invalid",
                            e.location().map_or(2, |l| l.line() + 1),
                        )),
                    );
                }
                _ => {}
            }
            return (body, json!({}), line, Some(("okf.frontmatter.invalid", 2)));
        }
        offset += line.len();
    }
    (raw, json!({}), 1, Some(("okf.frontmatter.unclosed", 1)))
}
fn field_line(raw: &str, field: &str, body_line: usize) -> usize {
    let root_end = field.find(['.', '[']).unwrap_or(field.len());
    let root = &field[..root_end];
    let mut base = None;
    let mut section_end = body_line.saturating_sub(1);
    let lines: Vec<_> = raw.lines().take(body_line.saturating_sub(1)).collect();
    for (i, l) in lines.iter().enumerate().skip(1) {
        if l.starts_with(&format!("{root}:")) {
            base = Some(i);
        } else if base.is_some() && !l.starts_with([' ', '\t', '-', '#']) && !l.trim().is_empty() {
            section_end = i;
            break;
        }
    }
    let Some(i) = base else { return 2 };
    if root_end == field.len() {
        return i + 1;
    }
    let tail = &field[root_end..];
    if let Some(t) = tail.strip_prefix('[').and_then(|t| t.split_once(']')) {
        if let Ok(want) = t.0.parse::<usize>() {
            let mut seen = 0;
            let mut selected = false;
            let key = t.1.trim_start_matches('.');
            for (j, l) in lines.iter().enumerate().take(section_end).skip(i + 1) {
                let l = l.trim_start();
                if let Some(rest) = l.strip_prefix("- ") {
                    selected = seen == want;
                    seen += 1;
                    if selected && rest.starts_with(&format!("{key}:")) {
                        return j + 1;
                    }
                } else if selected && l.starts_with(&format!("{key}:")) {
                    return j + 1;
                }
            }
        }
    } else {
        let target = tail.trim_start_matches('.');
        for (j, l) in lines.iter().enumerate().take(section_end).skip(i + 1) {
            if l.trim_start().starts_with(&format!("{target}:")) {
                return j + 1;
            }
        }
    }
    i + 1
}
struct Markdown {
    heading: Vec<(u8, String, usize)>,
    links: Vec<(usize, String)>,
    wikis: Vec<String>,
    first_heading: bool,
    index_entry: bool,
    list_offsets: Vec<usize>,
}
fn markdown(body: &str) -> Markdown {
    let mut out = Markdown {
        heading: vec![],
        links: vec![],
        wikis: vec![],
        first_heading: false,
        index_entry: false,
        list_offsets: vec![],
    };
    let mut level = 0;
    let mut title = String::new();
    let mut heading_off = 0;
    let mut list_depth = 0;
    // Scan wiki syntax only inside text ranges, not inside code or HTML. Adjacent text tokens
    // can split bracket syntax so use a per-paragraph span to recognize it below.
    let mut excluded = vec![];
    let mut first = true;
    let mut ignore_heading = 0;
    for (event, span) in Parser::new_ext(
        body,
        Options::ENABLE_GFM
            | Options::ENABLE_TABLES
            | Options::ENABLE_STRIKETHROUGH
            | Options::ENABLE_TASKLISTS,
    )
    .into_offset_iter()
    {
        if first {
            out.first_heading = matches!(event, Event::Start(Tag::Heading { .. }));
            first = false;
        }
        match event {
            Event::Start(Tag::Heading { level: l, .. }) => {
                level = l as u8;
                title.clear();
                heading_off = span.start;
            }
            Event::End(TagEnd::Heading(_)) => {
                out.heading
                    .push((level, title.trim().to_string(), heading_off));
                level = 0;
            }
            Event::Start(Tag::CodeBlock(_) | Tag::Image { .. })
            | Event::Code(_)
            | Event::Html(_)
            | Event::InlineHtml(_) => excluded.push(span),
            Event::Start(Tag::Emphasis | Tag::Strong | Tag::Strikethrough) if level != 0 => {
                ignore_heading += 1
            }
            Event::End(TagEnd::Emphasis | TagEnd::Strong | TagEnd::Strikethrough) if level != 0 => {
                ignore_heading -= 1
            }
            Event::Start(Tag::List(_)) => {
                list_depth += 1;
                if list_depth == 1 {
                    out.list_offsets.push(span.start);
                }
            }
            Event::End(TagEnd::List(_)) => list_depth -= 1,
            Event::Start(Tag::Link { dest_url, .. }) => {
                if list_depth > 0 && !out.heading.is_empty() && !SCHEME.is_match(&dest_url) {
                    out.index_entry = true;
                }
                out.links.push((span.start, dest_url.into_string()));
                excluded.push(span);
            }
            Event::Text(t) if level != 0 && ignore_heading == 0 => title.push_str(&t),
            _ => {}
        }
    }
    excluded.sort_unstable_by_key(|range| range.start);
    let mut next_excluded = 0;
    let mut last_end = 0;
    out.wikis = WIKI
        .captures_iter(body)
        .filter_map(|c| {
            let span = c.get(0)?;
            while next_excluded < excluded.len() && excluded[next_excluded].start < span.end() {
                last_end = last_end.max(excluded[next_excluded].end);
                next_excluded += 1;
            }
            if last_end > span.start() {
                return None;
            }
            let s = c[1].trim();
            if s.contains('|') || s.is_empty() {
                None
            } else {
                Some(s.to_string())
            }
        })
        .collect();
    out
}
enum Resolution {
    Skip,
    Encoding,
    Outside,
    Missing,
    Resolved(String, bool),
}
fn resolve(path: &str, value: &str, paths: &HashSet<&str>, fallback: bool) -> Resolution {
    if SCHEME.is_match(value) || value.starts_with("//") {
        return Resolution::Skip;
    }
    let raw = value.split(['?', '#']).next().unwrap_or("");
    if raw.is_empty() {
        return Resolution::Skip;
    }
    if PCT_BAD.is_match(raw) {
        return Resolution::Encoding;
    }
    let Ok(target) = percent_decode_str(raw).decode_utf8() else {
        return Resolution::Encoding;
    };
    if target.starts_with("//") || target.chars().any(|c| c == '\\' || c.is_ascii_control()) {
        return Resolution::Outside;
    }
    let absolute = target.starts_with('/');
    let (dir, _) = path.rsplit_once('/').unwrap_or(("", ""));
    let one = |prefix: &str| -> Option<Option<String>> {
        let mut seg = prefix
            .split('/')
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>();
        for s in target.split('/') {
            match s {
                "" | "." => {}
                ".." => {
                    seg.pop()?;
                }
                _ => seg.push(s),
            }
        }
        let p = seg.join("/");
        if !target.ends_with('/') && paths.contains(p.as_str()) {
            return Some(Some(p));
        }
        let idx = if p.is_empty() {
            "index.md".into()
        } else {
            format!("{p}/index.md")
        };
        Some(paths.contains(idx.as_str()).then_some(idx))
    };
    match one(if absolute { "" } else { dir }) {
        None => Resolution::Outside,
        Some(Some(p)) => Resolution::Resolved(p, false),
        Some(None)
            if fallback && !absolute && !target.starts_with("./") && !target.starts_with("../") =>
        {
            one("")
                .flatten()
                .map_or(Resolution::Missing, |p| Resolution::Resolved(p, true))
        }
        _ => Resolution::Missing,
    }
}
fn field_string(v: &Value) -> Option<String> {
    nonempty(v)
        .map(str::to_owned)
        .or_else(|| v.as_number().map(ToString::to_string))
}

// Legacy review and the exact store share the same local-reference policy.
fn for_local_references(
    links: &[(usize, String)],
    fm: &Value,
    modern: bool,
    line_at: &dyn Fn(usize) -> usize,
    line_of: &dyn Fn(&str) -> usize,
    mut check: impl FnMut(&str, Option<&str>, usize),
) {
    for (offset, target) in links {
        check(target, None, line_at(*offset));
    }
    for (key, v) in [
        ("resource", &fm["resource"]),
        ("computation", &fm["computation"]),
        ("superseded_by", &fm["superseded_by"]),
        ("executor.resource", &fm["executor"]["resource"]),
        ("attester.resource", &fm["attester"]["resource"]),
    ] {
        if key == "superseded_by" && !modern {
            continue;
        }
        if let Some(value) = nonempty(v) {
            check(value, Some(key), line_of(key));
        }
    }
    if let Some(sources) = fm["sources"].as_array() {
        for (i, s) in sources.iter().enumerate() {
            if let Some(v) = nonempty(&s["resource"]) {
                if v.contains(char::is_whitespace)
                    && !v.starts_with(['.', '/'])
                    && !v.starts_with("references/")
                    && !SOURCE_PATH.is_match(v)
                {
                    continue;
                }
                let key = format!("sources[{i}].resource");
                check(v, Some(&key), line_of(&key));
            }
        }
    }
}

fn graph_page(path: &str, title: &str, kind: &str, fm: &Value) -> Value {
    json!({"path":path,"title":clip(title,200),"type":if kind=="index"{"Index".into()}else{clip(nonempty(&fm["type"]).unwrap(),100)},"kind":kind})
}

fn graph_kind(path: &str, fm: &Value) -> Option<&'static str> {
    match path.rsplit('/').next() {
        Some("index.md") => Some("index"),
        Some("log.md") => None,
        _ => nonempty(&fm["type"]).map(|_| "concept"),
    }
}

fn graph_title<'a>(base: &'a str, md: &'a Markdown, fm: &'a Value) -> &'a str {
    nonempty(&fm["title"])
        .or_else(|| {
            md.heading
                .first()
                .map(|h| h.1.as_str())
                .filter(|t| !t.is_empty())
        })
        .unwrap_or(base)
}

fn link_kind(is_index: bool, to: &str, field: Option<&str>) -> &'static str {
    if is_index || to.rsplit('/').next() == Some("index.md") {
        "contents"
    } else if field == Some("superseded_by") {
        "replacement"
    } else if field.is_some_and(|x| x.starts_with("sources[")) {
        "evidence"
    } else {
        "reference"
    }
}

pub(crate) use exact::ProjectionPolicy;

mod exact {
    use super::*;

    pub(crate) struct ProjectionPolicy {
        pub version: Option<String>,
        modern: bool,
    }

    impl ProjectionPolicy {
        pub fn new(root_index: Option<&str>) -> Self {
            let version = root_index.and_then(|s| field_string(&front(s).1["okf_version"]));
            let modern = root_index.is_none() || !matches!(version.as_deref(), None | Some("0.2"));
            Self { version, modern }
        }

        pub fn source<'a>(&self, path: &'a str, raw: &'a str) -> ProjectionSource<'a> {
            let (body, fm, first_line, err) = front(raw);
            let base = path.rsplit('/').next().unwrap_or(path);
            let open = raw.starts_with("---\n") || raw.starts_with("---\r\n");
            let md = if path.ends_with(".md")
                && err.is_none()
                && (open || self.modern || matches!(base, "index.md" | "log.md"))
            {
                Some(markdown(body))
            } else {
                None
            };
            ProjectionSource {
                path,
                raw,
                body,
                fm,
                first_line,
                md,
                modern: self.modern,
            }
        }
    }

    pub(crate) struct ProjectionSource<'a> {
        path: &'a str,
        raw: &'a str,
        body: &'a str,
        fm: Value,
        first_line: usize,
        md: Option<Markdown>,
        modern: bool,
    }

    impl ProjectionSource<'_> {
        pub(crate) fn metadata(&self) -> &Value {
            &self.fm
        }
        pub fn page(&self) -> Option<Value> {
            let md = self.md.as_ref()?;
            let kind = graph_kind(self.path, &self.fm)?;
            let base = self.path.rsplit('/').next().unwrap_or(self.path);
            Some(graph_page(
                self.path,
                graph_title(base, md, &self.fm),
                kind,
                &self.fm,
            ))
        }

        // Reports resolved candidates and source locations, including those whose
        // targets aren't projected pages. The store filters via its page inventory.
        pub fn references(
            &self,
            paths: &HashSet<&str>,
            mut visit: impl FnMut(Option<(&str, &str, usize, Option<&str>)>) -> Result<()>,
            mut unresolved: impl FnMut(),
        ) -> Result<()> {
            let Some(md) = &self.md else { return Ok(()) };
            let kind = graph_kind(self.path, &self.fm);
            let offsets = self
                .body
                .bytes()
                .enumerate()
                .filter_map(|(i, b)| (b == b'\n').then_some(i))
                .collect::<Vec<_>>();
            let line_at = |o| self.first_line + offsets.partition_point(|&n| n < o);
            let line_of = |f: &str| field_line(self.raw, f, self.first_line);
            let mut result = Ok(());
            for_local_references(
                &md.links,
                &self.fm,
                self.modern,
                &line_at,
                &line_of,
                |value, field, line| {
                    if result.is_err() {
                        return;
                    }
                    result = visit(None);
                    if result.is_err() {
                        return;
                    }
                    match resolve(self.path, value, paths, field.is_some() && !self.modern) {
                        Resolution::Resolved(to, _)
                            if kind.is_some()
                                && to.ends_with(".md")
                                && to.rsplit('/').next() != Some("log.md") =>
                        {
                            result = visit(Some((
                                &to,
                                link_kind(kind == Some("index"), &to, field),
                                line,
                                field,
                            )));
                        }
                        Resolution::Encoding | Resolution::Outside | Resolution::Missing => {
                            unresolved()
                        }
                        _ => {}
                    }
                },
            );
            result
        }
    }
}

pub(crate) fn valid_actor(v: &Value, modern: bool) -> bool {
    v.as_str().is_some_and(|s| {
        if s.contains(char::is_whitespace) {
            return false;
        }
        let uri = s.split_once(':').is_some_and(|(a, b)| {
            !a.is_empty()
                && !b.is_empty()
                && (modern || a == "human" || a == "process")
                && (!a.contains('/') && !b.starts_with(':'))
        });
        let area = s.split('/').collect::<Vec<_>>();
        uri || (area.len() == 2 && area.iter().all(|s| !s.is_empty()))
    })
}

pub fn inspect(input: &Input) -> (Value, Value) {
    inspect_impl(input, false)
}

pub(crate) fn inspect_for_index(input: &Input) -> (Value, Value) {
    inspect_impl(input, true)
}

fn inspect_impl(input: &Input, unpaged: bool) -> (Value, Value) {
    let files = &input.files;
    let version = files
        .iter()
        .find(|f| f.path == "index.md")
        .and_then(|f| field_string(&front(&f.content).1["okf_version"]));
    let known = matches!(version.as_deref(), None | Some("0.2" | "0.3"));
    let indexless = !files.iter().any(|f| f.path == "index.md");
    let v03 = version.as_deref() == Some("0.3") || indexless;
    let modern = v03 || !known;
    let spec = if !known {
        json!({"version":null,"profile":"okfarium-unsupported-okf/1","sha256":null,"url":null})
    } else if modern {
        json!({"version":"0.3","profile":"okfarium-reviewed-okf-0.3/1","sha256":"a1fcc51be23fce5c1e4e198f0a71af6046a5286503959caa4009311f74fac3f1","url":"https://github.com/open-knowledge-format/open-knowledge-format/blob/527e81aff55992be21507e97004286789126f88c/SPEC.md"})
    } else {
        json!({"version":"0.2","profile":"okfarium-reviewed-okf-0.2/1","sha256":"5a3311d270bebb16d558010e75064f5b75323f284992641732b1c8097511f948","url":"https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md"})
    };
    let mut diag = vec![];
    let mut pages = vec![];
    let mut links = vec![];
    let mut omitted = 0;
    let mut concepts = 0;
    let mut wiki_pages = Vec::new();
    let paths = files
        .iter()
        .filter(|f| !v03 || !f.path.split('/').any(|x| x.starts_with('.')))
        .map(|f| f.path.as_str())
        .collect::<HashSet<_>>();
    let mut aliases: HashMap<String, &str> = paths
        .iter()
        .filter_map(|p| {
            p.strip_suffix(".md")
                .filter(|_| {
                    !p.ends_with("/index.md")
                        && !p.ends_with("/log.md")
                        && *p != "index.md"
                        && *p != "log.md"
                })
                .map(|id| (id.to_owned(), *p))
        })
        .collect();
    let mut add = |path: &str,
                   rule: &str,
                   cat: &str,
                   msg: &str,
                   suggestion: &str,
                   field: Option<&str>,
                   line: Option<usize>| {
        let mut d = json!({"path":path,"ruleId":rule,"category":cat,"severity":if cat=="conformance"{"error"}else{"warning"},"message":if msg.encode_utf16().count()>600{clip(msg,597)+"..."}else{msg.to_owned()},"remediation":suggestion});
        if let Some(f) = field {
            d["field"] = json!(f);
        }
        if let Some(l) = line {
            d["line"] = json!(l);
        }
        diag.push(d);
    };
    for f in files {
        let path = f.path.as_str();
        if !paths.contains(path) || !path.ends_with(".md") {
            continue;
        }
        let base = path.rsplit('/').next().unwrap_or(path);
        let is_index = base == "index.md";
        let is_log = base == "log.md";
        let raw = f.content.strip_prefix('\u{feff}').unwrap_or(&f.content);
        let open = raw.starts_with("---\n") || raw.starts_with("---\r\n");
        let (body, fm, first_line, err) = front(raw);
        let line_of = |field: &str| {
            if open {
                field_line(raw, field, first_line)
            } else {
                1
            }
        };
        let mut emit = |r: &str, c: &str, m: &str, fix: &str, field: Option<&str>, line: usize| {
            add(path, r, c, m, fix, field, Some(line))
        };
        if let Some((r, l)) = err {
            emit(
                r,
                "conformance",
                "YAML frontmatter is not a bounded valid mapping.",
                "Check the opening and closing fences and the YAML.",
                None,
                l,
            );
            continue;
        }
        if !open && !is_index && !is_log {
            emit(
                "okf.frontmatter.missing",
                if modern { "advisory" } else { "conformance" },
                "Markdown file without frontmatter is not a concept.",
                "Leave editorial files as-is; for a concept, supply a YAML mapping with a non-empty type.",
                None,
                1,
            );
            if !modern {
                continue;
            }
        }
        let md = markdown(body);
        let newline_offsets = body
            .bytes()
            .enumerate()
            .filter_map(|(i, b)| (b == b'\n').then_some(i))
            .collect::<Vec<_>>();
        let line_at = |o| first_line + newline_offsets.partition_point(|&n| n < o);
        if is_index {
            if open && path != "index.md" {
                emit(
                    "okf.index.frontmatter",
                    "conformance",
                    "Nested index files cannot carry frontmatter.",
                    "Move metadata to a concept or the bundle-root version declaration.",
                    None,
                    1,
                );
            }
            if open && path == "index.md" {
                if !modern
                    && fm
                        .as_object()
                        .is_some_and(|m| m.keys().any(|k| k != "okf_version"))
                {
                    emit(
                        "okf.index.extensions",
                        "conformance",
                        "Root index frontmatter contains fields beyond okf_version.",
                        "For strict OKF exchange, place these fields in a separate concept; retain original content until an explicit migration is approved.",
                        None,
                        2,
                    );
                    add(
                        path,
                        "profile.index.extensions",
                        "compatibility",
                        "Presentation/start_here/links metadata is an extension outside the reviewed strict index profile.",
                        "Review export compatibility separately; validation does not modify the index.",
                        None,
                        None,
                    );
                }
                if !known {
                    add(
                        path,
                        "okf.version.unsupported",
                        "compatibility",
                        &format!(
                            "No conformance profile for declared OKF {}.",
                            version.as_deref().unwrap_or("")
                        ),
                        "Use a validator that supports the declared version; the checks below are best effort.",
                        Some("okf_version"),
                        Some(line_of("okf_version")),
                    );
                } else if version.is_none() {
                    add(
                        path,
                        "okf.index.version",
                        "conformance",
                        "Root index frontmatter lacks a scalar version declaration.",
                        "Declare okf_version: \"0.2\" or omit the frontmatter.",
                        Some("okf_version"),
                        Some(2),
                    );
                } else if v03 && !fm["okf_version"].is_string() {
                    add(
                        path,
                        "okf.index.version_quoted",
                        "advisory",
                        "Quote the OKF version to preserve it as a string.",
                        "Use okf_version: \"0.3\".",
                        Some("okf_version"),
                        Some(line_of("okf_version")),
                    );
                }
            }
            if md.heading.is_empty() {
                add(
                    path,
                    "okf.index.heading",
                    "conformance",
                    "Index has no section heading.",
                    "Group directory links under Markdown headings.",
                    None,
                    Some(first_line),
                );
            }
            if !body.trim().is_empty() && !md.first_heading {
                add(
                    path,
                    "okf.index.heading_order",
                    "conformance",
                    "Index content must begin with a heading.",
                    "Place the section heading before the directory entries.",
                    None,
                    Some(first_line),
                );
            }
            if !md.index_entry {
                add(
                    path,
                    "okf.index.entries",
                    "conformance",
                    "Index has no grouped local link entries.",
                    "Add a Markdown list of links to the directory contents.",
                    None,
                    Some(first_line),
                );
            }
        } else if is_log {
            if open {
                emit(
                    "okf.log.frontmatter",
                    "conformance",
                    "Reserved log files cannot carry frontmatter.",
                    "Keep log metadata in the title and dated sections.",
                    None,
                    1,
                );
            }
            if !md.first_heading
                || md.heading.first().map(|h| h.0) != Some(1)
                || md.heading.iter().filter(|h| h.0 == 1).count() != 1
            {
                emit(
                    "okf.log.title",
                    "conformance",
                    "Log must begin with one H1 title.",
                    "Start with # Update Log followed by dated H2 sections.",
                    None,
                    first_line,
                );
            }
            let mut previous = "9999-99-99";
            if !md.heading.iter().any(|h| h.0 == 2) {
                emit(
                    "okf.log.sections",
                    "conformance",
                    "Log has no dated sections.",
                    "Add an ISO YYYY-MM-DD H2 section and a list of changes.",
                    None,
                    first_line,
                );
            }
            for (i, (depth, label, off)) in md.heading.iter().enumerate() {
                if *depth != 2 {
                    continue;
                }
                if label.len() != 10 || instant(label).is_none() || label.as_str() >= previous {
                    emit(
                        "okf.log.date",
                        "conformance",
                        "Log dates must be valid YYYY-MM-DD, newest first without duplicates.",
                        "Correct date headings and order them from newest to oldest.",
                        None,
                        line_at(*off),
                    );
                }
                previous = label;
                let next = md.heading.get(i + 1).map_or(body.len(), |h| h.2);
                if !md.list_offsets.iter().any(|o| o > off && *o < next) {
                    emit(
                        "okf.log.entries",
                        "conformance",
                        "Dated log section has no list of changes.",
                        "Add a prose list describing changes for this date.",
                        None,
                        line_at(*off),
                    );
                }
            }
        } else if open {
            concept_findings(
                ConceptReview {
                    modern,
                    v03,
                    as_of: &input.as_of,
                    fm: &fm,
                    body,
                    path,
                    line_of: &line_of,
                    aliases: &mut aliases,
                },
                &mut add,
            );
        }
        let kind = graph_kind(path, &fm);
        if let Some(kind) = kind {
            let title = graph_title(base, &md, &fm);
            pages.push(graph_page(path, title, kind, &fm));
            if kind == "concept" {
                concepts += 1;
                wiki_pages.push((path, title.to_string(), md.wikis.clone()));
            }
        }
        let mut evidence_sha = None;
        let mut evidence_lines = None;
        let check = |value: &str, field: Option<&str>, line: usize| {
            match resolve(path, value, &paths, field.is_some() && !modern) {
                Resolution::Skip => return,
                Resolution::Encoding => add(
                    path,
                    "link.encoding",
                    "advisory",
                    &format!("Malformed link encoding: {value}"),
                    "Correct the percent-encoded target.",
                    field,
                    Some(line),
                ),
                Resolution::Outside => add(
                    path,
                    "link.outside_bundle",
                    "policy",
                    &format!("Link escapes or ambiguously addresses the bundle: {value}"),
                    "Use a bundle-contained path or an explicit external URL.",
                    field,
                    Some(line),
                ),
                Resolution::Missing => add(
                    path,
                    "link.unresolved",
                    "advisory",
                    &format!("Link target is absent from supplied files: {value}"),
                    "Correct the link or document its external/missing scope; broken links do not invalidate OKF.",
                    field,
                    Some(line),
                ),
                Resolution::Resolved(to, legacy) => {
                    if legacy {
                        add(
                            path,
                            "link.legacy_fallback",
                            "compatibility",
                            &format!("Link uses the legacy root fallback: {value}"),
                            "Make the bundle-root reference explicit with a leading slash.",
                            field,
                            Some(line),
                        );
                    }
                    if kind.is_some()
                        && to.ends_with(".md")
                        && to.rsplit('/').next() != Some("log.md")
                    {
                        if links.len() >= MAX_LINKS {
                            omitted += 1;
                        } else {
                            let label = link_kind(is_index, &to, field);
                            let excerpt = evidence_lines
                                .get_or_insert_with(|| raw.lines().collect::<Vec<_>>())
                                .get(line.saturating_sub(1))
                                .copied()
                                .unwrap_or("");
                            let sha =
                                evidence_sha.get_or_insert_with(|| hash(f.content.as_bytes()));
                            let mut e = json!({"from":path,"to":to,"kind":label,"line":line,"excerpt":clip(excerpt,512),"excerptTruncated":excerpt.encode_utf16().count()>512,"sourceSha256":sha});
                            if let Some(field) = field {
                                e["field"] = json!(field);
                            }
                            links.push(e);
                        }
                    }
                }
            }
            if modern
                && value
                    .split(['?', '#'])
                    .next()
                    .unwrap_or("")
                    .contains(char::is_whitespace)
            {
                add(
                    path,
                    "link.unencoded_path",
                    "advisory",
                    &format!("Local path needs percent encoding: {value}"),
                    "Percent-encode spaces in emitted paths. Tolerant preview still checks the target.",
                    field,
                    Some(line),
                );
            }
        };
        for_local_references(&md.links, &fm, modern, &line_at, &line_of, check);
    }
    if concepts == 0 {
        add(
            "",
            "review.corpus.empty",
            "policy",
            "No concept documents were supplied.",
            "Select a complete bundle with at least one concept before recommending release.",
            None,
            None,
        );
    }
    let targets: HashSet<String> = wiki_pages
        .iter()
        .flat_map(|(path, title, _)| {
            let stem = path
                .rsplit('/')
                .next()
                .unwrap_or(path)
                .trim_end_matches(".md");
            [title.to_lowercase(), stem.to_lowercase()]
        })
        .collect();
    for (path, _, refs) in &wiki_pages {
        let mut seen = HashSet::new();
        for title in refs {
            let lower = title.to_lowercase();
            if !seen.insert(lower.clone()) {
                continue;
            }
            let slug = title
                .to_lowercase()
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
                .collect::<String>();
            let slug = slug
                .split('-')
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("-");
            if !targets.contains(&lower) && !targets.contains(&slug) {
                add(
                    path,
                    "link.unresolved",
                    "advisory",
                    &format!("Wiki link [[{title}]] does not resolve to a concept in this bundle."),
                    "Resolve the reference within supplied scope or record why it cannot be checked.",
                    None,
                    None,
                );
            }
        }
    }
    let alias_paths = pages
        .iter()
        .filter_map(|p| p["path"].as_str())
        .collect::<HashSet<_>>();
    links.retain(|e| e["to"].as_str().is_some_and(|t| alias_paths.contains(t)));
    diag.sort_by(|a, b| {
        a["path"]
            .as_str()
            .cmp(&b["path"].as_str())
            .then(a["line"].as_u64().cmp(&b["line"].as_u64()))
            .then(a["ruleId"].as_str().cmp(&b["ruleId"].as_str()))
            .then(a["message"].as_str().cmp(&b["message"].as_str()))
    });
    let mut counts = json!({"error":0,"warning":0,"info":0,"conformance":0,"advisory":0,"policy":0,"compatibility":0});
    let mut by = HashMap::new();
    for d in &diag {
        for field in ["severity", "category"] {
            let k = d[field].as_str().unwrap();
            counts[k] = json!(counts[k].as_u64().unwrap() + 1);
        }
        *by.entry(d["ruleId"].as_str().unwrap().to_string())
            .or_insert(0usize) += 1;
    }
    let capture = input.capture_receipt();
    let complete = capture["status"] != "incomplete";
    let conformant = complete && known && counts["conformance"] == 0;
    let status = if !complete {
        "incomplete_capture"
    } else if !known {
        "unsupported_version"
    } else if conformant {
        "pass"
    } else {
        "fail"
    };
    let version_source = if version.is_some() {
        "declared"
    } else if indexless {
        "indexless_default"
    } else {
        "legacy_default"
    };
    let summary = format!(
        "{} supplied files: {}; {} advisory/profile warning(s). This is not factual verification or release approval.",
        files.len(),
        if !complete {
            "incomplete capture; no conformance verdict".into()
        } else if !known {
            "declared specification is unsupported; no conformance verdict".into()
        } else if conformant {
            "minimum structural checks pass".into()
        } else {
            format!("{} conformance issue(s)", counts["conformance"])
        },
        counts["warning"]
    );
    let none = "Supplied snapshot · SHA-256 ".to_owned() + &input.digest();
    let origin = none
        + &input
            .declared_revision
            .as_ref()
            .map(|r| format!(" · Caller-declared revision: {r}"))
            .unwrap_or_default()
        + if conformant {
            " · Structural review passed"
        } else {
            " · Best-effort graph; review did not establish conformance"
        };
    let snapshot = input.snapshot();
    let total = diag.len();
    let offset = if unpaged {
        0
    } else {
        input.offset.unwrap_or(0)
    };
    let limit = if unpaged {
        diag.len()
    } else {
        input.limit.unwrap_or(100)
    };
    let graph = json!({"schemaVersion":"okfarium-graph/1","name":pages.iter().find(|p|p["path"]=="index.md").and_then(|p|p["title"].as_str()).unwrap_or("OKF snapshot"),"snapshot":snapshot,"provenance":origin,"version":version,"asOf":input.as_of,"conformant":conformant,"reviewStatus":status,"capture":capture,"pages":pages,"links":links,"omittedOccurrences":omitted});
    let mut limitations = vec![
        "Review uses captured file strings. A local capture receipt covers Markdown only, not asset bytes. The completeness of caller-supplied snapshots, Git revision, external sources, executable examples and human approval are not verified.",
    ];
    if !modern {
        limitations.push("Pinned local OKF 0.2 snapshot differs from current upstream 0.2 timestamp semantics; spec digest/profile identify the reviewed rules.");
    }
    limitations.extend([
       "Links to absent files may intentionally refer to another scope; URL availability, anchors and factual support are not checked.",
       "Diagnostic messages are capped at 600 characters; global rule totals include all findings even when the page is limited.",
       "Structural conformance is independent of factual accuracy, source trust, freshness, concept lifecycle and authorization to publish.",
    ]);
    let report = json!({"scope":"supplied-snapshot","schemaVersion":"okf-review/1","spec":spec,"snapshot":snapshot,"asOf":input.as_of,"conformant":conformant,"reviewStatus":status,"capture":capture,"versionSource":version_source,"declaredVersion":version,"counts":counts,"countsByRule":by,"summary":summary,"diagnostics":diag.into_iter().skip(offset).take(limit).collect::<Vec<_>>(),"pagination":{"offset":offset,"limit":limit,"total":total,"nextOffset":(offset.saturating_add(limit)<total).then_some(offset.saturating_add(limit))},"limitations":limitations});
    (report, graph)
}

type Add<'a> = dyn FnMut(&str, &str, &str, &str, &str, Option<&str>, Option<usize>) + 'a;
struct ConceptReview<'a, 'b> {
    modern: bool,
    v03: bool,
    as_of: &'a str,
    fm: &'a Value,
    body: &'a str,
    path: &'b str,
    line_of: &'a dyn Fn(&str) -> usize,
    aliases: &'a mut HashMap<String, &'b str>,
}
fn concept_findings(c: ConceptReview<'_, '_>, add: &mut Add<'_>) {
    let ConceptReview {
        modern,
        v03,
        as_of,
        fm,
        body,
        path,
        line_of,
        aliases,
    } = c;
    let mut warn = |field: &str, rule: &str, message: &str, fix: &str, cat: &str| {
        add(
            path,
            rule,
            cat,
            message,
            fix,
            Some(field),
            Some(line_of(field)),
        )
    };
    if nonempty(&fm["type"]).is_none() {
        if modern {
            warn(
                "type",
                "okf.type.required",
                "Markdown file without a non-empty type is not a concept.",
                "Supply a type if this file is intended to be a concept.",
                "advisory",
            );
            return;
        }
        warn(
            "type",
            "okf.type.required",
            "Concept type must be a non-empty string.",
            "Supply a descriptive type; custom type names are allowed.",
            "conformance",
        );
    }
    for field in ["title", "description"] {
        if nonempty(&fm[field]).is_none() {
            warn(
                field,
                &format!("okf.{field}.recommended"),
                &format!("Recommended {field} is absent or empty."),
                &format!("Add a concise {field} when useful."),
                "policy",
            );
        }
    }
    let has = |k: &str| fm.get(k).is_some();
    if has("status")
        && !matches!(
            fm["status"].as_str(),
            Some("draft" | "stable" | "deprecated")
        )
    {
        warn(
            "status",
            "okf.status.invalid",
            "OKF lifecycle uses draft, stable or deprecated; active is not a standard state.",
            "Choose an evidenced lifecycle value; do not infer publication approval.",
            "advisory",
        );
    }
    if has("stale_after") && (!modern || (!fm["stale_after"].is_null() && fm["stale_after"] != ""))
    {
        let t = fm["stale_after"]
            .as_str()
            .filter(|s| modern || s.len() == 10)
            .and_then(instant);
        if t.is_none() {
            warn(
                "stale_after",
                "okf.stale_after.shape",
                if modern {
                    "Malformed stale_after; freshness is not established."
                } else {
                    "Pinned specification uses a valid YYYY-MM-DD stale_after date."
                },
                if modern {
                    "Use an ISO date or explicit-offset timestamp."
                } else {
                    "Review the declared spec snapshot; newer upstream 0.2 uses timestamp instants."
                },
                "advisory",
            );
        } else if instant(as_of) >= t {
            warn(
                "stale_after",
                "okf.freshness.stale",
                &format!("Concept is stale as of {as_of}."),
                "Recheck time-sensitive claims against current evidence; do not merely advance the date.",
                "advisory",
            );
        }
    }
    let actor = |v: &Value| valid_actor(v, modern);
    let timestamp = |v: &Value| {
        v.as_str()
            .and_then(|s| if s.len() > 10 { instant(s) } else { None })
    };
    if has("generated")
        && (!fm["generated"].is_object()
            || !actor(&fm["generated"]["by"])
            || fm["generated"].get("at").is_some() && timestamp(&fm["generated"]["at"]).is_none())
    {
        warn(
            "generated",
            "okf.generated.shape",
            "Generated metadata requires a truthful actor and valid timestamp when supplied.",
            "Use {by: actor, at: ISO datetime}; obtain provenance rather than guessing.",
            "advisory",
        );
    }
    if has("verified") {
        let list = fm["verified"]
            .as_array()
            .map(|v| v.iter().collect::<Vec<_>>())
            .unwrap_or_else(|| vec![&fm["verified"]]);
        if list.is_empty()
            || list
                .iter()
                .any(|e| !e.is_object() || !actor(&e["by"]) || timestamp(&e["at"]).is_none())
        {
            warn(
                "verified",
                "okf.verified.shape",
                "Verification events require actor and timestamp.",
                "Record only checks actually performed; a bare mapping is supported.",
                "advisory",
            );
        }
        if v03
            && timestamp(&fm["generated"]["at"]).is_some_and(|t| {
                list.iter()
                    .any(|v| timestamp(&v["at"]).is_some_and(|a| a < t))
            })
        {
            warn(
                "verified",
                "okf.verified.outdated",
                "At least one recorded verification predates the content revision.",
                "Keep that review as history and recheck the current content before treating it as verified.",
                "advisory",
            );
        }
    }
    if has("sources") {
        if let Some(sources) = fm["sources"].as_array() {
            let mut ids = HashSet::new();
            for (i, s) in sources.iter().enumerate() {
                if nonempty(&s["resource"]).is_none() {
                    warn(
                        &format!("sources[{i}].resource"),
                        "okf.source.resource",
                        "Source entry needs a non-empty resource.",
                        "Provide an actual source URL, path or explicit scope descriptor.",
                        "advisory",
                    );
                }
                if let Some(id) = s.get("id") {
                    if nonempty(id).is_none_or(|id| !ids.insert(id)) {
                        warn(
                            &format!("sources[{i}].id"),
                            "okf.source.id",
                            "Source IDs must be unambiguous when supplied.",
                            "Use distinct stable IDs and update matching footnotes.",
                            "advisory",
                        );
                    }
                }
            }
        } else {
            warn(
                "sources",
                "okf.sources.shape",
                "Sources must be a list.",
                "Use source entries containing resource and optional id/title.",
                "advisory",
            );
        }
    }
    if has("aliases") && !fm["aliases"].is_array() {
        warn(
            "aliases",
            "project.alias.shape",
            "Optional aliases extension must be a list.",
            "Use a list of distinct string aliases.",
            "policy",
        );
    }
    for id in fm
        .get("id")
        .into_iter()
        .chain(fm["aliases"].as_array().into_iter().flatten())
    {
        if let Some(id) = nonempty(id) {
            if let Some(previous) = aliases.get(id).filter(|&&p| p != path) {
                warn(
                    "id",
                    "project.id.collision",
                    &format!("ID/alias {id} collides with {previous}."),
                    "Choose an unambiguous alias without replacing the portable path identity.",
                    "policy",
                );
            } else {
                aliases.insert(id.into(), path);
            }
        } else {
            warn(
                "id",
                "project.id.shape",
                "Optional ID/alias is not a non-empty string.",
                "Remove or correct the extension; portable identity remains the file path.",
                "policy",
            );
        }
    }
    if fm["type"]
        .as_str()
        .is_some_and(|t| t.trim() == "Attested Computation")
    {
        let fix = "Review the computation contract with its owner; this check never executes code.";
        let has_heading = body.lines().any(|line| {
            line.strip_prefix("# ")
                .or_else(|| line.strip_prefix("## "))
                .is_some_and(|t| t.trim().eq_ignore_ascii_case("Computation"))
        });
        let reference = fm["computation"].as_str().filter(|s| !s.is_empty());
        let runtime = fm["runtime"].as_str().filter(|s| !s.is_empty());
        if runtime.is_none() {
            warn(
                "runtime",
                "attested.runtime.missing",
                "Required runtime is missing.",
                fix,
                "advisory",
            );
        }
        if reference.is_none() && !has_heading {
            warn(
                "runtime",
                "attested.computation.missing",
                "No computation found. Provide a computation section or file path.",
                fix,
                "advisory",
            );
        }
        if reference.is_some() && has_heading {
            warn(
                "runtime",
                "attested.computation.duplicate",
                "Both inline and file computations are present.",
                fix,
                "advisory",
            );
        }
        let mut names = HashSet::new();
        for parameter in fm["parameters"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|p| p.is_object())
        {
            match parameter["name"].as_str().filter(|s| !s.is_empty()) {
                None => warn(
                    "runtime",
                    "attested.parameter.unnamed",
                    "A parameter is missing its name.",
                    fix,
                    "advisory",
                ),
                Some(name) if !names.insert(name) => warn(
                    "runtime",
                    "attested.parameter.duplicate",
                    &format!("Duplicate parameter name {name}."),
                    fix,
                    "advisory",
                ),
                _ => {}
            }
        }
        for (label, value) in [
            ("computation", reference),
            (
                "executor.resource",
                fm["executor"]["resource"]
                    .as_str()
                    .filter(|s| !s.is_empty()),
            ),
            (
                "attester.resource",
                fm["attester"]["resource"]
                    .as_str()
                    .filter(|s| !s.is_empty()),
            ),
        ] {
            if value.is_some_and(|s| s.trim().is_empty() || s.trim().contains(char::is_whitespace))
            {
                warn(
                    "runtime",
                    "attested.path.invalid",
                    &format!("{label} is not a valid path or URI."),
                    fix,
                    "advisory",
                );
            }
        }
    }
    if body.trim().is_empty() {
        warn(
            "body",
            "review.content.empty",
            "Concept body is empty.",
            "Add the explanation required by the intended audience; this is readiness guidance.",
            "policy",
        );
    }
}
pub fn graph_html(graph: &Value) -> Result<String> {
    let pages = graph["pages"].as_array().ok_or("Invalid graph pages")?;
    let links = graph["links"].as_array().ok_or("Invalid graph links")?;
    let concept = pages
        .iter()
        .filter(|p| p["kind"] == "concept")
        .collect::<Vec<_>>();
    let folders = concept
        .iter()
        .filter_map(|p| {
            p["path"]
                .as_str()
                .map(|p| p.split_once('/').map_or("", |(d, _)| d))
        })
        .collect::<HashSet<_>>();
    if graph["omittedOccurrences"].as_u64().unwrap_or(0) > 0
        || concept.len() > 1000
        || folders.len() > 80
        || links.len() > 10_000
    {
        return Err(
            "Full Graph HTML exceeds its interactive limit. Use graph JSON or a smaller snapshot."
                .into(),
        );
    }
    let template = TEMPLATE.replace("\r\n", "\n").replace('\r', "\n");
    let program = template
        .split_once("<script>")
        .and_then(|(_, s)| s.split_once("</script>"))
        .map(|(j, _)| j)
        .ok_or("Full Graph script is missing.")?;
    let sig = STANDARD.encode(Sha256::digest(program.as_bytes()));
    let payload = serde_json::to_string(graph)
        .map_err(|_| "Could not serialize graph")?
        .replace('<', "\\u003c");
    Ok(template
        .replacen("__HASH__", &sig, 1)
        .replacen("__PAYLOAD__", &payload, 1))
}
fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
fn html(title: &str, body: &str) -> String {
    format!(
        "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'\"><title>{title}</title><style>body{{margin:2rem auto;max-width:72rem;padding:0 1rem;color:#1b2636;background:#f6f8fb;font:16px/1.55 system-ui}}li{{margin:.4rem 0}}small{{color:#465365}}section{{padding:1rem;background:white;border:1px solid #cbd6e2;border-radius:.5rem}}summary{{cursor:pointer}}</style><h1>{title}</h1>{body}</html>"
    )
}
pub fn review_html(report: &Value) -> String {
    let mut body = format!(
        "<p>{}</p><p><small>Snapshot {}</small></p><section><h2>Findings</h2><ul>",
        escape(report["summary"].as_str().unwrap_or("")),
        escape(report["snapshot"]["digest"].as_str().unwrap_or(""))
    );
    for d in report["diagnostics"].as_array().into_iter().flatten() {
        body += &format!(
            "<li><strong>{}</strong> {}:{} {}<br><small>{}</small></li>",
            escape(d["ruleId"].as_str().unwrap_or("")),
            escape(d["path"].as_str().unwrap_or("")),
            d["line"].as_u64().unwrap_or(0),
            escape(d["message"].as_str().unwrap_or("")),
            escape(d["remediation"].as_str().unwrap_or(""))
        );
    }
    body += "</ul></section>";
    let page = &report["pagination"];
    if page["offset"] != 0 || !page["nextOffset"].is_null() {
        body += &format!(
            "<p>Finding offset {} of {}. Next offset: {}.</p>",
            page["offset"],
            page["total"],
            page["nextOffset"]
                .as_u64()
                .map_or("end".to_owned(), |n| n.to_string())
        );
    }
    if report["capture"]["status"] == "incomplete" {
        body += &format!(
            "<section><h2>Capture omissions ({})</h2><ul>",
            report["capture"]["omittedCount"].as_u64().unwrap_or(0)
        );
        for item in report["capture"]["omissions"]
            .as_array()
            .into_iter()
            .flatten()
        {
            body += &format!(
                "<li>{}: {}</li>",
                escape(item["path"].as_str().unwrap_or("")),
                escape(item["reason"].as_str().unwrap_or(""))
            );
        }
        body += "</ul>";
        if report["capture"]["omissionsTruncated"] == true {
            body += "<p>Omission list is bounded; the total includes all omissions.</p>";
        }
        body += "</section>";
    }
    html("OKFarium Bundle Review", &body)
}
pub fn explorer_html(graph: &Value) -> String {
    let mut body = format!(
        "<p>{}</p><section>",
        escape(graph["provenance"].as_str().unwrap_or(""))
    );
    let pages = graph["pages"].as_array().map(Vec::as_slice).unwrap_or(&[]);
    let links = graph["links"].as_array().map(Vec::as_slice).unwrap_or(&[]);
    let mut outgoing: HashMap<&str, Vec<&Value>> = HashMap::new();
    for link in links {
        if let Some(from) = link["from"].as_str() {
            outgoing.entry(from).or_default().push(link);
        }
    }
    for page in pages {
        let path = page["path"].as_str().unwrap_or("");
        body += &format!(
            "<details><summary>{} <small>{}</small></summary><ul>",
            escape(page["title"].as_str().unwrap_or(path)),
            escape(path)
        );
        if let Some(rows) = outgoing.get(path) {
            for link in rows {
                body += &format!(
                    "<li>{} · {}:{}<br><small>{}</small></li>",
                    escape(link["kind"].as_str().unwrap_or("")),
                    escape(link["to"].as_str().unwrap_or("")),
                    link["line"],
                    escape(link["excerpt"].as_str().unwrap_or(""))
                );
            }
        }
        body += "</ul></details>";
    }
    body += "</section>";
    html("OKFarium Bundle Explorer", &body)
}
