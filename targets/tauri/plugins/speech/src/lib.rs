//! Read aloud by the phone's own speech.
//!
//! Android: its webview has no `speechSynthesis` (Chromium issue 40417848),
//! so the page calls the Kotlin commands directly (`plugin:lai-speech|speak`,
//! `|stop`, `|voices`) through a stand-in (targets/tauri/speech.js).
//!
//! Android and iOS: whole chapters read with the screen off, on the lock
//! screen, and from headphones and a car (`|read`, `|queue`, `|control`,
//! `|tune`; targets/tauri/reader.js). The Kotlin side is
//! android/src/main/java, the Swift side ios/Sources; each uses only what its
//! system has of its own.
//!
//! This crate only registers those classes. Desktop systems' webviews speak
//! for themselves, and the app does not add the plugin there.

use tauri::{
    Runtime,
    plugin::{Builder, TauriPlugin},
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_lai_speech);

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("lai-speech")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("org.laisiangtho.speech", "SpeechPlugin")?;
            #[cfg(target_os = "ios")]
            _api.register_ios_plugin(init_plugin_lai_speech)?;
            Ok(())
        })
        .build()
}
