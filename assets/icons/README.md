# Icons

Every icon the builds ship comes from one source, `public/icons/icon.svg`: a lit candle in a dark disc, drawn on a 64-unit grid. The candle is filled white under the disc, so the mark reads on a dark surface as well as a light one; in a dark colour scheme the SVG swaps the two colours.

| File | Size | Used by |
|---|---|---|
| `assets/icon.png` | 1024 | the source of the app's icons for every system; the mark at 84 %, set in as desktop icons are |
| `assets/icons/ios.png` | 1024 | the source of the iOS icon: the same mark at 84 % on the disc's colour, edge to edge, with no transparent pixel (iOS rounds the corners) |
| `assets/icons/android-foreground.png` | 1024 | Android's adaptive icon, foreground layer: the disc about 53 % of the layer, so it fills four fifths of the circle a launcher shows |
| `assets/icons/android-background.png` | 432 | its background layer: the disc's colour, `#1a1a1a` (not drawn from the SVG) |
| `public/icons/favicon-32.png` | 32 | the web build's fallback favicon |
| `public/icons/icon-192.png`, `icon-512.png` | 192, 512 | the web manifest |
| `public/icons/icon-maskable-512.png` | 512 | the manifest's maskable icon: the mark at 80 % on the disc's colour, so the launcher's shape becomes the disc; the candle stays inside Android's safe zone |

The app's own icons — every desktop size, `.icns`, `.ico`, Android and iOS —
are made from these by Tauri's generator, as `assets/icons/app-icons.json`
describes (iOS on the disc's colour, Android from the two layers above), into
`targets/tauri/src-tauri/icons`:

```sh
npx tauri icon assets/icons/app-icons.json -o targets/tauri/src-tauri/icons
```

The mobile builds copy them into the projects Tauri generates; CI runs the
same command after `tauri android init`.

iOS is the exception. Apple refuses an app whose icon has any pixel that is
not fully opaque (ITMS-90717), and Tauri's generator, laying the transparent
`assets/icon.png` on the background colour, leaves the disc's edge a shade
short (alpha 254). So the iOS builds make their icons from the opaque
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
