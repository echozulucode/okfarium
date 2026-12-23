use crate::{Result, json, today};
use okfarium_core::{
    cache_runtime::Cache,
    sqlite_index::graph::{Direction, GraphStore},
};
use serde::Serialize;
use std::path::Path;

const HELP: &str = "\
Usage:
  okfarium graph-index <bundle-folder> ensure|refresh|status
  okfarium graph-index <bundle-folder> pages|edges <generation> [--limit N] [--cursor TOKEN]
  okfarium graph-index <bundle-folder> incoming|outgoing <generation> <exact-path> [--limit N] [--cursor TOKEN]
  okfarium graph-index <bundle-folder> evidence <generation> <edge-id> [--limit N] [--cursor TOKEN]
  okfarium graph-index <bundle-folder> article <generation> <exact-path>

The graph cache is independent of the legacy Full Graph display. Reads use an
explicit generation. Use nextCursor to get another page of the same query.
";

pub fn run(args: &[String]) -> Result<(u8, String)> {
    let strings = args.iter().map(String::as_str).collect::<Vec<_>>();
    if matches!(strings.as_slice(), [] | ["--help" | "-h"]) {
        return Ok((0, HELP.into()));
    }
    let [root, operation, rest @ ..] = strings.as_slice() else {
        return Err("Choose a bundle and action. See graph-index --help.".into());
    };
    let resolved = okfarium_core::discovery::cli_root(Path::new(root))?;
    let root = resolved.as_path();
    let cache = Cache::from_env()?.ok_or("Persistent graph indexing is disabled.")?;
    let build = matches!(*operation, "ensure" | "refresh");
    if matches!(*operation, "status" | "ensure" | "refresh") {
        if !rest.is_empty() {
            return Err("Unexpected arguments. See graph-index --help.".into());
        }
        let store = cache.open(root, build)?.map(|s| s.exact_graph());
        return match (*operation, store) {
            ("status", Some(store)) => output(store.current()?),
            ("status", None) => output(Option::<u8>::None),
            ("ensure", Some(store)) => output(store.ensure(&today())?),
            ("refresh", Some(store)) => output(store.refresh(&today(), || Ok(()))?),
            _ => Err("Graph index is unavailable.".into()),
        };
    }
    if !matches!(
        *operation,
        "pages" | "edges" | "article" | "incoming" | "outgoing" | "evidence"
    ) {
        return Err("Unknown graph index action. See graph-index --help.".into());
    }
    let [generation, args @ ..] = rest else {
        return Err("Specify the graph generation.".into());
    };
    let (selector, flags) = if matches!(*operation, "pages" | "edges") {
        (None, args)
    } else {
        let [selector, flags @ ..] = args else {
            return Err("Specify the path or edge ID.".into());
        };
        (Some(*selector), flags)
    };
    let store = cache
        .open(root, false)?
        .ok_or("Graph generation expired or unavailable.")?
        .exact_graph();
    let to_error = |e: okfarium_core::sqlite_index::graph::ReadError| e.to_string();
    if *operation == "article" {
        if !flags.is_empty() {
            return Err("Article reads do not use paging.".into());
        }
        return output(
            store
                .article(generation, selector.unwrap())
                .map_err(to_error)?
                .ok_or("Page not found in this graph generation.")?,
        );
    }
    read_paged(&store, operation, generation, selector, flags)
}

fn read_paged(
    store: &GraphStore,
    operation: &str,
    generation: &str,
    selector: Option<&str>,
    flags: &[&str],
) -> Result<(u8, String)> {
    let mut limit = None;
    let mut cursor = None;
    let mut args = flags.iter();
    while let Some(flag) = args.next() {
        let v = *args.next().ok_or("Missing graph page flag value.")?;
        match *flag {
            "--limit" if limit.is_none() => limit = Some(v.parse().map_err(|_| "Invalid limit.")?),
            "--cursor" if cursor.is_none() => cursor = Some(v),
            _ => return Err("Invalid or repeated graph page flag.".into()),
        }
    }
    let limit = limit.unwrap_or(100);
    let to_error = |e: okfarium_core::sqlite_index::graph::ReadError| e.to_string();
    match operation {
        "pages" => output(store.pages(generation, cursor, limit).map_err(to_error)?),
        "edges" => output(store.edges(generation, cursor, limit).map_err(to_error)?),
        "incoming" | "outgoing" => output(
            store
                .neighbors(
                    generation,
                    selector.unwrap(),
                    if operation == "incoming" {
                        Direction::Incoming
                    } else {
                        Direction::Outgoing
                    },
                    cursor,
                    limit,
                )
                .map_err(to_error)?,
        ),
        "evidence" => output(
            store
                .evidence(
                    generation,
                    selector.unwrap().parse().map_err(|_| "Invalid edge ID.")?,
                    cursor,
                    limit,
                )
                .map_err(to_error)?,
        ),
        _ => Err("Unknown graph index action.".into()),
    }
}

fn output(value: impl Serialize) -> Result<(u8, String)> {
    let value =
        serde_json::to_value(value).map_err(|_| "Could not encode graph index response.")?;
    Ok((0, json(&value)?))
}
