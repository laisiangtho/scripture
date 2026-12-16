-- Corrections to a translation's text, suggested by members and looked at by
-- owners and admins (worker/routes/corrections.js, docs/corrections.md). A
-- correction never changes the text in the app: one accepted is kept for the
-- translation's source, and reaches readers only through the next published
-- update of its file.
--
-- translation: the identify of the translation (its file in the catalog).
-- original: the verse as the member's copy read when they suggested.
-- kind: spelling, word, missing, extra, punctuation, verse (numbering), other.
-- status: new, accepted, declined; exported_at: when an accepted one was
-- taken out for the source.

CREATE TABLE IF NOT EXISTS corrections (
	id           INTEGER PRIMARY KEY,
	created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
	user_id      INTEGER REFERENCES users (id),
	translation  TEXT NOT NULL CHECK (length(translation) BETWEEN 1 AND 60),
	book         INTEGER NOT NULL CHECK (book BETWEEN 1 AND 66),
	chapter      INTEGER NOT NULL CHECK (chapter BETWEEN 1 AND 200),
	verse        INTEGER NOT NULL CHECK (verse BETWEEN 1 AND 200),
	original     TEXT NOT NULL CHECK (length(original) <= 4000),
	suggested    TEXT NOT NULL CHECK (length(suggested) BETWEEN 1 AND 4000),
	kind         TEXT NOT NULL CHECK (kind IN ('spelling', 'word', 'missing', 'extra', 'punctuation', 'verse', 'other')),
	note         TEXT CHECK (note IS NULL OR length(note) <= 1000),
	status       TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'accepted', 'declined')),
	reviewed_by  INTEGER REFERENCES users (id),
	reviewed_at  INTEGER,
	review_note  TEXT CHECK (review_note IS NULL OR length(review_note) <= 1000),
	exported_at  INTEGER
);
CREATE INDEX IF NOT EXISTS corrections_status ON corrections (status, translation);
CREATE INDEX IF NOT EXISTS corrections_user ON corrections (user_id, created_at);
