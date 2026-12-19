# Sync

What a signed-in reader makes is the same on every device they sign in on.
That is what an account is for.

| Part | Where |
|---|---|
| The rules (what is taken, what is sent, a first run) | `app/core/sync.js` |
| The engine (when it runs, the order, failures) | `app/services/sync.js` |
| The device's record of what changed | `app/services/store.js`, object store `sync` (IndexedDB v10) |
| The site's side | `worker/routes/sync.js`, table `sync_items` (`assets/db/migrations/0015_sync.sql`, `0016_sync_all.sql`) |
| On the Account page | `app/features/account/index.js`, `syncPanel` |
| Tests | `test/sync.test.js` (the Worker, real schema), `test/sync-devices.test.js` (two devices and the real Worker), `test/e2e/sync.test.mjs` (two browsers) |

## What syncs

| Kind | What | How it is kept |
|---|---|---|
| `notes` | Notes | Each by itself |
| `marks` | Bookmarks and highlights | Each by itself |
| `records` | The reading plan (`plan`) and the log of chapters read (`reading`), memory verses (`memory`), study projects (`projects`), the board (`board`), card templates (`cards`), ink (`ink`), what the guide was taught (`guide`) | Each record whole: `SYNCED_RECORDS` in `core/sync.js` |
| `settings` | How the text is set and marked: theme, accent, verse layout, reading font, highlight style and the highlights' names, Strong's display, the interlinear line, headings, cross-references | One item, `reader`: `SYNCED_SETTINGS` |

Not synced, on purpose: text and interface sizes (they suit a screen); the
book, chapter and translations being read (another device may be reading
elsewhere, or not have the translation); the interface's language (it takes
a restart); the arrangement of panes, bars and tabs; and the records that
are about the device (which voices it has, what it has been offered, search
options, the Library's view).

**A record syncs whole.** Of two devices' changes to one record before
either syncs, the later replaces the other, and the earlier device's change
to that record is lost: a card moved on the board on a phone, and another
added on a tablet a minute later without syncing between, leaves the
tablet's board. Notes and marks do not have this: each is its own item.
Splitting the large records into items is `docs/roadmap.md`, 19.

A feature that keeps a copy of its record in memory (projects, the card
studio, the guide, the ink layer) reads it again when `records` says it
changed with `remote: true`; otherwise its next save would put the old one
back.

## How

Every item has a time it was last changed, in milliseconds. **Of two changes
to one item, the later is kept**, on the site and on every device. A
deletion is a change like any other: the item's row stays, marked deleted,
so a device that still has the item learns it is gone, and an older edit
does not bring it back.

**On the device.** Every write of a note or mark by the reader also writes a
row in `sync`, in the same transaction: `{ key, kind, id, changed, deleted,
dirty }`, `dirty` meaning the site has not been told. There is no way to
change a note that skips the row. A change that comes from the site is
written with its row not dirty. `#state` in the same store is the device's
place: which member it last synced for, and the site's `rev` it has read to.

**On the site.** `sync_items` has one row per member, kind and id: the item
as the device keeps it (JSON), `changed_at`, `deleted`, and `rev`, the
member's own counter. Every row written takes the next `rev` in the
statement that writes it, so "everything after rev N" misses nothing.

| Call | Does |
|---|---|
| `GET /api/sync?since=<rev>` | The member's rows after `since`, oldest first, 500 at a time: `{ items, rev, more }` |
| `POST /api/sync { items }` | At most 100 items; each is written only over an older change: `{ rev, kept }` |

**A run** (`services/sync.js`): read what the site has past the device's
place and write what is newer than what is here; send what is dirty, a
hundred at a time; read once more. It runs when a member is there at the
start, on signing in, three seconds after a note or mark changes, when the
app comes back to the front (at most once a minute) and when the network
comes back. A failure is tried again after 15 seconds, a minute, then every
five minutes; meanwhile the Account page says how many changes are waiting.

**A member's first run on a device** sends everything the device holds, so
the device's set and the account's become one, as an import does. For a
record both have, the later is kept; one written before the app kept times
(before 26.12.19) gives way to the account's. The settings of a device new
to the account are not sent while they are as the app came, and otherwise
give way to the account's: signing in on a new device brings the reader's
settings to it, never the reverse. Deletions
the device remembered from before are dropped: a deletion made for one
account is not another's. Signing out keeps what is on the device and stops
the sending; what is written while signed out is sent at the next sign-in.

## Edges

- **Clocks.** The time is the device's. One that claims a time ahead of the
  site's is given the site's, so a clock set wrong cannot win for good. A
  clock a few minutes fast still wins over a truly later change made within
  those minutes on another device.
- **The same moment on two devices.** The site's is taken, so all end the same.
- **A newer app's item** this build cannot read is left out on this device
  and the rest arrive.
- **Signed in as a test account** (`docs/accounts.md`): nothing syncs, or
  the owner's own notes would be handed to it.
- **A site without sync** (an older Worker): the engine is off, not failing.
- **Limits.** A note is at most 64,000 characters of JSON, a mark 1,000, a
  record 1,000,000, the settings 8,000; one sending at most 2,000,000
  together; an account keeps at most 20,000 items. A record over its limit
  is not sent: the Account page names it, and everything else syncs. Deleted
  rows are kept; nothing prunes them yet.
- **Settings set from elsewhere** are applied by `shell.settingsChanged()`:
  a setting's own control applies its effect by hand (the theme, the accent,
  the reading font), so setting the state alone changes nothing on screen.

## Privacy

Only the member reads their items: no page of the Workspace lists them. They
are deleted with the account (`eraseMember`). The privacy page
(`public/privacy.html`) says what is sent and when. In the stores: Play's
Data safety form and the App Store's privacy answers name user content
linked to the account, for app functionality, deletable.

## Putting it out

1. Run the `migrations` task in the Database workflow (applies 0015 and
   0016). Beta and live share the database, so once is enough. Until 0016 is
   applied the table takes only notes and marks, and a sending with a record
   or the settings in it fails whole.
2. Deploy the Worker (a push to `dev` for beta, `master` for live).
3. The apps sync from the first build that has it; older builds are unaffected.
