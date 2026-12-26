// Adapted for OKFarium. Copyright 2026 EchoZed Labs.
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]
mod catalog;
mod large_graph;
mod projector;
mod refresh;
mod registry;
mod setup;
mod updater;
use catalog::{Catalog, Entry, RepoInfo};
use registry::Registry;
use std::{
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tauri::{
    Emitter, LogicalPosition, Manager, State, Window,
    menu::{ContextMenu, Menu, MenuItem},
};
use tauri_plugin_dialog::DialogExt;

fn picked_path(file: tauri_plugin_dialog::FilePath) -> Result<PathBuf, String> {
    file.into_path().map_err(|e| e.to_string())
}

// Only a user-initiated Add may request a choice. Startup has no dialog handle.
fn open_folder(
    path: &std::path::Path,
    picker: Option<&tauri::AppHandle>,
) -> Result<Option<catalog::Repo>, String> {
    use tauri_plugin_dialog::{MessageDialogButtons, MessageDialogResult};
    let discovery = okfarium_core::discovery::discover(path)?;
    if let Some(app) = picker
        && !discovery.top_index
        && discovery.marked.len() > 1
    {
        for candidate in &discovery.marked {
            match app
                .dialog()
                .message(format!("Open {candidate}? Choose No for the next bundle."))
                .title("Choose a bundle")
                .buttons(MessageDialogButtons::YesNoCancel)
                .blocking_show_with_result()
            {
                MessageDialogResult::Yes => {
                    let mut repo = catalog::scan(&discovery.choose(candidate)?)?;
                    repo.notice = Some(format!("Opened bundle in {candidate}."));
                    return Ok(Some(repo));
                }
                MessageDialogResult::No => (),
                _ => return Ok(None),
            }
        }
        return Ok(None);
    }
    let (root, notice) = discovery.automatic()?;
    let mut repo = catalog::scan(&root)?;
    repo.notice = notice;
    Ok(Some(repo))
}

#[tauri::command]
async fn add_repo(app: tauri::AppHandle) -> Result<Option<RepoInfo>, String> {
    let Some(file) = app
        .dialog()
        .file()
        .set_title("Choose a local bundle folder")
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let root = picked_path(file)?;
    let _ = app.emit_to("main", "bundle-indexing", ());
    tauri::async_runtime::spawn_blocking(move || {
        let Some(repo) = open_folder(&root, Some(&app))? else {
            return Ok(None);
        };
        let canonical = repo.root().to_owned();
        let profile = app.state::<BundleProfile>();
        let state = app.state::<Mutex<Catalog>>();
        let entry = {
            let mut catalog = state.lock().map_err(|e| e.to_string())?;
            remember_repo(&mut catalog, profile.registry()?, repo)?
        };
        if let Some(report) = profile.report.lock().map_err(|e| e.to_string())?.as_mut() {
            report.unavailable.retain(|path| path != &canonical);
        }
        Ok(Some(entry))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn refresh_bundle(
    state: State<'_, Mutex<Catalog>>,
    repo_id: usize,
) -> Result<RepoInfo, String> {
    let (root, prior) = {
        let catalog = state.lock().map_err(|e| e.to_string())?;
        (catalog.root(repo_id)?, catalog.clone())
    };
    let refresh_root = root.clone();
    let repo = tauri::async_runtime::spawn_blocking(move || catalog::refresh(&refresh_root))
        .await
        .map_err(|e| e.to_string())??;
    let mut catalog = state.lock().map_err(|e| e.to_string())?;
    if catalog.root(repo_id)? != root || !catalog.same_library_snapshot(&prior, Some(repo_id)) {
        return Err("The bundle selection changed during refresh.".into());
    }
    if catalog.capture_complete_for(repo_id)? && !repo.capture_complete() {
        return Err("Refresh was incomplete; previous complete view kept.".into());
    }
    catalog.insert(repo)
}

#[derive(Default)]
struct RefreshJobs {
    epoch: AtomicU64,
    gate: Mutex<()>,
}

#[derive(serde::Serialize)]
struct RefreshReply {
    repo: Option<RepoInfo>,
    state: refresh::State,
    note: Option<String>,
}

/// Check exactly an open root or a saved root that could not previously open.
/// The path option is never a new registration or an assistant access grant.
#[tauri::command]
async fn check_bundle_refresh(
    app: tauri::AppHandle,
    jobs: State<'_, Arc<RefreshJobs>>,
    repo_id: Option<usize>,
    saved_path: Option<PathBuf>,
    force: bool,
) -> Result<RefreshReply, String> {
    let jobs = Arc::clone(jobs.inner());
    let ticket = jobs.epoch.load(Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || {
        let _gate = jobs.gate.lock().map_err(|e| e.to_string())?;
        let current = || jobs.epoch.load(Ordering::SeqCst) == ticket;
        if !current() {
            return Err("Refresh canceled.".into());
        }
        let state = app.state::<Mutex<Catalog>>();
        let profile = app.state::<BundleProfile>();
        let (root, before_generation, existing_id, prior) = {
            let catalog = state.lock().map_err(|e| e.to_string())?;
            match (repo_id, saved_path) {
                (Some(id), None) => (
                    catalog.root(id)?,
                    catalog.generation_for(id)?,
                    Some(id),
                    catalog.clone(),
                ),
                (None, Some(path)) if profile.registry()?.roots()?.contains(&path) => {
                    if let Some(id) = catalog.id_for_root(&path) {
                        (path, catalog.generation_for(id)?, Some(id), catalog.clone())
                    } else {
                        (path, None, None, catalog.clone())
                    }
                }
                _ => return Err("Choose an open or saved bundle.".into()),
            }
        };
        let outcome = refresh::check(&root, before_generation.as_deref(), force, current)?;
        if !current() {
            return Err("Refresh canceled.".into());
        }
        let mut changed = None;
        if let Some(repo) = outcome.repo {
            // Bind the result to the same approved root and current catalog entry.
            if repo.root() != root {
                return Err("Bundle location changed during refresh.".into());
            }
            let mut catalog = state.lock().map_err(|e| e.to_string())?;
            if let Some(id) = existing_id {
                if catalog.root(id)? != root || !catalog.same_library_snapshot(&prior, Some(id)) {
                    return Err("Bundle changed while refreshing; retry.".into());
                }
                if catalog.capture_complete_for(id)? && !repo.capture_complete() {
                    return Err("Refresh was incomplete; previous complete view kept.".into());
                }
                if before_generation.is_none() || repo.generation() != before_generation {
                    changed = Some(catalog.insert(repo)?);
                }
            } else {
                if !profile.registry()?.roots()?.contains(&root) {
                    return Err("Bundle was removed while refreshing.".into());
                }
                changed = Some(catalog.insert(repo)?);
            }
        }
        if changed.is_some()
            && let Some(report) = profile.report.lock().map_err(|e| e.to_string())?.as_mut()
        {
            report.unavailable.retain(|path| path != &root);
            report.reasons.remove(&root);
        }
        Ok(RefreshReply {
            repo: changed,
            state: outcome.state,
            note: outcome.note,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn cancel_bundle_refresh(jobs: State<'_, Arc<RefreshJobs>>) {
    jobs.epoch.fetch_add(1, Ordering::SeqCst);
}

#[tauri::command]
async fn build_bundle_graph(
    app: tauri::AppHandle,
    repo_id: usize,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let catalog = app.state::<Mutex<Catalog>>();
        let (root, stored, snapshot) = {
            let guard = catalog
                .lock()
                .map_err(|_| "Bundle catalog is unavailable.")?;
            let root = guard.root(repo_id)?;
            if guard.prefers_tiled(repo_id)? {
                (root, None, None)
            } else {
                let stored = guard.stored_graph(repo_id)?;
                let snapshot = if stored.is_none() {
                    Some(guard.graph_snapshot(repo_id)?)
                } else {
                    None
                };
                (root, stored, snapshot)
            }
        };
        let graph = match (stored, snapshot) {
            (Some(graph), _) => Some(graph),
            (_, Some(input)) => Some(projector::project(input)?),
            _ => None,
        };
        if let Some(graph) = graph
            && !catalog::tiled_cutoff(&graph)
        {
            return catalog::validate_graph(graph);
        }
        large_graph::prepare(&root, false, &app.state::<Mutex<large_graph::Layouts>>())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_tiled_article(
    state: State<'_, Mutex<Catalog>>,
    repo_id: usize,
    generation: String,
    path: String,
) -> Result<okfarium_core::sqlite_index::graph::Article, String> {
    let root = state
        .lock()
        .map_err(|_| "Bundle catalog is unavailable.")?
        .root(repo_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        large_graph::store(&root, false)?
            .article(&generation, &path)
            .map_err(|e| e.to_string())?
            .ok_or("Page not in this graph.".into())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn tiled_reader_pages(
    state: State<'_, Mutex<Catalog>>,
    repo_id: usize,
    generation: String,
) -> Result<Vec<serde_json::Value>, String> {
    let root = state
        .lock()
        .map_err(|_| "Bundle catalog is unavailable.")?
        .root(repo_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let store = large_graph::store(&root, false)?;
        let mut pages = Vec::new();
        large_graph::for_each_page(&store, &generation, |p| pages.push(p))?;
        Ok(pages)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn load_graph(app: tauri::AppHandle) -> Result<Option<serde_json::Value>, String> {
    let Some(file) = app
        .dialog()
        .file()
        .set_title("Open a saved OKFarium graph")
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

#[derive(Default)]
struct SearchJobs {
    newest: AtomicU64,
    gate: Mutex<()>,
}
#[tauri::command]
async fn search(
    state: State<'_, Mutex<Catalog>>,
    jobs: State<'_, Arc<SearchJobs>>,
    query: String,
    repo_id: Option<usize>,
) -> Result<Vec<Entry>, String> {
    let catalog = state.lock().map_err(|e| e.to_string())?.clone();
    let jobs = Arc::clone(jobs.inner());
    let ticket = jobs.newest.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let _gate = jobs.gate.lock().map_err(|e| e.to_string())?;
        let current = || jobs.newest.load(Ordering::SeqCst) == ticket;
        if !current() {
            return Err("Search superseded.".into());
        }
        catalog.search_cancellable(&query, repo_id, current)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn search_library_page(
    state: State<'_, Mutex<Catalog>>,
    jobs: State<'_, Arc<SearchJobs>>,
    pager: State<'_, Arc<Mutex<catalog::LibraryPager>>>,
    query: String,
    repo_id: Option<usize>,
    grouped: bool,
    cursor: Option<String>,
    limit: usize,
) -> Result<catalog::LibraryPage, String> {
    let catalog = state.lock().map_err(|e| e.to_string())?.clone();
    let jobs = Arc::clone(jobs.inner());
    let pager = Arc::clone(pager.inner());
    let ticket = jobs.newest.fetch_add(1, Ordering::SeqCst) + 1;
    let snapshot = catalog.clone();
    let page = tauri::async_runtime::spawn_blocking(move || {
        let _gate = jobs.gate.lock().map_err(|e| e.to_string())?;
        let current = || jobs.newest.load(Ordering::SeqCst) == ticket;
        if !current() {
            return Err("Search superseded.".into());
        }
        pager.lock().map_err(|e| e.to_string())?.page(
            &catalog,
            &query,
            repo_id,
            grouped,
            cursor.as_deref(),
            limit,
            current,
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    if !state
        .lock()
        .map_err(|e| e.to_string())?
        .same_library_snapshot(&snapshot, repo_id)
    {
        return Err("Library changed; restart the search.".into());
    }
    Ok(page)
}

#[tauri::command]
async fn read_page(
    state: State<'_, Mutex<Catalog>>,
    repo_id: usize,
    path: String,
    expected_generation: Option<String>,
) -> Result<String, String> {
    let catalog = state.lock().map_err(|e| e.to_string())?.clone();
    check_reader_generation(&catalog, repo_id, expected_generation.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        catalog
            .read(repo_id, &path)
            .ok_or_else(|| "Page not present in this indexed snapshot".into())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn bundle_pages(
    state: State<'_, Mutex<Catalog>>,
    repo_id: usize,
    expected_generation: Option<String>,
) -> Result<serde_json::Value, String> {
    let catalog = state.lock().map_err(|e| e.to_string())?.clone();
    check_reader_generation(&catalog, repo_id, expected_generation.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || catalog.page_identities(repo_id))
        .await
        .map_err(|e| e.to_string())?
}

// A startup check can publish between the two parallel reader requests.
// Reject a stale generation rather than combining its body with new links.
fn check_reader_generation(
    catalog: &Catalog,
    repo_id: usize,
    expected: Option<&str>,
) -> Result<(), String> {
    if let Some(expected) = expected
        && catalog.generation_for(repo_id)?.as_deref() != Some(expected)
    {
        return Err("Bundle changed while opening the article; retry.".into());
    }
    Ok(())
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
    #[cfg(target_os = "linux")]
    {
        let mut child = std::process::Command::new("xdg-open")
            .arg(url.as_str())
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|_| "Could not open the default browser.".to_string())?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = url;
        Err("Opening web references is not supported on this platform.".into())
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

#[derive(Clone, Default, serde::Serialize)]
struct RestoreReport {
    unavailable: Vec<PathBuf>,
    reasons: std::collections::BTreeMap<PathBuf, String>,
    warning: Option<String>,
}

struct BundleProfile {
    registry: Result<Registry, String>,
    report: Mutex<Option<RestoreReport>>,
}

impl BundleProfile {
    fn new() -> Self {
        Self {
            registry: okfarium_core::saved::directory().and_then(Registry::new),
            report: Mutex::default(),
        }
    }

    fn registry(&self) -> Result<&Registry, String> {
        self.registry.as_ref().map_err(Clone::clone)
    }
}

#[tauri::command]
fn assistant_access(
    profile: State<'_, BundleProfile>,
) -> Result<std::collections::BTreeMap<PathBuf, bool>, String> {
    profile.registry()?.sharing()
}

#[tauri::command]
fn set_assistant_access(
    profile: State<'_, BundleProfile>,
    path: PathBuf,
    enabled: bool,
) -> Result<(), String> {
    profile.registry()?.set_sharing(&path, enabled)
}

#[tauri::command]
fn saved_bundle_paths(profile: State<'_, BundleProfile>) -> Result<Vec<PathBuf>, String> {
    profile.registry()?.roots()
}

fn restore_reason(root: &std::path::Path, error: &str) -> String {
    if matches!(root.try_exists(), Ok(false)) {
        "Folder unavailable".into()
    } else {
        format!("Bundle refused. {error}")
    }
}

#[test]
fn missing_and_refused_have_distinct_reasons() {
    let dir = std::env::temp_dir();
    assert_eq!(
        restore_reason(&dir, "No eligible pages."),
        "Bundle refused. No eligible pages."
    );
    assert_eq!(
        restore_reason(&dir.join(format!("absent-{}", std::process::id())), "error"),
        "Folder unavailable"
    );
}

#[tauri::command]
async fn restore_saved_bundles(app: tauri::AppHandle) -> Result<RestoreReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let profile = app.state::<BundleProfile>();
        let state = app.state::<Mutex<Catalog>>();
        let mut slot = profile.report.lock().map_err(|e| e.to_string())?;
        if let Some(report) = slot.as_ref() {
            return Ok(report.clone());
        }
        let mut report = RestoreReport::default();
        for path in startup_folders() {
            match open_folder(&path, None) {
                Ok(Some(repo)) => {
                    state.lock().map_err(|e| e.to_string())?.insert(repo)?;
                }
                Ok(None) => (),
                Err(error) => {
                    report.warning = Some(format!("Could not open requested bundle. {error}"))
                }
            }
        }
        match profile.registry().and_then(Registry::roots) {
            Ok(roots) => {
                for root in roots {
                    // Restore exactly what was saved, without discovery or registry edits.
                    match catalog::scan(&root) {
                        Ok(repo) => {
                            let info = state.lock().map_err(|e| e.to_string())?.insert(repo)?;
                            let _ = app.emit_to(
                                "main",
                                "bundle-restored",
                                serde_json::json!({"path":root,"repo":info}),
                            );
                        }
                        Err(error) => {
                            let reason = restore_reason(&root, &error);
                            report.reasons.insert(root.clone(), reason.clone());
                            let _ = app.emit_to(
                                "main",
                                "bundle-unavailable",
                                serde_json::json!({"path":root,"reason":reason}),
                            );
                            report.unavailable.push(root);
                        }
                    }
                }
            }
            Err(error) => report.warning = Some(error),
        }
        *slot = Some(report.clone());
        Ok(report)
    })
    .await
    .map_err(|e| e.to_string())?
}

const REMOVE_BUNDLE_MENU_ID: &str = "bundle-menu-remove";

#[tauri::command]
async fn show_bundle_menu(window: Window, x: f64, y: f64) -> Result<(), String> {
    if window.label() != "main" || !x.is_finite() || !y.is_finite() || x < 0.0 || y < 0.0 {
        return Err("Invalid bundle menu location.".into());
    }
    let menu = window.state::<Menu<tauri::Wry>>();
    menu.popup_at(window.clone(), LogicalPosition::new(x, y))
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn forget_repo(
    state: State<'_, Mutex<Catalog>>,
    profile: State<'_, BundleProfile>,
    repo_id: usize,
) -> Result<(), String> {
    let mut catalog = state.lock().map_err(|e| e.to_string())?;
    let root = catalog.root(repo_id)?;
    profile.registry()?.forget(&root)?;
    catalog.remove(repo_id);
    Ok(())
}

#[tauri::command]
fn forget_unavailable(profile: State<'_, BundleProfile>, path: PathBuf) -> Result<(), String> {
    let mut slot = profile.report.lock().map_err(|e| e.to_string())?;
    let report = slot
        .as_mut()
        .ok_or("The saved bundle list is still loading.")?;
    if !report.unavailable.contains(&path) {
        return Err("This bundle is not in the unavailable list.".into());
    }
    profile.registry()?.forget(&path)?;
    report.unavailable.retain(|root| root != &path);
    Ok(())
}

fn remember_repo(
    catalog: &mut Catalog,
    registry: &Registry,
    repo: catalog::Repo,
) -> Result<RepoInfo, String> {
    registry.remember(repo.root())?;
    catalog.insert(repo)
}

#[cfg(test)]
#[test]
fn add_bundle_persists_before_reporting_success() {
    let dir = std::env::temp_dir().join(format!("okfarium-add-{}", std::process::id()));
    std::fs::create_dir(&dir).unwrap();
    let bundle = dir.join("Example Bundle");
    std::fs::create_dir(&bundle).unwrap();
    std::fs::write(bundle.join("index.md"), "# Test bundle\n").unwrap();
    let profile = dir.join("profile");
    let registry = Registry::new(profile.clone()).unwrap();
    let selected = bundle.canonicalize().unwrap();
    let mut catalog = Catalog::default();
    remember_repo(&mut catalog, &registry, catalog::fixture_repo(&bundle)).unwrap();
    let restored = Registry::new(profile.clone()).unwrap().roots().unwrap();
    assert!(registry.sharing().unwrap()[&selected]);
    assert_eq!(restored, [selected]);
    let mut restarted = Catalog::default();
    restarted
        .insert(catalog::fixture_repo(&restored[0]))
        .unwrap();
    assert_eq!(restarted.list().len(), 1);
    assert_eq!(
        std::fs::read_to_string(bundle.join("index.md")).unwrap(),
        "# Test bundle\n"
    );
    drop(catalog);
    drop(restarted);
    std::fs::remove_file(profile.join("bundles.json")).unwrap();
    std::fs::remove_file(profile.join("bundles.lock")).unwrap();
    std::fs::remove_dir(profile).unwrap();
    std::fs::remove_file(bundle.join("index.md")).unwrap();
    std::fs::remove_dir(bundle).unwrap();
    std::fs::remove_dir(dir).unwrap();
}

fn startup_folders() -> Vec<PathBuf> {
    let mut paths = vec![];
    let mut args = std::env::args_os().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--open-bundle"
            && let Some(path) = args.next()
        {
            paths.push(PathBuf::from(path))
        }
    }
    paths
}

fn main() {
    let catalog = Catalog::default();
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updater::UpdateState::default());
    builder
        .plugin(tauri_plugin_dialog::init())
        .manage(Mutex::new(catalog))
        .manage(Arc::new(SearchJobs::default()))
        .manage(Arc::new(RefreshJobs::default()))
        .manage(Arc::new(Mutex::new(catalog::LibraryPager::default())))
        .manage(Mutex::new(large_graph::Layouts::default()))
        .setup(|app| {
            app.manage(BundleProfile::new());
            let item = MenuItem::with_id(
                app,
                REMOVE_BUNDLE_MENU_ID,
                "Remove from library",
                true,
                None::<&str>,
            )?;
            app.manage(Menu::with_items(app, &[&item])?);
            Ok(())
        })
        .on_menu_event(|app, event| {
            if event.id().as_ref() == REMOVE_BUNDLE_MENU_ID {
                let _ = app.emit_to("main", "bundle-menu-remove", ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            show_bundle_menu,
            add_repo,
            saved_bundle_paths,
            assistant_access,
            set_assistant_access,
            restore_saved_bundles,
            forget_repo,
            forget_unavailable,
            refresh_bundle,
            check_bundle_refresh,
            cancel_bundle_refresh,
            search,
            search_library_page,
            read_page,
            load_graph,
            build_bundle_graph,
            large_graph::tiled_graph_query,
            large_graph::refresh_tiled_graph,
            read_tiled_article,
            tiled_reader_pages,
            updater::update_availability,
            updater::check_for_updates,
            updater::install_update,
            setup::get_setup_info,
            setup::open_setup_document,
            list_bundles,
            bundle_pages,
            open_reference
        ])
        .run(tauri::generate_context!())
        .expect("could not run OKFarium");
}

#[cfg(all(test, windows))]
#[test]
fn shared_index_cache_path_uses_desktop_application_id() {
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    assert_eq!(
        config["identifier"],
        okfarium_core::cache_path::WINDOWS_APP_ID
    );
    let path = okfarium_core::cache_path::windows_index_cache_path().unwrap();
    assert!(path.is_absolute());
    assert!(
        path.ends_with(
            std::path::Path::new(okfarium_core::cache_path::WINDOWS_APP_ID)
                .join("cache")
                .join("okf-index")
                .join("v1")
        )
    );
}
