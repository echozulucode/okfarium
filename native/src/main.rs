use okfarium_core::{Input, Result, explorer_html, graph_html, inspect, load, review_html, today};
use serde_json::Value;
use std::{
    io::{self, Write},
    path::{Path, PathBuf},
};
#[cfg(all(any(windows, target_os = "linux"), feature = "sqlite-index"))]
mod graph_cli;
mod mcp;
use okfarium_core::VERSION;
const HELP: &str = "Usage:\n  okfarium search <bundle-folder> <query> [--limit N] [--generation ID]\n  okfarium get <bundle-folder> <exact-path> [--raw] [--generation ID]\n  okfarium validate <folder-or-snapshot.json> [--as-of YYYY-MM-DD] [--format json|report|maintenance|explore|graph-json|graph-html] [--offset N] [--limit N] [--indexed [--generation ID]]\n  okfarium links <bundle-folder> <exact-path> [--direction incoming|outgoing|both] [--offset N] [--limit N] [--indexed [--generation ID]]\n  okfarium facts|health <folder-or-snapshot.json> [--as-of DATE] [--offset N] [--limit N] [--indexed [--generation ID]]\n  health options: [--small N] [--large N] [--link-reasons]\n  okfarium graph <folder-or-snapshot.json> [--format json|html] [--as-of YYYY-MM-DD] [--indexed [--generation ID]]\n  okfarium graph-index --help  (paged graph cache)\n  okfarium index-status <bundle-folder>\n  okfarium index-refresh <bundle-folder>\n  okfarium mcp --saved\n  okfarium mcp --bundle <bundle-folder> [--bundle <another-folder>]\n  Set OKFARIUM_NO_INDEX=1 to use session-only reads without a disk cache.\n";
fn json(v: &Value) -> Result<String> {
    serde_json::to_string_pretty(v)
        .map(|s| s + "\n")
        .map_err(|e| e.to_string())
}
async fn run(args: &[String]) -> Result<(u8, String)> {
    let Some(cmd) = args.first().map(String::as_str) else {
        return Ok((0, format!("OKFarium {VERSION}\n\n{HELP}")));
    };
    if matches!(cmd, "--help" | "-h") {
        return Ok((0, format!("OKFarium {VERSION}\n\n{HELP}")));
    }
    if cmd == "--version" {
        return Ok((0, format!("{VERSION}\n")));
    }
    if cmd == "graph-index" {
        #[cfg(all(any(windows, target_os = "linux"), feature = "sqlite-index"))]
        return graph_cli::run(&args[1..]);
        #[cfg(not(all(any(windows, target_os = "linux"), feature = "sqlite-index")))]
        return Err("The shared graph index is unavailable in this configuration.".into());
    }
    if !matches!(
        cmd,
        "search"
            | "get"
            | "validate"
            | "graph"
            | "links"
            | "facts"
            | "health"
            | "mcp"
            | "index-status"
            | "index-refresh"
    ) {
        return Err("Unknown command. See --help.".into());
    }
    let mut lex = args[1..].iter();
    let mut pos = vec![];
    let mut roots = vec![];
    let mut saved = false;
    let mut as_of = None;
    let mut format = None;
    let mut limit = None;
    let mut offset = None;
    let mut direction = None;
    let mut small = None;
    let mut large = None;
    let mut reasons = false;
    let mut raw = false;
    let mut indexed = false;
    let mut generation = None;
    let mut end = false;
    while let Some(arg) = lex.next() {
        if end {
            pos.push(arg.as_str());
            continue;
        }
        if arg == "--" {
            end = true;
            continue;
        }
        if let Some(option) = arg.strip_prefix("--") {
            let (key, inline) = option
                .split_once('=')
                .map_or((option, None), |(k, v)| (k, Some(v)));
            let mut take = || {
                inline
                    .or_else(|| lex.next().map(String::as_str))
                    .ok_or_else(|| format!("Missing value for --{key}."))
            };
            match (cmd, key) {
                ("mcp", "saved") if inline.is_none() && !saved => saved = true,
                ("mcp", "bundle") => roots.push(PathBuf::from(take()?)),
                ("validate" | "graph", "format") if format.is_none() => format = Some(take()?),
                ("links", "direction") if direction.is_none() => direction = Some(take()?),
                ("health", "small") if small.is_none() => {
                    small = Some(take()?.parse::<usize>().map_err(|_| "Invalid --small.")?)
                }
                ("health", "large") if large.is_none() => {
                    large = Some(take()?.parse::<usize>().map_err(|_| "Invalid --large.")?)
                }
                ("health", "link-reasons") if inline.is_none() && !reasons => reasons = true,
                ("validate" | "graph" | "facts" | "health", "as-of") if as_of.is_none() => {
                    as_of = Some(take()?.to_owned())
                }
                ("validate" | "facts" | "health" | "links", "offset") if offset.is_none() => {
                    offset = Some(take()?.parse::<usize>().map_err(|_| "Invalid --offset.")?)
                }
                ("search" | "validate" | "facts" | "health" | "links", "limit")
                    if limit.is_none() =>
                {
                    limit = Some(take()?.parse::<usize>().map_err(|_| "Invalid --limit.")?)
                }
                ("get", "raw") if inline.is_none() && !raw => raw = true,
                ("validate" | "graph" | "facts" | "health" | "links", "indexed")
                    if inline.is_none() && !indexed =>
                {
                    indexed = true
                }
                (
                    "search" | "get" | "validate" | "graph" | "facts" | "health" | "links",
                    "generation",
                ) if generation.is_none() => {
                    let g = take()?;
                    if g.len() != 64
                        || !g
                            .bytes()
                            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                    {
                        return Err("Generation must be a lowercase SHA-256 identifier.".into());
                    }
                    generation = Some(g);
                }
                _ => return Err(format!("Invalid or repeated option --{key}.")),
            }
        } else if arg.starts_with('-') {
            return Err(
                "Unexpected flag. Use -- before positional names starting with '-'.".into(),
            );
        } else {
            pos.push(arg.as_str());
        }
    }
    if cmd == "mcp" {
        let valid = if saved {
            roots.is_empty()
        } else {
            (1..=8).contains(&roots.len())
        };
        if !pos.is_empty() || !valid {
            return Err("Choose either mcp --saved or 1-8 explicit --bundle folders.".into());
        }
        mcp::serve(roots, saved).await?;
        return Ok((0, String::new()));
    }
    if pos.len()
        != if matches!(cmd, "get" | "search" | "links") {
            2
        } else {
            1
        }
    {
        return Err("Wrong arguments. See --help.".into());
    }
    if matches!(cmd, "validate" | "facts" | "health" | "links")
        && (limit.is_some() || offset.is_some())
    {
        if limit.is_some_and(|n| !(1..=1000).contains(&n)) {
            return Err("Use --limit 1–1000.".into());
        }
        if !matches!(format, None | Some("json" | "report" | "maintenance")) {
            return Err("Pagination requires a review format.".into());
        }
    }
    let mut opts = okfarium_core::insights::Health::default();
    if let Some(n) = small {
        opts.small = n
    }
    if let Some(n) = large {
        opts.large = n
    }
    opts.reasons = reasons;
    opts.validate()?;
    let analyze = |input: &Input, g: Option<&str>| -> Result<(u8, String)> {
        if cmd == "links" {
            let trace = okfarium_core::insights::trace(
                input,
                g,
                pos[1],
                direction.unwrap_or("both"),
                offset.unwrap_or(0),
                limit.unwrap_or(100),
            )?;
            return Ok((0, json(&trace)?));
        }
        let report = okfarium_core::insights::report(
            input,
            g,
            (cmd == "health").then_some(opts),
            as_of.as_deref(),
            offset.unwrap_or(0),
            limit,
        )?;
        Ok((0, json(&report)?))
    };
    let path = Path::new(pos[0]);
    let resolved;
    let path = if path.is_dir() {
        resolved = okfarium_core::discovery::cli_root(path)?;
        resolved.as_path()
    } else {
        path
    };
    let maintenance = matches!(cmd, "index-status" | "index-refresh");
    let explicit_index = maintenance || indexed || generation.is_some();
    if generation.is_some()
        && matches!(cmd, "validate" | "graph" | "facts" | "health" | "links")
        && !indexed
    {
        return Err(
            "Use --indexed when selecting an indexed graph or validation generation.".into(),
        );
    }
    if indexed && as_of.is_some() && !matches!(cmd, "facts" | "health") {
        return Err(
            "Use direct validation or graph with --as-of, or remove --as-of when using --indexed."
                .into(),
        );
    }
    #[cfg(all(any(windows, target_os = "linux"), feature = "sqlite-index"))]
    if (explicit_index || matches!(cmd, "search" | "get"))
        && let Some(cache) = okfarium_core::cache_runtime::Cache::from_env()?
    {
        let store = cache.open(path, cmd != "index-status" && generation.is_none())?;
        if cmd == "index-status" {
            let current = match store {
                Some(s) => s.current()?,
                None => None,
            };
            return Ok((
                0,
                json(
                    &serde_json::json!({"indexStatus":if current.is_some(){"cached"}else{"not-indexed"},"snapshot":current,"freshness":"not-verified"}),
                )?,
            ));
        }
        let store = store.ok_or("Index snapshot unavailable.")?;
        if cmd == "index-refresh" {
            let v = store.refresh(&today())?;
            return Ok((
                0,
                json(
                    &serde_json::json!({"capture":store.receipt(Some(&v.snapshot.generation))?.summary(),"snapshot":v.snapshot,"rebuilt":v.built,"freshness":"source-checked"}),
                )?,
            ));
        }
        let id = match generation {
            Some(g) => g.to_owned(),
            None => store.ensure(&today())?.snapshot.generation,
        };
        let g = Some(id.as_str());
        return match cmd {
            "facts" | "health" | "links" => analyze(&store.analysis_input(&id)?, g),
            "search" => {
                let mut v = store.search(g, pos[1], limit.unwrap_or(30))?;
                v["freshness"] = serde_json::json!("not-verified");
                Ok((0, json(&v)?))
            }
            "get" => {
                let mut v = store.read(g, pos[1])?;
                if raw {
                    warn_raw(&v);
                    return Ok((0, v["content"].as_str().unwrap_or("").into()));
                }
                v["freshness"] = serde_json::json!("not-verified");
                Ok((0, json(&v)?))
            }
            "graph" | "validate" => {
                let kind = format.unwrap_or("json");
                let graph_view =
                    cmd == "graph" || matches!(kind, "explore" | "graph-json" | "graph-html");
                let mut value = if kind == "maintenance" && cmd == "validate" {
                    store.maintenance_issues(&id, offset.unwrap_or(0), limit)?
                } else if graph_view {
                    store.graph(g)?
                } else {
                    store.review_page(g, offset.unwrap_or(0), limit.unwrap_or(100))?
                };
                value["freshness"] = serde_json::json!("not-verified");
                let status = u8::from(value["conformant"] != true);
                let out = match (cmd, kind) {
                    ("graph", "json") | ("validate", "json" | "graph-json" | "maintenance") => {
                        json(&value)?
                    }
                    ("graph", "html") | ("validate", "graph-html") => graph_html(&value)?,
                    ("validate", "report") => review_html(&value),
                    ("validate", "explore") => explorer_html(&value),
                    _ => return Err("Unknown format. See --help.".into()),
                };
                Ok((status, out))
            }
            _ => Err("Unsupported index operation.".into()),
        };
    }
    if explicit_index {
        return Err("The shared index is unavailable in this configuration.".into());
    }
    if cmd == "search" || cmd == "get" {
        let input = Input::capture(path, today())?;
        if cmd == "search" {
            return Ok((0, json(&input.search(pos[1], limit.unwrap_or(30))?)?));
        }
        let page = input.read(pos[1])?;
        return Ok((
            0,
            if raw {
                warn_raw(&page);
                page["content"].as_str().unwrap_or("").into()
            } else {
                json(&page)?
            },
        ));
    }
    let mut input = load(path, as_of.clone())?;
    if matches!(cmd, "facts" | "health" | "links") {
        return analyze(&input, None);
    }
    if cmd == "validate" && format == Some("maintenance") {
        let report = okfarium_core::maintenance_issues(&input, offset.unwrap_or(0), limit);
        return Ok((u8::from(report["conformant"] != true), json(&report)?));
    }
    input.offset = offset.or(input.offset);
    input.limit = limit.or(input.limit);
    let (report, graph) = inspect(&input);
    let status = u8::from(report["conformant"] != true);
    let output = match (cmd, format.unwrap_or("json")) {
        ("graph", "json") | ("validate", "graph-json") => json(&graph)?,
        ("graph", "html") | ("validate", "graph-html") => graph_html(&graph)?,
        ("validate", "json") => json(&report)?,
        ("validate", "report") => review_html(&report),
        ("validate", "explore") => explorer_html(&graph),
        _ => return Err("Unknown format. See --help.".into()),
    };
    Ok((status, output))
}
fn warn_raw(page: &serde_json::Value) {
    if page["capture"]["status"] == "incomplete" {
        eprintln!("Incomplete capture: {}", page["capture"])
    }
}
#[tokio::main]
async fn main() -> std::process::ExitCode {
    let args = std::env::args_os()
        .skip(1)
        .map(|a| {
            a.into_string()
                .map_err(|_| "Invalid Unicode argument".to_owned())
        })
        .collect::<Result<Vec<_>>>();
    let result = match args {
        Ok(a) => run(&a).await,
        Err(e) => Err(e),
    };
    let status = match result {
        Ok((code, text)) => match io::stdout().write_all(text.as_bytes()) {
            Ok(()) => code,
            Err(e) if e.kind() == io::ErrorKind::BrokenPipe => code,
            Err(e) => {
                eprintln!("OKFarium: {e}");
                2
            }
        },
        Err(error) => {
            eprintln!("OKFarium: {error}");
            2
        }
    };
    std::process::ExitCode::from(status)
}
