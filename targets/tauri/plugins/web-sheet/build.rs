//! The plugin's commands (each becomes an "allow-…" permission), and where
//! its iOS side is.

const COMMANDS: &[&str] = &["open", "close"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS).ios_path("ios").build();
}
