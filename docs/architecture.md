# Lai Siangtho — Phase 2 Architecture

Status: the Phase 1 feature set and its shell behaviour are ported, and Phase 2 now goes past them (26.09.26.4) — see docs/README.md for commands and layout. Phase 1 single-file `index.html` is preserved as git tag `v0.2.0`; Phase 2 intentionally drops the single-file / no-build-tools constraint.

Targets: web (PWA over HTTPS) and the app (Tauri: Windows, macOS, Linux, Android, iOS), sharing one UI codebase. The app replaced an Electron desktop build on 2026-11-30; section 9 says why and what changed.

Beyond Phase 1, this build adds: a settings page features contribute their own rows to; a ribbon the reader arranges; palette verbs (`note ps 23:1-6`, `find mercy`); taking a passage out as Markdown, a citation or a printed sheet; verse cards drawn from templates the reader owns; study projects, which hold the passages a sermon or a lesson is made from; a public "Data and formats" document; and a first-run screen. Sections 3c-ii, 3c-iii, 3d-ii, 3d-iii, 3d-iv and 9e cover them.

---

## 1. Data contracts

Three data sources exist. Their **structure is frozen** (other applications consume them); content may change.

| File | Role | Source of truth |
|---|---|---|
| `category.json` | Canonical skeleton: testaments, sections, 66 books, chapter counts (`clue.c`), verse counts (`clue.v`), grouping (`guide`, `@guide: "testament.section.book"`), English names/abbr | Bundled in `public/` |

The canon is what every file is *measured* against, never a limit on what is
*shown*: the reading surface and the parallel alignment are built from the
verses a file actually holds, so a chapter with one more verse than the canon
renders whole, in one column or four. Four chapters where published editions
carry a verse this canon did not — 1 Chronicles 19, 2 Chronicles 13, 3 John and
Revelation 12 — were corrected, and a test pins them: they are the difference
between a true report and a chapter reported short for agreeing with its own
tradition.
| `book.json` | Catalog of available translations | **Remote** `https://raw.githubusercontent.com/laisiangtho/bible/refs/heads/master/book.json`; bundled copy is a first-run seed only |
| `json/{identify}.json` | One translation (e.g. `tedim1932.json`) | Remote `https://raw.githubusercontent.com/laisiangtho/bible/refs/heads/master/json/{identify}.json`; never bundled |

### 1.1 Catalog (`book.json`)

- Remote shape: `{ name, updated, version, book: [...], collection }`. Only `book[]` is app content; `updated` (ISO timestamp) and top-level `version` (integer, e.g. `260`) are used for change detection. `name` and `collection` are ignored by the app.
- Bundled `public/book.json` is currently a bare array (12 entries) — a different shape from remote (64 entries). A remote catalog, once fetched, **fully replaces** the local one.
- The catalog parser accepts exactly two known shapes (remote object, legacy bare array) and throws a descriptive error on anything else. Preferred end state: bundled copy regenerated as a trimmed snapshot of the remote object so only one shape exists.
- Entry `version` types are inconsistent (remote: 62 integers, 2 strings — `jwmynwt`, `bbe1949`; bundled: all strings). Versions are normalised with `Number()`; a non-numeric result is a validation error, not a silent pass.
- Entry fields: `identify, name, shortname, year, language{text, textdirection, name}, version, description, publisher, contributors, copyright`.

### 1.2 Translation file

Top level: `info, note, digit, language, testament, story, book`.

- `info.identify` must equal the requested identify; `info.version` (integer) is compared with the catalog entry `version` for update detection. For `tedim1932` both are `3`.
- `book[id].info` — localized `name, shortname, abbr[], desc`. Localization is incomplete in places (e.g. Tedim Isaiah: `name: "Isaiah"`, `abbr: []`).
- `book[id].chapter[c].verse[v]` — `{ text, title?, ref?, merge? }`.
- `story[book][chapter][verse]` — pericope heading `{ text, ref }`, `ref` in OSIS-like form (`Gen.1.1,Gen.2.25`).
- Size: full Tedim is 5.2 MB raw, 1.4 MB gzip on the wire. Raw host sends `access-control-allow-origin: *`, `cache-control: max-age=300`, and an `etag`.

### 1.3 Variations across published translations

Measured on tedim1932, niv2011, judson1835, ddb1931, bbe1949, jwmynwt, mizo1917; all parse under the validator.

- `jwmynwt` publishes `title`, `ref`, `merge` on every verse, mostly as `""`; empty strings are normalised to absent.
- `book[].topic` is `{}` or `[]`; unused.
- `bbe1949` has `info.version: "1"` (string).
- `ddb1931` has 1,039 merges and 153 chapters that differ from `category.json` verse counts; `bbe1949` 96.
- `info.shortname` can be `""` (jwmynwt); localised book names are sometimes English (mizo1917, niv2011).
- Parse time in Node: 50–170 ms per full translation.

### 1.3-b Overlays

Data that belongs to a translation without being in its file: the catalog
repository keeps `strongs/{identify}.json` (a Strong's number for each word
of each verse) and `refs/{identify}.json` (a reference line for each verse),
each folder with an `index.json` of what exists. `core/overlay.js` holds the
format and `applyOverlays`.

- **Where they go on.** In the install worker, onto the parsed master before
  it is validated: numbers are written into the verse text in the inline
  notation (`word{H430}`), a reference line is set on a verse that has none of
  its own. Everything downstream — the reading, search, export, the word
  study, the lemma index — sees a translation that happens to be tagged.
- **What is refused.** A verse entry carries the hash of the text it was made
  for; a verse whose text has changed, or that is not in the file, keeps the
  master's text and is counted. The count is said when it is not zero.
- **Which are laid on.** `library.install(identify, { overlays })`. Left to
  itself an install takes what the translation already has and whatever else
  is offered that is not a draft (`review: false`). A draft is only ever added
  by being asked for: the Library says it is available, offers it once the
  translation is installed, explains it in a confirmation, and marks the row
  afterwards. Taking one off is the same install without it, so the master's
  text comes back from the master and not from stripping.
- **What is kept.** The installed record's `overlays`: per kind, the version,
  whether it is a draft, the verses applied and refused, the method and the
  sources, which the translation's information shows (the sources ask to be
  named). The indexes are fetched with the catalog and kept beside it; a
  device whose catalog is fresh but has no index on record fetches them at
  once. An overlay newer than the one installed makes the row an update.
- Catalog translations only: an imported translation has no file to match.

### 1.3-a Faults a file is read past

Nine of the catalog's 64 files (measured 2 October 2026) were refused
outright, for faults that leave most of the file perfectly readable. The
validator now reads past these, keeps what can be read, and records each as
a diagnostic (`FAULTS` in `core/translation.js`); wrong types and unknown
keys are still errors.

| fault | what the file has | what the app does |
|---|---|---|
| `outside-canon` | a book numbered past 66 (web2000, 37, 303, 42, 416, matu2009: names only, no chapters) | the book is left out |
| `names-unaligned` | books outside the canon, or books with no `info` | the file's book names are not taken; the canon's are shown |
| `copied-book` | a book whose first chapter is word for word an earlier book's (2530: 42 books filled with Genesis; matu2009: two) | the book is left out, and so counts as absent |
| `empty-verse` | a verse with no `text` (2486, Mark 11:26) | the verse is left out |
| `merge-overlap` | a verse joined to verses that are also given on their own (294, Mark 16:9) | the join is dropped, the verses kept |

`names-unaligned` is the one that is not obvious. In those files the list of
names is the edition's own — with Tobit, Judith and the rest in among the
others — written down the slots in order, while the text sits in the canon's
slots: web2000's slot 40 is named *Tobit* and holds Matthew. Taking the names
would mislabel most of the New Testament, so none are taken. For 37 the
names do line up (its extra names come after the 66) and are dropped all the
same; telling the two cases apart would need knowing every language's book
names.

The faults are counted by kind on the installed record
(`diagnostics.faults`) and, by `scripts/catalog-content.mjs`, in the catalog
entry (`content.faults`), so the Library marks such a translation before it
is downloaded and after; the mark says which, in words, when pressed. The
real remedy is in the files, and the marks go when the files are mended.

### 1.4 Verse fields (measured on full `tedim1932.json`)

| Field | Count | Meaning |
|---|---|---|
| `text` | 30,715 | Verse text |
| `ref` | 3,235 | Cross-references, localized form: `Pian 22:2; La 2:7; Mat 3:17; 12:18`, `Mat 7:28-29` |
| `title` | 2,329 | Section sub-heading shown before the verse |
| `merge` | 272 | String: last verse number included in this verse. Covered verse keys are absent. |

- `merge` spans: +1 (235), +2 (19), +3 (8), +4 (2), +6 (4), +9, +11, +14, +26 (one each). Alignment must handle wide spans.
- Versification differs from `category.json` in 4 Tedim chapters: 1 Chr 19 (20 vs 19), John 7 (52 vs 53, 7:53 absent), 3 John 1 (14 vs 15), Rev 12 (17 vs 18). `category.json` drives navigation, not rendered rows.

---

## 1b. Language packs

`lang/iso-{code}.json` in the catalog repository names one language's
testaments, books (84, deuterocanon included), sections and digits, and carries
a `locale` block of interface strings. Packs are keyed by **ISO 639-3**.

The two-vs-three character problem solves itself *for packs*: `book.json` uses
639-1 (`da`, `my`), but the translation files carry 639-3 in
`info.language.name` (`dan`, `mya`, `ctd`), so the pack key comes from the
translation and no mapping is needed. A two-letter code names no pack and is not
requested.

It does not solve itself for the browser. `lang="mya"` matches no `:lang(my)`
rule, tells the line breaker nothing, and is not the tag a speech engine
answers to — a Burmese voice calls itself `my-MM`. `core/langcode.js` is the
one place that maps between them, and it turns out the browser already knows
how: CLDR carries the 639-3 → 639-1 equivalences as locale aliases, and
`Intl.Locale` applies them while canonicalising (`mya → my`, `nob → nb`,
`cmn → zh`, `tgl → fil`). A code that stays three letters after that has no
two-letter form, which is a fact about the language rather than a lookup that
failed — and is very nearly the same set of languages no device ships a voice
for. `EXTRA` in that module is for what CLDR misses and is kept deliberately
short: a hand-maintained copy of a standard is a copy that goes wrong quietly.

`parseTranslation` applies it once, so `info.language.code` is the tag
everything downstream uses, and `info.language.iso` is kept rather than
discarded for anything that needs to know which of the two it is holding.

Every name the reader sees resolves in one order:

```
the translation file  →  the language pack  →  category.json (the canon, English)
```

The translation wins because it is the edition in front of the reader; the pack
fills in what that file omits; the canon is the last resort — and, being always
English, is also what every localised control offers as its accessible name.

Packs are cached in the records store (`lang:{code}`) and read from there on
later runs, so names never depend on being online; a cached pack older than 30
days is used immediately and re-fetched in the background. A missing pack is
normal, not a failure.

A pack's `locale` block (interface strings) is not read: those keys are the
upstream app's, not this one's. The interface is translated here instead — see
*Interface languages* below.

### Interface languages

Menus, buttons and messages come from two places; scripture and book names
are the translation's and the pack's, whatever the interface speaks.

- **Built in:** English and Norwegian, `app/shell/locales/{en,nb}.js`, part
  of the app.
- **Fetched when chosen:** every other language — Burmese (`my`) and Zolai
  (`ctd`) at present — from the catalog repository's `locale/` folder
  (`core/locale.js`, `services/locales.js`). Their sources are this
  repository's `locale/<code>.json`; `scripts/locale.mjs` checks them, writes
  `locale/index.json` (what is offered, with a fingerprint of each file) and
  copies both into a checkout of the catalog repository.

English is the source, and `test/locales.test.js` holds every other language
to it, built in or not: the same keys, the same placeholders (as a set — a
language with one plural form writes `{n}` once), plural forms as the
language is written (`singular|plural` for Norwegian; one form for Burmese
and Zolai, declared by the file as `forms: 1`, since `Intl.PluralRules` knows
nothing of Zolai), and fewer than 8% of strings identical to English.

- **Which language.** `settings.locale` is the reader's choice, or null to
  follow the device: the first of `navigator.languages` the app has *on the
  device*, with any Norwegian (no, nb, nn) reading Bokmål, and English last.
  It is applied at the start of `start()` from the device alone — so even the
  screen of last resort speaks it — and again once settings and the fetched
  languages kept in the `locales` store are read, before any feature
  registers, since command titles and pane names are read once. Changing it
  saves, waits for the write, and restarts the interface (`ctx.locales.use`).
- **Fetching.** Settings lists what is on the device and, once the index
  answers, what can be had, in one list under two headings — a list, because
  a row of buttons holds two languages and not twenty. Choosing one of those
  fetches it, keeps it, then restarts; a failure is said and nothing changes.
  From then on a start reads it from the device and needs no network.
  `tendLocale` in `boot.js` looks after the rest once the app is up: a chosen
  language that is not here (a backup restored on a new device, or a build
  that used to carry Burmese) is fetched and the switch offered, or the
  reason English is showing is said; a fetched language in use is refreshed
  for the next start when the index has a different fingerprint; and a
  device whose first language the repository has and the app does not is
  offered it, once.
- **Behind the app.** A device's copy may be older than the app. A key it
  lacks is shown in English, and Settings says how many there are; the
  repository's test is what keeps the published files complete.
- **Named in themselves.** Settings lists *English, Norsk bokmål, မြန်မာ,
  Zolai*: the list is read by somebody looking for their own language. A
  translation not yet checked by a native speaker is marked `review` and
  Settings says so; Burmese and Zolai are.
- **Dates too.** Every date the interface writes goes through `when` in
  `i18n.js` (`date`, `time`, `dateTime`, `ago`) in the interface language; the
  browser's own locale put Norwegian dates inside a Burmese interface. A
  language the platform has no date formats for (Zolai) gets the platform's
  default.
- **Not translated:** the *Data and formats* document, whose prose documents
  JSON keys that stay English (its header says why), and the palette's verbs
  (`go`, `find`, …), which are what the parser reads.
- **Size.** English and Norwegian load with the app, since `L()` is
  synchronous and everything reads it at build time. Burmese was a fifth of
  the main chunk (three bytes a character); fetched, it costs only those who
  read it.

## 2. Cross-reference resolution

- Translation files are **not** edited (a content change forces every consuming application to treat the file as modified).
- Resolution table per translation = translation `book[].info` (`name`, `shortname`, `abbr[]`) ∪ `category.json` `book[].info` (`name`, `shortname`, `abbr[]`).
- Measured on Tedim: 4,935 book-prefixed references, **1,488 (≈30%) unresolved** with that union. Top misses: `Thkna` 339, `Siam` 218, `Mang` 212, `Sawl` 183, `2Khang` 105, `2Kum` 97, `1Kum` 95, `1Kor` 63, `1Khang` 56, `Efe` 41.
- Gap closer: an **app-owned alias overlay**, one file per translation (`app/core/aliases/{identify}.json`, `{ "Siam": 3, "Mang": null, ... }`), applied before the two sources above. Neither `category.json` nor translation files change. `null` declares a known token without a confirmed mapping.
- Overlay maintenance: `scripts/aliases.mjs` (Node standard library; reuses `app/core` so the tool and the app share one parser). Dry-run by default; `--apply` writes. A mapping is written only when the token prefixes exactly one book name among books with a matching ordinal **and** ≥95% of cited chapter:verse locators fit that book; everything else is written as `null`.
- Tedim result: 69.5% resolved without overlay → 92.7% with it (`Mang` → 66 confirmed). `Thkna` and `Thna` remain `null`: the citations fit both Deuteronomy and Judges, so they stay plain text rather than risk a wrong link.
- Within a layer, primary names (name, shortname) outrank abbreviation variants: `category.json` lists "I Sa" for 1 Samuel, which normalises to "isa", the shortname of Isaiah.
- Grammar handled (measured on Tedim, Mizo, Judson): `;` separators; the Myanmar section mark `၊` as separator after a number; continuation parts inherit the previous book (`Mat 4:23; 9:35`); `:` and `.` chapter-verse separators (`24:14`, `24.14`); verse, chapter and chapter:verse ranges; comma lists; cross-book ranges (`1Sam 16:1-1Kum 2:11`); single-chapter books citing verses only (`File 10-12`); native digits via the translation's `digit` table; zero-width spaces inside tokens; trailing note words (`Thulu`).
- Unresolved parts render as plain text with the reason in a tooltip — never dropped, never fatal to rendering.

---

## 3. Storage

| Option | Decision |
|---|---|
| localStorage | Rejected — ~5 MB cap, synchronous, strings only |
| **IndexedDB** | **Chosen** — quota is a large share of free disk; available in workers; atomic transactions |
| OPFS | Deferred — same quota/eviction as IndexedDB; only worthwhile for SQLite-WASM full-text search later |
| File System Access API | Rejected as primary — Chromium only, permission prompts |
| Files in the app's data folder, through the shell | Deferred — only if iOS's limits on a webview's storage prove too small for whole translations (section 9, *Engines*) |

Layout:

- Store `translations`: key `identify` → `{ info, note, digit, language, testament, story, books: {id → info}, version, installedAt, bytes, stats, diagnostics }`.
  `stats` is what the file holds (books, chapters, verses, merges, titles, refs); `diagnostics` is `{ total, items }` — where the file departs from the canon, capped at 400 entries so a translation missing most of the canon cannot bloat the record. Both are shown in the translation information popover and summarised on the library row, and the whole report can be saved as JSON.
- Store `settings`: key `'current'` → the persisted settings (see 3b).
- Store `chapters`: key `[identify, book, chapter]` → verses as published, normalised only where the data is inconsistent (empty optional strings removed, `merge` stored as a number).
- Install / update: a worker fetches, validates, splits and writes everything in **one readwrite transaction**; the previous copy remains until the new one commits.
- `navigator.storage.persist()` requested on first install. Safari evicts script-writable storage after 7 days of no interaction for non-installed sites; installed PWAs are exempt.
- UI shows per-translation size and "Remove offline copy".
- The app uses the same IndexedDB code; Tauri serves the page from its own origin (`tauri://localhost`, or `http://tauri.localhost` on Windows and Android), never `file://`.

---

## 3b. Settings and transfer

- Persisted settings (IndexedDB store `settings`, schema v2): `translation`, `book`, `chapter`, `parallel`, the chrome flags, and the typography — including `uiSize`, the interface's own text size, from which the whole interface ramp and the heights of the controls in it are derived. Validated and clamped against `category.json` on every read and write; unknown keys are an error.
- Writes are coalesced (250 ms) because chapter stepping fires rapidly.
- `boot` seeds the session state from settings and writes back only the persisted subset, so features may keep other state without it being stored.
- Export envelope: `{ app, schema, exportedAt, settings, library: { catalog, translations[] } }`. Translation text is excluded by design; import restores state and offers to re-download the listed translations.
- Import refuses a foreign `app` or an unsupported `schema` with a message naming both.
- Transfer uses plain browser APIs (`Blob` download, `<input type=file>`), shared by both targets; native OS dialogs remain a platform capability.

## 3c. Search, notes and bookmarks

- **Search**: no install-time index. A worker reads `chapters` a page of a hundred at a time (`getAll` over a key range) and streams matches in batches; a newer query cancels the older one between pages. Measured in Chromium on the full data (5.2 MB, 1,189 chapters, 31k verses): one translation ≈ 0.2 s in the worker, 0.6 s to a settled screen; three ≈ 1.1 s and 1.3 s. An inverted index would cut query time at the cost of build time and storage; revisit if the wait becomes a problem.
- **Matching** (`core/search.js`): words ANDed, `"phrases"` literal, case and Latin-accent folding only (Myanmar, Arabic and Hebrew marks are meaning-bearing and kept). Fold positions map back to the original string so highlight ranges are correct.
- **Notes and bookmarks** (`core/annotations.js`) key on book/chapter/verse, never on a translation: an annotation belongs to the verse, so it shows in every translation. Notes: chapter-level or verse-level, several per verse, random ids. Bookmarks: one per verse, id derived from the passage. Both validate against `category.json` (unknown book, chapter out of range, unknown colour are errors).
- Stored in IndexedDB v3 (`notes`, `marks`), held in memory for the reading surface to consult per verse, and carried in the export under `data`. Import merges by id — nothing is dropped.
- What the earlier app (Flutter) kept on a phone is brought over on the first run: translations, highlights, notes, chapter bookmarks and the reader's place (`docs/bring-over.md`).
- A screen that folds (`docs/fold.md`): the verse at the top of each reading is kept across any change of the page's width (`keepVerse`); where the fold is, read from the browser or told by the native side with the `laisiangtho:fold` event, becomes `body[data-fold]` and two lengths, and the styles lay two readings either side of it or the app above a desk.
- What a signed-in reader makes is the same on every device (`docs/sync.md`): notes and marks each by itself, the feature records that are the reader's work (`SYNCED_RECORDS`) each whole, and the settings that are their taste in reading (`SYNCED_SETTINGS`). Every write also writes a row in the `sync` store (v10) in the same transaction, and `services/sync.js` sends what is dirty and takes what is newer. The later change of two is kept.
- The verse bar is the shell's; its buttons come from `registry.verseAction()`, so a build without a feature simply has fewer.
- The same actions open three ways, from one list: the verse number's bar, the right button on a verse (shell/versemenu.js, desktop; with the words selected first: copy, copy with the reference, look up, search, quote in a note), and on a phone the verse's sheet, opened from the number or from words held, whose two bars then name the verse and hold the colours, a note and More. The browser keeps its own menu on links, headings, fields and margins, with Shift held, and when Settings › Reading turns the verse menu off. A passage anywhere (a reference, a chip, a bookmark, a search row; `data-passage`) has its own menu (shell/passagemenu.js): open, open in a new tab, read it here, copy the reference, copy a link. The menu key and Shift+F10 open every such menu under the focused element; where the browser sends no `contextmenu` for them (WebKit), `keyboardMenus()` sends one a moment after the key's release, and only if none was seen since its press, so no browser gets two.
- Settings writes: only the reading position is coalesced; other changes write immediately, because a write started from `pagehide` is not reliably completed.

### 3b-i. Sidebar rows

A sidebar is a column of rows; each row has its own tab strip and shows one of
its panes. Settings hold `sidebarLeft` / `sidebarRight` as
`[{ views: [paneId], active, size }]` (`size` is a flex-grow share, frozen to
measured pixels when a divider drag starts so untouched rows keep their height).
Up to `MAX_ROWS` (4) rows a side.

Pane views are built and mounted **once** and parked in a holder when not on
show, so rearranging a sidebar never remounts a pane — a search with results in
it survives being dragged into another row, or to the other sidebar. Moving a
pane across sidebars hands the mounted node to the other side's holder, and the
disposer with it.

### 3b-i-a. A pane the reader has switched off

Panes are services rather than controls — linking, searching, noting, outlining
— so switching one off takes a tool out of the sidebar and changes nothing
else. Every registered pane has a command of its own, generated in
`registerPaneCommands` after every feature has registered, so no feature writes
one and a build with fewer features has fewer commands. The palette is the
whole interface for it.

**Absence is the state; there is no second flag.** Hiding removes the id from
its row, which is the operation dragging already performs, so rows, sizes,
splitting and cross-sidebar drag need to know nothing about any of this.
Showing puts the pane back at the `side` and `order` its own registration
declares — which is what makes that metadata a home rather than a first guess.

One field makes that possible. Absence from the arrangement used to mean one
thing, *new*, which is why `arrange()` placed anything it did not recognise;
it now means one of two, and `settings.sidebarKnown` — the panes this reader
has been offered — says which. A pane that is known and absent stays absent; a
pane this build has just added is unknown, so it still arrives on its own. The
list is written once the arrangement is settled, so a feature that failed to
register is not recorded as offered and appears when it works again.

**The list and the arrangement are written together, in one change.** Up to
26.09.29.17 the first launch wrote the list but not the arrangement it
described — that was saved only when the reader first rearranged something —
so the second launch found every pane known and none placed, read them all
as switched off, and opened with both sidebars empty and their toggles
disabled. `saveArrangement()` now writes both whenever either differs from
what is stored. An arrangement with nothing on either side is read as never
arranged and laid out afresh, which repairs the installs that build left
behind; the one reader it costs is someone who had switched off every pane on
both sides, for whom closing a sidebar is the setting to use.
`test/e2e/restart.test.mjs` reloads between its checks, which nothing in the
single-session suite did.

Two seams needed work, and both would have failed quietly:

- **`selectPane` revives.** Five features reach their own pane by name
  (search, notes, bookmarks, tags, plans). Against a pane that is switched off,
  `has()` answers for neither side and the call would have done nothing at all
  — a palette entry that looks broken. It now switches the pane back on, and
  builds and mounts it *now* rather than on the next repaint, because
  `search.open` follows it with a `focus()` on a box that does not otherwise
  exist yet.
- **The disposer is kept.** `registry.pane` has always documented that `mount`
  may return a function that undoes it, and eight of the nine panes return one;
  the shell discarded it, so a pane could be built and never taken down.
  `mountOne` keeps it on the entry and `dispose` runs it when the pane goes, so
  a pane that is not on screen is not watching the reading position. A disposer
  that throws is reported and let go of — the pane is going either way, and a
  half-removed pane is worse than an untidy one.

An empty sidebar is still an empty sidebar however it was emptied: `empty` is
`views.size === 0`, and hiding deletes the view, so the side toggle disables
itself and says why exactly as it did when the last pane was dragged out.

A pane can also be registered `startsHidden`: offered — it goes into
`sidebarKnown` with the rest — but not placed, so it stays out until its
command or `selectPane` brings it in. The guide (3d-x) is the one that does.
Its absence costs nothing: a pane that is not placed is not built.

Panes are still all mounted at startup. Deferring a mount until a pane is first
shown is the larger saving and a behaviour change for every reader, including
those who hide nothing, so it is deliberately not in this batch.

Every pixel of a sidebar resolves to a drop: a strip means "join this row at
this index", a row body half means "make a new row above/below". Dropping the
last pane out of a row removes the row; heights are reset only when the row
count changes.

A settings **migration** handles the rename from 26.09.23.3's flat
`panesLeft` / `panesRight`: stored settings pass through `migrateSettings`,
which maps them to one row per side and drops keys this build no longer has,
reporting what it dropped. Imported files stay strict — they carry a schema
number and are someone else's data.

### 3b-ii. Narrow and touch layout

The stylesheet carried Phase 1's responsive rules from the start; this wires
them. At ≤900 px a sidebar arrives as a drawer over the text, with a scrim and
`body.drawer-l` / `drawer-r` / `has-drawer`; one at a time, and a window grown
back to a column layout closes whichever was open. At ≤760 px the status bar
gives way to a floating navigation pill (drawers, previous, next, palette), and
the tab strip shows the tabs that fit, the rest behind its `⋯`. The band's app
pill was removed at 26.10.01.3 (see 3d-xii); with `paneTabs` on, the drawer
buttons open panes as tabs instead (3d-x-e).

### 3c-i. Feature records

Settings has a fixed schema, validated key by key; reading-plan progress, the study board and ink strokes do not fit it and are far larger. They live in IndexedDB v4 store `records` (key: the feature's name → its document), behind `services/records.js`: loaded once at startup, written through on change, carried in the export under `data.records`. Each feature owns exactly one key and is its only writer, so no two features can fight over a record.

| Key | Owner | Holds |
|---|---|---|
| `plan` | plans | `{ id, start, read: { "book.chapter": when } }` |
| `board` | board | `{ cards: [{ x, y, w, h, title, text, colour }] }` |
| `ink` | ink | `{ "book.chapter": [{ colour, size, width, points }] }` |
| `composer` | composer | window geometry, mode, split ratio |
| `voices` | speech | chosen voice per language |
| `projects` | projects | `{ projects: [ … ], open: id }` — study projects and which one is open |
| `welcome` | welcome | `{ seen, at }` — the first run happened |
| `books` | shell tree | `{ follow, counts }` |
| `search` | search | mode, matchCase, the translations and books it is pointed at |
| `library` | library | which listing the Library opens in |
| `updates` | updates | `{ auto, checkedAt, latest }` |
| `direction` | workspace | per-translation text-direction corrections |
| `lang:{code}` | langpacks | a cached language pack |

## 3c-ii. What features contribute to the shell

A feature registers four kinds of thing through `registry`, and two more were added in this batch. All six are pure data plus a callback, so the boundary tests still hold and a target can leave any feature out.

| Call | Contributes | Notes |
|---|---|---|
| `doc` | a workspace tab | Library, Settings, Projects, Data and formats, Welcome |
| `pane` | a sidebar pane | `{ side, order }` — its home, and where a pane switched back on returns to. `mount` may return a disposer, which is now kept |
| `command` | a palette entry, optionally a hotkey and a ribbon button | |
| `verseAction` | a button in the verse bar | receives `{ book, chapter, verse, to }` |
| `setting` | **a row on the settings page** | `{ section, order, build(ui) }`; sections are named in `core/settings.js` and checked at registration, so a typo is a boot error rather than a row nobody sees |
| `verb` | **a word the palette accepts as an instruction** | `{ word, takes: 'passage'\|'text', run(argument) }` |

A command also says where its button goes: `ribbon: true` for the rail down the side — a place to go — and `bar: true` for the band over the text, beside the tabs — something done to what is being read. Ink moved from the first to the second, because a button that is dead on every document tab does not belong in a column of destinations; in the band it greys out with the rest, like Open parallel pane.

**Settings rows.** Settings is the one place a reader looks for what they can change, but most of what they can change belongs to a feature. The page owns the layout and the feature owns the setting: `registry.setting` hands the feature the row vocabulary (`shell/settingrows.js`: `toggle`, `choice`, `select`, `number`, `action`, `readout`, `row`), so a row written by Search looks like a row written by the page. The page's own destructive pair (reset settings, erase everything) is registered the same way with `order: 900`, which keeps it at the bottom however many rows the features add above it.

A page that reads settings on every paint cannot repaint while a control on it is being held — the control would be replaced under the pointer. Settings therefore holds still while a picker is open (`hold(true)`), and the colour picker reports a drag in two parts: `onChange` on every pointer move (paint only — a CSS variable and the swatch), `onCommit` once on release (`state.set`). An e2e test counts repaints during a drag and requires zero.

**Palette verbs.** `note ps 23:1-6`, `mark jn 3:16`, `find mercy`, `parallel kjv`, `export gen 1:1-2`, `project ps 23`, `go 1 jn 2`, `copy jn 3:16`. A verb may be abbreviated while it is still unambiguous. A *word on its own is never a verb* — "parallel" is the command called Open parallel pane, and a reader who typed it and pressed Enter meant that; the space after the word is what turns it into an instruction. A passage verb with a space and nothing after it acts on the passage on screen. Every verb is also an ordinary command or button, so nothing is reachable only by typing; the Shortcuts document lists them all from the registry.

### 3c-iii. The ribbon is the reader's

What a feature asks for (`ribbon: true`) is only the starting arrangement. `settings.ribbonItems` — a list of command ids, or null for "this build's own" — is what the rail draws once the reader has touched it. A button is dragged up or down the rail to move it and off the rail to remove it (with an undo in the toast that restores the exact order), right-clicked for the rest, and any command in the build can be added by name. The right-click menu is in three parts: the command's name and keys; the command's own rows, from its `menu` (a function answering with menu rows, or a promise of them: what the reader is likely to want from it short of opening it); then the button's own rows (move up, move down, take off, add, defaults). A command without a `menu` gets one row that runs it. The four fixed buttons — go to, the palette, help, theme — stay, because they are how the reader reaches everything else, including the way back from a ribbon they have emptied.

Every shell command carries its own icon — the quick switcher and the palette used to share a fallback glyph — and a button can say what is happening: `state()` for something that is on or off, `opens` for something that brings up a document. The Library button is lit while the Library is the tab in front of the reader, the ink button while ink is on.

Nothing on the rail is locked. The quick switcher, the palette, help and the theme are the *default* list rather than fixed furniture — a reader who never uses the switcher can take it off — and the way to put anything back is under the rail, not in it: a footer carrying the `+` that adds any command by name and, when the rail runs out of height, the `⋯` that lists what did not fit along with "add" and "reset". That footer is chrome, so the ribbon can never be emptied into a state it cannot be recovered from.

Removing is a bin, not a button on the thing being removed. The first attempt put a small × on each button, revealed by hovering it — which is a trap: the ribbon is a column of 30 px buttons pressed dozens of times a day, and the one control that destroys part of it sat a few pixels from the one that runs it. There is now nothing to hit by accident. The add button at the foot *becomes* a bin while a drag is running — the only moment removal can be meant — a button is removed only by being carried to it and let go, a drag that ends anywhere else is a move or nothing at all, and the toast that follows offers an undo that restores the exact order.

Two rules keep the rest honest. A stored id this build no longer has is dropped as the rail is drawn, so a list outlives the features it was written against. And a press that never travels is still a press: dragging never costs the reader a click, which is the same bargain the tab strip makes.

## 3d. Workspace, source mode and chrome

- **Versioning**: `yy.mm.dd.build`. `package.json` is the source, as `yy.mm.dd+build` (`26.12.04+200`). `scripts/version.mjs` stamps it and writes from it `app/version.js` (display, and what the updater compares) and `tauri.conf.json` (`yy.m.d`, the semver the installers need), and the build number (the last part: one counter for every target, never reset) into `bundle.android.versionCode` and `bundle.iOS.bundleVersion`. The Linux packages and the updater's manifest carry the build in semver's build metadata (`26.10.18+2`), which dpkg and rpm order after the day's earlier builds. The version appears in Settings, in the About command and in the export envelope.
- **Tabs** each carry their own passage; the active tab mirrors into the shared state that the tree, status bar and panes read. Tabs, the active index, sidebar widths, chrome toggles, typography and mode are all in settings, so a session reopens as it was left.
- **Detached windows** are in-app frames (`shell/floats.js`) holding the same leaf — or the same doc, mounted a second time — that the workspace builds. Not a second OS window: the web build has none, and one renderer keeps docked and floating from drifting apart.
- **Dragging** (`shell/dragdrop.js`) is pointer-event based throughout: tab reorder, tab out of the strip (> 52 px below it) to detach with a preview of the window it would become, a detached window dragged back over the strip to dock, sidebar pane tabs reordered / moved to another row / moved to the other sidebar / dropped into a body half to split it, pane heads to swap panes, sidebar edges and row dividers to resize. Two rules hold every drag together, and both were learned from defects:
  - `pointermove` / `pointerup` are listened for on the **window**, not on the dragged element, and come off in one place. Listening on the element loses the drag the moment the pointer outruns it, and leaves the class, the ghost and the drop marks on screen.
  - **Nothing is re-rendered mid-drag.** The model changes once, on release. Re-rendering per move destroyed the element under the pointer: the drag stopped, the caret stayed behind, and the order was never committed — exactly the "dragging stops working and leaves a mark" report.
- **Tab reorder** follows Phase 1's feel: the dragged tab tracks the pointer, the others slide by exactly one tab width to open the gap, and the splice happens on release.
- **A document already on screen is left alone.** `renderPanes` runs on every state change — a theme cycled, a chapter stepped, a translation installed — and used to tear down the open document tab and mount it again each time. That is why the Library scrolled back to the top whenever a button on it was pressed: not the list repainting, but the whole page being rebuilt from nothing, which is also what it looked like. The workspace now remembers which document is mounted and leaves it standing; documents repaint themselves through their own listeners.
- **A repaint keeps the reader's place.** `dom.js` has `keepVerse(el, render)`: the scroll position of the enclosing scroller and the focus (by `data-place`) are taken before the rebuild and put back in the same frame, before anything is painted. The Library, Settings, Projects and the card studio all repaint through it.
- **A document that is a workspace takes the room it is given.** `.doc` caps its width at a comfortable measure and centres it, which is right for reading and wrong for a canvas: the link graph, the study board and the card studio were being drawn in a column with the workspace empty on either side. `.doc-full` clears the cap and the margin, and the leaf it sits in stops scrolling — what is inside it does.
- **One scrolling box per document.** The workspace hands a document a `.leaf-scroll`; a document that built another inside it ended up with two, and `overscroll-behavior: contain` on the inner one can stop a wheel reaching the outer. Help, Shortcuts, Data and formats and the notes manager each built their own; they no longer do, and an e2e check counts the scrollers in every document.
- **A strip that cannot show everything hides what does not fit**, and the button at its end says how many and lists them. `shell/overflow.js` holds the rules and both strips use it — the sidebar's pane tabs and the workspace's own tabs, the second stood on end for the ribbon. Scrolling was the obvious answer and the wrong one: a scrollbar in a 28 px band is unusable, a swipe hides that there is anything to swipe for, and either way the item at the edge is drawn cut in half, which reads as a fault. Three rules make it legible: the button is an item of the strip like any other, never an overlay; the active item is never the one that disappears (an earlier one goes instead, so the active item ends up beside the button — which is also how it stays visible in a narrow window); and the menu lists the whole row, setting back the ones already on show, so it does not change shape with the width of the window. Widths are measured from the items themselves, not from `scrollWidth`, which counts the absolutely positioned pseudo-elements that draw the sheet's curve outside the box. In the narrow layout this button replaced the chevron the active tab used to carry: one mechanism instead of two.
- **Asking before something cannot be undone** is `shell/confirm.js`: one dialog, the cancel focused, Escape and the backdrop both meaning no.
- **The reading panel** is built once and only its values are repainted; geometry is set when it opens, so clicking inside it cannot make it move under the pointer. It carries the popover arrow (`--arrow-x`, `.is-above`) pointing at whatever opened it, and its reset is a quiet link in the foot rather than a button the size of the controls.
- **Source mode** (`core/source.js`) renders the chapter as Markdown and accepts edits only under `## Notes`; the scripture section is compared on save and a change is refused. Verse notes are `- **17** text`, the chapter note is loose text.
- **Strong's** (`core/strongs.js`) reads `{H7225}`, `<S>430</S>` and `[H430]`, attaching each code to the preceding word. No published translation carries the markup today, so the toggle reports that rather than appearing to do nothing. The regex is built per call — a shared `/g` regex carries `lastIndex` between `test()` and `matchAll()`, which silently skipped the first match until a test caught it.
- **Marked words**: `settings.strongsMode` is one of `STRONGS_MODES` (`plain`, `quiet`, `marked`, `numbers`) and replaces the `strongs` and `tintStrongs` booleans; `legacySettings()` in `core/settings.js` carries the old pair over, for stored settings and for imported backups alike. The chapter is rendered with numbers only in `numbers`; the other three differ by `body[data-words]` alone, in CSS that changes no metrics, so switching between them repaints without reflow. The status bar button (`strongsMenu` in `shell/shell.js`), the reading panel and Settings all write the same key. `reading.strongs` toggles between `numbers` and the look held before it.
- **Phone pages** (`shell/phone.js`): every scroller named in `SCROLLERS` drives the same handler, which sets `--ph-off` for the tab bar and the classes `ph-scrolled` (past 8px) and `ph-deep` (past 150px) on the body. The search field is `position: sticky` and takes its capsule look under `ph-scrolled`; the Library filter becomes `position: fixed` under `ph-deep`. A scroll within 400 ms of a page change is a restore, not the reader, and is not counted.
- **Saves held back while typing** go through `later()` (`shell/later.js`): a key per thing being typed, run a moment after the typing stops, run at once when its holder unmounts (`dispose`) or the page goes away (`pagehide`), never cancelled. The notes pane, the composer and the projects page use it; a project edit names the project it was typed in. Settings coalesce chapter steps for 250 ms and are flushed on `pagehide` the same way.
- **Failures nobody awaits**: buttons, keys, menus and toast actions call `run()` and move on. `boot.js` listens for `unhandledrejection` and says the failure in a toast (`msg.actionFailed`); an `AbortError` is a stop, not a failure, and is not reported.
- **Printing a passage** (`features/export-passage`) writes the sheet into a hidden iframe and calls its `print()`. Not a window: the desktop opens none, and a browser may block one. The frame's document inherits the page's CSP, which refuses a `<style>` element, so `PRINT_CSS` (`core/passage.js`) is adopted through the CSSOM (`adoptedStyleSheets`), which the policy does not govern.
- **Typography**: text size, line height and line length are CSS variables set from settings by the reading panel — on the **root element**, not the body. The ramp derives `--fs-text` from `--reading-size` at `:root`, and a custom property is resolved where it is declared, so setting them on the body moved every number in the panel while the text never changed.
- **Interface line height**: `body { line-height: 1.5 }`, unitless. With `line-height: normal` the line box comes from the font's own ascent and descent, and the Myanmar faces ask for close to twice the Latin metrics, so a button with a Burmese label grew taller than the same button in Latin. Unitless (not `1.5em` or `150%`) because a length inherits as a fixed number of pixels, which would give nested text at another size the wrong leading. Labels clipped to one line take `padding-block: 3px; margin-block: -3px` — ink room that costs no layout height.
- **Digits**: a number that names a chapter is written in the primary translation's own digits (`localizeNumber`) wherever it appears — tabs, breadcrumbs, the books tree, the status bar, the breadcrumb picker. A count (39 books, 30 verses) is a quantity and stays in the interface's digits.
- **Script typography**: the reading surface carries `lang` and `dir` from the translation. Files name their language by ISO 639-3 (`mya`, `ctd`), so the parser also reads `info.language.iso["639-1"]` and prefers it — `:lang(my)` never matches `lang="mya"`, which is why Burmese was rendering with Latin line spacing. Burmese stacks marks above the consonant, below it and beside it, and marks a killed consonant with an asat, so a line carries roughly twice the ink of a Latin one: it gets `calc(var(--lh-text) * 1.26)` — a multiple of the reader's own setting rather than a fixed number, so the reading panel still moves it — plus a Myanmar face stack. Arabic gets 1.12× the size and 1.16× the height. The language also reaches the element because the browser's own line breaker needs it: Burmese writes without spaces between words.
- **A script's numerals need room too.** The chapter grid stacks two numbers in a 30-pixel chip — the chapter at 11px, its verse count at 8px — which is generous for Latin digits and unreadable for Burmese ones, built as they are from closed loops and stacked strokes. The chips now carry the translation's `lang` like the reading surface does, and the same stylesheet that gives Burmese text its line height gives Burmese chips more height, larger numbers and a wider grid cell; a second rule covers the scripts that are taller than Latin without needing the extra width.
- **English behind every localised control**: any control whose visible text comes from the translation — tabs, breadcrumbs, the books tree, chapter chips, the chapter picker, the status bar's passage — carries the canon's English name as `title` and `aria-label`. A reader who cannot read the script can still tell what a click will open, and a screen reader announces something it can pronounce.
- **The crumb bar** reads translation ▸ testament ▸ book ▸ chapter, and ends with one button: what this translation is (description, language, publisher, copyright, the version held against the version listed, install date and size), and from there "Download again" — because a translation file can be corrected upstream without the catalog's version changing, and an installed copy would otherwise never hear about it. A copyright line pinned above the text is read once and then read past forever, while costing a strip of every chapter; behind a button it is one press from the text it describes and absent the rest of the time.
- **Names in the reader's language**: book names, and now testament names, come from the translation (`meta.testament[id].info.name`) wherever they are shown — tabs, breadcrumbs, the books tree, the chapter header — with the canon as fallback. Chrome that carries such a name is tagged with the script's language so it gets the same line room.
- **Chapter-only controls**: a command may declare `needsChapter`. While a document tab is active, `body[data-tab="doc"]` is set and those buttons are shown but not pressable — the nav arrows, the parallel-pane button, layout, source mode, Strong's, synchronised scrolling, ink, read aloud, verse card and chapter export — rather than failing when pressed.
- **An empty sidebar** keeps its place in the document: while a pane is being dragged it shows a rail to drop onto, and a pane dropped there opens that sidebar. Without it, the last pane moved out of a sidebar could never be moved back.
- **The Library** is two pages under one band of tools (see 3d-x-b): what is on this device, and where more comes from. It filters on name, abbreviation, language, publisher or year.
- **Detached windows** remember the size and position they were last left at (records key `floats`), offset so a second window does not hide the first and clamped into the window as it is now.
- **Resize handles** draw no grip in any state: the grip's percentage offset resolved differently while a drag was running, which put a mark at the top of the window. The moving edge and the cursor are the feedback.
- **The status bar** reports what is being read — translation, passage, word count and verse count for the chapter on screen — and on the right the state the reader can click, ending with storage use (`navigator.storage.estimate()`), whose tooltip names the quota and whether the origin is persisted. Counts are measured from the chapter records actually in view, so they describe what is in front of the reader.
- **Help, Shortcuts and About** are documents (`features/help/`). The shortcut table is generated from the command registry, so it cannot describe a key this build does not bind; About reports the installed translations, their bytes, note and bookmark counts, storage use and eviction state.
- **The breadcrumb picker** (`shell/navpop.js`) opens the siblings of whichever crumb is pressed: the testament's books, or the book's chapters, marking the chapters the translation actually carries. Choosing a book moves to its chapters without moving the arrow.
- **Scroll fades** (`shell/fade.js`) set `--fade-top` / `--fade-bottom` on scrollable areas, so an edge with more beyond it fades rather than drawing a line. Nothing is dimmed when the content fits.
- **Icons**: `public/icons/icon.svg` is the source; PNGs at 1024/512/192/32 are derived for the manifest, the favicon and desktop packaging.

## 3d-i. Passages

- A note or a bookmark may cover a run of verses: `verse` is where it starts and `to` where it ends (null for one verse). `parsePassage` checks the order only — how many verses a chapter holds is the translation's business, so a run past the end of one edition is still a reference. `chapterIndex` expands a run so every verse it covers is tinted; a note's dot stays on the verse it starts at.
- `toggleMark` over a run clears whatever bookmarks it overlaps rather than adding another on top, so pressing the same control twice returns the reader to where they started.
- **Following a reference** has one set of manners, in `shell/reflink.js`, used by every surface that renders one: press to follow in place, `Ctrl`/`⌘`-press or middle-press for a new tab, and resting on it reads it where it stands. The default is untouched — a reference opens in place because that is what works on a phone and on a machine with little memory to spare — and everything added is asked for explicitly. `shell.openChapter`/`openVerse` now forward `{ newTab }` to the workspace, which had supported it all along behind a signature that dropped it, so until this batch nothing in the app could open a second tab.
- **The peek** (`shell/peek.js`) reads the verses from the store the reader is already in, keeps the last six chapters, and puts its two ways out — open here, open in a new tab — as icons on the reference line itself. A popover over a paragraph should cover as little of it as it can, and a foot with two labelled buttons in it was a fifth of the box spent on chrome. It is armed only where `matchMedia('(hover: hover) and (pointer: fine)')` is true: a touch device reports a hover as the moment before a tap, so a preview bound to it appears under the finger that is about to press the thing it covers.
- `app/core/lookup.js` reads a reference out of typed text — `ps 23`, `psa 3:2-4`, the translation's own names and numerals — for the palette, the quick switcher and the books filter. Exact match first (canon and translation names, short names, published abbreviations), then prefix; a prefix that fits several books returns them all.

---

## 3d-ii. Taking a passage out

`core/passage.js` (pure, tested) writes a gathered passage three ways: Markdown (a blockquote per verse, the reader's notes under it, marked verses in `==…==`), a citation (one paragraph with the reference after it), and a printable sheet (a whole HTML document with its own print styles, opened in a window of its own). The `export-passage` feature gathers what those need — text from the store, notes from annotations, names from the translation being read — and offers the five shapes through the modal. Saving prefers the platform's `saveFile` capability and falls back to a browser download, so the web build is not short of a feature the desktop has.

## 3d-iii. Study projects

A note answers "what do I think about this verse"; a project answers "what am I making". `core/projects.js` (pure, tested) holds the model — an ordered list of entries, each a passage reference, a piece of Markdown, or a task — with add/edit/move/remove, a progress count, a Markdown export and a strict file parser.

Three decisions worth keeping:

- **A passage is a reference, never copied text.** The text comes from whichever translation is being read, so a project opens correctly for whoever receives it and stays correct when the translation is updated.
- **A project is a file.** `{ app, kind: 'project', schema, project }` exports and re-imports whole; the same project also exports as Markdown for people who do not use this app. An import never replaces a project already held — a same-id import lands as a second copy, because the file may be an older version of what its owner has been working on all morning.
- **The shelf drops what it cannot read** rather than refusing to open: a project from a future build is skipped, and the export file remains the copy of record.

The feature adds the Projects document, a right-hand pane for use while reading, a verse action, a palette verb and a Settings row.

**The document is a studio, laid out like the card studio.** One band across the top — a switcher (the shelf, as a menu: each project with its size and when it last changed, then New and Import), the name, what can be added (the passage on screen, a note, a task), and apart at the end what happens to the whole project (export, delete); a stage that scrolls on its own, where the summary sits above the entries and the entries flow into as many columns as the width holds, in order; and the counts at the foot. It replaced a narrow centred page with the shelf as a column of its own — a quarter of the width spent listing what is usually one or two names. The stage scrolls, not the page, so `paint()` carries the stage's scroll position across a repaint itself; `keepVerse` looks outward from the page and would not find it.

## 3d-iv. Cards

A card is a picture of a passage made for somewhere this app is not — a message, a slide, a printed sheet.

`core/card.js` (pure, tested) holds the template and every piece of arithmetic the editor needs: `layoutCard` places the two frames and fits the words inside them, `resizeFrame` moves or resizes a frame by a handle, `snapLines` and `snapTo` say what a frame should line up with and which line it took, `frameToTemplate` turns pixels back into the fractions a template keeps, `wrapLines` carries each piece's kind so verse numbers can be drawn in their own colour, and `contrastRatio` answers whether a card will be readable anywhere but here.

**The frames are the design.** The first version described the text by an alignment and an anchor down the card — a fine way to *store* a layout and a hopeless way to edit one: dragging could only snap the text between three places, and no handle could mean "make this box this big". A template now carries `box {x, y, w, h}` and `ref {x, y, w}`, and `align` says what it says — where the lines sit inside their own frame.

**A frame is measured against the content box, not the card.** `contentBox(t)` is the card inside its margin, and 0 to 1 spans that; a frame may run outside it, because text bleeding off an edge is a design and not a mistake. This is what makes the margin a measurement rather than a decoration: widen it and the frames move in with it. Frames older than that rule were written against the whole card, so `parseTemplate` converts them once and stamps `space: 'inner'`; conversion is idempotent, which matters because every edit re-parses the template it is editing. A template written against the anchor model before either is read through both, and opens where its author left it.

**The studio is an editor.** Press a frame to pick it up; drag and it follows exactly; take a corner and the opposite one stays where it is; edges keep the edge across from them; guides appear where it lines up with a margin, a centre or the other frame, and Alt ignores them; arrow keys nudge by a pixel of the card, ten with shift; Escape puts down whatever is held; `Mod+Z` and `Mod+Shift+Z` walk the history. None of that is special to cards — it is what an editor is, and until all of it was there the studio was a settings page with a picture beside it.

**The card has its own edges too.** A picture whose size can only be typed is not a picture that can be sized, so the right edge, the foot and the corner are draggable, with Shift keeping the proportions. The scale at which the card is shown is held still for the length of that drag — re-fitting it to the stage on every step would make dragging the corner outwards do visibly nothing. What happens to the frames is the template's answer, not a guess: `grow` is `scale` (they keep their share, so a post survives becoming a story) or `keep` (they keep their measurements and the card grows around them).

**A frame dragged smaller than the words in it is a question, and it is asked where it happened.** The frame is marked, and the foot offers both answers — fit the text to the frame, or grow the frame to the text — because either is what somebody meant. The same choice lives in the type panel as the text size: fitted to the frame, or set by hand.

Everything else is behind six icon buttons — templates, which verses, shape, colour, type, reference — each opening a panel of this document with no heading of its own: the pressed button says what it is, and Escape, the button again or a press anywhere else closes it. A panel takes all the room under its button rather than a share of the workspace. The toolbar uses the same overflow button as every other strip. Where a symbol is universal it is drawn rather than spelled (alignment, text sizing), with the words as the title and the accessible name.

Escape and the outside press are heard at the **document**, for the length of the mount, and not at the studio's own element. Pressing a control in a panel rebuilds that panel, which takes the pressed button out of the document and hands focus back to `<body>` — and an element never hears a key pressed at its own ancestor. An element listener therefore worked until the reader touched a panel, and then Escape and undo quietly stopped.

Four rules the panels follow, all learned from defects.

- A panel is built when it opens and is **not** rebuilt while it is being used: rebuilding on the first step of a drag replaces the slider under the pointer and the drag dies with it, which is how a slider comes to behave like a button — so `numberRow` separates `onChange` (every step) from `onCommit` (the release), and only a change that alters which rows belong asks for a rebuild. A rebuild keeps the panel's scroll position.
- Rebuilding a panel is **not** the same as toggling it. `show(which, anchor, { toggle })` toggles only for the button that opens it; the rebuild path passes no toggle, because a panel that put itself away every time a preset was pressed is a panel nothing can be tried twice in.
- A control **is one control**. The slider and the figure beside it are two halves of one number, so `numberRow` holds the value itself and writes both halves on every change, skipping only the half being typed in — a slider whose figure does not move is two controls disagreeing in public. For the same reason a segmented choice marks itself on press rather than waiting to be rebuilt: otherwise it looks broken every time the change it makes does not happen to alter the rest of the panel.
- A panel never scrolls sideways: a control too wide for the panel is a panel that should have been two.

Three things that are help rather than knobs: a new reader starts with four finished templates instead of one grey default; the foot says when the text and its ground are too close in lightness to read, measured against both stops of a gradient — the failure that actually happens, because it looks fine on the screen it was made on; and a card taller than 16:9 shows where a story app's own header and buttons will cover it, drawn on the stage and never on the canvas.

## 3d-v. Reading aloud

`speech` drives the device's own voices, and matches on the language rather
than the exact tag (`core/langcode.js`), which is what makes a file saying
`mya` and a voice saying `my-MM` the same language. Until this batch it read
`info.language.name` — the 639-3 code — so every translation whose file carried
a 639-1 code was matched against a tag no engine knows, and Read Aloud reported
"no voice" on devices that had one.

**A voice may be chosen across languages**, and the rules for that are in
`core/voices.js` (pure, tested without a speech engine): `byLang` is a fact
about the device and serves every translation in that language; `byTranslation`
is the deliberate oddity and wins, because it was chosen in the presence of the
alternative. Choosing the language's own voice again clears the override rather
than leaving one behind that agrees with it.

**The ribbon button is a process, not a switch.** `state()` may answer with a
boolean, as most commands do, or with `{ on, icon, title, progress }` — which
is what a command whose state is a *process* has to say. Reading aloud swaps
its glyph to what pressing it would do next (a pause bar while it speaks), puts
the verse it has reached in the tooltip, and reports how far through the chapter
it is; the rail draws that as a ring round the button, one conic gradient masked
to the edge, so advancing it costs a single custom property and nothing at all
when idle. Nothing polls: the feature calls `shell.refreshCommands()` as each
verse begins.

**The player is there only while a chapter is read** (`features/speech/player.js`).
The verse being read is lit (`.verse.is-spoken`) and kept in view. On a desktop
the player floats at the foot of the primary reading pane, centred on it: the
verse, a verse back, play or pause, a verse on, the speed, "Then …" (what
happens at the end of the chapter) and a sleep timer, whose options open beside
it. On a phone the strip over the tab bar stays as it is, and the player stands
in the top bar in place of the chapter's name (`phone.nowPlaying(el)`), or
above the strip; which one is kept per device (Settings → Reading) while the
two are compared. Everything it can do is in a sheet there. The decisions are
in `core/speechplan.js` (pure, tested): at the end of a chapter stop, continue
(on into the next chapter, across the end of a book, saying the new chapter's
name first) or repeat it; the sleep timer (end of chapter, 15, 30, 60 minutes)
wins over continuing. Speed, the end-of-chapter choice and the phone's place are
the feature's record (`speech`); the sleep timer is for one sitting. A pause
ends the verse and a resume says it again, since pausing mid-sentence is not
dependable on every engine; each utterance is numbered so one cancelled by a
skip or a stop is not taken for a fault. The screen is kept on while reading
(Wake Lock, where the browser has it), since a phone that locks stops the voice.

**Outside the app: the system's "now playing".** In a browser and on the
desktop the reading is the page's own Media Session
(`features/speech/nowplaying.js`): the lock screen's player, a keyboard's media
keys, headphones and a car. Next and previous go a chapter at a time
(`chapterStep` in `core/speechplan.js`: previous restarts the chapter once a
couple of verses are read); no seek buttons, which a phone would show as "10
seconds" in their place. The bar is the whole chapter, its length worked out
from the chapter's letters and how fast this voice has been reading; dragging
it goes to the verse at that point. Browsers give their controls only to a
page playing audio, so a near-silent sound made in code loops while the voice
reads (`media-src blob:` in the policy). The art is the chapter's own
(`core/chapterart.js`, SVG drawn as PNG): the mark's silver cover, spine, page
edge and red ribbon, a ring with a stroke for each of the book's chapters and
this one in red, the number, the book's name and the translation. Chromium on
Linux passes no art to the desktop, and Firefox takes art only from a web
address.

**On a phone, the phone reads** (`features/speech/native.js`, the platform's
`capabilities.reader`, `plugins/speech`). A page in a phone's webview is held
still in the background, so the page hands the phone's own player a window of
whole chapters (the one before, this one, the next six when reading goes on;
art with this and the next) and follows what it reports on a channel: verse,
chapter, state, error. When awake to hear a new chapter begin, the page tops
the window up. Next and previous move within the window, so the lock screen's
buttons work with the page asleep; the sleep timer and the end-of-chapter
choice are the player's too. Android: TextToSpeech, a MediaSession, a
media-style notification, a foreground service of the media-playback kind,
audio focus and a wake lock (`Reader.kt`, `ReadingService.kt`). iOS:
AVSpeechSynthesizer, the audio session (playback, spoken audio, background
audio in `Info.ios.plist`), MPNowPlayingInfoCenter and MPRemoteCommandCenter
(`SpeechPlugin.swift`). Each uses only what its system has; no library.

**Whether it can read the text on screen is known before it is pressed.** The
feature keeps the answer (no engine, no language, no voice for it) and works it
out again when the translation, the voices or a chosen voice change; its state
says `unready` (why) and `fix` (the command that shows the voices). The rail
dims the button and puts the reason in its tooltip; the phone's chapter menu
shows the reason under the row, ticks nothing, and offers the voices list.

**The voices on the device are a document, built when it is opened.** A desktop
with the cloud voices installed has well over a hundred, and a list that long on
the Settings page would be built on every visit to a page nobody came to for
voices. So the settings row states the count — which is the answer most of the
time — and opening it builds the list, grouped by language with the language on
screen first, every row playable so a voice can be heard before it is chosen.
Closing the tab stops the sample and throws the list away; nothing is fetched
and nothing is stored.

Where the *cross-language* choice lives is the other design decision. It is not
a setting — a setting is a question asked of everybody, and most readers should
never wonder about this.
It is not behind a hidden gesture either, because a power-user feature nobody
can find twice is a feature that was not built. It is the last row of the voice
list: invisible unless voices are already being looked at, permanent once they
are. Reading in a crossed voice says so once when it starts, so an accent is
never mistaken for a fault.

## 3d-vi. Importing somebody else's file

A translation the reader imported is marked **Yours** on the Library's home,
with the format it came from. The Library's actions are icons (add, from a web
address, check for updates) rather than sentences: they take a quarter of the
room and read at a glance in a language this build has never been translated
into.

A translation in one of the reader's own languages is marked and floated to the
top. That had never once fired: the catalog names a language by its 639-3 code
(`nob`, `fin`) and a browser asks for 639-1 (`nb`, `fi`), so the comparison was
between two codes that can never be equal. Both sides now go through
`core/langcode.js`. The same confusion drew a Burmese verse card in Georgia
with Latin line spacing, because `SCRIPT_FONTS` is keyed the way a browser is.

`library.importTranslation` is a second door, with its own key. The catalog
remains the only gate on `install`; nothing about that is weakened, and what
comes through the new door is marked as having done so (`source` on the stored
record, `local` rather than `unlisted` in the library — both are installed and
absent from the catalog, but one was brought in on purpose and the other has
been dropped by its publisher, and telling somebody their own file is "no
longer listed" reads as an accusation).

**The rule that keeps `core/formats/` from becoming a swamp: an adapter
converts, it never validates.** Each one turns a file it recognises into the
shape this app already reads, and `parseTranslation` then checks it against
`category.json` exactly as it checks a catalog file — same strictness, same
versification report. So an adapter is allowed to be lenient (guess a
delimiter, ignore an unknown marker, drop a footnote) because nothing it
produces is trusted; what it may not do is invent a verse.

| module | reads |
| --- | --- |
| `native` | this app's own JSON, bare or in an export envelope |
| `usfm` | the format translations are actually worked in; notes and cross-references are counted and dropped rather than read aloud as scripture |
| `xml` | Zefania, OSIS and USFX over `xmlread.js` — a pull reader written here because `DOMParser` belongs to a window and importing happens in a worker |
| `csv` | book, chapter, verse, text; the delimiter is sniffed, since a comma and a tab are not a question anybody wants asked about their own file |
| `books.js` | `GEN`, `Gen`, `1 Cor`, `Song of Solomon`, `19` → the canon's id, from the canon's own names plus the USFM and OSIS code tables. Nothing guesses: a name that matches nothing is named in the report |

The worker gained one job (`import`) that differs from `install` in one step —
where the text came from, and one conversion before the same validator.

**Being asked what the file is** is not a gate and not a survey. A file's
extension is a poor witness (`.xml` is three formats, `.txt` is any of them),
`sniff` ranks the adapters against the contents, `describe` fills in the name,
short name and language from the file's own first few kilobytes, and a reader
who accepts every default never types a character. Changing the format re-reads
the file so the boxes agree with the answer above them.

URL import is not part of this dialog: it came later, in the Library (3d-x-b),
with `connect-src` widened to any https address for it.

## 3d-x. The guide

A pane that answers questions about the app in the reader's words and offers
the button that does what was asked. It answers from text the build already
carries, so it cannot describe a feature that is not there and works offline
in every interface language.

- **Sources.** `guide.t.*` topics (title, phrasings one per line, answer, and
  what the button does), every registered command (with Help's sentence for it
  where Help has one), every palette verb, every document, and every setting
  found by its string pair `set.X` / `set.XHint`. A topic whose command this
  build lacks keeps its words and loses its button.
- **Matching** (`core/guide.js`, pure). BM25 over title and phrasings (weight
  3) and text (1), with prefix matches at a discount for inflections, and a
  prior per kind of entry (topics above commands above settings). Stop words
  for English and Norwegian; for Burmese, which runs words together, a run of
  Myanmar script is cut into character pairs after its question particles are
  removed. Duplicate titles are shown once. A question that parses as a
  passage is answered with the passage; one that reaches nothing says so and
  offers a search of the Bible and Help.
- **Memory.** Using an answer, or marking it *Helpful*, stores the question's
  terms against the entry; *Not this* stores a negative. A later question
  sharing at least half its terms with a stored one (Jaccard) borrows its
  weight. 300 pairs, oldest first out, in the feature record `guide` — so it
  travels in the settings export — read defensively, and forgotten from
  Settings → Study. This is adaptation, not training: nothing is generated and
  nothing leaves the device.
- **Loading.** The pane starts hidden (`startsHidden`) and its code
  (`features/guide/pane.js` with `core/guide.js`, about 10 KB) is a separate
  chunk imported on first mount. `ask …` and `? …` in the palette queue their
  question until it has loaded.
- **Downloaded answers.** See 3d-x-a. They join the index as entries like
  any other, the reader's language first and English for a topic not yet
  translated, at a slightly higher prior than built-in topics, since each was
  written for one question.
- **Numbers in a topic.** A topic named with a number ("1 John", "2 Kings")
  carries it as a `must` term; a question without that number scores the
  entry at half, so "what is John about" finds John and not 3 John.
- **Not done yet.** Downloadable study packs (a topical index, a dictionary,
  cross-reference sets) keyed by reference, so answers can quote the reader's
  own translation; and an opt-in connection to a generative model with the
  reader's own key. Both were weighed and deliberately left for later: the
  first needs pack formats and hosting, the second needs a network and trust
  the rest of the app does not ask for.

## 3d-x-a. Guide data

Answers the guide can download, one topic to a file, from the catalog
repository (`laisiangtho/bible`, folder `guide/`).

- **Format.** schema.org `FAQPage` in JSON-LD: the format websites already
  publish questions and answers in, readable by any JSON-LD or schema.org
  tool and by a person in a text editor. `name` is the topic, each
  `Question`'s `name` and `alternateName` the ways it is asked,
  `acceptedAnswer.text` the answer, and `potentialAction.target` a
  `laisiangtho:` URI for the button (`command/…`, `doc/…`, `pane/…`,
  `palette/…`, `passage/<book>/<chapter>[/<verse>]`). Anything else
  schema.org allows is accepted and ignored. The contract is in
  `core/guidedata.js`, and `scripts/guide-check.mjs` checks a folder with the
  same parser before it is published.
- **Layout, and no index.** `guide/<language>/<any folders>/<topic>.json`.
  Every file under `guide/` that is not Markdown is data; the language is the
  folder, and a file whose `inLanguage` disagrees is refused. There is no
  index to keep in step: the app asks GitHub for the repository's tree
  (`/git/trees/master?recursive=1`, one request) and takes the paths under
  `guide/`. A file that is neither data nor Markdown is reported, not skipped
  silently.
- **Updating.** The tree gives each file's content hash; only files whose hash
  changed are fetched again, files that disappeared are removed, and a file
  that no longer parses keeps its previous copy and is reported. Files are
  kept in the `guide` store (IndexedDB version 6) and read offline from then
  on. Settings → Study removes them.
- **Limits.** GitHub answers 60 anonymous requests an hour per address; the
  update costs one request for the tree plus one per changed file on
  `raw.githubusercontent.com`, which is not counted against that limit. When
  the limit is reached the pane says so and when to try again. A tree GitHub
  reports as truncated is an error rather than a partial update.

## 3d-x-b. Where translations come from

The Library lists more than the catalog. `core/sources.js` reads each
source's own list into one row shape (`source`, `id`, `identify`, `name`,
`shortname`, `language`, `direction`, `license`, `year`, `url`, `kind`) and
`services/sources.js` fetches and keeps the lists (catalog store,
`source:<id>`).

| Source | List | A translation |
|---|---|---|
| Lai Siangtho | `book.json` | this app's JSON, through the library worker |
| getBible | `api.getbible.net/v2/translations.json` | one JSON file, read by the `getbible` import format |
| eBible.org | `ebible.org/Scriptures/translations.csv`, redistributable rows only, columns found by name | `<id>_usfx.zip`, read by the archive importer |
| A web address | — | anything the importer reads, through the same dialog as a file |

- **Names on the device.** A source's id is prefixed (`gb-kjv`, `eb-engkjv`),
  so two sources never overwrite each other.
- **Already here.** `onDevice(row, held)` answers two questions: is this
  exact one here (same `identify`), and is the same translation here from
  somewhere else — same language, and the same name once case, punctuation,
  a parenthesis and a year are set aside. The Library marks both.
- **Cross-origin.** getBible and the catalog allow pages to read them;
  eBible.org and most web servers do not. The desktop app downloads through
  its main process (`lai:fetch-bytes`: https only, at most 150 MB, streamed),
  where no such rule applies. The web version asks the website's Worker
  instead (3d-x-c-iv).
- **Downloads that are not the data.** eBible.org publishes each translation
  in several shapes. The read-aloud zip has had its verse numbers taken out
  for speech engines, so nothing says which verse is which; the Browser Bible
  and website zips are pages. `otherEdition` recognises them by the archive's
  name or its files and the import says which download to take instead — the
  same translation's `_usfx.zip` — rather than "no scripture file". They are
  not read, because nothing here could be tested against a real one, and a
  guessed reader is a reader that fails on the first real file.
- **The page.** The Cards page's shape: one band of tools across the leaf and
  the work under it, no title and no standing paragraph. The band holds the
  two pages as a segmented pair, the sources as tools (Get more only), the
  filter, a short readout — storage used, the catalog's version, a list's
  size — with the detail in its tooltip, and the actions. It is sticky inside
  the leaf rather than a scroller of its own, so the leaf stays the page's one
  scrolling box. It is fitted by measuring (`fitBar`), as the Cards band is:
  the sources give up their names, then the filter takes a line of its own. A
  container query was the first attempt and let the filter slide over "From a
  web address" at a width nobody had tried; an e2e check now looks for any
  two tools of the band overlapping, at six widths.
- **Content policy.** `connect-src` is `'self' https:` on both targets, so
  a web address the reader types can be fetched at all. Scripts and styles
  are still `'self'` only; what is fetched is data, parsed by the importers,
  never run.

## 3d-x-c. Originals, word study and the interlinear line

Hebrew and Greek are never fetched on the reader's behalf. An original is a
translation on this device in Hebrew or Aramaic (`he`, `hbo`, `heb`, `arc`,
`oar`) or Greek (`grc`, `gre`, `ell`, `el`) that carries Strong's numbers
(`services/lemmas.js`, `originalOf`). Whatever imported it — OSIS, USFX,
browserBible — is what the word study and the interlinear line read.

- **Notation.** A tagged word is stored as `word{H1254:HVqp3ms}`: the number,
  then the morphology after a colon. Readers keep the morphology they find
  (`x-morph`, `morph`, `m`, `rmac`); writers put it back.
- **Morphology** is spelled out by `core/morph.js` from tables generated by
  `scripts/morphology.mjs` out of STEPBible's TEHMC and TEGMC (CC BY 4.0) into
  `core/morph-data.js`. The tables load with the word study, not at startup.
  A code in a scheme the tables do not cover (KJV's `strongMorph:TH8804`) is
  shown as it is, never guessed at.
- **Renderings** come from a per-translation index (`core/lemmas.js`):
  number → word → count and verses, built in one pass over the stored
  chapters the first time a word in that translation is studied, kept in the
  `lemmas` store and stamped with `INDEX_FORMAT` and the install time, so a
  reinstall or a change in what the index holds rebuilds it. Words are keyed
  without Hebrew cantillation, which says how a word is chanted, not which
  word it is. browserBible's `index/` and `indexlemma/` are not read.
- **Lexicons.** A plain number (`H1254`) against a lexicon split into senses
  (STEPBible's `1254a`, `1254b`) returns the first sense and names the others.
- **Interlinear line.** The original's chapter is read as tagged words and
  cached for the last chapters shown; each word carries its gloss
  (`glossOf`: the first words of the entry). Verses match by number.

## 3d-x-c-i. The hosted lexicons

`config.lexiconUrl` names `lexicon/strongs-{h,g}.json` in the catalog
repository, and `scripts/lexicon.mjs` builds them. The default source is
Strong's own dictionaries (Hebrew 1894, Greek 1890; public domain) in Open
Scriptures' JSON edition (CC BY-SA), and not STEPBible's TBESH/TBESG, though
those are the better lexicons, for two reasons found in their own headers:
STEPBible asks that its data not be redistributed but fetched from its
repository, and TBESH's meanings are Online Bible's Abridged BDB, whose
owner's permission STEPBible says should be sought before use in a project.
STEPBible's files remain a reader's to import, and the script builds from them
with `--source step` for local use.

Strong's covers the plain numbers, H1–H8674 and G1–G5624 (less the 101 Greek
numbers Strong left unused); a sense-lettered code finds its plain number.
Each entry gets a `gloss` for the interlinear line, the definition's first
clause without Strong's bracketed qualifiers. Open Scriptures' XML edition cut
each Greek entry at its first semicolon into derivation and definition; in 27
entries that put the start of the definition with the derivation (θεός read
"figuratively, a magistrate"). The script moves such text back unless it is
itself etymology. Every file records its source, licence and the changes made,
as both licences ask.

## 3d-x-c-ii. Two verse numberings

English Bibles number the Old Testament as the KJV does; the Hebrew Bible
otherwise in some 2,000 verses. `core/versification.js` maps a verse either
way (`mapVerse`) from a table generated out of STEPBible's TVTMS
(`scripts/versification.mjs`, CC BY 4.0; the English–Hebrew table only,
sub-verse letters set aside). Which numbering a text follows is read from
what it has (`numberingOf`): only an English-numbered Bible has Malachi 4,
only a Hebrew-numbered one Joel 4; a text with neither follows its language.
The word study, the interlinear line and imported cross-references go
through it; reading a translation is never renumbered.

## 3d-x-c-iii. Study data

Cross-references, topical indexes and Bible dictionaries the reader brings,
on the Library's third page. `core/studydata.js` reads three formats —
OpenBible.info's cross-reference list (text or zip), CCEL's ThML reference
works (`<term>`/`<def>`, verses as `<scripRef osisRef>`), and the app's own
JSON (`STUDY_SCHEMA`) — into sets of one type each. A ThML work can be either
kind, so the reader is asked, with a guess from how much of it is prose per
verse; a publisher's "Get" already says which. A reference is kept as
`[book, chapter, verse, toChapter, toVerse]`, verse 0 a whole chapter.

The library worker reads and writes a set in one transaction (IndexedDB
version 8: `study` for each set's description, `studyrows` for its parts):
cross-references by chapter, so drawing a chapter reads one row a set; a
dictionary or index whole, read the first time it is opened. A set with the
same type and name replaces the one before. `services/studydata.js` merges
the sets for the reading and forgets what it read when one changes.

Imported cross-references are drawn under the translation's own, sorted by
OpenBible.info's votes (links voted below zero are left out), six at once.
They number as English Bibles do; for a Hebrew-numbered text each verse is
mapped to find its links and each link mapped back. The Reference pane
(`features/reference`) searches dictionaries and indexes by term, case and
accents set aside, and lists the topics a chapter is filed under. Nothing is
hosted: Get downloads from the publisher, and where a site does not let a web
page download from it, the reader is sent to its page to save the file.

## 3d-x-c-iv. Downloads a web page may not read

A page may read another site's reply only if the site allows it (CORS); the
browser reports a refusal, a site that could not be reached and a lost
connection as the same error. `services/sources.js` tells them apart with a
second request that asks for nothing back (`mode: 'no-cors'`): answered, the
refusal was the browser's on the site's behalf. The error carries `code`
(offline, unreachable, cors, status), and the Library says which, with
*Open the page* and *Add the file*. The desktop app downloads outside the
browser (`fetchBytes`) and is not limited by this.

The web build has the website's Worker fetch for it
(`worker/routes/relay.js`, `GET /api/fetch?url=`, `config.relayUrl`).
eBible.org, which never allows a page to read it, goes there first; any
other site goes there once it has refused. The Worker:

- answers only the site's own pages (`Sec-Fetch-Site: same-origin`, or the
  Referer where a browser sends none);
- fetches eBible.org and getBible for anyone, any other https address only
  for a signed-in member (`signin` otherwise);
- limits each address to 30 a minute (`RATE_FETCH`, `busy` when over);
- follows at most three redirects, each checked like the first;
- passes on only the content types a translation comes as, at most 64 MB,
  as a download that cannot run on the site's origin (`content-disposition:
  attachment`, `nosniff`, CSP `sandbox`);
- stores nothing. Cloudflare's own cache may answer the same address for up
  to a day (`cacheTtlByStatus`), so a translation many readers add is asked
  of its source about once a day per region. The source's HTTP status comes
  back as the app's `status`.

A site without the Worker (a local static server) answers the relay with its
page, and the direct download's reason stands.

Study data's publishers (openbible.info, ccel.org) are static sites likely
to refuse. The catalog repository can hold copies under `study/<id>.json`,
in the app's own study JSON, made by `scripts/studydata.mjs` from the
publisher's file with its source and licence kept and the change stated.
*Get* on the web tries the copy first, then the publisher; the desktop app
the publisher first, then the copy. A missing copy is not reported: the
publisher's failure is the one a reader can act on.

## 3d-x-c-v. The walkthrough and the worked-out answers

`features/welcome/tour.js` lights one element at a time (a ring whose
shadow dims the rest) with a card beside it; the layer passes the pointer
through everywhere but the card. A step names its target by selector and is
passed over when that is not on screen, so one list serves a desktop and a
phone. It starts on its own once — on a first run (the welcome was shown),
when a chapter is on screen, and not when `settings.tour` is off or the
browser is automated (`navigator.webdriver`: the tests and the crawl take it
when they ask for it). `records.tour` keeps whether it is still owed.

`core/converse.js` recognises the questions the guide works out rather than
looks up, in English, Norwegian and Burmese whatever the interface language,
and what a count is of. `features/guide/knowledge.js` answers them before
anything is looked up — "how many verses in John 3" names a passage but is
not a request to go there — from the clock, `category.json` and the reading,
as an entry like any other. Counts are the canon's (31,106 verses), and the
answer says a translation that numbers differently may differ. "What can you
do" stays with the written topic for it. Nothing is sent anywhere: a
question the guide cannot answer is said to be one.

## 3d-x-c-vi. What a translation carries

`core/content.js` counts it: books of each testament, verses, words with
Strong's numbers, verses with cross-references, section headings, verse
titles. The catalog may carry the counts as each entry's optional `content`
(read and checked by `parseCatalog`; an entry without it says nothing), written
by `scripts/catalog-content.mjs` from the translation files themselves, read
the way the app reads them. The script lists a file the app would refuse and
leaves its entry without figures, and moves `updated` on so the app takes the
catalog as newer. A translation on the device is described from the counts
taken at install. The Library names only what is there.

The Guide draws on the same device: the reader's dictionaries and topical
indexes are held in memory by term for "who was", "what is", "verses about"
(`core/converse.js` recognises them last, and the guide answers them only
where a set has the subject); a passage is answered with its words from the
translation being read and the imported cross-references from it.

## 3d-x-c-vii. The phone shell

At 600 px and under (`PHONE_WIDTH`), `shell/phone.js` presents the same
workspace, registry and features the way a phone is used, after Apple's
Human Interface Guidelines; `body[data-phone]` is what `styles/phone.css`
goes by, so nothing in it reaches the desktop or a tablet. It is a
presentation, not a second app:

- The workspace keeps its tabs; the phone shows one at a time and hides the
  tab band. Read brings the chapter tab forward, Search the search pane as a
  tab, Library its document. Study and More are lists built from the
  registry's panes and documents; a row opens the pane (as "panes as tabs"
  does — on a phone a pane is always a tab) or the document, and remembers
  which list it came from for the way back.
- A verse's actions are the registry's `verseActions`, drawn as a sheet with
  their names instead of the desktop's popover (`shell.openVerseBar` goes to
  whichever is in front). Highlight colours are `annotations.toggleMark`.
- The text settings are the reading panel, placed as a sheet by the
  stylesheet. The book picker, the translations and the chapter's menu are
  sheets of the phone's own, made from the canon, the store and the commands
  the build has.
- The tab bar's offset follows the primary pane's scroll one to one
  (`--ph-off`), ignores the rubber band past either end, and settles only
  when no finger is down. History (`records.history`) stands in for the tabs
  a desktop reader would leave open.

- A pane asked for by name over the reading (`chrome.selectPane`) is offered
  to the phone first (`chrome.paneTabs.sheet`): the study panes are lent to
  a sheet with `paneTabs.host`, and returned when it is put away. Elsewhere
  they open as tabs.
- Translations read alongside are not panes on a phone: the workspace draws
  the first one's leaf only and hands the others to `chapterNote` as `under`,
  which puts each one's verse beneath the first's.
- The bar of books under a search's count (`scrubber`, features/search/phone.js)
  is a slider: a finger pressed on it and moved along puts the book under it
  just below the bar (the list jumps, it does not glide), a bubble on the
  body naming the book and its verses; a mouse names on hover and goes on a
  press; the arrow keys step from the book last gone to, left and right by
  the page's direction. The part under the finger is found by where each
  part is, not by its order. The strip is 7 px in a 26 px target, held under
  the field's row in portrait (`--sp-top-h`, measured). With the keyboard up
  the list has the keyboard's height as room at its foot, and the caret is
  re-seated only once scrolling rests (220 ms): moving the caret of a
  focused field makes iOS scroll it back into view, which froze the list.
- Search runs on the Search key, not on input, where `shell.phone.on`;
  Settings shows one section at a time from its own navigation, and rows
  marked `desk-only` are left out.

**The whole screen, on every page.** Nothing is set aside for the controls.
The room they need is padding inside whatever scrolls (`.leaf-scroll`, the
Study and More lists), so a page starts under the controls and runs under
them, and one scroll handler moves the tab bar for all of them (`--ph-off`)
and reports how far the page has moved (`--ph-y`, which the large title of
Search and the Library rides away on). A pane (Search, the Guide) scrolls
inside itself, and a canvas (the graph, the board) does not scroll, so those
keep clear of the controls instead. The Library's band is in the flow, not
sticky: options that are not being used do not hold the screen. A scroll
reported as a page arrives (the workspace restoring its place) is where the
page starts from, not a movement.

**Reach.** A sheet is a dialog: opening one moves the focus into it and
makes the workspace, the controls and the tab bar `inert`; closing it undoes
both and returns the focus to what opened it. A closed sheet is `inert`
itself, so nothing off screen can be tabbed to. The handle is a button
(`aria-expanded`) for the two heights. The tab bar is a `nav` of buttons
with `aria-current="page"`, built once — `paint()` updates attributes and
redraws the controls over the reading only when their signature (translation,
book, chapter, language, or the page's title) changes, because a control
rebuilt under a focus is a control taken away. `--ph-kb` is the height the
on-screen keyboard covers (`visualViewport`), added under a sheet.
`shell.phone.onBack(fn)` lets a page with places inside it (Settings'
sections) take the one Back button first.

## 3d-x-d. One knowledge, three views

Help and the Guide answer from one knowledge (`features/guide/knowledge.js`):
written topics, every command, verb, document and setting in the build, and
the downloaded answers, with one memory of what helped. It loads on first
use or when the browser is idle after startup, and is lent to other features
through `ctx.provided.guide` (the context is frozen; `provided` is the one
object on it that is not). The views draw the same cards (`cards.js`):

- **Help** (workspace): a question field first, the latest few answers
  under it, then things to do, every topic, and the reference documents.
- **Guide** (sidebar): the same answers as a conversation.
- **Palette**: `? question` puts the question to the Guide first, then the
  best answers as rows that act at once (`verb.suggest`).

## 3d-x-e. A pane in a workspace tab

A pane is built for a 240–400 px column, and on a phone its column is a
drawer over the text — the wrong shape for a search or a word study. So a
pane can be moved into the workspace, as a tab of kind `pane:<id>`.

- **One mounting, moved.** `chrome.paneTabs` lifts the pane's view out of its
  sidebar whole (`side.lift`: off the rows, nothing disposed) and lends it to
  the tab's body; while another tab is in front it waits, still mounted, in a
  hidden `.pane-parking`. Closing the tab puts the same entry back in its
  sidebar at its registered place (`side.put`). A second mounting was the
  alternative and was refused: two copies of the search pane would be two
  searches, and every pane's listeners would run twice.
- **The workspace knows a pane by its kind.** `docFor(kind)` answers for a
  registered document or a registered pane, so the tab strip, the tab menu,
  the switcher and session restore treat both alike. A pane's leaf body is
  `.leaf-pane`, not `.leaf-scroll`: the pane scrolls inside itself as it does
  in a sidebar, centred at 44 rem.
- **Sidebars and tabs never both hold it.** A lifted pane is out of the rows,
  and the rows are saved; on the next start `arrange()` sees it as offered and
  not placed, so it stays out, and the restored tab builds it (`side.make`).
  `selectPane` on a pane in a tab opens the tab; switching the pane off closes
  its tab first.
- **A pane tab is not detached.** A detached window would need a second
  mounting; pressed twice, the tab says so and stays.
- **Ways in.** Right-click a pane's own tab; *Open a pane as a tab…* in the
  palette (one command with a picker, not one per pane); or drag the pane's tab
  onto the tab band. With `paneTabs` on (Settings → Reading), wherever the
  sidebars are drawers the sidebar buttons list that side's panes and open the
  chosen one as a tab, and `selectPane` does the same.

**Double-click.** Detaching a tab by double-clicking it never worked: the
first press activates the tab, which draws the strip again, so the
`dblclick` went to a new element and the listener on the old one never heard
it — worse, the element was gone before the click, and a click on an element
that has gone is not counted, so the count never reached two. A press now
activates its tab after its click, and the double-click is heard on the
strip, with the browser counting clicks at the system's own speed.

## 3d-xii. Icons

The icon is the mark the earlier apps carried in the stores: a closed Bible
seen cover up, grey, lettered "the HOLY BIBLE … LAI SIANGTHO", with a red
ribbon. It is kept because readers already know it. Its lettering is stored as
outlines, so the SVG draws the same where its fonts (URW Bookman, Nimbus
Roman) are not installed. The cost is known: the lettering is legible from
about 64 px and a grey tile with a red corner below that, which is what a
browser tab shows.
The book has rounded corners and fills its square, so each system gets it in
the shape that system expects. A desktop shows the icon as it is: the book on
nothing, at 84 %. iOS cuts a rounded square rounder than the book's, so the
book is drawn just past the edge and the cut falls inside the cover. Android
and a maskable web icon may be cut to a circle, so the whole book is set
inside that circle (half of Android's layer, 62 % of the maskable icon) on a
tile of the grey the mark was always exported on, `#757474`. A lit candle in a
dark disc stood here for a while, and an open book with a red ribbon before
it.
The app does not show its own mark in its chrome: the ribbon's corner is the
window's drag handle, and the window, the taskbar and the browser tab already
say which app this is.

Every PNG icon — the desktop packaging set in `assets/`, and the favicon,
home-screen and maskable icons in `public/icons/` — is drawn from
`public/icons/icon.svg` by `scripts/icons.mjs`, which renders the SVG in
Chromium at each size. They are generated on demand and committed, not drawn
during the build: the build then needs no browser, and a packaging machine
gets the same bytes as a developer's. `assets/icons/source.sha256` is the hash
of the SVG they were drawn from, and `test/icons.test.js` fails when the SVG
has changed without the icons being drawn again, when a file is missing or of
the wrong size, and when the web manifest names an icon that is not there.

## 3d-xi. Compare, verse links, memory verses, the reading log

Four small features, each a pure core with its surface in a feature.

- **Compare** (`features/compare`). `verseAt(verses, n)` in `core/align.js`
  finds the verse that carries verse *n* in one translation — itself, or the
  one whose merge runs over it. The dialog reads one chapter per translation
  and keeps it while open, so stepping through a passage reads nothing twice.
  Stepping crosses chapter ends using the highest verse any translation here
  carries, falling back to the canon's count.
- **Verse links.** The address is `#/book/chapter[/verse[-to]]`. `syncHash`
  keeps a verse part while its chapter is the one open; a link is revealed
  only after the saved tabs are restored (`tabsRestored`), since restoring
  would otherwise replace it. `shell.passageLink` writes this page's own
  address on the web and `config.publicUrl` elsewhere, so a link made in the
  desktop app opens for somebody without it.
- **Memory verses** (`core/memory.js`, `features/memory`). Leitner boxes with
  intervals 0, 1, 3, 7, 14, 30, 90 days, due at local midnight; Hard keeps the
  box at half the interval, Again returns to box 0 in ten minutes and comes
  back in the same practice. The box sets how much is hidden (a third, half,
  initials, all), chosen by a sequence seeded with the card's id so a verse is
  hidden the same way each day. Words split on spaces with punctuation kept in
  sight; a Myanmar run is cut into syllables (a consonant begins one unless
  stacked after ္ or killed by ်). Cards are the feature record `memory`,
  read defensively.
- **Reading log** (`core/reading.js`, used by `features/plans`). Days read
  (the last 400) and every chapter ever read with its first day. A chapter
  counts after 30 s in front of the reader with the page visible, or when
  ticked in a plan. The streak counts back from today, or from yesterday while
  today is still unread, so it breaks only when a whole day is missed. The
  record is `reading`.

## 3e. Search

No index is built at install time; the scan reads `chapters` in pages, in a worker.

- **Matching** (`app/core/search.js`) has three modes and one flag — offered to the reader as two independent switches (whole words, regular expression) plus case, since a pattern sets its own boundaries and the two cannot both apply: plain terms (ANDed, `"quoted"` as a phrase), whole words (a term must sit on a word boundary, tested with `\p{L}\p{M}\p{N}_` — the marks because a Burmese vowel sign belongs to its word; without them a whole-word search for က found it inside ကောင်း), and a regular expression compiled as written. Case folds unless the reader asks otherwise. Plain and whole-word matching fold to NFD and strip Latin combining marks only; a pattern is matched against the text as written, since folding would change what it means. A pattern that cannot compile raises the reason, without the flags the reader never typed.
- **Plain text.** Every mode reads the verse without its Strong's numbers; a query that is one number reads the markup instead (see 3d-ix).
- **Scope**: a set of translations and a set of books. `store.scanChapters(identify, visit, { books, while })` reads one key range per book when a set is given — the key is `[identify, book, chapter]`, so each book is one contiguous range — a hundred records to a request, and asks `while()` between records, which is how a newer query abandons an older one mid-translation.
- **Counting is not limited**: the worker counts every match and keeps only the first `limit` rows (2,000). So the answer states how many verses matched, in how many chapters and books, and the tree lists every book that matched. Opening a book whose verses were past the limit searches that one book again, which is cheap.
- Results stream in batches of 40, each carrying the counts so far; the pane repaints at most once a frame.

Measured on three full-size translations: one translation 1.6 s, the same as a regular expression 0.3 s, all three 4.2 s, one book 0.17 s. The gap between plain words and a regular expression was the clue: a regular expression reads the text as written, and plain words folded every character with its own `normalize()` call — about a second a Bible. With folds remembered per character, ASCII only lowercased and the offset map built only for a verse that matches, one translation takes 0.2 s in the worker (0.6 s to a settled screen) and all three 1.1 s (1.3 s). `test/search-fold.test.js` holds the fast fold to the original's results.

---

## 3d-vii. Writing a translation out

The readers in `core/formats/` turn somebody else's file into the shape this app
keeps; `core/formats/write.js` does the reverse. They live beside each other
because **two** features want the same emitters — the source view shows one
chapter as USFM, the library exports any selection as the same — and written
twice they would be two half-correct USFM emitters that disagreed about
footnotes.

A writer is given a `selection` (the metadata and the chapters, in canon order)
and nothing else: no store, no DOM, no network. So it is as testable as a
reader, and the test that actually keeps them honest is the round trip — write
it, read it back through the matching adapter, compare verse for verse. Native
JSON, USFM, USX, OSIS, Zefania and CSV all survive that; Markdown is a document
to read rather than a file to import, and says so.

`describeLoss(format)` is shown before the button, not after the download. This
app keeps text, a heading, a cross-reference line and a merge, because that is
what it uses; it does not keep USFM's paragraphing, its poetry indentation or
its footnotes. A converter that implied a round trip through here was lossless
would be lying.

**The source view** is where that machinery is visible: the same chapter as
USFM, as OSIS, as the app's own JSON, beside the reading. Markdown is the only
editable one, and that is a decision rather than an omission — the notes round
trip works because `## Notes` is a boundary the reader's own material sits
below, and USFM has no such line.

The format, the copy and the save are **one button in the crumb bar**, which
also shows which format is on. They were briefly a toolbar over the text, and
that was wrong twice: it spent a strip of the workspace on three controls, and
wrapping the textarea in a flex column inside a scrolling box left it half the
height it had — `.source` is sized by `height: 100%`, which needs a parent whose
height is definite. The view is the textarea again, and the controls sit beside
the translation-info button.

**Options.** `write(format, selection, options)` takes what may be left out or
changed — `strongs`, `headings`, `references`, `notes`, `compact`, `names` —
and `optionsFor(format)` says which of them mean anything to a format, which is
exactly what the dialog offers. Every default is the whole file. The options
are applied once, to the chapters, before any writer sees them, so no writer
has its own idea of "without headings". An unknown option, or English names
with no source for them, is an error. The copyright is not an option: every
format with a place for it carries it (`\rem` in USFM, `rem` in USX), and a zip
carries `ABOUT.txt` from `aboutText(meta)`, which is where a spreadsheet's goes.
What a format loses is `lossOf(format)`, ids worded per locale as
`exp.loss.*`. Before the dialog opens, the library worker is asked (`probe`)
which of Strong's numbers, headings and references the translation actually
has, reading until all three are found; a chip for something absent is not
offered. Zips are deflated with the platform's `CompressionStream`; a single
file can be gzipped the same way.

## 3d-viii. A translation as it is published

`engkjvcpb_usfx.zip` from eBible.org is eight files, and the scripture is one of
them. The others are what make an import feel like an installed translation:
`BookNames.xml` is what the translation calls each book, the DBL metadata is its
name, abbreviation, language and rights, and `copr.htm` is the copyright in
full. Asking a reader to unpack that and hand over one file is asking them to do
the assembly, and it throws the rest away.

- `services/zip.js` reads and writes zips with no dependency: a central
  directory is a few fixed-width fields, and `DecompressionStream('deflate-raw')`
  does the inflating. It is in `services/` rather than `core/` because it is
  asynchronous, and it is still tested in Node — against archives it did not
  write, since a reader tested only against its own writer agrees with itself.
- `core/formats/pack.js` works out what each file in a bundle is, converts the
  scripture (merging a bundle that is one file per book), and folds in the book
  names and the metadata. Files it does not use are named in the report rather
  than silently dropped.
- The import dialog asks nothing it can answer itself: the bundle's metadata
  fills the name, the short name and the language, and there is no format
  question because the archive settles it.

## 3d-ix. Strong's numbers

Two halves, and only one of them existed.

**Carrying the data.** The docs said word-level markup rode along in a `word`
field; `translation.js` rejected `word` as an unknown verse key, so a file
carrying one could not be installed, and the USFM importer dropped
`\w grace|strong="G5485"\w*` *because* it expected that field. A KJV published
with its Strong's numbers arrived without them, and the only machine-readable
source of them in the world was being discarded. They are now kept inline, as
`grace{G5485}`, which is the notation `core/strongs.js` has always read and the
reading surface has always rendered — from USFM, from USFX's `<w s="…">`, from
USX's `<char style="w" strong="…">` and from OSIS's `lemma="strong:…"`.

**Saying what one means.** `openStrongs` printed the code and the sentence "No
lexicon is installed" from the day it was written, because there was no lexicon
and nowhere to get one. There is now: `core/lexicon.js` defines the file (one
per testament, keyed by the bare number, every field but the definition
optional — the public-domain transcriptions come in a dozen shapes and one that
refused a file for want of a transliteration would be a lexicon nobody could
assemble), and `services/lexicon.js` fetches it from the catalog repository the
way language packs are fetched. It has an object store of its own because it is
megabytes where a language pack is forty lines, and `records` is read whole at
startup. Nothing is fetched until a number is pressed, and only the testament
that number belongs to: a reader of the Hebrew never downloads the Greek. Until
then the popover *offers the download* rather than stating a lack — a dead end
with a button on it is a different thing from a dead end.

A bare number with no H or G is not guessed at when both lexicons are held: 430
is God in Hebrew and something else in Greek.

**Plain text by default.** The markup lives in the stored verse text, and for
a while every feature that read a verse had to remember to take it out. Most
did not: cards, the verse of the day, reading aloud, a copied or exported
passage, search results and the status bar's word count all showed
`word{H430}`. So the default moved to where the text is read.
`store.getChapter` returns plain text unless `{ markup: true }` is asked for,
and only the reading surface asks. A feature added later is right without
knowing Strong's numbers exist. Search reads the plain text too, so a phrase is
found across a tagged word; a query that is one number (`H430`, `g26`) is the
one search that reads the markup, and finds the words tagged with it.

**Numbers an edition adds.** Strong's Hebrew ends at H8674 and the Greek at
G5624. Tagged editions number past those ends for their own purposes:
STEPBible's prefixes and suffixes are H9001 upward, and eBible.org's tagged
Judson Bible marks the words that have nothing behind them in the source — the
particles Burmese needs — as H9999. `kindOf` tells the two apart. An edition's
number still ends the word it is on (a Burmese verse runs tagged words together,
so without it the next word would swallow this one), but it is never drawn as a
link, since no lexicon has an entry for it. It is kept in the stored text, so an
export carries it, and counted at install: `stats.strongs` is how many words
carry a Strong's number and how often each edition number appears, which the
translation's information and the import notice both say. A sense letter
(`H1254a`) is kept, in capitals; a search for H1254 finds every sense.

**Written out in each format's own markup.** An export used to carry the
inline notation into every format, so a USFM file held `God{H430}` — text no
other USFM reader understands. Each writer now uses its format's markup:
`\w God|strong="H430"\w*` in USFM, `<char style="w" strong="H430">` in USX,
`<w lemma="strong:H430">` in OSIS, `<gr str="430">` in Zefania (whose reader
now reads it back, lettered by testament) and a superscript in Markdown. The
inline notation is kept only where a format has no markup of its own: this app's
JSON and a spreadsheet. The round trip is tested for each, the edition's own
numbers included.

**Headings and cross-references switch too.** A translation's headings and its
cross-reference lines are as optional as its Strong's numbers, so each is a
setting (`headings`, `xrefs`), a command, and a switch in the reading panel's
*Show* row beside Strong's numbers.

## 3e-ii. Saying what the canon report means

`stats.books` is how many books a file holds; `diagnostics` is how it departs
from `category.json` — a book absent, a chapter past the canon's count, or a
chapter whose last covered verse is not the count the canon gives. The library
row used to render that as **"65 books · 50 differences"**, which raises two
questions and answers neither: is a book missing, and different how?

Both are knowable, so both are said. The row reads "65 of 66 books · 49
chapters a different length", the counts are kept *by kind* at install time
(the item list is capped, so a breakdown cannot be recovered from it later),
and the translation-info popover says in one paragraph what the canon is and
that a translation may legitimately differ from it.

**And some of those differences were ours.** A verse range — `\v 3-4` in USFM,
`number="3-4"` in USX, `id="2-3"` in USFX — was read as its first verse and the
range discarded, so every merged verse in a real edition became a chapter
reported as short. This app already has a field for exactly that (`merge`), and
the importers now record it. On an edition that merges fifty verses, fifty
"differences" were the importer's fault rather than the file's.

A licence gets a block of its own in that popover rather than a cell in the
facts grid, clamped to six lines with a press for the rest: the KJV Cambridge
Paragraph Bible's runs to five paragraphs, and in a narrow right-hand column it
turned the box into a scrolling wall.

## 3e-iii. Two pages that were doing too much

**Welcome** was four bordered panels, each with a heading, a paragraph and a
button of its own — a page that looks like a form to work through, shown to
somebody who has not yet decided to stay. It also offered four places to go
when only one of them can be first: without a translation there is nothing to
search, note or read. It is now one centred column with one button. The three
things worth knowing sit under it as facts rather than tasks — a line each, no
buttons, nothing to finish — and Help and Data and formats are a quiet pair of
links at the foot.

**Projects** took the card studio's manners, which is the same shape of
problem: a workspace whose controls should be at the top of it and out of the
way. The name, what can be added, and what happens to the whole project are one
strip of glyphs; the three "Add …" buttons used to sit at the *foot* of the
page, below however many entries there already were, which is exactly where
somebody adding a fourth is not looking. The two exports are one glyph with a
menu, because both are "take this out of here" and a strip is not the place to
explain the difference. The shelf's new and import are a plus and an arrow, and
when there is nothing on the shelf there is no shelf — a column headed
"Projects" saying "No projects yet" beside a page saying the same thing louder
is one empty state too many.

Where a glyph stands alone the name is its `title` and its `aria-label`, so
nothing is reachable only by recognising a symbol.

## 3e-iv. Looking a translation over

Six things worth knowing about a file turned out to be two different jobs, and
they are in two different places because putting them together makes neither
work.

**Navigation** is the headings and the book descriptions: a reader wants these,
and "where is the good shepherd" is a reading question. So the **Outline pane**
gained a scope — this chapter, this book, the whole translation — with a filter
once the list outgrows a screen. It already merged both kinds of heading for
the chapter in view; a heading index is that same list at a wider scope, which
is a control rather than a second pane. `book.info.desc` goes in the chapter
picker: by the time the chapters are on screen the book has been chosen, so one
line about it is context. That turned out to be the wrong room for it: a
chapter grid is a thing to aim at, and a paragraph over it is something to read
past sixty-six times. The description is in the book's own row in the report
instead.

**Inspection** is the merges, the differences, the missing books — facts about
the file rather than things in it. A reader never wants them; somebody
maintaining a translation wants all of them at once, with a way to jump to each.
That is the **Look closer** document: read once, wide, never consulted while
reading, which is exactly what a pane is not for. It also gives three surfaces
somewhere to lead. The library row has said "65 of 66 books · 49 chapters a
different length" since the last batch and the information popover has carried
the same counts, and until now both led nowhere — a count nobody can open is a
count nobody can act on.

**One pass, three answers.** The record keeps counts and a list of findings
capped at 400, so it can say whether anything is wrong and not where. Where is
in the chapters, which are already on this device, so the document opens on the
record and one press walks them — `core/examine.js`, a cursor like search's,
about a second. That single pass answers where the merges are, where the
headings are, and *every* difference from the canon rather than the first four
hundred, because the three questions are asked of the same rows. So there is
one button rather than one per section, and the stored cap stops being a
limitation to work around. The answer is kept per translation at feature scope
rather than inside the mount: a document is torn down when another tab is
shown, and a walk paid for once should not be paid for again for having looked
at a chapter.

**A book is the row.** The first version had a section per kind of finding —
differences here, merges there, headings somewhere else — which asks the reader
to hold three lists in their head to answer one question: *what about Isaiah?*
A book is the unit somebody works in, so the page is the figures and then one
list of books. Each row is the book's number, what the edition calls it, and
three counts (merged verses, headings, chapters whose length disagrees), and it
opens onto the chapters those counts came from, with the edition's own
description of the book above them. A book the file does not carry is still
listed, greyed, saying so — that it is absent is the news. `groupByBook` builds
that shape from a finished pass or, before one has run, from the record alone,
where merges and headings are `null` for *not known yet* rather than none.

The report leaves as a file: Markdown to read or attach, JSON to compare
against the same report taken later. Neither carries a timestamp — a report
that differs from last month's only in its date is a report nobody can diff.

The canon rules moved into that module and `parseTranslation` now calls them:
the check made at install and the check made later have to be the same code,
because two copies of a versification rule is two answers to one question and
no way to tell which is true.

The fixtures gained what a published edition actually has — a merged verse, a
pericope heading, a sub-heading, a book description. Everything that counts
those had until then only ever been exercised against zero.

## 3f. Rules that came out of defects

Each of these was a bug first. They are written down because in every case the
code that broke the rule looked perfectly reasonable, and in every case the
symptom appeared a long way from the cause.

- **A listener outlives what it closes over, so something has to own it.**
  `shell/fade.js` wired a `window` resize listener and two observers per
  scrollable node and offered no way to remove them. A chapter pane is rebuilt
  on every repaint — every chapter step, theme change, sidebar toggle and saved
  note — so reading through a book left hundreds of dead chapters alive, each
  held by its own handler, and hundreds of handlers running per resize. It is
  now a registry: one listener and one observer of each kind for the whole app,
  a set of the nodes they serve, and anything no longer in the document dropped
  on the next pass. `test/fade.test.js` wires two hundred repaints and asserts
  the set stays at one.

- **A dialog's safeguard has to survive its own keyboard handling.** The
  confirm dialog opens with the *cancel* button focused, precisely so that a
  reader pressing Enter out of habit destroys nothing — and then a `keydown`
  handler answered yes from anywhere and suppressed the cancel button's own
  activation. Enter on "Erase everything" erased everything with the focus ring
  sitting on Cancel. There is no Enter handler now; both buttons are buttons.

- **Repair the state, do not render around it.** `renderPanes` filtered
  translations that were no longer installed out of what it drew, leaving
  `state.translation` naming a deleted file. Everything that is not that
  function reads the state: closing the second column closed the first, and the
  outline, the card studio, reading aloud, the exports and the status bar all
  asked the store for a translation that had been deleted, once per repaint. It
  now writes the repaired list back and lets the re-render follow.

- **Geometry must ignore what is not on screen.** Both drag surfaces compared
  the dragged item against every sibling's rectangle, including the ones
  `fitStrip` had hidden — which measure zero and therefore sit to the left of
  everything, and so were "passed" by any movement at all. A five-pixel nudge
  sent a tab to the far end of the strip, and in the drawer layout, where only
  the active tab is visible, every drag did.

- **One record, one writer — or the writers have to agree.** `records.save`
  replaces the whole value, and the search feature wrote its record from two
  places: the pane and the Settings page. Each held a snapshot from when it was
  built, so whichever wrote last silently undid the other. The settings row now
  re-reads before patching, and the pane listens for changes it did not make.
  The same shape of race, one layer up, is why the composer captures its
  passage before an `await` and checks it after: a save that lands after the
  reader has moved re-files the note they were writing onto the chapter they
  moved to.

- **An abbreviation must never outrank a standard code.** `bookMatcher` built
  one flat table with first-writer-wins, filling it from the canon and then
  from the USFM and OSIS code tables, so that "a code table must never take a
  name away from" the canon. But `ISA` is the USFM code for Isaiah and nothing
  else, while the canon lists `I Sa` among 1 Samuel's abbreviations — and both
  normalise to `isa`. 1 Samuel is book 9 and was written first, so it kept the
  key: **every USFM and USFX import filed Isaiah's sixty-six chapters under 1
  Samuel and then reported Isaiah missing.** The table is built in three layers
  now — codes, then the canon's own names and short names, then the
  abbreviation variants — because a code is an identifier written by a machine
  and an abbreviation is a convenience somebody typed. A test walks all
  sixty-six books and asserts each answers to its own code, name and short
  name; `category.json` also lost `I Sa` and `IS` from 1 Samuel, the only two
  ambiguous entries in the whole canon.

- **A rebuilt element starts at the top, so the place has to be kept
  somewhere else.** Every tab change rebuilds the workspace — a chapter's
  leaves are built fresh, a document is unmounted and mounted again — and so
  does every state change, which is why saving a note while reading threw the
  scroll away too. `renderPanes` now notes where each pane was before it
  replaces anything and puts it back after, keyed by the tab *and its
  passage*: coming back to a tab is coming back to what was left there, while
  stepping to the next chapter in that tab is a different thing to look at and
  belongs at its beginning. A verse asked for still wins over both — the
  reader has just said where they want to be — and because a document's
  contents arrive after its mount, the restore tries again for a few frames
  rather than once into a box that is still empty.

- **An async render needs a generation, or the slower answer wins.**
  `renderPanes` awaits the store several times and runs on every state change,
  so two changes in a row put two runs in flight — and the older one, finishing
  last, put back what the state said when it started. Setting a value and then
  opening a document is exactly that shape, which is why "Look closer" opened
  an active, empty tab and worked on the second press. It now takes a run
  number and checks it after every await, the same rule `fillBook` and the
  outline pane already follow.

- **A label that cannot fit must be cut, not wrapped.** `.btn` is one line
  tall by declaration, and a label too long for the room — which is every
  label in a 240 px pane — wrapped onto a second line that the fixed height
  then sliced through, so the words read as spilling over the border. Three
  things were needed and only one of them is obvious: `white-space: nowrap`
  stops the wrap, `min-width: 0` is what lets a button in a flex row shrink at
  all (the default is its own content's width, which is precisely what has to
  give), and an *element* around the label is what `text-overflow` can act on
  — a bare string beside an icon is an anonymous flex item, which cannot be
  given an ellipsis and was being cut through the middle of a letter instead.
  `h()` wraps a button's plain-text children in that element, so the wrapping
  is in one place rather than at two hundred call sites and
  `h('button', { class: 'btn' }, icon('x'), 'Add the passage on screen')`
  still reads the way it did.

- **In a column, flex-basis is a height.** `.set-text { flex: 1 1 200px }` is
  a sensible width for a label in a Settings row. The card studio's panels turn
  their rows into columns, and there the same 200 px became the label's
  height: every label in the colour, shape and type panels sat a couple of
  hundred pixels above its control. Nothing failed and no screenshot at the
  size anyone reviewed happened to show it. A rule that sets a basis has to
  say which direction it means, and `test/e2e/cards.test.mjs` opens every
  panel on a desktop and on a phone in Burmese and compares each row's height
  with what is drawn in it — measured by the words inside a label, not its
  box, since the box was the part that had stretched. The test was run once
  against the old stylesheet to see it fail; a check that has never failed
  has not been shown to check anything.

- **A band of tools is fitted by measuring it.** The Library's band first
  relied on a container query and on its sources being allowed to shrink. At
  a width in between, the sources ran out of their row and the filter field
  sat on top of "From a web address", covering it. Only a test that tried to
  press it noticed. The band is now measured after every paint and on every
  resize, and steps down only when it overflows, the way the Cards band does.
  `library.test.mjs` checks at six widths that no two of its tools overlap.

- **A grid takes every child as a cell.** The List layout is a two-column
  grid, the verse number and its text. A verse whose text was one string had
  one element after the number; a verse carrying a Strong's number had
  several, and each went into a cell of its own, so the tagged word stood
  alone on a line. Everything after the number is now one `.vtext` element.
  The existing tests read the text, never the layout, and no fixture combined
  a tagged verse with the List layout until the crawl did.

- **A shortcut the app ignores is a shortcut the browser takes.** The key
  handler returned early whenever a dialog was open, so Ctrl+P inside the
  quick switcher reached the browser and opened Print. The keys that open a
  list now work from inside one and replace it.

- **Look at the result with the fonts a reader has.** Every Burmese
  screenshot taken in the development container was drawn with Unifont,
  which cannot shape Burmese, so review of Burmese layout was review of the
  wrong glyphs. Noto Sans Myanmar is now installed there before screenshots
  are taken.

- **A test waits for the thing, not for a time.** A step dragged a sheet by
  its handle 450 ms after the sheet was asked for; on a slow machine the
  sheet was still sliding, the drag missed, and `master` went red on code
  that had passed three times. Before a measure or a press at a position,
  a browser test uses `settled(read)` or `settledBox(locator)` (the answer
  once it holds still for 120 ms) or `until(read, wanted)` (an expected
  change), all in `test/e2e/harness.mjs`; each fails with what it last saw.
  A fixed wait stays only where the time is the subject (a toast's five
  seconds, a field shown not to move).

- **A check that is allowed to fail is not read.** The WebKit job reported
  without blocking for weeks and showed 81 failures nobody opened. Most
  were one console notice; under them were five defects iPhones had: the
  bar's Back left 28 px aside when its slide-in did not finish, a pressed
  verse losing its tint to a redraw, the Books list under its controls, no
  menu from the keyboard, the source view short of its pane. An advisory
  job gets a date by which it is required or removed.

- **State that draws nothing redraws nothing.** `verseHintSeen` is kept and
  shown nowhere, yet setting it drew the reading again, which took the tint
  off the verse whose sheet had just opened (WebKit draws after the tint,
  Chromium before). The shell's subscriber skips keys in `UNSEEN`.

- **An animation is taken off by the clock as well as by its end.** WebKit
  left the phone bar at the first frame of `nav.animate(...)` when the
  animation was interrupted. Whatever is animated into place is cancelled
  when its time is up, finished or not, so the resting place is the
  stylesheet's.

- **What points at one page leaves with it.** The verse tip is appended to
  the body, so it stayed over Settings, Search and every other page when a
  tab was pressed before *Got it*; the crawl found it as a button on top of
  each page's own. It is put away whenever the reading is not in front or a
  sheet opens, and offered again with the reading. Its state is declared
  above the first paint, which may be the one to put it away.

- **A word shown by the stylesheet names nothing.** On a phone the Library's
  *Get* is a `::after` from `data-short`, with the icon and the text span
  hidden: a button with no name for whoever has the page read aloud. Each
  carries an `aria-label` that says what it gets ("Get: Nave's Topical
  Bible").

- **Say what the app does, checked against the code.** The stores'
  descriptions and the Account page said an account keeps notes across
  devices; nothing uploads them. The notes for review now say what an
  account is for today; the words readers see are item 4a of the roadmap.

- **Measure a sticky head after it is filled, from its lowest part.** The
  Books sheet's list took its top room from the head's height before the
  testament and kind controls were painted, and WebKit's `ResizeObserver`
  did not report the growth. `clearHead()` (shell/phone.js) measures to
  the lowest foot of the head's parts, and is called again once the
  controls are painted and when the sheet has slid in.

## 4. Catalog update flow

1. First run: bundled catalog, labelled with its date as potentially outdated.
2. Check remote on demand, or at most once per 24 h when online (`fetch` with `cache: 'no-cache'`).
3. Compare remote top-level `version` / `updated` with the stored catalog; unchanged → stop.
4. Validate shape; on failure show a clear error and keep the stored catalog (explicit, reported — not a silent fallback).
5. Per installed translation: `Number(catalog.version) > Number(installed.info.version)` → "update available". Installed but missing from catalog → kept, marked "no longer listed".
6. Download: validate `info.identify`, book ids against `category.json`, then atomic replace.

---

## 5. Parallel view

- Each translation yields spans per chapter: verse `n` → `[n, merge ?? n]`.
- Spans from all open columns are merged by overlap; each merged group is one **row**.
- A column cell holds all of its verses whose start falls inside the row. Missing verses render as an empty marked cell; extra verses form their own row.
- `story` and `verse.title` headings render inside the owning column's cell, so one translation's headings never shift other columns.
- A single CSS grid (one row per group) removes the need for JavaScript scroll syncing. Split panes, if kept, use row ids as scroll anchors.

---

## 6. Directory structure

```
app/                      shared UI — never imports from targets/
  boot.js  config.js  registry.js
  core/                   pure: category, catalog, translation, align, reference,
                          settings, search, annotations, markdown, plans, source,
                          strongs, time, aliases/
  services/               store (IndexedDB), library, settings, records, search,
                          transfer, aliases loader
  workers/                library.worker.js, search.worker.js
  core/  … plus passage.js (export shapes), projects.js (study projects)
  core/  … plus card.js (verse-card templates and layout)
  shell/                  chrome, workspace, reading, readingpanel, versebar, floats,
                          dragdrop, markdown, tree, modal, menu, confirm, colorpicker,
                          numberrow, settingrows, theme, i18n, icons, dom
  features/               library, settings, search, notes, bookmarks, composer,
                          notes-manager, tags, backlinks, outline, plans, graph,
                          board, ink, speech, verse-card, help (help/formats.js),
                          updates, export-chapter, export-passage, projects, welcome
  styles/                 shell.css (Phase 1 design system), views.css
targets/
  csp.js                  production Content-Security-Policy
  web/                    index.html, main.js, platform.js, theme.css, manifest, sw.js, shell-plugin.js
  tauri/                  index.html, main.js, platform.js, theme.css, speech.js
    src-tauri/            the shell: lib.rs, commands.rs, policy.rs, update.rs,
                          tauri.conf.json, capabilities/, icons/
    plugins/speech/       read aloud by the phone: Android's TextToSpeech, and whole
                          chapters with the screen off (Android, iOS)
public/                   category.json, book.json, icons
assets/                   the app's icon sources; linux/ AppStream metadata
scripts/aliases.mjs  scripts/version.mjs
test/                     unit + boundary tests, fixtures
  e2e/                    harness.mjs (server, browser, fixtures), app.test.mjs,
                          perf.mjs (measurements), tauri.mjs (the app, over WebDriver)
.github/workflows/        check.yml on every push, release.yml on a v-tag
```

Toolchain: Vite 7, Tauri 2.13 (CLI from npm, crates from crates.io), Rust ≥ 1.92. No runtime npm dependencies; the page reaches the shell through `window.__TAURI__`, not Tauri's npm packages.

## 6b. Phase 1 shell

`app/styles/shell.css` is Phase 1's stylesheet unchanged (1,578 lines: token ramp, chrome, reading surface, modal, status bar). The shell rebuilds that markup from the registry, so the design carries over without a rewrite:

- ribbon ← commands flagged `ribbon`; sidebar strips ← `registry.pane`; tabs ← chapters plus `registry.doc`.
- reading is the shell, not a feature: tabs, panes (leaves), breadcrumbs, the chapter surface.
- each verse, with its `story`/`title` headings and its references, is one `.vblock`; parallel rows are levelled per `alignChapter` group and synchronised scrolling follows the verse, not the pixel offset. Pane starts are levelled first, and `.chapter` carries a hair of padding so the first heading's margin cannot collapse through the measurement.
- theme, accent, verse layout, sync scroll and row alignment live in settings, so an export carries them.

Accent tokens are redefined per theme in the ramp (`html[data-theme="light"] …`), so a target's `theme.css` must match that specificity — a plain `:root` override loses.

Everything Phase 1 offered is now ported: notes and the composer, the notes manager, search, bookmarks, tags, backlinks, outline, the link graph, the study board, ink, reading plans, speech, verse cards, detached windows, tab and pane drag-and-drop, source mode and Strong's numbers.

Two behaviours are deliberately not Phase 1's:

- The board edits a card through a textarea laid over it, not `window.prompt`, which the desktop engine does not implement.
- The link graph is drawn from what the reader has touched — chapters carrying notes or bookmarks, the wikilinks between them, and the cross references printed in those chapters — rather than from a static table of chapter references. The whole canon would be tens of thousands of edges nobody can read.

## 7. Per-target customization

Rule: shared code under `app/` never asks which target it runs in. Variation is decided once, in `targets/*/main.js`, by **composition**.

```js
// targets/tauri/main.js (abridged)
/**
 * The app's page in the Tauri builds (desktop, Android, iOS).
 *
 * Differs from the web build only in what is listed here: an extra feature
 * (export-chapter, which needs a native save dialog), the platform services
 * backed by the shell (platform.js), and the app's theme.
 */
import { start } from '../../app/boot.js';
import library from '../../app/features/library/index.js';
import reader from '../../app/features/reader/index.js';
import parallel from '../../app/features/parallel/index.js';
import exportChapter from '../../app/features/export-chapter/index.js';
import { createPlatform } from './platform.js';
import './theme.css'; // after boot.js so target tokens override the defaults

start({
  root: document.getElementById('app'),
  createPlatform,
  features: [library, reader, parallel, exportChapter],
  config: {},
});
```

Mechanisms:

| Variation | Mechanism |
|---|---|
| Feature on/off | Feature modules listed in the target entry. Unlisted features are tree-shaken out of the bundle. |
| Colours, spacing, typography | `app/styles/shell.css` defines the tokens (its `:root` block); `targets/*/theme.css` overrides them. CSS only. |
| Native capabilities (dialogs, window, menus, external links, auto-update) | `platform` object injected at boot; features declare `requires: ['saveFile']`. |
| URLs, defaults, limits | Plain `config` object passed to `start`; unknown keys are rejected. |

Feature module contract:

```js
export default {
  id: 'export-chapter',
  requires: ['saveFile'],            // platform capabilities
  setup(ctx) { /* register commands, views, settings via ctx */ },
};
```

- The command palette, menus and settings are built from registered features, so an absent feature leaves no dead UI.
- `boot` throws at startup if a listed feature requires a capability the platform lacks (fail-fast, clear message naming feature and capability).
- `test/boundaries.test.js` fails the suite if any file under `app/` imports from `targets/` or references Electron or Tauri, `window.__TAURI__`, `window.__LAI_NATIVE__`, `window.lai`, `import.meta.env.MODE` or compares `platform.id`; and if `app/core/` touches the DOM, storage, `fetch` or `import.meta.glob`.

Verified: the web bundle contains no export-chapter code; the desktop accent token appears only in desktop CSS.

Trade-offs accepted:

- Two small `index.html` shells (one per target) duplicate a few lines of markup.
- The feature registry adds one level of indirection; it is justified by per-target feature sets and by the existing command-palette model.

---

## 8. Build outputs

| Path | Content |
|---|---|
| `dist/web/` | Static PWA build |
| `dist/tauri/` | The app's page, embedded by the shell |
| `targets/tauri/src-tauri/target/` | The shell's Rust build, and the installers under `release/bundle/` |
| `targets/tauri/src-tauri/gen/` | The Android and iOS projects `tauri android init` / `tauri ios init` generate, and the capability schemas |
| `release/` | The installers gathered under their published names (`scripts/collect-bundles.mjs`) |

All are git-ignored.

---

## 9. The app: Tauri

The desktop build was Electron until 2026-11-30; it is now Tauri, and the same
build makes the Android and iOS apps. Decided then: Tauri on every system,
Linux included; the window buttons drawn by the app on Windows and Linux; Android
and iOS together; Tauri's updater, which installs in place. The plan and the
reasons are in the project's `tauri-migration.md`.

What changed and what did not. `app/` did not change beyond what any target
could use: everything native was already one `platform` object with a handful
of capabilities, and the new target implements the same ones
(`targets/tauri/platform.js`) on the shell's commands
(`src-tauri/src/commands.rs`):

| Capability | Under Tauri |
|---|---|
| `saveFile` | The dialog plugin's save dialog, then the shell writes the file (on a phone, through the fs plugin, which knows Android's `content://` and iOS's security-scoped files) |
| `openExternal` | The opener plugin, https only |
| `appInfo` | The version from `app/version.js` (read by `build.rs`), Tauri's and the webview's versions, the system |
| `fetchBytes` | reqwest in the shell: https only, redirects only to https and at most 10, 150 MB at most, given up after 30 s without a byte. The answer is the raw bytes (an `ArrayBuffer`), prefixed with the content type's length and the type |
| `checkUpdate`, `installUpdate` | The updater plugin (below); desktop only |
| `windowControls` | The window's own minimise, maximise, close and dragging, for the app-drawn caption (`app/shell/caption.js`) |
| `backButton` | Android's Back, stepping back through the phone shell (`phone.systemBack()`) and leaving the app only from the reading |
| `print: false` | A phone's webview opens no print dialog, so *Print a sheet* is not offered there |

`window.__LAI_NATIVE__` (`{ os, frame }`) is set by the shell before the page's
scripts run, because the band's layout depends on it and asking would mean
waiting.

### Security

- Only the app's own window gets the commands (`capabilities/*.json`, `windows: ["main"]`, nothing for remote pages). Each command is its own permission (`build.rs`, `AppManifest`), and the plugins the shell uses — dialog, fs, opener, updater — are used from Rust only, after the shell's own checks; the page is granted nothing of them. `test/tauri.test.js` holds the capabilities to the command list; `test/e2e/tauri.mjs` shows the page refused when it calls a plugin itself.
- The window shows the app and nothing else (`on_navigation`): an address that is not the app's — by scheme, host and port (`policy::is_app_url`) — is refused; an https one goes to the system browser. A file dropped on the window is taken by Tauri's drop handler and never navigated to.
- The content policy is the web build's (`targets/csp.js`), set by Tauri from `tauri.conf.json` so it can add what its IPC needs; `test/tauri.test.js` holds the two equal.
- `policy.rs` has the shell's rules and their tests (`cargo test`).

### Engines

Electron shipped one Chromium. Tauri uses the system's webview: WebView2 on
Windows, Android's System WebView, WKWebView on macOS and iOS, WebKitGTK on
Linux. The app's floor is the Safari 16.4 engine (macOS 13.3, iOS 16.4,
WebKitGTK 2.40) and Chromium 111: `DecompressionStream('deflate-raw')`,
`adoptedStyleSheets`, `:has()`, container queries and `color-mix()` all need
it. `test/e2e/tauri.mjs` checks each in the real Linux webview, and the browser
suites run in Playwright's WebKit as well as Chromium (`E2E_BROWSER=webkit`).

Read aloud depends on the webview's `speechSynthesis`. Android's has none
(Chromium issue 40417848), so the app adds a stand-in backed by Android's own
TextToSpeech (`targets/tauri/speech.js`, `plugins/speech`), and the feature is
the same code everywhere. Ubuntu's WebKitGTK has none either, and there is no
stand-in yet: on Linux the command says read aloud is not available. Electron
could read aloud on Linux where speech-dispatcher was installed; this is a loss
there until a Linux stand-in is written (the same plugin, backed by
speech-dispatcher).

The status bar's storage figure reads "unknown" in WebKitGTK, which does not
report an estimate.

### Window

No system title bar on Windows and Linux: the app draws minimise, maximise and
close at the end of the band (`.caption`, 3 × 46 px, `--wc-w`), and the band
moves the window. macOS keeps its traffic lights, inset over the band
(`TitleBarStyle::Overlay`). WebKit and WebView2 ignore CSS `app-region`, so a
press on the band's drag regions (`.band-drag`, minus its controls) starts the
move from the page (`startDragging`), and a double click maximises. On
Windows 11, hovering the app's maximise button does not show the Snap Layouts
menu (the system's own button would); Win+Z still does.

Window size, place and maximised state are kept by the window-state plugin,
restored before the window is shown; a second launch focuses the open window
(single-instance plugin).

### Updates

`latest.json` on the latest release names the version (`26.10.18+2`) and, for
each system that installs itself, the installer and its signature, made with
the release's private key (`TAURI_SIGNING_PRIVATE_KEY`); the public key is in
`tauri.conf.json`, and a download whose signature does not match it is
refused. The comparison is the app's own (`policy::is_newer`, against
`app/version.js`), because semver calls two builds of one day equal. Windows
(NSIS), macOS and an AppImage install the update and restart; a `.deb` or
`.rpm` belongs to the package manager, and the reader gets the release page.
A release stays a draft until every installer is attached, and a release with
no desktop installers is never marked latest, so `releases/latest` always has
a `latest.json`.

### Readers coming from the Electron app

Electron kept the library in Chromium's profile (`~/.config/Lai Siangtho`,
`%APPDATA%\Lai Siangtho`, `~/Library/Application Support/Lai Siangtho`); Tauri's
webview keeps its own, and cannot read that one. Translations download again;
notes, marks, projects and settings move with the one-file export (Settings → *Your material*)
made in the Electron app and restored in the new one.

---

## 9b. Failure states and recovery

Every failure has a named cause and, where one exists, an action.

| What fails | What the reader gets |
|---|---|
| A feature throws while registering | The other features start; one message names the feature and the reason. Reading is never lost to a study tool. |
| A pane or document throws on mount | The error is rendered inside that pane's own body; the rest of the chrome is untouched. |
| Storage is full (`QuotaExceededError`) | A message naming the remedy (remove a translation, free space) instead of the browser's wording. Install is one transaction, so the previous copy survives. |
| Another window upgrades the database | `onversionchange` closes the connection and reports it once, rather than letting every later write fail on its own. |
| An upgrade is blocked by an older window | The open is refused with a message naming the cause. |
| The application cannot start at all | A screen with the message, **Try again**, and a two-press **Erase stored data** (`indexedDB.deleteDatabase`), with what erasing costs stated. |
| A chapter is missing from a stored copy | Told apart from a translation that omits the book: when the translation's own index lists the book, the copy is incomplete, and **Download again** repairs it in place. |

`shell.repairTranslation(identify)` is the single repair path, shared by that callout and the translation information popover. It reinstalls over the held copy; a failed attempt leaves what is stored alone.

---

## 9c. Keeping the application current

Neither target downloads anything without being asked. The mechanism differs and `app/features/updates/` knows neither: both arrive as platform capabilities, and a target with neither gets no command.

| Target | Capability | Behaviour |
|---|---|---|
| Web | `updates` (`targets/web/register-sw.js`) | A new service worker installs and **waits**. The reader is offered *Reload*; `apply()` posts `take-over`, the worker calls `skipWaiting()`, and `controllerchange` reloads every open page of the app — not only the one where the reader said yes, since the new worker deletes the old build's cache and the host no longer has its hashed files. The first worker ever installed takes over a page that had none, and that reloads nothing. The precache is fetched with `cache: 'reload'`, past the browser's HTTP cache, so a build never caches the previous build's `index.html`. Assets from two builds never mix. |
| Web | `install` | The browser's own install offer, held until the reader asks for it, rather than shown as a banner. |
| Desktop app | `checkUpdate`, `installUpdate` | The shell asks the updater for the latest release's `latest.json` and returns `{ current, latest, url, newer, install }`; versions are compared part by part with the build of the day (section 9, *Updates*). Where the copy can replace itself (`install`), the reader is offered *Install and restart*; otherwise a link to the release. Nothing is downloaded until the reader asks. |
| Phone apps | — | Updated by their stores; no command. |

The check runs at most once a day, silently unless there is something to say, and by hand from the palette.

---

## 9d. Distribution

- Releases are made in `laisiangtho/scripture`, the same repository the updater reads; the tag (`v26.09.24.3`) is the stamped version with a `v`.
- Targets: AppImage, `.deb` and `.rpm` (x64, built on Ubuntu 22.04 so the AppImage runs on it and later); the NSIS installer (x64); one universal `.dmg` and the `.app` the updater installs (ad-hoc signed); a signed Android APK and AAB; a signed iOS build uploaded to App Store Connect. The Electron build's portable `.exe` and Linux `.tar.gz` have no Tauri equivalent and were dropped. `docs/releasing.md` has the reasons for each.
- Window chrome and window state: section 9, *Window*.
- `.github/workflows/ci.yml` runs once for every pushed commit: the unit tests and the browser suite in Chromium (`test`); the suite again in WebKit (`webkit`); the shell's Rust tests and Clippy, then the Linux app built and driven over WebDriver (`test/e2e/tauri.mjs`); and debug builds for Android and iOS. A pull request starts no run of its own: it shows the run of its head commit's push. A newer push to a branch cancels the run it supersedes, except on `master`. The WebKit job is required since it first passed (19 December 2026); the iOS build is advisory until macOS runners are reliably assigned to this repository; the Android build is required. A ruleset on `master` (repository settings, "master: checks pass before merging") refuses a merge until `test` and `webkit` pass on the commit, and forbids deleting the branch or pushing over it. The same workflow is started by hand for one browser, with all suites or the named ones (`gh workflow run ci.yml --ref dev -f browser=webkit -f only="test/e2e/phone.test.mjs"`); runs started by hand do not cancel one another, so the same suites run several times side by side show a step that fails only now and then. `crawl.yml` runs the crawl (`npm run test:crawl`, six screens, each its own job) every night on `dev`, by hand, and when the crawler changes; a screen with a finding fails and keeps its screenshots as an artifact. `deploy.yml` deploys the website to its Cloudflare Worker: `dev` to `beta.laisiangtho.com` on every push, `master` to `laisiangtho.com` only once the repository variable `LIVE_ENABLED` is `true` (`docs/website.md`). `release.yml` runs when the head commit of a push to `master` starts with `release:web`, `release:desktop` or `release:all`: it calls the same checks as its gate, then publishes the web build to `laisiangtho.github.io`, the installers and `latest.json` to a GitHub release, or both. The iOS and Android store builds are `app.yml`, one build per run from the Actions tab: a test APK, the Play bundle, or the iOS app uploaded to TestFlight. `scripts/release-plan.mjs` reads the commit message and refuses a version the stamped files disagree about, and a desktop release while the updater has no real public key; the procedure and its one-time setup are in `docs/releasing.md`.

---

## 9e. Reaching every kind of reader

The app is meant for people who use a Bible very differently — somebody reading
a chapter a night, a student comparing editions, a preacher preparing Sunday, a
translator checking a name, a programmer fixing a verse. What each of them
needs is not a different app but a different *way in*, and the cheapest way in
is the one they already know how to use.

| Way in | For whom it is the natural one |
|---|---|
| Buttons, panes, the books tree | anyone, and the only way that needs nothing learned |
| The command palette, by name | a reader who knows what a thing is called but not where it is |
| Palette verbs, by instruction | someone who works in a terminal and would rather type than point |
| References in shorthand (`ps 23`, `psa 3:2-4`) — palette, switcher and the books filter | anyone in a hurry; a student moving between passages |
| Projects and the composer | a preacher, a teacher, a student writing something |
| Export: Markdown, citation, sheet, file | whoever the writing is *for* — and every program that is not this one |
| "Data and formats", diagnostics, the alias tool | a translator, a maintainer, a programmer |

Two rules keep this from becoming several apps in a trenchcoat:

- **Nothing is reachable only by typing.** Every verb is also a button or a
  command; the Shortcuts document lists the verbs from the registry, so the
  keyboard route is discoverable from the pointer route.
- **Nothing is reachable only by pointing.** Everything on the settings page is
  also a command, and every document opens from the palette.

The first run says as much in four lines, and is in Help afterwards.

---

## 10. Verification performed

Everything below was run by hand during development. What is worth keeping now lives in `test/`, so it runs again on every change:

| Command | What it covers | Cost |
|---|---|---|
| `npm test` | 68 unit and boundary tests — parsers, alignment, references, settings, language packs, registry, and the rules that keep `app/` target-agnostic | ~1 s |
| `npm run test:e2e` | 35 ordered checks against the real `dist/web` build in a browser, with the catalog repository answered from generated fixtures: first run, install and read, the reading panel, parallel alignment, three-source names with the canon as the accessible name, language packs fetched once and cached, marks surviving a translation switch, tab reorder and detach leaving nothing behind, sidebar rows and the empty-sidebar rail, search, the narrow layout, reload persistence, the install report, a damaged copy repairing itself, and the search engine — its counts, its tree, whole-word and regular-expression matching, a pattern that cannot compile, and a scope narrowed to one book that survives a reload; that the chrome selects nothing and keeps the arrow while the scripture selects normally; that the books tree opens and shuts as asked with following on and off; and that the text panel stays on screen without a scrollbar at every interface size. Batch J added six: that the first run shows the greeting and hands over to the Library; that the palette takes an instruction (`mark exo 2:3` bookmarks and goes there, twice to undo it) while a bare word is still the command of that name; that a passage leaves as Markdown with a note written through the palette inside it; that a project keeps a passage, its verses and what was written about it across a reload; that Settings gathers the rows Search and the Books pane own, keeps what cannot be undone at the bottom, and reaches the reading surface; that dragging the accent colour repaints nothing and keeps only the colour it stopped on; and that Escape answers the confirmation dialog with no. Batch K added six more: that a card is drawn from the verses that were chosen rather than the first one; that the card studio draws the template it is given and keeps the templates across a reload; that a ribbon button can be dragged to a new place, dragged off the rail and put back by its undo, and still runs its command on a plain press; that a pane strip too narrow for its tabs hides them whole, counts them on its button and lists the row; that a document repainting itself keeps the reader's scroll position; and that every document has exactly one box that scrolls. It ends by asserting that nothing was logged and nothing 404'd but the language pack the fixtures deliberately omit | ~150 s |
| `npm run test:app` | The Tauri app on Linux in WebKitGTK, over WebDriver: the shell's start-up script, its commands and what they refuse, what the page may not call, that the window stays on the app, the app-drawn window buttons, and the engine features the app needs | ~15 s |
| `npm run test:rust` | The shell's rules: the app's addresses, https only, version order, save filters | ~1 s |
| `npm run test:perf` | Measurements at full size (below) | ~30 s |

The browser driver (`playwright-core` and a Chromium build) is the one thing the unit tests do not need, so it is optional: the suites report why they cannot run and skip rather than fail.

### Measured at full size

Three complete Bibles — the canon's real chapter and verse counts, verses of realistic length — on one machine, so the numbers are for comparison over time rather than a promise:

| | |
|---|---|
| start with nothing installed, to the catalog | 714 ms |
| install a 4.0 MB translation | 482 ms |
| install a 10.1 MB translation (Burmese, UTF-8) | 1,199 ms |
| open Psalm 119 (176 verses) | 356 ms |
| next chapter | 145 ms |
| three parallel panes over Psalm 119 | 233 ms |
| scroll that to the end | 424 ms |
| search one full translation (31,102 verses) | 1,185 ms (results stream as they are found) |
| the same, as a regular expression | 239 ms |
| search all three (93,000 verses) | 3,061 ms |
| the same, narrowed to one book | 150 ms |
| reload with everything open | 752 ms |

Measured again at 26.09.26.4. Nothing in the reading or search path changed, but the machine these run on is shared and its figures drift by a factor of two between runs on the same build — the second run of the same suite gave 1,873 ms for one translation and 4,853 ms for three. The numbers are therefore worth comparing only against numbers taken the same afternoon. The bundle grew from 238 kB to 300 kB (98 kB gzipped) across this batch and the last.

### Earlier, by hand

- `node --test`: 61 tests (parsers, alignment, references, settings, registry, boundaries).
- Web build in Chromium: catalog check against remote shape, install of three translations through the worker, reader with story headings / titles / merged labels / cross-reference navigation, parallel alignment, command palette, reload persistence, offline reload through the service worker; no console errors.
- Settings in Chromium: persistence across reload; export file contents; import into a clean profile restoring position and installing the two listed translations; a foreign file refused with a clear message; IndexedDB v1 → v2 upgrade keeping an existing translation record.
- Ported shell in Chromium: chrome renders (ribbon, both sidebars, workspace, status bar), books tree with chapter chips, Library and Settings as tabs, reading with story headings / verse titles / merged "17–18" labels / resolved references, parallel panes aligned to the pixel across a merge, synchronised scrolling landing on the same verse, quick switcher, command palette, hash routing, theme cycling and reload restoring the passage; no console errors.
- Search, notes and bookmarks in Chromium: scans over the real Tedim and NIV data (timings above), phrase queries, streamed results grouped by chapter, jump-and-flash from a result, verse bar actions, a bookmark and note surviving a translation switch and a reload, export carrying them, import into a clean profile restoring them, and the IndexedDB v2 → v3 upgrade keeping existing translations and settings.
- Workspace and chrome in Chromium: ribbon and status bar toggles, sidebar drag (264 → 344 px) and `Ctrl+B`, reading panel (size, line height, layout), source mode round trip and a refused scripture edit, tab reorder, detach into a float (with a doc inside), float move and dock, pane swap, and a reload restoring tabs, typography, widths and panes.
- Study features in Chromium: composer opens (`Ctrl+J`), autosaves, renders wikilinks and tags in preview and closes back into the same note; the tags pane lists and filters by tag; the links pane reports linked and unlinked mentions; the outline lists a chapter's headings; the notes manager filters, sorts and exports; the link graph builds from notes, bookmarks and cross references and simulates without burning frames when hidden; the board adds, edits, moves and clears cards; the ink layer attaches over the reading surface, draws, and its strokes reach the `records` store; the verse bar carries note, bookmark, copy, compose, read aloud and verse card; a reading plan starts and shows today's chapters. No console errors.
- Dragging in Chromium, after the capture fix: a sidebar pane tab moved from the left strip to the right and persisted as `panesRight`, pane tabs reordered within a strip, a tab pulled out into a float, the float dragged back over the strip (dock hint shown) and docked, the float's size readout during a resize, and the reading panel staying still while its own controls are clicked.
- Sidebar rows in Chromium: a pane dropped into a row body split the sidebar into two rows with their own strips, both panes visible at once, the divider traded height between them (433/433 → 273/593) and persisted; a pane dragged to the other sidebar kept its mounted state; the arrangement survived a reload.
- Tab dragging in Chromium, after the rewrite: reorder committed and persisted, a second drag immediately after still worked, nothing left behind (no caret, no body class), detach showed the window preview and detached, and the float docked back.
- Status bar, help and pickers in Chromium: word and verse counts for the chapter in view (787 words, 30 verses), storage readout with quota and eviction state in its tooltip, Help with 11 task cards, Shortcuts generated from the registry with its filter, About reporting the build and what is stored, the breadcrumb picker listing 39 books then 40 chapters and navigating, scroll fades setting their variables, and the accent picker surviving a reload.
- Typography and script in Chromium: the reading panel's stepper, slider and number field each move the rendered text (the variables had been landing on the body, where the ramp could not see them); a Burmese translation renders at `lang="my"` with a Myanmar face and 1.26× the reader's line height, and the reading panel still moves that; testament names, book names, tabs, breadcrumbs and the books tree all read in the translation's language.
- Chrome states in Chromium: on a document tab, four status-bar controls and the chapter-only ribbon buttons are disabled and `body[data-tab]` reads `doc`; a detached window resized to 540×440 reopened at 540×440, and again at 540×440 after a reload.
- Script and chrome in Chromium: with a Burmese translation primary, tab 30 px, breadcrumb 22 px and tree row 26 px — the same as in Latin — with chapter numbers in Burmese digits (`၃`, `၃/၅၀`) in the tabs, breadcrumbs, tree and picker.
- Library, sidebars and narrow layout in Chromium: filter (64 → 11 translations), the three views, the offline view; a sidebar emptied of every pane showing a 132 px drop rail mid-drag and taking a pane back; at 720 px the navigation pill, the app pill, a single visible tab with its switcher (5 entries), the left drawer opening and the scrim closing it, and the drawer released on the way back to a wide window.
- Language packs in Chromium: with the Danish and Burmese translations installed, one request per language (`dan`, `mya`), both cached under `lang:` and none re-requested after a reload; `Danske / Det Gamle Testamente / Første Mosebog / 20` and `ယုဒသန် / ဓမ္မဟောင်းကျမ်း / ကမ္ဘာဦးကျမ်း / ၂၀` in the crumb bar, each crumb carrying `Old Testament`, `Genesis`, `Genesis 20` as its accessible name, and the same on tabs, tree rows and chapter chips.
- Desktop build in Electron 44 (Xvfb): `app://lai` origin, bridge present, no Node in renderer, desktop theme applied, install, export through a stubbed save dialog, path traversal refused, and every ported pane and verse action present.
