-- How Lai Siangtho is used, as daily totals (worker/routes/usage.js): no
-- reader, device or address is kept, only how many.
--
-- metric, and what key is for it:
--   devices    the platform (web, ios, android, desktop): devices that
--              opened the app that day, each counted once a day
--   chapters   '' : chapters opened
--   version    the app's version (26.12.08.223)
--   lang       the interface language (en, ctd, my, nb)
--   reading    a translation read that day (its identify)
--   download   a translation downloaded (its identify)

CREATE TABLE IF NOT EXISTS daily_counts (
	day     TEXT NOT NULL CHECK (length(day) = 10),
	metric  TEXT NOT NULL CHECK (metric IN ('devices', 'chapters', 'version', 'lang', 'reading', 'download')),
	key     TEXT NOT NULL DEFAULT '' CHECK (length(key) <= 40),
	n       INTEGER NOT NULL DEFAULT 0 CHECK (n >= 0),
	PRIMARY KEY (day, metric, key)
) WITHOUT ROWID;
