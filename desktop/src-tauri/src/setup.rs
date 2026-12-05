use okfarium_core::cache_runtime::Cache;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum SetupDocument {
    QuickStart,
    McpExamples,
}

fn document_path(root: &Path, document: SetupDocument) -> Option<PathBuf> {
    let (relative, directory) = match document {
        SetupDocument::QuickStart => ("help/OKFarium-Getting-Started.pdf", false),
        SetupDocument::McpExamples => ("help/mcp-examples", true),
    };
    let path = root.join(relative);
    let verified = path.canonicalize().ok()?;
    if !verified.starts_with(root.canonicalize().ok()?) {
        return None;
    }
    (if directory {
        verified.is_dir()
    } else {
        verified.is_file()
    })
    .then_some(path)
}

fn installed_document(app: &AppHandle, document: SetupDocument) -> Option<PathBuf> {
    document_path(&app.path().resource_dir().ok()?, document)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SetupInfo {
    desktop_version: String,
    tools_version: &'static str,
    cache_mode: &'static str,
    cache_path: Option<String>,
    cache_error: Option<String>,
    quick_start_available: bool,
    examples_available: bool,
}

#[tauri::command]
pub(crate) fn get_setup_info(app: AppHandle) -> SetupInfo {
    let (cache_mode, cache_path, cache_error) = match Cache::from_env() {
        Ok(Some(cache)) => (
            "Shared local index",
            Some(cache.path().display().to_string()),
            None,
        ),
        Ok(None) => ("Session only", None, None),
        Err(error) => ("Unavailable", None, Some(error)),
    };
    SetupInfo {
        desktop_version: app.package_info().version.to_string(),
        tools_version: okfarium_core::VERSION,
        cache_mode,
        cache_path,
        cache_error,
        quick_start_available: installed_document(&app, SetupDocument::QuickStart).is_some(),
        examples_available: installed_document(&app, SetupDocument::McpExamples).is_some(),
    }
}

#[tauri::command]
pub(crate) async fn open_setup_document(
    app: AppHandle,
    document: SetupDocument,
) -> Result<(), String> {
    let path = installed_document(&app, document)
        .ok_or_else(|| "This file is not available in the current installation.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || open_local(&path))
        .await
        .map_err(|_| "Could not open the installed help.".to_string())?
}

#[cfg(windows)]
fn open_local(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let verb: Vec<u16> = "open".encode_utf16().chain([0]).collect();
    let target: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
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
        return Err("Your default viewer could not open this file. You can open it from the installed help folder.".into());
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn open_local(path: &Path) -> Result<(), String> {
    let mut child = std::process::Command::new("xdg-open")
        .arg(path)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|_| "Your default viewer could not open this file.".to_string())?;
    // Detect a missing handler without waiting for a viewer that stays open.
    let until = std::time::Instant::now() + std::time::Duration::from_millis(350);
    loop {
        match child.try_wait() {
            Ok(Some(code)) if code.success() => return Ok(()),
            Ok(Some(_)) | Err(_) => return Err("Your default viewer could not open this file. You can open it from the installed help folder.".into()),
            Ok(None) if std::time::Instant::now() >= until => {
                std::thread::spawn(move || { let _ = child.wait(); });
                return Ok(());
            }
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(25)),
        }
    }
}
