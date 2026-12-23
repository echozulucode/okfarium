//! Windows-only signed updater. The webview may request a check or install the
//! checked offer, but cannot supply an endpoint, key, URL, signature or bytes.
use serde::Serialize;
use tauri::AppHandle;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Offer {
    version: String,
    notes: Option<String>,
}

#[tauri::command]
pub(crate) fn update_availability(app: AppHandle) -> &'static str {
    if !cfg!(windows) {
        return "Use your package manager or download the latest Linux package from GitHub.";
    }
    if std::env::var("OKFARIUM_UPDATE_DISABLED").as_deref() == Ok("1") {
        return "Update checks are disabled for this session.";
    }
    if !matches!(
        tauri::utils::platform::bundle_type(),
        Some(tauri::utils::config::BundleType::Nsis)
    ) {
        return "Updates are available in installed Windows builds.";
    }
    if !app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|v| v.get("pubkey"))
        .and_then(|v| v.as_str())
        .is_some_and(|key| !key.is_empty())
    {
        return "Signed updates have not been configured for this build.";
    }
    ""
}

#[cfg(windows)]
mod windows {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;
    use std::sync::Mutex;
    use std::time::Duration;
    use tauri::{Emitter, State};
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    use tauri_plugin_updater::{Update, UpdaterExt};

    #[derive(Default)]
    pub(crate) struct UpdateState(Mutex<Pending>);
    #[derive(Default)]
    struct Pending {
        busy: bool,
        offer: Option<Update>,
    }
    struct Operation<'a>(&'a Mutex<Pending>);
    impl Drop for Operation<'_> {
        fn drop(&mut self) {
            if let Ok(mut state) = self.0.lock() {
                state.busy = false;
            }
        }
    }

    #[tauri::command]
    pub(crate) async fn check_for_updates(
        app: AppHandle,
        state: State<'_, UpdateState>,
    ) -> Result<Option<Offer>, String> {
        let unavailable = update_availability(app.clone());
        if !unavailable.is_empty() {
            return Err(unavailable.into());
        }
        {
            let mut pending = state.0.lock().map_err(|_| "Updater unavailable.")?;
            if pending.busy {
                return Err("An update operation is already running.".into());
            }
            pending.busy = true;
            pending.offer = None;
        }
        let _operation = Operation(&state.0);
        let update = app
            .updater_builder()
            .timeout(Duration::from_secs(15))
            .version_comparator(|current, next| {
                next.version.pre.is_empty()
                    && next.version.build.is_empty()
                    && (next.version.major, next.version.minor, next.version.patch)
                        > (current.major, current.minor, current.patch)
            })
            .build()
            .map_err(|_| "Could not initialize the updater.")?
            .check()
            .await
            .map_err(|_| "Could not check for updates. Check your connection and try again.")?;
        if let Some(update) = update {
            let expected = format!(
                "https://github.com/echozulucode/okfarium/releases/download/v{0}/OKFarium_{0}_x64-online-setup.exe",
                update.version
            );
            if update.download_url.as_str() != expected {
                return Err("Unexpected update package. No update was installed.".into());
            }
            let offer = Offer {
                version: update.version.clone(),
                notes: update.body.clone(),
            };
            state.0.lock().map_err(|_| "Updater unavailable.")?.offer = Some(update);
            Ok(Some(offer))
        } else {
            Ok(None)
        }
    }

    fn require_cli_closed() -> Result<(), String> {
        let exe =
            std::env::current_exe().map_err(|_| "Could not locate the installed application.")?;
        let cli = exe.with_file_name("okfarium.exe");
        std::fs::OpenOptions::new()
            .write(true)
            .share_mode(0)
            .open(cli)
            .map(drop)
            .map_err(|_| {
                "Close OKFarium CLI and MCP clients before updating, then check again.".into()
            })
    }

    #[tauri::command]
    pub(crate) async fn install_update(
        app: AppHandle,
        state: State<'_, UpdateState>,
    ) -> Result<bool, String> {
        let unavailable = update_availability(app.clone());
        if !unavailable.is_empty() {
            return Err(unavailable.into());
        }
        let mut update = {
            let mut pending = state.0.lock().map_err(|_| "Updater unavailable.")?;
            if pending.busy {
                return Err("An update operation is already running.".into());
            }
            let update = pending.offer.take().ok_or("Check for updates first.")?;
            pending.busy = true;
            update
        };
        let _operation = Operation(&state.0);
        let confirmation_app = app.clone();
        let version = update.version.clone();
        let confirmed = tauri::async_runtime::spawn_blocking(move || {
            confirmation_app.dialog()
                .message(format!("Install OKFarium {version}? Close any running OKFarium CLI or MCP sessions first. Desktop will close and restart."))
                .title("Update OKFarium")
                .buttons(MessageDialogButtons::YesNo)
                .blocking_show()
        }).await.map_err(|_| "Could not show update confirmation.")?;
        if !confirmed {
            state.0.lock().map_err(|_| "Updater unavailable.")?.offer = Some(update);
            return Ok(false);
        }
        require_cli_closed()?;
        update.timeout = Some(Duration::from_secs(180));
        let mut received = 0u64;
        // The standard Tauri updater checks both the signature and signed version.
        // Bound the total download time independently of the check request.
        let bytes = update
            .download(
                |chunk, total| {
                    received = received.saturating_add(chunk as u64);
                    let progress = total
                        .filter(|n| *n > 0)
                        .map(|n| (received.saturating_mul(100) / n).min(100));
                    let _ = app.emit_to("main", "update-progress", progress);
                },
                || {},
            )
            .await
            .map_err(|_| "Download or signature verification failed. No update was installed.")?;
        require_cli_closed()?;
        update.install(bytes).map(|_| true).map_err(|_| "Could not start the installer. Close any running OKFarium CLI/MCP sessions and try again.".into())
    }
}
#[cfg(windows)]
pub(crate) use windows::*;

#[cfg(not(windows))]
#[tauri::command]
pub(crate) async fn check_for_updates(app: AppHandle) -> Result<Option<Offer>, String> {
    Err(update_availability(app).into())
}
#[cfg(not(windows))]
#[tauri::command]
pub(crate) async fn install_update(app: AppHandle) -> Result<bool, String> {
    Err(update_availability(app).into())
}

#[cfg(all(test, windows))]
mod signature_tests {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use minisign_verify::{PublicKey, Signature};

    fn verify(bytes: &[u8], pubkey: &str, signature: &str, version: &str) -> bool {
        let Ok(key_text) = STANDARD
            .decode(pubkey)
            .and_then(|v| String::from_utf8(v).map_err(|_| base64::DecodeError::InvalidLength(0)))
        else {
            return false;
        };
        let Ok(key) = PublicKey::decode(&key_text) else {
            return false;
        };
        let Ok(sig_bytes) = STANDARD.decode(signature.trim()) else {
            return false;
        };
        let Ok(sig_text) = String::from_utf8(sig_bytes) else {
            return false;
        };
        let Ok(sig) = Signature::decode(&sig_text) else {
            return false;
        };
        let expected = format!("version:{version}");
        key.verify(bytes, &sig, true).is_ok()
            && sig.trusted_comment().split('\t').any(|v| v == expected)
    }

    // Generated with Tauri CLI 2.12.5 using a disposable key; only the
    // public key and signature are retained, never a reusable private key.
    #[test]
    fn rejects_tampering_wrong_version_and_wrong_key() {
        let key = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEI5OTUxRDAwOUU4NzZBRTEKUldUaGFvZWVBQjJWdVJ0N0oyUEpkbXNhcGd5UEdldHJZeU5VRVlRUTBENUhGYjIzWEJLT0gwV3QK";
        let signature = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVUaGFvZWVBQjJWdVZoZDJZZzgyZnplQ1VxZS9XZ1YyTng5QmRFVERqWm03WkZLSkozbElEVDlFS0JmQ3ZvYVJKUGpOZVZzY1BiTUJ1ajh6Qmk5NXFyM2JlTHRUcG8yaVFjPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4MDMwMDUyCWZpbGU6Zml4dHVyZS50eHQJdmVyc2lvbjowLjEuMTAKNnpIWmFkbnpGSWJyTlRTZjhxNVV6RVZ4WFZkRjcvTmFhRGFNbnNkYzV5dy82Y3ZUQW5Nem8yZ2hTalRaSVpiWkxWa1pqQktPRDdDWWVyS1BVUEFlRGc9PQo=";
        let payload = b"OKFarium synthetic signed payload v0.1.10";
        assert!(verify(payload, key, signature, "0.1.10"));
        assert!(!verify(b"changed", key, signature, "0.1.10"));
        assert!(!verify(payload, key, signature, "0.1.11"));
        assert!(!verify(payload, key, "", "0.1.10"));
        let text = String::from_utf8(STANDARD.decode(key).unwrap()).unwrap();
        let mut lines = text.lines();
        let comment = lines.next().unwrap();
        let mut bytes = STANDARD.decode(lines.next().unwrap()).unwrap();
        bytes[41] ^= 1;
        let wrong_key = STANDARD.encode(format!("{comment}\n{}\n", STANDARD.encode(bytes)));
        assert!(!verify(payload, &wrong_key, signature, "0.1.10"));
    }

    #[test]
    #[ignore = "requires the exact signed release installer"]
    fn verify_release_signature() {
        let file = std::env::var("OKFARIUM_VERIFY_SIGNED_ARTIFACT")
            .expect("Specify the exact signed installer.");
        let cfg: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let pubkey = cfg["plugins"]["updater"]["pubkey"].as_str().unwrap();
        let version = cfg["version"].as_str().unwrap();
        let signature = std::fs::read_to_string(format!("{file}.sig")).unwrap();
        let mut bytes = std::fs::read(&file).unwrap();
        assert!(
            verify(&bytes, pubkey, &signature, version),
            "Signature or signed version does not match embedded key."
        );
        bytes[0] ^= 1;
        assert!(!verify(&bytes, pubkey, &signature, version));
    }
}
