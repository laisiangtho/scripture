-- How Lai Siangtho is used, as daily totals per site (worker/routes/usage.js,
-- worker/lib/usage-rollup.js). The app's counts go to Workers Analytics
-- Engine as they come; once an hour the day's totals are worked out there
-- and kept here, so the database is written a few hundred rows a day however
-- many devices there are, and keeps the history past Analytics Engine's
-- three months. No reader, device or address is kept, only how many.
--
-- site: the Worker that counted (beta, live, local); beta and live share
-- this database.
--
-- metric, and what key is for it:
--   devices    platform (web, ios, android, desktop): devices that said so that day
--   new        platform: devices on their first day
--   regular    days used in the last seven: 1, 2-3, 4-6, 7
--   chapters   '' : chapters opened
--   minutes    '' : minutes the app was in front
--   version    the app's version (26.12.08.223)
--   lang       the interface language (en, ctd, my, nb)
--   country    two letters, as Cloudflare has it (XX: not known)
--   reading    a translation read (its identify)
--   download   a translation downloaded (its identify)
--   book       a book read, by number (1 Genesis … 66 Revelation)
--   feature    search, speech, parallel, note, mark, ink, card: times used
--   fetch      source:outcome (getbible:ok, ebible:cors, other:status, …)
--   errors     the app's version: errors the app met
--   hour       00 … 23 (UTC): sittings with the app in front in that hour
--   view       what was in front (reading, library, …): minutes
--   sittings   '' : sittings that day (an app open and in front)
--
-- daily_counts (0003) stays for now, so a Worker still on the code before
-- this one keeps working; nothing reads it any more.

CREATE TABLE IF NOT EXISTS usage_daily (
	site    TEXT NOT NULL CHECK (site IN ('local', 'beta', 'live')),
	day     TEXT NOT NULL CHECK (length(day) = 10),
	metric  TEXT NOT NULL CHECK (metric IN ('devices', 'new', 'regular', 'chapters', 'minutes', 'version', 'lang', 'country',
		'reading', 'download', 'book', 'feature', 'fetch', 'errors', 'hour', 'view', 'sittings')),
	key     TEXT NOT NULL DEFAULT '' CHECK (length(key) <= 40),
	n       INTEGER NOT NULL DEFAULT 0 CHECK (n >= 0),
	PRIMARY KEY (site, day, metric, key)
) WITHOUT ROWID;

-- The counts so far came through the beta Worker, the only one deployed.
INSERT OR IGNORE INTO usage_daily (site, day, metric, key, n)
	SELECT 'beta', day, metric, key, n FROM daily_counts;

-- When the totals were last worked out for a site, and whether it worked.
CREATE TABLE IF NOT EXISTS usage_rollups (
	site     TEXT PRIMARY KEY CHECK (site IN ('local', 'beta', 'live')),
	ran_at   INTEGER NOT NULL,
	ok       INTEGER NOT NULL CHECK (ok IN (0, 1)),
	message  TEXT NOT NULL DEFAULT '',
	rows     INTEGER NOT NULL DEFAULT 0
);
