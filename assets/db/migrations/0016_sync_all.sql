-- Everything of a reader's own syncs, not only notes and marks
-- (docs/sync.md): the records features keep (reading plan and log, memory
-- verses, projects, the board, cards, ink, what the guide learned) and the
-- settings that are the reader's rather than the device's.
--
-- kind gains records (id: the record's key; body: { id, value }) and
-- settings (id: reader; body: { id, values }). A record can be large (ink,
-- the board), so a body may be up to a million characters. SQLite cannot
-- change a CHECK in place: the table is made again and its rows carried over.

CREATE TABLE sync_items_next (
	user_id     INTEGER NOT NULL REFERENCES users (id),
	kind        TEXT NOT NULL CHECK (kind IN ('notes', 'marks', 'records', 'settings')),
	id          TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 80),
	body        TEXT CHECK (body IS NULL OR length(body) <= 1000000),
	changed_at  INTEGER NOT NULL,
	deleted     INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
	rev         INTEGER NOT NULL,
	PRIMARY KEY (user_id, kind, id),
	CHECK ((deleted = 1) = (body IS NULL))
) WITHOUT ROWID;
INSERT INTO sync_items_next (user_id, kind, id, body, changed_at, deleted, rev)
	SELECT user_id, kind, id, body, changed_at, deleted, rev FROM sync_items;
DROP TABLE sync_items;
ALTER TABLE sync_items_next RENAME TO sync_items;
CREATE UNIQUE INDEX IF NOT EXISTS sync_items_rev ON sync_items (user_id, rev);
