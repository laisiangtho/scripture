//! The Kotlin commands the page may call (each becomes an "allow-…"
//! permission), and where the Android library is.

const COMMANDS: &[&str] = &["speak", "stop", "voices"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).android_path("android").build();
}
