//! Discovery is separate from capture. A saved or explicitly confirmed root stays exact.
use crate::{FILE_BYTES, Result, indirect, parse_frontmatter, read_bounded};
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Debug)]
pub struct Discovery {
    pub root: PathBuf,
    pub marked: Vec<String>,
    pub possible: Vec<String>,
    pub top_index: bool,
    pub has_markdown: bool,
}

impl Discovery {
    pub fn automatic(&self) -> Result<(PathBuf, Option<String>)> {
        if !self.top_index {
            match self.marked.as_slice() {
                [only] => {
                    return Ok((
                        self.choose(only)?,
                        Some(format!("Opened bundle in {only}.")),
                    ));
                }
                [] => (),
                many => return Err(format!("Choose a bundle folder: {}", many.join(", "))),
            }
        }
        let others = self
            .marked
            .iter()
            .chain(&self.possible)
            .cloned()
            .collect::<Vec<_>>();
        let notice = if !others.is_empty() {
            Some(format!(
                "Using selected folder. Other possible bundle roots: {}",
                others.join(", ")
            ))
        } else if !self.top_index {
            Some("No bundle start found. Using selected folder.".into())
        } else {
            None
        };
        Ok((self.root.clone(), notice))
    }

    pub fn choose(&self, relative: &str) -> Result<PathBuf> {
        if !self
            .marked
            .iter()
            .chain(&self.possible)
            .any(|p| p == relative)
        {
            return Err("Unknown bundle choice.".into());
        }
        let mut path = self.root.clone();
        for part in relative.split('/') {
            path.push(part);
            check_resolved(&path)?;
        }
        Ok(path)
    }
}

pub fn check_resolved(path: &Path) -> Result<()> {
    if fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !indirect(&m))
        && path.canonicalize().as_deref().ok() == Some(path)
    {
        Ok(())
    } else {
        Err("Bundle folder changed or unavailable.".into())
    }
}

pub fn discover(path: &Path) -> Result<Discovery> {
    let root = path
        .canonicalize()
        .map_err(|_| "Bundle folder unavailable.")?;
    let mut found = Discovery {
        root: root.clone(),
        marked: vec![],
        possible: vec![],
        top_index: false,
        has_markdown: false,
    };
    let mut pending = vec![(root, 0)];
    let mut entries = 0;
    let mut remaining = 16 * 1024 * 1024;
    const LIMIT: &str = "Bundle discovery limit reached. Select a more specific folder.";
    const FAILED: &str = "Bundle discovery incomplete. Select a readable bundle folder.";
    while let Some((dir, depth)) = pending.pop() {
        check_resolved(&dir)?;
        let marker = dir.join("index.md");
        match fs::symlink_metadata(&marker) {
            Ok(meta) if !indirect(&meta) && meta.is_file() => {
                let top = depth == 0;
                found.top_index |= top;
                found.has_markdown = true;
                if meta.len() <= FILE_BYTES as u64 {
                    if meta.len() > remaining {
                        return Err(LIMIT.into());
                    }
                    remaining -= meta.len();
                    if let Ok(raw) = read_bounded(&marker, FILE_BYTES) {
                        let (_, fields, line, error) = parse_frontmatter(&raw);
                        if error.is_none() && line > 1 {
                            let strong = fields.get("okf_version").is_some();
                            if top && strong {
                                return Ok(found);
                            }
                            if !top {
                                let rel = dir
                                    .strip_prefix(&found.root)
                                    .unwrap()
                                    .to_str()
                                    .ok_or(FAILED)?
                                    .replace('\\', "/");
                                if strong {
                                    found.marked.push(rel);
                                    continue;
                                }
                                found.possible.push(rel);
                            }
                        }
                    }
                }
            }
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(FAILED.into()),
            _ => (),
        }
        for entry in fs::read_dir(&dir).map_err(|_| FAILED)? {
            entries += 1;
            if entries > 100_000 {
                return Err(LIMIT.into());
            }
            let entry = entry.map_err(|_| FAILED)?;
            let name = entry.file_name();
            let name = name.to_string_lossy();
            #[cfg(unix)]
            if name.contains('\\') {
                continue;
            }
            if name.starts_with('.')
                || matches!(
                    name.as_ref(),
                    "node_modules" | "vendor" | "target" | "__pycache__" | "venv"
                )
            {
                continue;
            }
            if !entry.file_type().map_err(|_| FAILED)?.is_dir() {
                found.has_markdown |= entry
                    .path()
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("md"));
                continue;
            }
            let meta = fs::symlink_metadata(entry.path()).map_err(|_| FAILED)?;
            if indirect(&meta) {
                continue;
            }
            #[cfg(windows)]
            if std::os::windows::fs::MetadataExt::file_attributes(&meta) & 2 != 0 {
                continue;
            }
            if depth >= 8 {
                return Err(LIMIT.into());
            }
            pending.push((entry.path(), depth + 1));
        }
    }
    found.marked.sort();
    found.possible.sort();
    Ok(found)
}

pub fn cli_root(path: &Path) -> Result<PathBuf> {
    let (root, notice) = discover(path)?.automatic()?;
    if let Some(message) = notice {
        eprintln!("{message}")
    }
    Ok(root)
}
