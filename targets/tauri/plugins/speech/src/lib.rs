//! Read aloud on Android, whose webview has no `speechSynthesis` (Chromium
//! issue 40417848). The page calls the Kotlin commands directly
//! (`plugin:lai-speech|speak`, `|stop`, `|voices`); this crate only registers
//! the Kotlin class (android/src/main/java/SpeechPlugin.kt). Other systems'
//! webviews speak for themselves, and the app does not add the plugin there.

use tauri::{
    Runtime,
    plugin::{Builder, TauriPlugin},
};

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("lai-speech")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("org.laisiangtho.speech", "SpeechPlugin")?;
            Ok(())
        })
        .build()
}
