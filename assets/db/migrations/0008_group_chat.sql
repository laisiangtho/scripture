-- Reading groups as a conversation (worker/routes/groups.js): how far each
-- member has read the group's messages, for the unread count in the list.

ALTER TABLE group_members ADD COLUMN seen_post INTEGER NOT NULL DEFAULT 0;
