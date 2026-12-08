-- Messages from the contact form (worker/routes/messages.js), read by admins
-- in the Workspace Inbox.
--
-- kind: what the message is about. reply_to: an address left for a reply,
-- used only to answer that message. page: the app's page it was sent from.
-- user_id: the member who sent it, when signed in; their messages are
-- deleted with their account.
-- status: new (unread), read, replied, done. note: the admins' own, never
-- shown to the sender. answer: a reply the member reads in the app, so only
-- for a message sent signed in; seen_at: when they read it.
-- handled_by / answered_by: the admin, NULL once that account is deleted.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS messages (
	id           INTEGER PRIMARY KEY,
	created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
	kind         TEXT NOT NULL CHECK (kind IN ('feedback', 'question', 'problem', 'translation')),
	body         TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
	reply_to     TEXT CHECK (reply_to IS NULL OR length(reply_to) <= 254),
	page         TEXT CHECK (page IS NULL OR length(page) <= 300),
	lang         TEXT NOT NULL CHECK (length(lang) BETWEEN 2 AND 12),
	app          TEXT CHECK (app IS NULL OR length(app) <= 40),
	user_id      INTEGER REFERENCES users (id),
	status       TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'replied', 'done')),
	note         TEXT CHECK (note IS NULL OR length(note) <= 2000),
	handled_by   INTEGER REFERENCES users (id),
	handled_at   INTEGER,
	answer       TEXT CHECK (answer IS NULL OR length(answer) BETWEEN 1 AND 2000),
	answered_at  INTEGER,
	answered_by  INTEGER REFERENCES users (id),
	seen_at      INTEGER
);
CREATE INDEX IF NOT EXISTS messages_status ON messages (status, id);
CREATE INDEX IF NOT EXISTS messages_sender ON messages (user_id, id) WHERE user_id IS NOT NULL;
