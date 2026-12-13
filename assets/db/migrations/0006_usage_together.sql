-- beta and live count together from here on (wrangler.toml, USAGE_SITE): the
-- totals kept under beta join live's, a day's numbers added where both have
-- them, and beta's rollup status goes, as live's Worker works the totals out.

INSERT INTO usage_daily (site, day, metric, key, n)
	SELECT 'live', day, metric, key, n FROM usage_daily WHERE site = 'beta'
	ON CONFLICT (site, day, metric, key) DO UPDATE SET n = n + excluded.n;
DELETE FROM usage_daily WHERE site = 'beta';
DELETE FROM usage_rollups WHERE site = 'beta';
