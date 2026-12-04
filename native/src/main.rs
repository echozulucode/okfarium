use okfarium_core::{Input, Result, explorer_html, graph_html, inspect, load, review_html, today};
use serde_json::Value;
use std::{
    io::{self, Write},
    path::{Path, PathBuf},
};
mod mcp;
const VERSION: &str = env!("CARGO_PKG_VERSION");
const HELP: &str = "Usage:\n  okfarium search <bundle-folder> <query> [--limit N]\n  okfarium get <bundle-folder> <exact-path> [--raw]\n  okfarium validate <folder-or-snapshot.json> [--as-of YYYY-MM-DD] [--format json|report|explore|graph-json|graph-html]\n  okfarium graph <folder-or-snapshot.json> [--format json|html] [--as-of YYYY-MM-DD]\n  okfarium mcp --bundle <bundle-folder> [--bundle <another-folder>]\n";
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
    if !matches!(cmd, "search" | "get" | "validate" | "graph" | "mcp") {
        return Err("Unknown command. See --help.".into());
    }
    let mut lex = args[1..].iter();
    let mut pos = vec![];
    let mut roots = vec![];
    let mut as_of = None;
    let mut format = None;
    let mut limit = None;
    let mut raw = false;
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
                ("mcp", "bundle") => roots.push(PathBuf::from(take()?)),
                ("validate" | "graph", "format") if format.is_none() => format = Some(take()?),
                ("validate" | "graph", "as-of") if as_of.is_none() => {
                    as_of = Some(take()?.to_owned())
                }
                ("search", "limit") if limit.is_none() => {
                    limit = Some(take()?.parse::<usize>().map_err(|_| "Invalid --limit.")?)
                }
                ("get", "raw") if inline.is_none() => raw = true,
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
        if !pos.is_empty() || roots.is_empty() || roots.len() > 8 {
            return Err("Supply 1–8 explicit --bundle roots.".into());
        }
        mcp::serve(roots).await?;
        return Ok((0, String::new()));
    }
    if pos.len()
        != if matches!(cmd, "get" | "search") {
            2
        } else {
            1
        }
    {
        return Err("Wrong arguments. See --help.".into());
    }
    let path = Path::new(pos[0]);
    if cmd == "search" || cmd == "get" {
        let input = Input::capture(path, today())?;
        if cmd == "search" {
            return Ok((0, json(&input.search(pos[1], limit.unwrap_or(30))?)?));
        }
        let page = input.read(pos[1])?;
        return Ok((
            0,
            if raw {
                page["content"].as_str().unwrap_or("").into()
            } else {
                json(&page)?
            },
        ));
    }
    let input = load(path, as_of)?;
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
