-- Reading groups (worker/routes/groups.js; the design: docs/groups.md).
--
-- A group reads one plan together and shares what a verse meant. The tables
-- carry what later steps need (open groups, join requests, prayer seen by
-- the leader and helpers only, reports passed on to the site) so that those
-- steps add screens, not new shapes of data.
--
-- groups.visibility: private (invite link or being added), open (listed,
-- anyone joins), ask (listed, the leader or a helper lets each one in).
-- listed_at: when an owner or admin let an open group show in Find a group;
-- NULL, it is not listed whatever its visibility. status: active, paused
-- (by an owner or admin, with status_note), closed (by its leader).
-- plan: the reading plan as a rule, JSON (app/core/groupplan.js), NULL for none.
-- prayer_private / prayer_nameless: whether a prayer request may be for the
-- leader and helpers only, and may leave the name off.
-- invite_code: the current invite link's code; invite_until when it stops.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS groups (
	id               INTEGER PRIMARY KEY,
	created_at       INTEGER NOT NULL DEFAULT (unixepoch()),
	created_by       INTEGER REFERENCES users (id),
	name             TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
	about            TEXT CHECK (about IS NULL OR length(about) <= 500),
	lang             TEXT CHECK (lang IS NULL OR length(lang) BETWEEN 2 AND 12),
	visibility       TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'open', 'ask')),
	listed_at        INTEGER,
	listed_by        INTEGER REFERENCES users (id),
	status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'closed')),
	status_note      TEXT CHECK (status_note IS NULL OR length(status_note) <= 500),
	plan             TEXT CHECK (plan IS NULL OR length(plan) <= 4000),
	prayer_private   INTEGER NOT NULL DEFAULT 1 CHECK (prayer_private IN (0, 1)),
	prayer_nameless  INTEGER NOT NULL DEFAULT 0 CHECK (prayer_nameless IN (0, 1)),
	invite_code      TEXT UNIQUE CHECK (invite_code IS NULL OR length(invite_code) BETWEEN 8 AND 32),
	invite_until     INTEGER
);
CREATE INDEX IF NOT EXISTS groups_listed ON groups (listed_at) WHERE listed_at IS NOT NULL;

-- role: leader (one a group), helper, member. status: active, asked (waiting
-- to be let in). muted_until: may read and pray, not post, until then.
-- show_read: whether the others see that this member has read the day's passage.
CREATE TABLE IF NOT EXISTS group_members (
	group_id     INTEGER NOT NULL REFERENCES groups (id),
	user_id      INTEGER NOT NULL REFERENCES users (id),
	role         TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('leader', 'helper', 'member')),
	status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'asked')),
	joined_at    INTEGER NOT NULL DEFAULT (unixepoch()),
	muted_until  INTEGER,
	show_read    INTEGER NOT NULL DEFAULT 1 CHECK (show_read IN (0, 1)),
	asked_note   TEXT CHECK (asked_note IS NULL OR length(asked_note) <= 300),
	PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS group_members_user ON group_members (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS group_members_leader ON group_members (group_id) WHERE role = 'leader';

-- A day's passage read, by the member's own calendar day (YYYY-MM-DD).
CREATE TABLE IF NOT EXISTS group_reads (
	group_id  INTEGER NOT NULL REFERENCES groups (id),
	user_id   INTEGER NOT NULL REFERENCES users (id),
	day       TEXT NOT NULL CHECK (length(day) = 10),
	PRIMARY KEY (group_id, user_id, day)
);

-- kind: thought (on a verse, or on the day), prayer, reply (parent_id set).
-- The verse a post is on: book, chapter, verse, verse_to, the translation it
-- was quoted from and the words quoted. seen_by: all, or leaders (the leader
-- and helpers). nameless: the name is left off for the others. answered_at: a
-- prayer answered. removed_at / removed_by: taken down by its writer, the
-- leader or a helper; the row stays for reports until the group goes.
CREATE TABLE IF NOT EXISTS group_posts (
	id           INTEGER PRIMARY KEY,
	group_id     INTEGER NOT NULL REFERENCES groups (id),
	user_id      INTEGER REFERENCES users (id),
	created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
	kind         TEXT NOT NULL CHECK (kind IN ('thought', 'prayer', 'reply')),
	parent_id    INTEGER REFERENCES group_posts (id),
	body         TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
	book         INTEGER,
	chapter      INTEGER,
	verse        INTEGER,
	verse_to     INTEGER,
	translation  TEXT CHECK (translation IS NULL OR length(translation) <= 60),
	quote        TEXT CHECK (quote IS NULL OR length(quote) <= 1200),
	seen_by      TEXT NOT NULL DEFAULT 'all' CHECK (seen_by IN ('all', 'leaders')),
	nameless     INTEGER NOT NULL DEFAULT 0 CHECK (nameless IN (0, 1)),
	answered_at  INTEGER,
	removed_at   INTEGER,
	removed_by   INTEGER REFERENCES users (id)
);
CREATE INDEX IF NOT EXISTS group_posts_feed ON group_posts (group_id, id) WHERE parent_id IS NULL;
CREATE INDEX IF NOT EXISTS group_posts_replies ON group_posts (parent_id, id) WHERE parent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS group_posts_writer ON group_posts (user_id, created_at);

-- kind: love (on a thought), prayed (on a prayer request).
CREATE TABLE IF NOT EXISTS group_reactions (
	post_id  INTEGER NOT NULL REFERENCES group_posts (id),
	user_id  INTEGER NOT NULL REFERENCES users (id),
	kind     TEXT NOT NULL CHECK (kind IN ('love', 'prayed')),
	PRIMARY KEY (post_id, user_id, kind)
);

-- A post reported by a member. status: new (for the group's leader and
-- helpers), passed (passed on to the site's owners and admins), done.
CREATE TABLE IF NOT EXISTS group_reports (
	id          INTEGER PRIMARY KEY,
	created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
	group_id    INTEGER NOT NULL REFERENCES groups (id),
	post_id     INTEGER NOT NULL REFERENCES group_posts (id),
	user_id     INTEGER REFERENCES users (id),
	reason      TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
	status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'passed', 'done')),
	handled_by  INTEGER REFERENCES users (id),
	handled_at  INTEGER,
	UNIQUE (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS group_reports_open ON group_reports (group_id, status);

-- A member who hid another: that person's posts are left out for them, in every group.
CREATE TABLE IF NOT EXISTS hidden_people (
	user_id    INTEGER NOT NULL REFERENCES users (id),
	hidden_id  INTEGER NOT NULL REFERENCES users (id),
	created_at INTEGER NOT NULL DEFAULT (unixepoch()),
	PRIMARY KEY (user_id, hidden_id)
);
