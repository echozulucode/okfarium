// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod catalog;
mod projector;
use catalog::{Catalog, Entry, RepoInfo};
use std::{path::PathBuf, sync::Mutex};
use tauri::State;
use tauri_plugin_dialog::DialogExt;

fn picked_path(file: tauri_plugin_dialog::FilePath) -> Result<PathBuf, String> {
    file.into_path().map_err(|e| e.to_string())
}

#[tauri::command]
async fn add_repo(
    app: tauri::AppHandle,
    state: State<'_, Mutex<Catalog>>,
) -> Result<Option<RepoInfo>, String> {
    let Some(file) = app
        .dialog()
        .file()
        .set_title("Choose the folder containing the OKF index.md")
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let root = picked_path(file)?;
    let repo = tauri::async_runtime::spawn_blocking(move || catalog::scan(&root))
        .await
        .map_err(|e| e.to_string())??;
    Ok(Some(state.lock().map_err(|e| e.to_string())?.insert(repo)?))
}

#[tauri::command]
async fn build_bundle_graph(
    state: State<'_, Mutex<Catalog>>,
    repo_id: usize,
) -> Result<serde_json::Value, String> {
    let snapshot = state
        .lock()
        .map_err(|e| e.to_string())?
        .graph_snapshot(repo_id)?;
    tauri::async_runtime::spawn_blocking(move || projector::project(snapshot))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn load_graph(app: tauri::AppHandle) -> Result<Option<serde_json::Value>, String> {
    let Some(file) = app
        .dialog()
        .file()
        .set_title("Choose an OKFarium graph JSON export")
        .add_filter("OKFarium graph JSON", &["json"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = picked_path(file)?;
    tauri::async_runtime::spawn_blocking(move || catalog::read_graph(&path).map(Some))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn list_bundles(state: State<'_, Mutex<Catalog>>) -> Result<Vec<RepoInfo>, String> {
    Ok(state.lock().map_err(|e| e.to_string())?.list())
}

#[tauri::command]
fn search(
    state: State<'_, Mutex<Catalog>>,
    query: String,
    repo_id: Option<usize>,
) -> Result<Vec<Entry>, String> {
    Ok(state
        .lock()
        .map_err(|e| e.to_string())?
        .search(&query, repo_id))
}

#[tauri::command]
fn read_page(
    state: State<'_, Mutex<Catalog>>,
    repo_id: usize,
    path: String,
) -> Result<String, String> {
    state
        .lock()
        .map_err(|e| e.to_string())?
        .read(repo_id, &path)
        .ok_or_else(|| "Page not present in this indexed snapshot".into())
}

#[tauri::command]
fn bundle_pages(
    state: State<'_, Mutex<Catalog>>,
    repo_id: usize,
) -> Result<serde_json::Value, String> {
    state
        .lock()
        .map_err(|e| e.to_string())?
        .page_identities(repo_id)
}

#[tauri::command]
fn open_reference(url: String) -> Result<(), String> {
    let url = reference_url(&url)?;
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let verb: Vec<u16> = "open".encode_utf16().chain([0]).collect();
        let target: Vec<u16> = url.as_str().encode_utf16().chain([0]).collect();
        // Open the validated web URL directly through the default URL handler; no shell command.
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                target.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        if result as isize <= 32 {
            return Err("Could not open the default browser.".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = url;
        Err("Opening external references is only available in the Windows pilot.".into())
    }
}

fn reference_url(raw: &str) -> Result<tauri::Url, String> {
    if raw.len() > 4096 || raw.chars().any(|ch| ch.is_control()) {
        return Err("Invalid reference URL.".into());
    }
    let url = tauri::Url::parse(raw).map_err(|_| "Invalid reference URL.")?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(
            "Only HTTP and HTTPS references without credentials can open outside the app.".into(),
        );
    }
    Ok(url)
}

#[cfg(test)]
mod reference_tests {
    use super::reference_url;
    #[test]
    fn only_plain_web_links_can_leave_the_reader() {
        assert!(reference_url("https://example.org/example?q=1#section").is_ok());
        for bad in [
            "file:///C:/secret",
            "javascript:alert(1)",
            "ms-settings:privacy",
            "https://user:pass@example.org",
            "https://example.org/\nother",
        ] {
            assert!(reference_url(bad).is_err(), "{bad}");
        }
    }
}

fn main() {
    let mut catalog = Catalog::default();
    let mut args = std::env::args_os().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--open-bundle" {
            if let Some(path) = args.next() {
                if let Err(error) =
                    catalog::scan(&PathBuf::from(path)).and_then(|repo| catalog.insert(repo))
                {
                    eprintln!("Could not open requested bundle: {error}");
                }
            }
        }
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Mutex::new(catalog))
        .invoke_handler(tauri::generate_handler![
            add_repo,
            search,
            read_page,
            load_graph,
            build_bundle_graph,
            list_bundles,
            bundle_pages,
            open_reference
        ])
        .run(tauri::generate_context!())
        .expect("could not run OKFarium");
}
