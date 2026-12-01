# Releasing

A release is asked for by the commit that should be released. The workflow is
`.github/workflows/release.yml`; the check that reads the commit message is
`scripts/release-plan.mjs`.

## Making a release

```sh
node scripts/version.mjs --apply           # stamp yy.mm.dd.build
node scripts/release-plan.mjs "release:all"  # optional: what the push will do
git commit -am "release:all 26.09.29.10"
git push
```

| First line of the head commit | Result |
|---|---|
| `release:web …` | Tests, then the web build replaces <https://laisiangtho.github.io/> |
| `release:desktop …` | Tests, then installers for macOS, Windows and Linux, and the updater's `latest.json`, on a GitHub release tagged `v<version>` |
| `release:mobile …` | Tests, then a signed Android APK and AAB on the release, and a signed iOS build uploaded to App Store Connect (TestFlight) |
| `release:all …` | All three |
| anything else | No release; `check.yml` runs as on any push |

Only pushes to `master` release, and only the head commit's first line is read
— with a squash merge, the pull request title. The same choice is under
**Actions → release → Run workflow**.

What the workflow refuses, and why:

- **A stamp the files disagree about.** `app/version.js`, `package.json` and
  `tauri.conf.json` (its version and the stores' build number) are all written
  by `scripts/version.mjs --apply`; a release from files edited by hand would
  report one version and install another.
- **A desktop release while the updater has no real public key.** Installed
  copies check every update against that key; see *The updater's key* below.
- **A tag that already exists on another commit.** The desktop update check
  compares the latest release's tag with the running version, so a second
  release under one tag would be invisible to every installed copy. Restamp and
  push again. A tag on the *same* commit means that release is already made —
  GitHub occasionally delivers one push twice, and the second run waits until
  the first has published — so that run skips the desktop release with a notice
  and succeeds.
- **A missing secret.** Each job checks for the secrets it needs before
  building anything, and names the ones that are not set.

A release is a **draft** until everything planned is attached, then published
in one step. The updater reads `releases/latest/download/latest.json`, and
`releases/latest` never returns a draft, so no installed copy is offered an
update whose download is missing. A release with no desktop installers (a
`release:mobile`) is published without being marked latest, so `latest` always
has a `latest.json`. If a run fails part way, running it again reuses the draft.

## Artifacts

| Platform | Files | First run |
|---|---|---|
| Windows | NSIS installer `LaiSiangtho.win.x64.exe` (per user, no administrator rights) | Unsigned: SmartScreen warns; *More info → Run anyway*. |
| macOS | `LaiSiangtho.mac.universal.dmg` (Apple silicon and Intel in one), and `LaiSiangtho.mac.universal.app.tar.gz`, which the updater installs | Ad-hoc signed only, not notarized: refused on first open until *System Settings → Privacy & Security → Open Anyway*, or `xattr -cr "/Applications/Lai Siangtho.app"`. |
| Linux | `LaiSiangtho.linux.x64.AppImage`, `.deb`, `.rpm` | Nothing to allow. Needs WebKitGTK 2.40 or later (the `.deb` and `.rpm` depend on it by package). |
| Android | `LaiSiangtho.android.apk` (on the release; Android 8 or later) and `.aab` (for Google Play) | Allow installing from the browser or file manager it was opened in, for that one install. |
| iOS | Uploaded to App Store Connect; testers get it through TestFlight | — |

Files are named `LaiSiangtho.<os>.<arch>.<ext>`, with no spaces and no
version (`scripts/collect-bundles.mjs`, which also refuses a build that left a
format or a signature out). The tag carries the version, and the unchanging
names give each installer a link that always serves the newest release:

```
https://github.com/laisiangtho/lab/releases/latest/download/LaiSiangtho.win.x64.exe
```

The AppImage, the Windows installer and the macOS `.app.tar.gz` each come with
a `.sig`, their signature for the updater, and the release carries
`latest.json` (`scripts/updater-manifest.mjs`), which names them.

The release is titled with its tag (`v26.09.29.11`). Its notes are the commits
since the previous release tag, one line each with a short hash, leaving out
merges and the `release:` commits, followed by a collapsed paragraph on first
running an unsigned download (`scripts/release-notes.mjs`; run it locally to see
the notes the next release would get).

Linux formats:

- **AppImage** — one file for any distribution, built on Ubuntu 22.04 so that
  it runs there and on anything newer. The one Linux format that updates
  itself.
- **.deb / .rpm** — installed by the system's own installer, with a menu entry,
  an uninstaller and the WebKitGTK they need as a dependency. Their version
  carries the build of the day (`26.10.18+2`), which dpkg and rpm order after
  the day's earlier builds, so a second build on one day installs as an
  upgrade. The updater leaves them to the package manager and offers the
  release page instead.

The Electron build's portable `.exe` and Linux `.tar.gz` are gone: Tauri makes
neither, and an installed copy that updates itself does what both were for.

Icons are generated by Tauri from `assets/icons/app-icons.json`
(`assets/icons/README.md`). The `.deb` and `.rpm` install them into the
hicolor theme and a launcher entry named `Lai Siangtho.desktop`, which the
AppStream file names as its launchable.

Window frame: section 9 of `docs/architecture.md`, *Window*.

## Uninstalling

| Installed from | Removed by |
|---|---|
| `.deb` | The software centre (App Center, GNOME Software, Discover), or `sudo apt remove lai-siangtho` |
| `.rpm` | The software centre, or `sudo dnf remove lai-siangtho` |
| AppImage | Deleting the file |
| Windows | *Settings → Apps → Installed apps → Lai Siangtho → Uninstall* |
| macOS | Dragging *Lai Siangtho* from Applications to the Bin |
| Android, iOS | As any app |

Software centres list the `.deb` and `.rpm` only because the packages install
`assets/linux/org.laisiangtho.app.metainfo.xml` into `/usr/share/metainfo`;
without it the app has no page there and no Uninstall button.

None of these removes the reader's own library (translations, notes,
settings), which the webview keeps in the app's data folder, named by its
identifier `org.laisiangtho.app` — `~/.local/share/org.laisiangtho.app` on
Linux, `%LOCALAPPDATA%\org.laisiangtho.app` on Windows, under
`~/Library/WebKit/org.laisiangtho.app` on macOS — so a reinstall finds it
again. The Electron build's library (`~/.config/Lai Siangtho` and the like) is
not read by this app; a reader moving across exports from the old app
(*Settings → Your material*) and imports into the new one.

## One-time setup: building on Linux

The app is built against the system's WebKitGTK:

```sh
sudo apt-get install libwebkit2gtk-4.1-dev librsvg2-dev libxdo-dev build-essential file
```

and Rust 1.90 or later (`rustup`). CI installs the same.

## One-time setup: the updater's key

Every desktop update is checked against a public key built into the app, and
signed in CI with the matching private key. A key that is lost can never be
replaced for copies already installed: they would refuse every later update,
and their readers would have to download the app again by hand. Keep the
private key and its password somewhere safe outside GitHub as well.

1. **Generate the pair** (once, on your own machine):

   ```sh
   npx tauri signer generate -w ~/.tauri/lai-siangtho.key
   ```

   It asks for a password and writes `lai-siangtho.key` (private) and
   `lai-siangtho.key.pub` (public).

2. **Public key into the app.** Paste the contents of `lai-siangtho.key.pub`
   (one line of base64) into `targets/tauri/src-tauri/tauri.conf.json` as
   `plugins.updater.pubkey`, replacing the placeholder, and commit it.
   `scripts/release-plan.mjs` refuses a desktop release until this is done.

3. **Private key into this repository's secrets.** In `laisiangtho/lab`:
   *Settings → Secrets and variables → Actions*: `TAURI_SIGNING_PRIVATE_KEY`
   (the contents of `lai-siangtho.key`) and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

## One-time setup: Android signing

Android installs an update only when it is signed with the same key as the
installed copy; this key is the app's identity for as long as it exists.

1. **Make the upload keystore** (once; JDK's `keytool`):

   ```sh
   keytool -genkey -v -keystore ~/lai-siangtho-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload
   ```

2. **Secrets** in `laisiangtho/lab`: `ANDROID_KEYSTORE_BASE64` (the output of
   `base64 -w0 ~/lai-siangtho-upload.jks`), `ANDROID_KEY_ALIAS` (`upload`), and
   `ANDROID_KEY_PASSWORD` (the one password `keytool` asked for, used for both
   the store and the key).

The release job generates the Android project (`tauri android init`), signs it
with `scripts/android-signing.mjs`, which reads these from the environment and
writes nothing secret into the project, and builds the APK and AAB.

Google Play: the app is the existing listing `com.laisiangtho.bible`, first
published from the earlier Flutter app; `targets/tauri/src-tauri/tauri.android.conf.json`
gives the Android build that identifier, so each release is an update to it.
Play App Signing holds the signing key. The upload key is this keystore: the
listing's upload key was reset to it (Play Console → *App integrity → App
signing → Request upload key reset*, with the certificate from
`keytool -export -rfc -keystore ~/lai-siangtho-upload.jks -alias upload -file upload.pem`).
Uploads to Play are by hand: the `.aab` on the release, under *Testing →
Internal testing*.

The desktop builds keep `org.laisiangtho.app`; only the store builds take the
existing listings' identifiers.

## One-time setup: iOS signing and TestFlight

Requires the Apple Developer Program. In the Apple Developer site and App Store
Connect:

1. The **App ID** `zotune.willsol.zo.laisiangtho`: the existing App Store
   listing, first published from the earlier Flutter app.
   `targets/tauri/src-tauri/tauri.ios.conf.json` gives the iOS build that
   identifier, so each upload is a new build of that listing.
2. An **Apple Distribution certificate** as `.p12` with a password. Without a
   Mac, OpenSSL makes it: a key and a signing request
   (`openssl req -new -newkey rsa:2048 -nodes -keyout distribution.key -out distribution.csr -subj "/CN=Lai Siangtho"`),
   the request uploaded under *Certificates → + → Apple Distribution*, and the
   downloaded `distribution.cer` joined with the key
   (`openssl x509 -inform DER -in distribution.cer -out distribution.pem`, then
   `openssl pkcs12 -export -legacy -inkey distribution.key -in distribution.pem -out distribution.p12`;
   `-legacy` keeps the file readable by macOS's keychain, which the build
   imports it into).
3. An **App Store provisioning profile** for the App ID and that certificate.
4. An **App Store Connect API key** (*Users and Access → Integrations*), role
   *App Manager*; download the `.p8` once.

Secrets in `laisiangtho/lab`:

| Secret | Value |
|---|---|
| `IOS_CERTIFICATE` | `base64 -i distribution.p12` |
| `IOS_CERTIFICATE_PASSWORD` | the `.p12`'s password |
| `IOS_MOBILE_PROVISION` | `base64 -i profile.mobileprovision` |
| `APPLE_DEVELOPMENT_TEAM` | the team ID (ten characters) |
| `APPLE_API_KEY_ID` | the API key's ID |
| `APPLE_API_ISSUER` | the issuer ID shown above the keys |
| `APPLE_API_PRIVATE_KEY` | the contents of the `.p8` |

The release job generates the Xcode project (`tauri ios init`), builds and
signs with the certificate and profile (the Tauri CLI reads the first three
secrets), exports for App Store Connect, and uploads with `xcrun altool`.
Each build's number is the stamp's `yymmddbb`, which App Store Connect requires
to grow.

## One-time setup: the web deploy key

The web build is pushed to a different repository,
`laisiangtho/laisiangtho.github.io`. The token every workflow run receives
(`GITHUB_TOKEN`) is created automatically and needs no setup, but it can only
write to the repository the workflow runs in. A deploy key grants write access
to exactly one repository and nothing else.

1. **Generate a key pair** on any machine. No passphrase: the workflow has no
   way to enter one.

   ```sh
   ssh-keygen -t ed25519 -N "" -C "lab release → laisiangtho.github.io" -f pages_deploy
   ```

   This writes `pages_deploy` (private) and `pages_deploy.pub` (public).

2. **Public half on the site repository.** In `laisiangtho/laisiangtho.github.io`:
   *Settings → Deploy keys → Add deploy key*. Title `lab release`, paste the
   contents of `pages_deploy.pub`, tick **Allow write access**, add.

3. **Private half on this repository.** In `laisiangtho/lab`:
   *Settings → Secrets and variables → Actions → New repository secret*. Name
   `PAGES_DEPLOY_KEY`, paste the whole of `pages_deploy`, including the
   `-----BEGIN` and `-----END` lines.

4. **Delete both local files.** GitHub holds the only copies that are needed;
   a lost key is replaced by generating a new pair and repeating steps 2–3.

5. **Pages on the site repository.** In `laisiangtho/laisiangtho.github.io`:
   *Settings → Pages → Build and deployment*: source **Deploy from a branch**,
   branch **master**, folder **/ (root)**.

6. **Workflow permissions on this repository.** In `laisiangtho/lab`:
   *Settings → Actions → General → Workflow permissions*. The workflow asks for
   `contents: write` itself only in the jobs that create the release; if the
   organisation restricts workflows to read-only and forbids raising it,
   release creation fails with a 403 and this setting is the cause.

The first `release:web` after this replaces the site's contents with the build,
keeping only `LICENSE` and a `CNAME` if one is added later. A custom domain is
set by adding that `CNAME` to the site repository by hand; the deploy leaves it
in place.

## Signing later

- **macOS:** with a Developer ID Application certificate, pass it to the
  *Build* step as `APPLE_CERTIFICATE` (base64 `.p12`) and
  `APPLE_CERTIFICATE_PASSWORD`, set `bundle.macOS.signingIdentity` in
  `tauri.conf.json` to the certificate's name instead of `"-"`, and add
  notarization (`APPLE_API_KEY`, `APPLE_API_ISSUER`, `APPLE_API_KEY_PATH`,
  the same API key as for TestFlight). The release-note paragraph about
  quarantine then goes.
- **Windows:** a code-signing certificate, through
  `bundle.windows.certificateThumbprint` or a `signCommand` (Azure Trusted
  Signing and the like). SmartScreen's warning fades as the signed installer
  builds a reputation.
