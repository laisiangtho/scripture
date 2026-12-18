-- Notifications (worker/routes/notifications.js, docs/notifications.md):
-- what happened that concerns a member, kept for their list in the app, and
-- sent to their devices by Web Push where they allowed it.
--
-- kind: reply (an answer to their message), prayed (someone prays for their
-- request; one notification a request while unread, its count growing),
-- asked (someone asks to join a group they lead or help), let_in (they were
-- let in), correction (their correction was looked at), listed / paused
-- (the site listed or paused a group they lead).

CREATE TABLE IF NOT EXISTS notifications (
	id          INTEGER PRIMARY KEY,
	user_id     INTEGER NOT NULL REFERENCES users (id),
	created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
	kind        TEXT NOT NULL CHECK (kind IN ('reply', 'prayed', 'asked', 'let_in', 'correction', 'listed', 'paused')),
	group_id    INTEGER,
	post_id     INTEGER,
	actor_id    INTEGER REFERENCES users (id),
	count       INTEGER NOT NULL DEFAULT 1,
	data        TEXT,
	read_at     INTEGER
);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications (user_id, id);

-- A browser that takes pushes for a member: its push service address and keys.
CREATE TABLE IF NOT EXISTS push_subscriptions (
	id          INTEGER PRIMARY KEY,
	user_id     INTEGER NOT NULL REFERENCES users (id),
	created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
	endpoint    TEXT NOT NULL UNIQUE CHECK (length(endpoint) <= 1000),
	p256dh      TEXT NOT NULL,
	auth        TEXT NOT NULL,
	lang        TEXT,
	failures    INTEGER NOT NULL DEFAULT 0,
	sent_at     INTEGER
);
CREATE INDEX IF NOT EXISTS push_user ON push_subscriptions (user_id);

-- What a member wants told, JSON (routes/notifications.js, PREFS), and the
-- local day the reading reminder last went.
CREATE TABLE IF NOT EXISTS notify_prefs (
	user_id      INTEGER PRIMARY KEY REFERENCES users (id),
	prefs        TEXT NOT NULL,
	reminded_on  TEXT
);
