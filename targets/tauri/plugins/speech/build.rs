//! The commands the page may call (each becomes an "allow-…" permission),
//! and where the Android library and the iOS package are.

const COMMANDS: &[&str] = &["speak", "stop", "voices", "read", "queue", "control", "tune"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).android_path("android").ios_path("ios").build();
}
