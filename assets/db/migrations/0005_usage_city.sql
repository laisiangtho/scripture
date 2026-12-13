-- Cities beside countries (worker/routes/usage.js): metric 'city', keyed
-- country:city as Cloudflare names it (NO:Oslo). SQLite cannot change a
-- CHECK in place, so usage_daily is copied into a table with the new one.

CREATE TABLE usage_daily_next (
	site    TEXT NOT NULL CHECK (site IN ('local', 'beta', 'live')),
	day     TEXT NOT NULL CHECK (length(day) = 10),
	metric  TEXT NOT NULL CHECK (metric IN ('devices', 'new', 'regular', 'chapters', 'minutes', 'version', 'lang', 'country', 'city',
		'reading', 'download', 'book', 'feature', 'fetch', 'errors', 'hour', 'view', 'sittings')),
	key     TEXT NOT NULL DEFAULT '' CHECK (length(key) <= 40),
	n       INTEGER NOT NULL DEFAULT 0 CHECK (n >= 0),
	PRIMARY KEY (site, day, metric, key)
) WITHOUT ROWID;

INSERT INTO usage_daily_next (site, day, metric, key, n) SELECT site, day, metric, key, n FROM usage_daily;
DROP TABLE usage_daily;
ALTER TABLE usage_daily_next RENAME TO usage_daily;
