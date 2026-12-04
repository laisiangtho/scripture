//! The shell's decisions that need no window: which addresses are the app
//! itself, which addresses may be fetched or opened, how versions compare, and
//! what a save dialog offers. Kept apart from the commands so each rule is
//! tested on its own (`cargo test`).

use url::Url;

/// The largest file `fetch_bytes` downloads: a whole Bible zip is well under it.
pub const MAX_DOWNLOAD: u64 = 150 * 1024 * 1024;

/// A download that sends nothing for this long is given up.
pub const IDLE_SECONDS: u64 = 30;

/// Redirects followed before a download is given up.
pub const MAX_REDIRECTS: usize = 10;

/// Is `url` a page of the app being served from `base`?
///
/// Compared by scheme, host and port. The app is served from `tauri://localhost`
/// (macOS, Linux, iOS) or `http://tauri.localhost` (Windows, Android), and from
/// the dev server's address in development. A file dropped on the window, a
/// `data:` address, or another host is not the app, and the window does not go
/// there.
pub fn is_app_url(url: &Url, base: &Url) -> bool {
    let host = url.host_str().unwrap_or("");
    !host.is_empty()
        && url.scheme() == base.scheme()
        && Some(host) == base.host_str()
        && url.port_or_known_default() == base.port_or_known_default()
}

/// A navigation the page may make inside itself without being the app: the
/// empty document a print frame starts from.
pub fn is_blank(url: &Url) -> bool {
    url.scheme() == "about" && matches!(url.path(), "blank" | "srcdoc")
}

/// Only https leaves the app: links opened in the system browser, files
/// downloaded on the reader's behalf.
pub fn require_https(raw: &str, what: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|err| format!("{what}: {raw:?} is not an address ({err})"))?;
    if url.scheme() != "https" {
        return Err(format!("{what}: refusing {}, which is not https", url.as_str()));
    }
    Ok(url)
}

/// The sites that hold accounts: the live one, and the beta that store test
/// builds are pointed at.
pub const SITE_HOSTS: [&str; 2] = ["laisiangtho.com", "beta.laisiangtho.com"];

/// The largest answer `site_request` passes on; the API's are a few kilobytes.
pub const MAX_SITE_ANSWER: usize = 1024 * 1024;

/// An address of the site's API: https, one of the site's hosts on the
/// default port, and a path under /api/. The app's session token goes with
/// the request, so it goes nowhere else.
pub fn require_site_api(raw: &str) -> Result<Url, String> {
    let url = require_https(raw, "site-request")?;
    let host = url.host_str().unwrap_or("");
    if !SITE_HOSTS.contains(&host) || url.port().is_some() || !url.username().is_empty() || url.password().is_some() {
        return Err(format!("site-request: {} is not the Lai Siangtho site", url.as_str()));
    }
    if !url.path().starts_with("/api/") {
        return Err(format!("site-request: {} is not under /api/", url.path()));
    }
    Ok(url)
}

/// A session token as the site issues them, or an error; never sent malformed.
pub fn require_token(token: &str) -> Result<&str, String> {
    let ok = (20..=100).contains(&token.len()) && token.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if ok { Ok(token) } else { Err("site-request: the session token is not one the site issued".into()) }
}

/// How the app names itself to the site (`x-laisiangtho-app`):
/// `android/26.12.04+200`, its system and the version with its build.
pub fn app_header(os: &str, version: &str) -> Option<String> {
    let device = match os {
        "android" => "android",
        "ios" => "ios",
        "linux" | "macos" | "windows" => "desktop",
        _ => return None,
    };
    let (date, build) = version.rsplit_once('.')?;
    if version.split('.').count() != 4 || version_parts(version)?[3] == 0 {
        return None;
    }
    Some(format!("{device}/{date}+{build}"))
}

/// A version as four numbers: `yy.mm.dd.build` (`26.10.18.2`) or a release's
/// semver with the build in its metadata (`26.10.18+2`). A missing build is 0.
pub fn version_parts(text: &str) -> Option<[u64; 4]> {
    let (core, build) = match text.split_once('+') {
        Some((core, build)) => (core, Some(build)),
        None => (text, None),
    };
    let mut numbers = core.split('.').map(|p| p.parse::<u64>().ok());
    let mut parts = [0u64; 4];
    for slot in parts.iter_mut().take(3) {
        *slot = numbers.next()??;
    }
    parts[3] = match (numbers.next(), build) {
        (Some(n), None) => n?,
        (None, Some(b)) => b.parse().ok()?,
        (None, None) => 0,
        (Some(_), Some(_)) => return None,
    };
    if numbers.next().is_some() {
        return None;
    }
    Some(parts)
}

/// Is release `latest` newer than the running `current`? Part by part, as
/// numbers: 26.10.1 is newer than 26.9.30, and the second build of a day is
/// newer than the first, which plain semver (26.10.18 == 26.10.18) cannot say.
pub fn is_newer(latest: &str, current: &str) -> bool {
    match (version_parts(latest), version_parts(current)) {
        (Some(a), Some(b)) => a > b,
        _ => false,
    }
}

/// `26.10.18+2` → `26.10.18.2`: how a release's version is shown to a reader.
pub fn display_version(release: &str) -> String {
    match version_parts(release) {
        Some([y, m, d, b]) => format!("{y:02}.{m:02}.{d:02}.{b}"),
        None => release.to_string(),
    }
}

/// The type a save dialog offers, from the name being suggested: a Markdown
/// export as Markdown, not as text. `None` for a name with no extension.
pub fn save_filter(name: &str) -> Option<(String, String)> {
    let (_, ext) = name.rsplit_once('.')?;
    if ext.is_empty() || ext.len() > 8 || !ext.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return None;
    }
    let ext = ext.to_ascii_lowercase();
    let label = match ext.as_str() {
        "md" => "Markdown".to_string(),
        "txt" => "Text".to_string(),
        "json" => "JSON".to_string(),
        "html" => "HTML".to_string(),
        "csv" => "CSV".to_string(),
        other => other.to_ascii_uppercase(),
    };
    Some((label, ext))
}

/// The file name alone: a suggested name never chooses the folder.
pub fn file_name_only(name: &str) -> &str {
    name.rsplit(['/', '\\']).next().unwrap_or(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn only_the_sites_api_is_asked() {
        assert!(require_site_api("https://laisiangtho.com/api/me").is_ok());
        assert!(require_site_api("https://beta.laisiangtho.com/api/link/start").is_ok());
        for bad in [
            "http://laisiangtho.com/api/me",
            "https://laisiangtho.com/",
            "https://laisiangtho.com/apix/me",
            "https://evil.example/api/me",
            "https://laisiangtho.com.evil.example/api/me",
            "https://laisiangtho.com:8443/api/me",
            "https://user@laisiangtho.com/api/me",
            "not an address",
        ] {
            assert!(require_site_api(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_token_is_the_sites_shape_or_refused() {
        assert!(require_token("abcDEF123_-abcDEF123_-").is_ok());
        assert!(require_token("short").is_err());
        assert!(require_token("abcDEF123_-abcDEF123_-\r\nx-evil: 1").is_err());
    }

    #[test]
    fn the_app_names_itself_by_system_and_build() {
        assert_eq!(app_header("android", "26.12.04.200").as_deref(), Some("android/26.12.04+200"));
        assert_eq!(app_header("ios", "26.12.04.200").as_deref(), Some("ios/26.12.04+200"));
        assert_eq!(app_header("windows", "26.12.04.200").as_deref(), Some("desktop/26.12.04+200"));
        assert_eq!(app_header("freebsd", "26.12.04.200"), None);
        assert_eq!(app_header("ios", "26.12.04"), None);
    }

    #[test]
    fn the_apps_own_pages_are_the_app() {
        let base = u("tauri://localhost/index.html");
        assert!(is_app_url(&u("tauri://localhost/index.html"), &base));
        assert!(is_app_url(&u("tauri://localhost/assets/x.js?v=1#top"), &base));
        let win = u("http://tauri.localhost/index.html");
        assert!(is_app_url(&u("http://tauri.localhost/#/1/1"), &win));
        let dev = u("http://localhost:5174/");
        assert!(is_app_url(&u("http://localhost:5174/index.html"), &dev));
    }

    #[test]
    fn nothing_else_is() {
        let base = u("tauri://localhost/index.html");
        for other in [
            "file:///etc/passwd",
            "data:text/html,<p>x",
            "about:blank",
            "tauri://other/index.html",
            "https://localhost/",
            "javascript:alert(1)",
        ] {
            assert!(!is_app_url(&u(other), &base), "{other}");
        }
        let dev = u("http://localhost:5174/");
        assert!(!is_app_url(&u("http://localhost:5175/"), &dev), "another port");
    }

    #[test]
    fn a_print_frame_may_start_blank() {
        assert!(is_blank(&u("about:blank")));
        assert!(is_blank(&u("about:srcdoc")));
        assert!(!is_blank(&u("about:config")));
    }

    #[test]
    fn only_https_leaves_the_app() {
        assert!(require_https("https://ebible.org/x.zip", "fetch").is_ok());
        for bad in ["http://ebible.org/x.zip", "file:///etc/passwd", "javascript:alert(1)", "not a url", ""] {
            assert!(require_https(bad, "fetch").is_err(), "{bad}");
        }
    }

    #[test]
    fn versions_compare_part_by_part_as_numbers() {
        assert!(is_newer("26.10.01.4", "26.10.01.3"));
        assert!(is_newer("26.10.1", "26.9.30"), "not as strings");
        assert!(is_newer("26.10.18+2", "26.10.18.1"), "a release's build is in its metadata");
        assert!(!is_newer("26.10.18+1", "26.10.18.1"), "the running build is not offered to itself");
        assert!(!is_newer("26.10.01", "26.10.01.0"), "a missing build is 0");
        assert!(!is_newer("26.09.30.9", "26.10.01.1"), "older");
        assert!(!is_newer("garbage", "26.10.01.1"), "unreadable is never newer");
        assert!(!is_newer("26.10.18.1+2", "26.10.18.1"), "a build twice is unreadable");
    }

    #[test]
    fn a_release_is_shown_as_the_app_shows_its_own_version() {
        assert_eq!(display_version("26.10.18+2"), "26.10.18.2");
        assert_eq!(display_version("26.1.5"), "26.01.05.0");
    }

    #[test]
    fn a_save_dialog_offers_the_files_own_type() {
        assert_eq!(save_filter("psalm-23.md"), Some(("Markdown".into(), "md".into())));
        assert_eq!(save_filter("genesis-1.TXT"), Some(("Text".into(), "txt".into())));
        assert_eq!(save_filter("notes.xyz"), Some(("XYZ".into(), "xyz".into())));
        assert_eq!(save_filter("no-extension"), None);
        assert_eq!(save_filter("bad.ext!"), None);
    }

    #[test]
    fn a_suggested_name_never_chooses_the_folder() {
        assert_eq!(file_name_only("../../etc/passwd"), "passwd");
        assert_eq!(file_name_only("C:\\Users\\x\\a.md"), "a.md");
        assert_eq!(file_name_only("psalm-23.md"), "psalm-23.md");
    }
}
