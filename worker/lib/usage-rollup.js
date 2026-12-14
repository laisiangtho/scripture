/**
 * The day's totals, worked out from what Analytics Engine holds and kept in
 * D1 (usage_daily): once an hour (the Worker's cron, worker/index.js), and
 * when an admin asks for them now (POST /api/stats/rollup).
 *
 * Today is worked out each time; yesterday too in the first hours after
 * midnight (UTC), for pings that came late. A total is only ever raised,
 * never lowered or removed, so a day counted before the move to Analytics
 * Engine keeps what it had. Only totals that changed are written: a few
 * hundred rows a day, whatever the number of devices.
 *
 * What a ping and a pulse hold (worker/routes/usage.js):
 *
 *   ping   blob1 platform, blob2 version, blob3 country, blob4 lang,
 *          blob5 reading, blob6 downloads, blob7 books (comma lists),
 *          blob8 features, blob9 fetches (name:n, comma separated),
 *          blob10 city;
 *          double1 chapters, double2 first day (1/0), double3 days used of
 *          the last seven, double4 minutes in front, double5 errors
 *   more   a top-up later the same day, as a ping; its device is not
 *          counted again
 *   pulse  blob1 platform, blob2 version, blob3 country, blob4 view,
 *          blob5 sitting, blob6 city
 */
import { dataset, query, sqlTime } from './analytics-engine.js';
import { usageSettings } from './settings.js';

/** Hours after midnight (UTC) during which yesterday is worked out again. */
const LATE_HOURS = 3;
const CHAPTERS_MAX = 2000;
const MINUTES_MAX = 1440;
const ROWS_MAX = 100000;

/** '2026-12-13' for a moment, in UTC. @param {Date} at */
export const dayOf = (at = new Date()) => at.toISOString().slice(0, 10);

/** Days used of the last seven, as the Overview groups them. @param {number} n */
export function regularOf(n) {
  if (n >= 7) return '7';
  if (n >= 4) return '4-6';
  if (n >= 2) return '2-3';
  return '1';
}

/** 'search:3,note:1' → [['search', 3], ['note', 1]]. @param {string} text */
const counts = (text) => (text ? text.split(',').map((part) => {
  const at = part.lastIndexOf(':');
  return [part.slice(0, at), Number(part.slice(at + 1))];
}).filter(([k, n]) => k && Number.isFinite(n) && n > 0) : []);

/** 'a,b' → ['a', 'b']. @param {string} text */
const list = (text) => (text ? text.split(',').filter(Boolean) : []);

/**
 * The totals of one day, from the rows of Analytics Engine.
 * @param {Record<string, string | number>[]} pings
 * @param {{ hours: Record<string, string | number>[], views: Record<string, string | number>[], sittings: number }} pulses
 * @returns {Map<string, number>} 'metric\tkey' → n
 */
export function totalsOf(pings, pulses) {
  const out = new Map();
  const add = (metric, key, n) => {
    if (!(n > 0)) return;
    const k = `${metric}\t${String(key).slice(0, 40)}`;
    out.set(k, (out.get(k) ?? 0) + n);
  };
  for (const r of pings) {
    const w = Number(r._sample_interval) || 1;
    const platform = String(r.blob1);
    const version = String(r.blob2);
    // A top-up ('more') adds to what was done, never to who: the device was counted by its ping.
    const device = r.index1 !== 'more';
    if (device) {
      add('devices', platform, w);
      add('version', version, w);
      add('country', r.blob3 || 'XX', w);
      if (r.blob10) add('city', `${r.blob3 || 'XX'}:${r.blob10}`, w);
      add('lang', r.blob4, w);
    }
    for (const id of list(String(r.blob5 ?? ''))) add('reading', id, w);
    for (const id of list(String(r.blob6 ?? ''))) add('download', id, w);
    for (const id of list(String(r.blob7 ?? ''))) add('book', id, w);
    for (const [name, n] of counts(String(r.blob8 ?? ''))) add('feature', name, n * w);
    for (const [name, n] of counts(String(r.blob9 ?? ''))) add('fetch', name, n * w);
    add('chapters', '', Math.min(Number(r.double1) || 0, CHAPTERS_MAX) * w);
    if (device && Number(r.double2) === 1) add('new', platform, w);
    const days = device ? Number(r.double3) || 0 : 0;
    if (days > 0) add('regular', regularOf(days), w);
    add('minutes', '', Math.min(Number(r.double4) || 0, MINUTES_MAX) * w);
    add('errors', version, (Number(r.double5) || 0) * w);
  }
  for (const r of pulses.hours) add('hour', String(r.hour).padStart(2, '0'), Number(r.n));
  for (const r of pulses.views) add('view', r.view, Number(r.n));
  add('sittings', '', pulses.sittings);
  for (const [k, n] of out) out.set(k, Math.round(n));
  return out;
}

/**
 * Work out the totals and keep those that grew.
 * @param {import('./analytics-engine.js').AnalyticsEnv & { APP: D1Database, ENV_NAME?: string }} env
 * @param {{ now?: Date, fetcher?: typeof fetch }} [o]
 * @returns {Promise<{ site: string, days: string[], written: number }>}
 */
export async function rollup(env, { now = new Date(), fetcher = fetch } = {}) {
  const site = siteOf(env);
  const days = [dayOf(now)];
  if (now.getUTCHours() < LATE_HOURS) days.unshift(dayOf(new Date(now.getTime() - 86400000)));
  let written = 0;
  try {
    const ds = dataset(env);
    for (const day of days) {
      const from = new Date(`${day}T00:00:00Z`);
      const to = new Date(from.getTime() + 86400000);
      const range = `timestamp >= toDateTime('${sqlTime(from)}', 'Etc/UTC') AND timestamp < toDateTime('${sqlTime(to)}', 'Etc/UTC')`;
      const [pings, hours, views, sittings] = await Promise.all([
        query(env, `SELECT index1, blob1, blob2, blob3, blob4, blob5, blob6, blob7, blob8, blob9, blob10, double1, double2, double3, double4, double5, _sample_interval FROM ${ds} WHERE index1 IN ('ping', 'more') AND ${range} LIMIT ${ROWS_MAX}`, fetcher),
        query(env, `SELECT formatDateTime(timestamp, '%H', 'Etc/UTC') AS hour, count(DISTINCT blob5) AS n FROM ${ds} WHERE index1 = 'pulse' AND ${range} GROUP BY hour`, fetcher),
        query(env, `SELECT blob4 AS view, sum(_sample_interval) AS n FROM ${ds} WHERE index1 = 'pulse' AND ${range} GROUP BY view`, fetcher),
        query(env, `SELECT count(DISTINCT blob5) AS n FROM ${ds} WHERE index1 = 'pulse' AND ${range}`, fetcher),
      ]);
      if (pings.length >= ROWS_MAX) throw new Error(`more than ${ROWS_MAX} pings on ${day}; the rollup reads them one by one and needs another way at this size`);
      const totals = totalsOf(pings, { hours, views, sittings: Number(sittings[0]?.n ?? 0) });
      written += await keep(env.APP, site, day, totals);
    }
    // Totals older than an owner chose to keep (usage.keep) go.
    const { keep: kept } = await usageSettings(env);
    let gone = 0;
    if (kept !== 'forever') {
      const years = kept === '1y' ? 1 : 2;
      const before = dayOf(new Date(now.getTime() - years * 365 * 86400000));
      gone = (await env.APP.prepare('DELETE FROM usage_daily WHERE site = ?1 AND day < ?2').bind(site, before).run()).meta.changes;
    }
    await status(env.APP, site, true, `${days.join(', ')}: ${written} totals written${gone ? `, ${gone} older than ${kept} removed` : ''}`, written);
    return { site, days, written };
  } catch (err) {
    await status(env.APP, site, false, err.message, written);
    throw err;
  }
}

/**
 * The site whose counts these are, as usage_daily has it: USAGE_SITE where
 * set (beta and live both count as live), else the Worker's own.
 * @param {{ ENV_NAME?: string, USAGE_SITE?: string }} env
 */
export function siteOf(env) {
  const site = env.USAGE_SITE ?? env.ENV_NAME ?? '';
  if (!['local', 'beta', 'live'].includes(site)) throw new Error(`USAGE_SITE or ENV_NAME "${site}" is not local, beta or live (wrangler.toml)`);
  return site;
}

/** Writes the totals that are new or larger; returns how many. */
async function keep(db, site, day, totals) {
  const { results } = await db.prepare('SELECT metric, key, n FROM usage_daily WHERE site = ?1 AND day = ?2').bind(site, day).all();
  const had = new Map(results.map((r) => [`${r.metric}\t${r.key}`, Number(r.n)]));
  const grown = [...totals].filter(([k, n]) => n > (had.get(k) ?? 0));
  const sql = 'INSERT INTO usage_daily (site, day, metric, key, n) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (site, day, metric, key) DO UPDATE SET n = max(n, excluded.n)';
  for (let i = 0; i < grown.length; i += 50) {
    await db.batch(grown.slice(i, i + 50).map(([k, n]) => {
      const [metric, key] = k.split('\t');
      return db.prepare(sql).bind(site, day, metric, key, n);
    }));
  }
  return grown.length;
}

async function status(db, site, ok, message, rows) {
  await db.prepare('INSERT INTO usage_rollups (site, ran_at, ok, message, rows) VALUES (?1, unixepoch(), ?2, ?3, ?4) ON CONFLICT (site) DO UPDATE SET ran_at = excluded.ran_at, ok = excluded.ok, message = excluded.message, rows = excluded.rows')
    .bind(site, ok ? 1 : 0, String(message).slice(0, 500), rows).run();
}
