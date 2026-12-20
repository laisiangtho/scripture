# Bringing over from the earlier app

The store builds are updates to the listings of the earlier Lai Siangtho, a
Flutter app (to version 1.2.8, build 105; branch `final-flutter`). A store
update keeps an app's own folder, so the first run of this app on such a
phone reads what the earlier one kept and makes it this app's. The reader
does nothing: a card says what came over.

| Code | What |
|---|---|
| `targets/tauri/src-tauri/src/legacy.rs` | lists the earlier app's folder and reads one file of it (`legacy_list`, `legacy_read`); phones only |
| `app/core/legacy.js` | what the files are: Hive's file format, the marks file, which files are translations |
| `app/services/bringover.js` | the work, with no page |
| `app/features/bringover` | the card, the first run, and the row in Settings |

## What the earlier app kept, and what becomes of it

Everything was in the folder `path_provider` calls the documents directory:
`<container>/Documents` on iOS, `/data/user/0/<package>/app_flutter` on
Android.

| File | What it was | Here |
|---|---|---|
| `<identify>.json` | a downloaded translation, the catalog's own file | installed as it is (`library.installHeld`), where the catalog still has that name; nothing is downloaded |
| `user_marks_v3.json` | highlights (one of 14 colours) and a note, by book, chapter and verse | a highlight in the nearest of this app's five colours (grey: a bookmark with no colour); a note on the same verse |
| `bible-bookmark.hive` | chapter bookmarks | a bookmark on the chapter's first verse, with its day |
| `<name>.hive` (preferences) | the translation being read, the one beside it, the book and chapter | the reader is at that chapter in those translations, where this app held nothing to read before |
| `bible-list.hive`, `search-word.hive`, `favorite-word.hive`, `purchase-list.hive`, `book.json`, `category.json` | the app's own lists | not read |

The earlier app's sign-in (Firebase) is not carried: a reader signs in
again, and what was brought over then syncs like anything else they make
(`docs/sync.md`).

The preferences box is named at the earlier app's build (`settingName` in a
file that is not in the repository), so it is found by what it holds: the
smallest `.hive` file, not one of the four named above, with a `bookId` and a
`chapterId` the canon has.

## Rules

- **Nothing of the earlier app's is written or removed.** Its files stay for
  one more version as a copy; a later version removes them (they are the
  size of the translations, twice on the phone until then).
- **What is here already is not touched.** A translation this app holds is
  left as it is. A bookmark or a note at a place is the reader's newer word,
  and the earlier one at that place is not brought.
- **Twice is once.** Ids are made from the passage (`43.3.16`, and
  `old-43.3.16` for a note), so the same files brought again add nothing.
- **One failure does not stop the rest.** A file that will not read or
  install is named on the card (*Not brought over: …*) and kept in the
  record; the others come over.
- **Once by itself.** The record `bringover` (of the device, not synced)
  says it has run: `{ at, found, brought: { translations, marks, notes,
  identifies, place }, failed }`. Where the earlier app's folder was found,
  *Settings › Storage › From the earlier version* runs it again by hand.

## Hive's file, as read

Hive 2.2.3 (`hive/lib/src/binary`): a box file is frames one after another.
A frame is its length (uint32, little-endian, counting itself and the CRC),
a key (`0` and a uint32, or `1`, a length byte and UTF-8), a value, and a
CRC of four bytes. A frame with no value deletes its key; a later frame for
a key replaces an earlier one; a frame cut short ends the file. A value is a
type byte and its data: null `0`, int `1` and double `2` (both a float64),
bool `3`, string `4` (uint32 byte count, UTF-8), the lists `5`–`10`, a map
`11`, a date `16` (milliseconds) or `18` (milliseconds and a UTC flag), and
`32 + typeId` for an object written by a generated adapter: a count of
fields, then for each its index and a value. The CRC is not checked. A type
this reader does not know is an error naming it.

## What has been tried, and what has not

- Tried (`test/legacy.test.js`, `test/bringover.test.js`, the Rust test in
  `legacy.rs`): the reader against frames built to the format above, which
  was checked against Hive's source; the whole bring-over over a folder as
  the phone lists it, into this app's real notes and bookmarks; twice;
  failures; a phone the earlier app was never on.
- Not tried: a file written by the earlier app itself, and the update on a
  phone. Before the first store release, on each of iOS and Android: install
  the earlier app from the store, download two translations, highlight a
  verse, write a note, bookmark a chapter, leave it at a chapter; then
  install this app over it from TestFlight or Play's internal track and read
  the card.
