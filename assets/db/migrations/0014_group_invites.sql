-- A group's leader or a helper invites someone in (worker/routes/groupinvites.js,
-- docs/groups.md): a person they already share a group with, or an email
-- address typed out whole. Nobody is added without saying yes.
--
-- user_id: the person asked, once known (picked, or the address is a
-- member's, or whoever took the emailed link). email and token: an invite by
-- email, whose link (/?gi=<token>) is the invite itself. status: pending,
-- joined, declined, withdrawn (taken back by the group).

CREATE TABLE IF NOT EXISTS group_invites (
	id          INTEGER PRIMARY KEY,
	group_id    INTEGER NOT NULL REFERENCES groups (id),
	user_id     INTEGER REFERENCES users (id),
	email       TEXT,
	token       TEXT UNIQUE,
	invited_by  INTEGER REFERENCES users (id),
	status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'joined', 'declined', 'withdrawn')),
	created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
	expires_at  INTEGER NOT NULL,
	answered_at INTEGER,
	CHECK (user_id IS NOT NULL OR email IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS group_invites_user ON group_invites (user_id, status);
CREATE INDEX IF NOT EXISTS group_invites_group ON group_invites (group_id, status);
CREATE INDEX IF NOT EXISTS group_invites_by ON group_invites (invited_by, created_at);

-- Notifications take a new kind, `invited`: the table is made again with it
-- (SQLite changes no CHECK in place), every row kept.
CREATE TABLE notifications_next (
	id          INTEGER PRIMARY KEY,
	user_id     INTEGER NOT NULL REFERENCES users (id),
	created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
	kind        TEXT NOT NULL CHECK (kind IN ('reply', 'prayed', 'asked', 'let_in', 'invited', 'correction', 'listed', 'paused')),
	group_id    INTEGER,
	post_id     INTEGER,
	actor_id    INTEGER REFERENCES users (id),
	count       INTEGER NOT NULL DEFAULT 1,
	data        TEXT,
	read_at     INTEGER
);
INSERT INTO notifications_next (id, user_id, created_at, kind, group_id, post_id, actor_id, count, data, read_at)
	SELECT id, user_id, created_at, kind, group_id, post_id, actor_id, count, data, read_at FROM notifications;
DROP TABLE notifications;
ALTER TABLE notifications_next RENAME TO notifications;
CREATE INDEX IF NOT EXISTS notifications_user ON notifications (user_id, id);
