# Sync

A signed-in reader's notes, bookmarks and highlights are the same on every
device they sign in on. That is what an account is for.

| Part | Where |
|---|---|
| The rules (what is taken, what is sent, a first run) | `app/core/sync.js` |
| The engine (when it runs, the order, failures) | `app/services/sync.js` |
| The device's record of what changed | `app/services/store.js`, object store `sync` (IndexedDB v10) |
| The site's side | `worker/routes/sync.js`, table `sync_items` (`assets/db/migrations/0015_sync.sql`) |
| On the Account page | `app/features/account/index.js`, `syncPanel` |
| Tests | `test/sync.test.js` (the Worker, real schema), `test/sync-devices.test.js` (two devices and the real Worker), `test/e2e/sync.test.mjs` (two browsers) |

## What syncs

Notes (`notes`) and bookmarks and highlights (`marks`): each item by itself.
Not yet: reading plans, memory verses, projects, the board, ink, cards and
settings. Those are one record per feature, so two devices changing one
before syncing would lose the older change whole (`docs/roadmap.md`, 19).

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
the device's set and the account's become one, as an import does. Deletions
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
- **Limits.** A note is at most 64,000 characters of JSON, a mark 1,000; an
  account keeps at most 20,000 items. Deleted rows are kept; nothing prunes
  them yet.

## Privacy

Only the member reads their items: no page of the Workspace lists them. They
are deleted with the account (`eraseMember`). The privacy page
(`public/privacy.html`) says what is sent and when. In the stores: Play's
Data safety form and the App Store's privacy answers name user content
linked to the account, for app functionality, deletable.

## Putting it out

1. Run the `migrations` task in the Database workflow (applies 0015). Beta
   and live share the database, so once is enough.
2. Deploy the Worker (a push to `dev` for beta, `master` for live).
3. The apps sync from the first build that has it; older builds are unaffected.
