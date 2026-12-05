//! Build-only probe. Never uses or creates the application's normal cache.
use rusqlite::Connection;
use std::{
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--read-generation")) {
        let db = std::env::args_os()
            .nth(2)
            .map(PathBuf::from)
            .ok_or("Missing database")?;
        let reader = Connection::open_with_flags(db, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let generation: i64 =
            reader.query_row("SELECT generation FROM active", [], |r| r.get(0))?;
        println!("{generation}");
        return Ok(());
    }
    let scratch = std::env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .ok_or("Usage: okfarium-sqlite-probe <new scratch directory>")?;
    std::fs::create_dir(&scratch)?; // Fail rather than reuse any existing location.
    #[cfg(windows)]
    println!(
        "Resolved default (not opened): {}",
        okfarium_core::cache_path::windows_index_cache_path()?.display()
    );

    let db = scratch.join("test.sqlite3");
    let mut writer = Connection::open(&db)?;
    assert_eq!(
        writer.query_row("PRAGMA journal_mode=WAL", [], |r| r.get::<_, String>(0))?,
        "wal"
    );
    writer.execute_batch(
        "CREATE TABLE active (generation INTEGER NOT NULL);
         CREATE VIRTUAL TABLE article USING fts5(body);
         INSERT INTO active VALUES (1);
         INSERT INTO article VALUES ('baseline observation');",
    )?;
    let reader = Connection::open(&db)?;
    let reader_generation =
        || reader.query_row("SELECT generation FROM active", [], |r| r.get::<_, i64>(0));
    assert_eq!(reader_generation()?, 1);
    let tx = writer.transaction()?;
    tx.execute("UPDATE active SET generation = 2", [])?;
    tx.execute("UPDATE article SET body = 'revised observation'", [])?;
    assert_eq!(
        reader_generation()?,
        1,
        "reader can keep using published generation"
    );
    let contender = Connection::open(&db)?;
    contender.busy_timeout(Duration::ZERO)?;
    let err = contender
        .execute("UPDATE active SET generation = 99", [])
        .unwrap_err();
    assert_eq!(
        err.sqlite_error_code(),
        Some(rusqlite::ErrorCode::DatabaseBusy)
    );
    assert_eq!(separate_reader(&db)?, 1);
    tx.commit()?;
    assert_eq!(separate_reader(&db)?, 2);
    let tx = writer.transaction()?;
    tx.execute("UPDATE active SET generation = 3", [])?;
    tx.rollback()?;
    assert_eq!(separate_reader(&db)?, 2);
    assert_eq!(reader_generation()?, 2);
    let word: String = reader.query_row(
        "SELECT body FROM article WHERE article MATCH 'revised'",
        [],
        |r| r.get(0),
    )?;
    assert_eq!(word, "revised observation");
    let version: String = reader.query_row("SELECT sqlite_version()", [], |r| r.get(0))?;
    println!(
        "SQLite {version}: FTS5, WAL, cross-process visibility, rollback and one-writer contention passed"
    );
    Ok(())
}

fn separate_reader(db: &Path) -> Result<i64, Box<dyn std::error::Error>> {
    let output = Command::new(std::env::current_exe()?)
        .arg("--read-generation")
        .arg(db)
        .output()?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).into_owned().into());
    }
    Ok(std::str::from_utf8(&output.stdout)?.trim().parse()?)
}
