//! Lai Siangtho's native shell: one window showing the app (`app/`, built into
//! dist/tauri by vite.tauri.config.js), and the few things a page cannot do
//! for itself — save a file where the reader chooses, open a link in the
//! browser, download from a site that does not allow pages to, and on the
//! desktop update itself.
//!
//! The page reaches these through `window.__TAURI__.core.invoke`, and only the
//! commands listed in capabilities/ are allowed; nothing else of the system
//! is exposed.

mod commands;
mod legacy;
mod links;
mod policy;
#[cfg(desktop)]
mod update;

use tauri::{Runtime, WebviewUrl, WebviewWindowBuilder, utils::config::Color};
use url::Url;

/// The dark background the app starts on, so the first paint is not a white flash.
const BACKGROUND: Color = Color(0x18, 0x18, 0x18, 0xff);

/// How the window's own buttons are arranged, for the page's top band
/// (see app/shell/chrome.js): the traffic lights over the band on macOS,
/// buttons the app draws itself on Windows and Linux, none on a phone.
fn frame() -> Option<&'static str> {
    if cfg!(target_os = "macos") {
        Some("inset")
    } else if cfg!(any(target_os = "android", target_os = "ios")) {
        None
    } else {
        Some("buttons")
    }
}

/// Run before the page's own scripts: what the page needs to know about the
/// shell before it lays itself out, which it cannot ask for without waiting.
fn init_script() -> String {
    let frame = frame().map_or("null".to_string(), |f| format!("{f:?}"));
    let mut script = format!(
        "Object.defineProperty(window, '__LAI_NATIVE__', {{ value: Object.freeze({{ os: {os:?}, frame: {frame}, store: {store} }}) }});",
        os = std::env::consts::OS,
        // A store's build is kept current by the store (Cargo.toml, `store`).
        store = cfg!(feature = "store"),
    );
    script.push_str(&scene_script());
    script
}

/// In Apple's simulator only: a script the one who launched the app names in
/// `LAI_SCENE` (a file on the Mac), run in the page before its own. It walks
/// the app to a screen so a picture of it can be taken (scripts/sim). The
/// code is not in a build for a device: there is nothing to name a file to.
#[cfg(all(target_os = "ios", target_abi = "sim"))]
fn scene_script() -> String {
    std::env::var("LAI_SCENE").ok().and_then(|path| std::fs::read_to_string(path).ok()).unwrap_or_default()
}
#[cfg(not(all(target_os = "ios", target_abi = "sim")))]
fn scene_script() -> String {
    String::new()
}

fn main_window<R: Runtime>(app: &tauri::App<R>) -> tauri::Result<()> {
    // The dev server only under `tauri dev`; any build, debug or not, serves
    // the bundled page (tauri::is_dev is false there).
    let base: Url = match app.config().build.dev_url.clone() {
        Some(dev) if tauri::is_dev() => dev,
        _ => {
            // Where the bundled app is served from on this system.
            let origin = if cfg!(any(windows, target_os = "android")) { "http://tauri.localhost/" } else { "tauri://localhost/" };
            Url::parse(origin).expect("a fixed address")
        }
    };
    let handle = app.handle().clone();
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Lai Siangtho")
        .background_color(BACKGROUND)
        .initialization_script(init_script())
        // The window shows the app and nothing else. A link the app does not
        // handle goes to the browser if it is https, and nowhere if not.
        .on_navigation(move |url| {
            if policy::is_app_url(url, &base) || policy::is_blank(url) {
                return true;
            }
            if url.scheme() == "https" {
                use tauri_plugin_opener::OpenerExt;
                let _ = handle.opener().open_url(url.as_str(), None::<&str>);
            }
            false
        });

    #[cfg(desktop)]
    let builder = {
        let builder = builder.inner_size(1280.0, 820.0).min_inner_size(720.0, 480.0).visible(false);
        #[cfg(target_os = "macos")]
        let builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            // Level with the tabs of the page's band (shell.css, --bar-gap and
            // --tab-h: their middle is 21 points down at the default size). The
            // buttons stand 2 points below the inset given here.
            .traffic_light_position(tauri::LogicalPosition::new(13.0, 19.0));
        #[cfg(not(target_os = "macos"))]
        let builder = builder.decorations(false);
        builder
    };

    let window = builder.build()?;
    #[cfg(desktop)]
    {
        // Shown once the saved size and place are restored, so it does not jump.
        use tauri_plugin_window_state::{StateFlags, WindowExt};
        let _ = window.restore_state(StateFlags::all());
        window.show()?;
    }
    #[cfg(mobile)]
    let _ = window;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    #[cfg(all(desktop, not(feature = "store")))]
    let builder = builder
        // A second launch brings the open window forward instead of opening
        // another copy over the same library.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            use tauri::Manager;
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_window_state::Builder::new().with_denylist(&[]).skip_initial_state("main").build());

    // Read aloud by the phone itself: Android's speech for its webview, and
    // whole chapters with the screen off on both (plugins/speech).
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let builder = builder.plugin(tauri_plugin_lai_speech::init());

    #[cfg(target_os = "ios")]
    let builder = builder.plugin(tauri_plugin_lai_web_sheet::init());

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_deep_link::init())
        .setup(|app| {
            links::manage(app.handle());
            #[cfg(desktop)]
            update::manage(app.handle());
            main_window(app)?;
            Ok(())
        })
        .invoke_handler(handlers())
        .run(tauri::generate_context!())
        .expect("Lai Siangtho could not start");
}

#[cfg(desktop)]
fn handlers<R: Runtime>() -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        commands::app_info,
        commands::save_file,
        commands::open_external,
        commands::fetch_bytes,
        commands::site_request,
        commands::exit_app,
        links::take_links,
        update::check_update,
        update::install_update,
    ]
}

#[cfg(mobile)]
fn handlers<R: Runtime>() -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        commands::app_info,
        commands::save_file,
        commands::open_external,
        commands::fetch_bytes,
        commands::site_request,
        commands::exit_app,
        links::take_links,
        legacy::legacy_list,
        legacy::legacy_read,
    ]
}
