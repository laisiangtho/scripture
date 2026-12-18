//! Reads the app's version from app/version.js, the one place it is stamped
//! (scripts/version.mjs), so the shell reports the same yy.mm.dd.build the app
//! shows, without a second copy to keep in step.

use std::{env, fs, path::PathBuf};

fn main() {
    let root = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"))
        .join("../../..")
        .canonicalize()
        .expect("the repository root above targets/tauri/src-tauri");
    let file = root.join("app/version.js");
    println!("cargo:rerun-if-changed={}", file.display());
    let text = fs::read_to_string(&file).unwrap_or_else(|err| panic!("{}: {err}", file.display()));
    let version = text
        .lines()
        .find_map(|line| line.strip_prefix("export const VERSION = '")?.strip_suffix("';"))
        .unwrap_or_else(|| panic!("{}: no `export const VERSION = '…';` line", file.display()));
    let parts: Vec<&str> = version.split('.').collect();
    assert!(
        parts.len() == 4 && parts.iter().all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())),
        "{}: VERSION {version:?} is not yy.mm.dd.build",
        file.display()
    );
    println!("cargo:rustc-env=LAI_VERSION={version}");
    // Each command is a permission of its own ("allow-save-file"), granted to
    // the window in capabilities/; a command no capability lists cannot be
    // called from the page at all.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "app_info",
            "save_file",
            "open_external",
            "fetch_bytes",
            "site_request",
            "exit_app",
            "take_links",
            "check_update",
            "install_update",
            "legacy_list",
            "legacy_read",
        ]),
    ))
    .expect("tauri build step");
}
