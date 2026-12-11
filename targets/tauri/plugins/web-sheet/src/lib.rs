//! A web page in a sheet over the app, for signing in on the website without
//! leaving the app.
//!
//! On iOS the sheet is Apple's ASWebAuthenticationSession (ios/Sources): the
//! system's own sign-in sheet, which shares Safari's sign-ins and asks the
//! reader first; the App Store expects sign-in on a website to happen there.
//! The app adds the plugin on iOS only; elsewhere the website opens in the
//! browser (targets/tauri/platform.js).
//!
//!   open  { url, callbackScheme }  resolves when the sheet closes: with the
//!         address it ended on (a callbackScheme address), or closed: "cancelled"
//!   close                          closes the sheet, should one be open

use serde::{Deserialize, Serialize};
use tauri::{
    Runtime,
    plugin::{Builder, TauriPlugin},
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_lai_web_sheet);

/// The iOS side, once registered.
#[cfg(target_os = "ios")]
struct Sheet<R: Runtime>(tauri::plugin::PluginHandle<R>);

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenArgs {
    url: String,
    callback_scheme: String,
}

/// How the sheet closed: "callback" (with the address) or "cancelled".
#[derive(Deserialize, Serialize)]
pub struct Closed {
    closed: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<String>,
}

#[tauri::command]
async fn open<R: Runtime>(app: tauri::AppHandle<R>, url: String, callback_scheme: String) -> Result<Closed, String> {
    #[cfg(target_os = "ios")]
    {
        use tauri::Manager;
        return app
            .state::<Sheet<R>>()
            .0
            .run_mobile_plugin_async::<Closed>("open", OpenArgs { url, callback_scheme })
            .await
            .map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = (app, OpenArgs { url, callback_scheme });
        Err("web-sheet: there is no sign-in sheet on this system".into())
    }
}

#[tauri::command]
async fn close<R: Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        use tauri::Manager;
        return app
            .state::<Sheet<R>>()
            .0
            .run_mobile_plugin_async::<serde_json::Value>("close", ())
            .await
            .map(|_| ())
            .map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = app;
        Err("web-sheet: there is no sign-in sheet on this system".into())
    }
}

/// The plugin, as `.plugin(tauri_plugin_lai_web_sheet::init())`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("lai-web-sheet")
        .invoke_handler(tauri::generate_handler![open, close])
        .setup(|_app, _api| {
            #[cfg(target_os = "ios")]
            {
                use tauri::Manager;
                _app.manage(Sheet::<R>(_api.register_ios_plugin(init_plugin_lai_web_sheet)?));
            }
            Ok(())
        })
        .build()
}
