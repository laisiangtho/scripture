-- Test accounts and invites (worker/routes/members.js, docs/accounts.md).
--
-- users.test: a test account, marked by an owner or admin (or made as one):
-- left out of the member counts and the usage, its groups never in Find a
-- group; removed all at once. An owner is never one.
--
-- sessions.acting_from: a session an owner or admin started as a test
-- account ("Sign in as", beta only): who started it, to go back to.
--
-- invites: a member asked to the site by an owner or admin, their level set
-- ahead (user_id, a member not yet signed in, holding the email and level).
-- The link works for 7 days; signing in with any provider through it makes
-- that member theirs.

ALTER TABLE users ADD COLUMN test INTEGER NOT NULL DEFAULT 0 CHECK (test IN (0, 1));
ALTER TABLE sessions ADD COLUMN acting_from INTEGER REFERENCES users (id);

CREATE TABLE IF NOT EXISTS invites (
	id          INTEGER PRIMARY KEY,
	code        TEXT NOT NULL UNIQUE,
	user_id     INTEGER NOT NULL REFERENCES users (id),
	email       TEXT NOT NULL,
	created_by  INTEGER REFERENCES users (id),
	created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
	expires_at  INTEGER NOT NULL,
	used_at     INTEGER,
	used_by     INTEGER REFERENCES users (id),
	emailed_at  INTEGER
);
CREATE INDEX IF NOT EXISTS invites_user ON invites (user_id);

-- Who signed in as which test account, and when.
CREATE TABLE IF NOT EXISTS test_signins (
	id       INTEGER PRIMARY KEY,
	at       INTEGER NOT NULL DEFAULT (unixepoch()),
	by_user  INTEGER REFERENCES users (id),
	as_user  INTEGER REFERENCES users (id)
);
