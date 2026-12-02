-- Lai Siangtho accounts: laisiangtho-app (binding APP). Cloudflare D1 / SQLite.
--
-- One database serves beta and live, so every later migration keeps the code
-- on both working: tables and columns are added; removing or renaming waits
-- until neither needs them. Applied by the Database workflow
-- (.github/workflows/database.yml) or `npx wrangler d1 migrations apply`.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------- members

-- email: verified by the provider, lower case, used only to recognise the
-- same person across providers; never shown to other members.
CREATE TABLE IF NOT EXISTS users (
	id          INTEGER PRIMARY KEY,
	name        TEXT NOT NULL,
	email       TEXT,
	avatar_url  TEXT,
	role        TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin', 'owner')),
	status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
	created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
	seen_at     INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users (email) WHERE email IS NOT NULL;

-- One member may sign in with Google, GitHub and Apple.
CREATE TABLE IF NOT EXISTS identities (
	provider          TEXT NOT NULL CHECK (provider IN ('google', 'github', 'apple')),
	provider_user_id  TEXT NOT NULL,
	user_id           INTEGER NOT NULL REFERENCES users (id),
	created_at        INTEGER NOT NULL DEFAULT (unixepoch()),
	PRIMARY KEY (provider, provider_user_id)
);
CREATE INDEX IF NOT EXISTS identities_user ON identities (user_id);

-- Sessions, stored only as the SHA-256 of their token: a copy of the database
-- signs nobody in, and deleting a row signs that browser or app out at once.
-- device: NULL for a browser (a cookie); the app's platform for a linked app
-- (a bearer token).
CREATE TABLE IF NOT EXISTS sessions (
	id_hash     TEXT PRIMARY KEY,
	user_id     INTEGER NOT NULL REFERENCES users (id),
	device      TEXT CHECK (device IS NULL OR device IN ('ios', 'android', 'desktop')),
	created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
	expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);

-- Who gave which level, and when; users.role is the current one.
CREATE TABLE IF NOT EXISTS role_grants (
	id          INTEGER PRIMARY KEY,
	user_id     INTEGER NOT NULL REFERENCES users (id),
	role        TEXT NOT NULL CHECK (role IN ('member', 'admin', 'owner')),
	granted_by  INTEGER REFERENCES users (id),  -- NULL only for scripts/grant.mjs
	created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS role_grants_user ON role_grants (user_id, created_at);

-- An app waiting to be linked (worker/routes/link.js): the code shown to the
-- member, and the app's own secret for asking after it, as its SHA-256.
CREATE TABLE IF NOT EXISTS device_links (
	user_code    TEXT PRIMARY KEY CHECK (length(user_code) = 8),
	device_hash  TEXT NOT NULL UNIQUE,
	device       TEXT NOT NULL CHECK (device IN ('ios', 'android', 'desktop')),
	status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
	user_id      INTEGER REFERENCES users (id),
	created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
	expires_at   INTEGER NOT NULL
);

-- ---------------------------------------------------------------- site

-- Site settings owners change (worker/lib/settings.js lists the keys); the
-- value is JSON.
CREATE TABLE IF NOT EXISTS settings (
	key         TEXT PRIMARY KEY,
	value       TEXT NOT NULL,
	updated_by  INTEGER REFERENCES users (id),
	updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
