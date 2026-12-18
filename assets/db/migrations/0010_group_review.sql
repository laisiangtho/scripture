-- Reading groups: when an owner or admin last looked at an open or ask group
-- (worker/routes/groupsreview.js). Listed or left unlisted, a group looked
-- at no longer waits; opened again by its leader after being made private,
-- it waits again.

ALTER TABLE groups ADD COLUMN reviewed_at INTEGER;
