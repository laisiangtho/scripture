-- Reading groups (worker/routes/groups.js): one thing the leader or a helper
-- holds at the top of the conversation, above the day's reading. `pin` is
-- JSON: { "post": id } for a message of the group, or { "verse": { book,
-- chapter, verse, to, translation, quote } } for a verse with its words.

ALTER TABLE groups ADD COLUMN pin TEXT;
ALTER TABLE groups ADD COLUMN pinned_by INTEGER REFERENCES users (id);
ALTER TABLE groups ADD COLUMN pinned_at INTEGER;
