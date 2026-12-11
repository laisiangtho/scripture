//! The commands behind the app's platform capabilities
//! (targets/tauri/platform.js). Every input from the page is checked here; the
//! page is treated as untrusted, as it was under Electron.

use std::time::Duration;

use futures_util::StreamExt;
use serde::Serialize;
use tauri::{AppHandle, Runtime, ipc::Response};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_opener::OpenerExt;

use crate::policy;

/// The running build, `yy.mm.dd.build`, read from app/version.js by build.rs.
pub const VERSION: &str = env!("LAI_VERSION");

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    name: String,
    version: &'static str,
    runtime: String,
    platform: &'static str,
}

#[tauri::command]
pub fn app_info<R: Runtime>(app: AppHandle<R>) -> AppInfo {
    let webview = tauri::webview_version().map(|v| format!(" · webview {v}")).unwrap_or_default();
    AppInfo {
        name: app.package_info().name.clone(),
        version: VERSION,
        runtime: format!("Tauri {}{webview}", tauri::VERSION),
        platform: std::env::consts::OS,
    }
}

#[derive(Serialize)]
pub struct Saved {
    saved: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
}

/// Ask where to save, then write `content` there. On a phone the answer is a
/// document the system made for the app (Android's content:// or iOS's file
/// in the chosen place), written through the fs plugin, which knows how.
#[tauri::command]
pub async fn save_file<R: Runtime>(app: AppHandle<R>, default_name: String, content: String) -> Result<Saved, String> {
    let name = policy::file_name_only(&default_name).to_string();
    if name.is_empty() {
        return Err("save-file: expected a file name".into());
    }
    let mut dialog = app.dialog().file().set_file_name(&name);
    if let Some((label, ext)) = policy::save_filter(&name) {
        dialog = dialog.add_filter(label, &[ext.as_str()]);
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    dialog.save_file(move |chosen| {
        let _ = tx.send(chosen);
    });
    let Some(chosen) = rx.await.map_err(|_| "save-file: the dialog closed without an answer".to_string())? else {
        return Ok(Saved { saved: false, path: None });
    };
    write_chosen(&app, &chosen, content.as_bytes())?;
    Ok(Saved { saved: true, path: Some(chosen.to_string()) })
}

#[cfg(desktop)]
fn write_chosen<R: Runtime>(_app: &AppHandle<R>, chosen: &FilePath, bytes: &[u8]) -> Result<(), String> {
    let path = chosen.clone().into_path().map_err(|err| format!("save-file: {err}"))?;
    std::fs::write(&path, bytes).map_err(|err| format!("save-file: {}: {err}", path.display()))
}

#[cfg(mobile)]
fn write_chosen<R: Runtime>(app: &AppHandle<R>, chosen: &FilePath, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    use tauri_plugin_fs::{FsExt, OpenOptions};
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    let mut file = app.fs().open(chosen.clone(), options).map_err(|err| format!("save-file: {chosen}: {err}"))?;
    let written = file.write_all(bytes).and_then(|()| file.sync_all()).map_err(|err| format!("save-file: {chosen}: {err}"));
    drop(file);
    // iOS opened the chosen place for the app alone (a security-scoped
    // resource); it is handed back whether or not the write went through.
    #[cfg(target_os = "ios")]
    let _ = app.fs().stop_accessing_security_scoped_resource(chosen.clone());
    written
}

/// Open an https address in the system browser.
#[tauri::command]
pub fn open_external<R: Runtime>(app: AppHandle<R>, url: String) -> Result<(), String> {
    let url = policy::require_https(&url, "open-external")?;
    app.opener().open_url(url.as_str(), None::<&str>).map_err(|err| format!("open-external: {err}"))
}

/// Download an https file on the reader's behalf — eBible.org, an address the
/// reader typed — from the app's own process, which no site's rules for web
/// pages (CORS) apply to.
///
/// Redirects are followed only to https, at most `MAX_REDIRECTS` of them; the
/// size is capped at `MAX_DOWNLOAD`; a server that stops sending for
/// `IDLE_SECONDS` is given up, though a large file on a slow line is not cut
/// off for being large.
///
/// The answer is the bytes as they are (an ArrayBuffer on the page, not a JSON
/// array of numbers), preceded by the content type: a u32 (big-endian) giving
/// the type's length in bytes, the type in UTF-8, then the body. platform.js
/// takes it apart.
/// A client for the shell's requests. On Android it trusts Mozilla's roots
/// (webpki-root-certs) rather than the system's: reqwest's way to the
/// system's, the platform verifier, must be handed the JVM when the app
/// starts and needs a Java component in the APK, and without both every
/// https request fails, the downloads and the account alike.
fn http() -> reqwest::ClientBuilder {
    let builder = reqwest::Client::builder();
    #[cfg(target_os = "android")]
    let builder = builder.tls_certs_only(
        webpki_root_certs::TLS_SERVER_ROOT_CERTS
            .iter()
            .filter_map(|der| reqwest::Certificate::from_der(der).ok()),
    );
    builder
}

#[tauri::command]
pub async fn fetch_bytes(url: String) -> Result<Response, String> {
    let url = policy::require_https(&url, "fetch-bytes")?;
    let client = http()
        .user_agent(format!("Lai Siangtho/{VERSION}"))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.url().scheme() != "https" {
                let to = attempt.url().to_string();
                attempt.error(format!("redirected to {to}, which is not https"))
            } else if attempt.previous().len() >= policy::MAX_REDIRECTS {
                attempt.error("too many redirects")
            } else {
                attempt.follow()
            }
        }))
        .connect_timeout(Duration::from_secs(policy::IDLE_SECONDS))
        .build()
        .map_err(|err| format!("fetch-bytes: {err}"))?;

    let idle = Duration::from_secs(policy::IDLE_SECONDS);
    let response = tokio::time::timeout(idle, client.get(url.clone()).send())
        .await
        .map_err(|_| format!("fetch-bytes: {url} sent nothing for {} s", policy::IDLE_SECONDS))?
        .map_err(|err| format!("fetch-bytes: {url}: {err}"))?;
    if !response.status().is_success() {
        return Err(format!("fetch-bytes: HTTP {} for {url}", response.status().as_u16()));
    }
    if response.content_length().is_some_and(|n| n > policy::MAX_DOWNLOAD) {
        return Err(format!("fetch-bytes: {url} is larger than {} MB", policy::MAX_DOWNLOAD / 1024 / 1024));
    }
    let kind = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();

    let mut out = Vec::with_capacity(4 + kind.len() + response.content_length().unwrap_or(0) as usize);
    out.extend_from_slice(&(kind.len() as u32).to_be_bytes());
    out.extend_from_slice(kind.as_bytes());
    let mut body = response.bytes_stream();
    loop {
        let next = tokio::time::timeout(idle, body.next())
            .await
            .map_err(|_| format!("fetch-bytes: {url} sent nothing for {} s", policy::IDLE_SECONDS))?;
        let Some(chunk) = next else { break };
        let chunk = chunk.map_err(|err| format!("fetch-bytes: {url}: {err}"))?;
        if (out.len() + chunk.len()) as u64 > policy::MAX_DOWNLOAD + 4 + kind.len() as u64 {
            return Err(format!("fetch-bytes: {url} is larger than {} MB", policy::MAX_DOWNLOAD / 1024 / 1024));
        }
        out.extend_from_slice(&chunk);
    }
    Ok(Response::new(out))
}

#[derive(Serialize)]
pub struct SiteAnswer {
    status: u16,
    body: String,
}

/// One request to the site's API (docs/accounts.md), made here so that no
/// site's rules for web pages stand between the app and its own site, and so
/// the session token goes to the site alone: the address must be the site's
/// API (policy::require_site_api), redirects are not followed, and the app
/// names itself in `x-laisiangtho-app`. The answer comes back as it was sent,
/// status and text; what it means is the page's to say (app/services/account.js).
#[tauri::command]
pub async fn site_request(url: String, method: String, token: Option<String>, body: Option<String>) -> Result<SiteAnswer, String> {
    let url = policy::require_site_api(&url)?;
    let method = match method.as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        other => return Err(format!("site-request: {other:?} is not GET or POST")),
    };
    let app = policy::app_header(std::env::consts::OS, VERSION)
        .ok_or_else(|| format!("site-request: no name for this app on {} at {VERSION}", std::env::consts::OS))?;
    let wait = Duration::from_secs(policy::IDLE_SECONDS);
    let client = http()
        .user_agent(format!("Lai Siangtho/{VERSION}"))
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(wait)
        .timeout(wait)
        .build()
        .map_err(|err| format!("site-request: {err}"))?;
    let mut request = client.request(method, url.clone()).header("x-laisiangtho-app", app).header("accept", "application/json");
    if let Some(token) = token.as_deref() {
        request = request.bearer_auth(policy::require_token(token)?);
    }
    if let Some(body) = body {
        request = request.header("content-type", "application/json").body(body);
    }
    let response = request.send().await.map_err(|err| format!("site-request: {url}: {err}"))?;
    let status = response.status().as_u16();
    if response.content_length().is_some_and(|n| n > policy::MAX_SITE_ANSWER as u64) {
        return Err(format!("site-request: {url} answered with more than {} KB", policy::MAX_SITE_ANSWER / 1024));
    }
    let bytes = response.bytes().await.map_err(|err| format!("site-request: {url}: {err}"))?;
    if bytes.len() > policy::MAX_SITE_ANSWER {
        return Err(format!("site-request: {url} answered with more than {} KB", policy::MAX_SITE_ANSWER / 1024));
    }
    let body = String::from_utf8(bytes.to_vec()).map_err(|_| format!("site-request: {url} answered with something that is not text"))?;
    Ok(SiteAnswer { status, body })
}

/// Leave the app: the Android back button on the page that has nothing behind it.
#[tauri::command]
pub fn exit_app<R: Runtime>(app: AppHandle<R>) {
    app.exit(0);
}
