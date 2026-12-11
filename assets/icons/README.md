# Icons

Every icon the builds ship comes from one source, `public/icons/icon.svg`: the Lai Siangtho mark, a closed Bible seen cover up with a red ribbon, lettered "the HOLY BIBLE … LAI SIANGTHO". The lettering is outlines (set in URW Bookman and Nimbus Roman), so the file draws the same where those fonts are not installed. The book has rounded corners and fills its square; the tile colour where a system cuts its own shape is `#757474`.

| File | Size | Used by |
|---|---|---|
| `assets/icon.png` | 1024 | the source of the desktop apps' icons: the book on nothing at 84 %, set in as desktop icons are |
| `assets/icons/ios.png` | 1024 | the source of the iOS icon: the book just past the edge on the tile colour, with no transparent pixel; iOS cuts its rounder corners inside the cover |
| `assets/icons/android-foreground.png` | 1024 | Android's adaptive icon, foreground layer: the book at half the layer, so all of it lies inside the circle a launcher may cut |
| `assets/icons/android-background.png` | 432 | its background layer: the tile colour |
| `public/icons/favicon-32.png` | 32 | the web build's fallback favicon |
| `public/icons/icon-192.png`, `icon-512.png` | 192, 512 | the web manifest |
| `public/icons/icon-maskable-512.png` | 512 | the manifest's maskable icon: the book at 62 % on the tile colour, inside the safe circle |

The app's own icons — every desktop size, `.icns`, `.ico`, Android and iOS —
are made from these by Tauri's generator, as `assets/icons/app-icons.json`
describes (Android from the two layers above), into
`targets/tauri/src-tauri/icons`:

```sh
npx tauri icon assets/icons/app-icons.json -o targets/tauri/src-tauri/icons
```

The mobile builds copy them into the projects Tauri generates; CI runs the
same command after `tauri android init`.

iOS is the exception. Apple refuses an app whose icon has any pixel that is
not fully opaque (ITMS-90717), and Tauri's generator, laying a transparent
source on a background colour, can leave an edge a shade short (alpha 254). So the iOS builds make their icons from the opaque
`assets/icons/ios.png`, and stop before building if any is not opaque:

```sh
npx tauri icon assets/icons/ios.png -o targets/tauri/src-tauri/icons
node scripts/png-alpha.mjs targets/tauri/src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset --opaque
```

After `icon.svg` changes:

```sh
npm run icons              # dry run: what would be written
npm run icons -- --apply   # draw them, and record the SVG's fingerprint
npm run icons -- --out DIR # draw them somewhere else, to look at first
```

The drawing is done by the Chromium the browser tests use (playwright-core),
so no image library is needed. `source.sha256` is the fingerprint of the SVG
the PNGs were drawn from; `test/icons.test.js` fails when the SVG has changed
and the PNGs were not drawn again.

The PNGs are committed rather than drawn during a build: a build would then
need a browser on every release runner, and two Chromium versions do not draw
identical pixels, so every build would report icons changed that nobody
changed.
