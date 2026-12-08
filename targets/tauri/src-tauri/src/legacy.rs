//! What the earlier Lai Siangtho left on the device: the Flutter app, which
//! this app replaces under the same store listing, kept its translations and
//! the reader's marks as files in its own Documents folder. A store update
//! keeps that folder, so the app can bring them over (app/features/bringover)
//! instead of asking the reader to download everything again.
//!
//! Where the Flutter app kept them (path_provider's
//! getApplicationDocumentsDirectory):
//!   iOS      <container>/Documents
//!   Android  /data/user/0/<package>/app_flutter
//!
//! Only names are listed and only files read, one at a time; nothing is
//! written or removed. A name is a plain file name in that folder, checked
//! here: the page is untrusted.

// The commands are registered on the phones only (lib.rs); the desktop builds
// the module for its tests.
#![cfg_attr(desktop, allow(dead_code, unused_imports))]

use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, ipc::Response};

/// The files worth bringing over: the translations (`<identify>.json`), the
/// highlights and notes (`user_marks_v3.json`) and the Hive boxes
/// (`bible-bookmark.hive`). Anything else in the folder is not listed.
fn wanted(name: &str) -> bool {
    let plain = !name.is_empty()
        && name.len() <= 80
        && !name.starts_with('.')
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-');
    plain && (name.ends_with(".json") || name.ends_with(".hive"))
}

#[derive(Serialize)]
pub struct LegacyFile {
    name: String,
    size: u64,
}

#[derive(Serialize)]
pub struct LegacyList {
    /// Whether a folder of the earlier app was found at all.
    found: bool,
    files: Vec<LegacyFile>,
}

/// The earlier app's folder on this system, if it is there.
fn folder<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    candidates(app).into_iter().find(|dir| dir.is_dir())
}

#[cfg(target_os = "ios")]
fn candidates<R: Runtime>(app: &AppHandle<R>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(dir) = app.path().document_dir() {
        out.push(dir);
    }
    if let Ok(home) = app.path().home_dir() {
        out.push(home.join("Documents"));
    }
    out
}

#[cfg(target_os = "android")]
fn candidates<R: Runtime>(app: &AppHandle<R>) -> Vec<PathBuf> {
    // The app's data folder is /data/user/0/<package>, or a folder inside
    // it, depending on what is asked for; app_flutter sits at its top.
    let package = app.config().identifier.clone();
    let mut out = Vec::new();
    for dir in [app.path().app_data_dir(), app.path().data_dir()].into_iter().flatten() {
        for ancestor in dir.ancestors() {
            if ancestor.file_name().is_some_and(|n| n == package.as_str()) {
                out.push(ancestor.join("app_flutter"));
            }
        }
    }
    out.push(PathBuf::from(format!("/data/user/0/{package}/app_flutter")));
    out.push(PathBuf::from(format!("/data/data/{package}/app_flutter")));
    out
}

/// The earlier app was never on the desktop: there is nothing to look for.
#[cfg(not(any(target_os = "ios", target_os = "android")))]
fn candidates<R: Runtime>(_app: &AppHandle<R>) -> Vec<PathBuf> {
    Vec::new()
}

/// The earlier app's files worth bringing over, by name and size.
#[tauri::command]
pub fn legacy_list<R: Runtime>(app: AppHandle<R>) -> Result<LegacyList, String> {
    let Some(dir) = folder(&app) else {
        return Ok(LegacyList { found: false, files: Vec::new() });
    };
    let entries = std::fs::read_dir(&dir).map_err(|err| format!("legacy: {}: {err}", dir.display()))?;
    let mut files = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|err| format!("legacy: {}: {err}", dir.display()))?;
        let Ok(name) = entry.file_name().into_string() else { continue };
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_file() && wanted(&name) {
            files.push(LegacyFile { name, size: meta.len() });
        }
    }
    files.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(LegacyList { found: true, files })
}

/// One of the files `legacy_list` named, as bytes.
#[tauri::command]
pub fn legacy_read<R: Runtime>(app: AppHandle<R>, name: String) -> Result<Response, String> {
    if !wanted(&name) {
        return Err(format!("legacy: {name:?} is not a file the earlier app kept"));
    }
    let dir = folder(&app).ok_or_else(|| "legacy: the earlier app's folder is not on this device".to_string())?;
    let bytes = std::fs::read(dir.join(&name)).map_err(|err| format!("legacy: {name}: {err}"))?;
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::wanted;

    #[test]
    fn only_plain_names_of_the_kinds_kept() {
        for ok in ["kjv1611.json", "user_marks_v3.json", "bible-bookmark.hive", "tedim1977.json"] {
            assert!(wanted(ok), "{ok}");
        }
        for no in ["../x.json", "a/b.json", ".hidden.json", "notes.txt", "", "x.json/", "é.json"] {
            assert!(!wanted(no), "{no}");
        }
    }
}
