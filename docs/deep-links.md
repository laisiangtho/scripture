# Links into the app

Every place that names a passage, an invite or a page can be reached by a
link, and the same link works on the website, on the desktop and on a
phone, opening the installed app where there is one.

## Addresses

| Address | What it opens |
|---|---|
| `/john/3/16`, `/john/3/16-18`, `/john/3`, `/1-samuel/17` | a passage |
| `/g/{code}` | a group invite (the page at `/?g={code}`) |
| `/gi/{token}` | an emailed group invite (`/?gi={token}`) |
| `/?doc=groups`, `/?doc=account` | a page of the app |
| `#/43/3/16` | a passage, the page's own address (still read everywhere) |
| `laisiangtho://john/3/16` | a passage, from anything on the same computer or phone |

A book is its English name, lower case, hyphens for spaces
(`shared/passagepath.js`): the one spelling every reader of an address can
read whatever language the app is in. Read back, any of the canon's
abbreviations (`/gen/1`, `/jn/3/16`), the book's number (`/43/3/16`),
`psalms`, and `3:16` are taken too; the website settles them on the
passage's own address with a 301.

*Copy link* (a verse's menu, a passage's right-click menu) gives
`https://laisiangtho.com/john/3/16` from the apps, and the page's own
origin on the website. A copy of the page elsewhere (GitHub Pages, a local
server) gives `#/43/3/16`, which is all such a host can answer.

## The website (worker/routes/applinks.js)

- A passage address is answered with the app's page, its title and preview
  tags set to the passage ("John 3:16 · Lai Siangtho"), so a link pasted into
  a message previews as the passage. The page's own files are asked of the
  site's root.
- The page takes the address in before anything else (`app/shell/entry.js`)
  and sets the address bar back to `/#/43/3/16`, so everything it asks for by
  a relative address is found where it always was.
- `/.well-known/apple-app-site-association` and
  `/.well-known/assetlinks.json` tell iOS and Android which app may open the
  passage and invite addresses. The site's own pages (`/link`, `/account`,
  `/contact`) are not among them: they stay in the browser.

## The apps (targets/tauri)

`tauri-plugin-deep-link` (configured in `tauri.conf.json`, `plugins.deep-link`):

- **Android** App Links and **iOS** Universal Links for laisiangtho.com and
  beta.laisiangtho.com, the paths listed being the same list the website
  associates (a test keeps the two equal).
- `laisiangtho://` on every system.
- On Linux and Windows a link that starts a second copy goes to the first
  (`tauri-plugin-single-instance`, feature `deep-link`), and the window comes
  forward.

The shell keeps the links it is handed (`src/links.rs`) until the page asks
(`take_links`), and tells the page when more arrive (`lai-links`). The page
sends each to `shell.openLink`: a passage opens, an invite opens Groups on
it, a page opens; anything else https goes to the browser.

## What is needed outside this repository

1. **Android:** the SHA-256 fingerprint of the app's signing certificate,
   from Play Console → *Test and release* → *App integrity* → *App signing*
   (the *App signing key certificate*; add the upload key's as well to test
   builds signed with it). Set it in `wrangler.toml` as `ANDROID_CERT_SHA256`
   for beta and live, commas between several. It is public. Until it is set,
   `assetlinks.json` answers 503 and says so, and Android opens the links in
   the browser.
2. **iOS:** the App ID `zotune.willsol.zo.laisiangtho` needs the *Associated
   Domains* capability (developer.apple.com → Identifiers), and the
   provisioning profile used by the build must be made again after it is
   turned on. The plugin writes the `applinks:` entitlements from
   `tauri.conf.json`.
3. **Live:** laisiangtho.com answers these addresses once the live site runs
   this Worker. Until then, links copied in the apps point at a site that
   does not know them yet; beta.laisiangtho.com does.

## Checking it

- Website: open `https://beta.laisiangtho.com/john/3/16`; paste it into a
  message to see the preview.
- `curl https://beta.laisiangtho.com/.well-known/apple-app-site-association`
- Android, once the fingerprint is set:
  `adb shell pm get-app-links com.laisiangtho.bible` shows the domains
  `verified`; `adb shell am start -a android.intent.action.VIEW -d https://beta.laisiangtho.com/john/3/16`
  opens the app.
- iOS: Apple fetches the association through its CDN
  (`https://app-site-association.cdn-apple.com/a/v1/beta.laisiangtho.com`);
  a link in Notes or Messages, long-pressed, offers *Open in Lai Siangtho*.
- Desktop: `xdg-open laisiangtho://john/3/16` (Linux), `start laisiangtho://john/3/16` (Windows), `open laisiangtho://john/3/16` (macOS).
