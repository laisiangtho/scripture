-- A member's own notes, bookmarks and highlights, kept with the account so
-- every device they sign in on has the same (worker/routes/sync.js,
-- docs/sync.md). One row per item; a deleted item stays as a row with no
-- body, so a device that still has it learns it is gone.
--
-- kind: the device's store the item is in: notes, or marks (bookmarks and
--   highlights).
-- id: the item's id on the device (a note's is random, a mark's is its passage).
-- body: the item as the device keeps it, JSON; NULL once deleted.
-- changed_at: when the member last changed it, in milliseconds, by the
--   device's clock (never later than the server's when it arrived): of two
--   changes to one item, the later is kept.
-- rev: the member's own counter, one higher for every row written; a device
--   asks for the rows after the last rev it has seen.
--
-- Nobody but the member reads body: the members' pages count rows only.

CREATE TABLE IF NOT EXISTS sync_items (
	user_id     INTEGER NOT NULL REFERENCES users (id),
	kind        TEXT NOT NULL CHECK (kind IN ('notes', 'marks')),
	id          TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 80),
	body        TEXT CHECK (body IS NULL OR length(body) <= 70000),
	changed_at  INTEGER NOT NULL,
	deleted     INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
	rev         INTEGER NOT NULL,
	PRIMARY KEY (user_id, kind, id),
	CHECK ((deleted = 1) = (body IS NULL))
) WITHOUT ROWID;
CREATE UNIQUE INDEX IF NOT EXISTS sync_items_rev ON sync_items (user_id, rev);
