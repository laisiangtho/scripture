//! Keeping the desktop app current with `tauri-plugin-updater`.
//!
//! The release workflow publishes `latest.json` on each release: the version
//! (`26.10.18+2`, the build of the day in semver's build metadata), and for
//! each system an installer and its signature, made with the release's private
//! key. The public key is in tauri.conf.json; an installer whose signature does
//! not match it is refused.
//!
//! Releases stay drafts until every installer is attached, and
//! `releases/latest` only ever names a published release, so a reader is never
//! offered an update whose download is not there yet.
//!
//! What can install itself: Windows (NSIS), macOS (the .app) and an AppImage.
//! A .deb or .rpm belongs to the system's package manager; those readers are
//! told a new version exists and given the release page.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::{commands::VERSION, policy};

/// The release page readers are sent to when the app cannot install itself.
const RELEASES_PAGE: &str = "https://github.com/laisiangtho/scripture/releases/latest";

/// The update found by the last check, held until the reader asks to install it.
#[derive(Default)]
pub struct Pending(Mutex<Option<Update>>);

#[derive(Serialize)]
pub struct Checked {
    current: &'static str,
    latest: String,
    url: &'static str,
    newer: bool,
    /// The app can install this update itself (see the module notes).
    install: bool,
}

/// Can this copy replace itself? Not a store's build, which the store keeps
/// current; not a .deb or .rpm, whose files belong to the system's package
/// manager; an AppImage is one file the app may swap.
fn installs_itself() -> bool {
    if cfg!(feature = "store") {
        false
    } else if cfg!(target_os = "linux") {
        std::env::var_os("APPIMAGE").is_some()
    } else {
        true
    }
}

#[tauri::command]
pub async fn check_update<R: Runtime>(app: AppHandle<R>, pending: State<'_, Pending>) -> Result<Checked, String> {
    if cfg!(feature = "store") {
        return Err("update check: this copy is kept current by the App Store".to_string());
    }
    let updater = app
        .updater_builder()
        // semver alone calls 26.10.18+2 equal to 26.10.18+1; the app compares
        // the build of the day too, against its own full version.
        .version_comparator(|_current, release| policy::is_newer(&release.version.to_string(), VERSION))
        .build()
        .map_err(|err| format!("update check: {err}"))?;
    let found = updater.check().await.map_err(|err| format!("update check: {err}"))?;
    let checked = match &found {
        Some(update) => Checked {
            current: VERSION,
            latest: policy::display_version(&update.version),
            url: RELEASES_PAGE,
            newer: true,
            install: installs_itself(),
        },
        None => Checked { current: VERSION, latest: VERSION.to_string(), url: RELEASES_PAGE, newer: false, install: false },
    };
    *pending.0.lock().map_err(|_| "update check: state poisoned".to_string())? = found;
    Ok(checked)
}

/// Download, verify and install the update the last check found, then start
/// the new version. On Windows the installer closes the app itself.
#[tauri::command]
pub async fn install_update<R: Runtime>(app: AppHandle<R>, pending: State<'_, Pending>) -> Result<(), String> {
    if !installs_itself() {
        return Err(format!("install-update: this copy is managed by the system's packages; download from {RELEASES_PAGE}"));
    }
    let update = pending
        .0
        .lock()
        .map_err(|_| "install-update: state poisoned".to_string())?
        .take()
        .ok_or("install-update: no update is waiting; check first")?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|err| format!("install-update: {err}"))?;
    app.restart();
}

pub fn manage<R: Runtime>(app: &AppHandle<R>) {
    app.manage(Pending::default());
}
