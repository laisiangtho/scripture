/**
 * How Lai Siangtho is used: what the Workspace's Overview shows. Nothing
 * that names a reader, a device or an address is written anywhere; the
 * address only meets the rate limits, as Cloudflare counts them.
 *
 *   POST /api/ping    each device, once a day it is used: what it did since
 *                     it last said (below), as plain numbers
 *   POST /api/pulse   { view, sitting } once a minute while the app is in
 *                     front; the sitting is a random id the app holds in
 *                     memory for as long as it is open, never stored
 *   GET  /api/stats?days=1|7|30|365
 *                     admins and owners: the daily totals (usage_daily),
 *                     by day and in all, with the period before
 *   POST /api/stats/rollup
 *                     admins and owners: the totals worked out now
 *   GET  /api/live    admins and owners: the last 30 minutes, from the pulses
 *
 * Pings and pulses go to Workers Analytics Engine (lib/analytics-engine.js);
 * the hourly rollup (lib/usage-rollup.js) keeps the day's totals in D1. The
 * platform and version are the app's own header (`x-laisiangtho-app`); a
 * page of the site is the web, at the site's own version. The country is
 * Cloudflare's, from the request, and so is the city (its estimate).
 *
 * A ping:
 *   lang       the interface language (required)
 *   chapters   chapters opened
 *   reading    translations read; downloads: translations downloaded
 *   books      books read, by number
 *   first      true on the device's first day
 *   days       days the app was used of the last seven, today among them
 *   minutes    minutes the app was in front
 *   features   { search, speech, parallel, note, mark, ink, card }: times used
 *   fetches    { 'getbible:ok': n, 'ebible:cors': n, … }: downloads from a
 *              source, and how they ended
 *   errors     errors the app met
 *   again      true on a top-up later the same day: it adds to the numbers
 *              without counting the device (no first, days, version,
 *              country or language counted again)
 */
import { VERSION } from '../../app/version.js';
import { dataset, query, writer } from '../lib/analytics-engine.js';
import { appOf } from '../lib/app.js';
import { AppError } from '../lib/errors.js';
import { body as bodyOf, json } from '../lib/http.js';
import { atLeast } from '../lib/roles.js';
import { usageSettings } from '../lib/settings.js';
import { dayOf, rollup, siteOf } from '../lib/usage-rollup.js';

export { dayOf };

const NO_STORE = { headers: { 'cache-control': 'no-store' } };
// A translation's name as the catalog has it (app/core/catalog.js): one
// character or more, so the King James Version's "1" is one.
export const IDENTIFY = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const SITTING = /^[a-z0-9]{8,32}$/i;
const VIEW = /^[a-z0-9][a-z0-9:._-]{0,39}$/i;
const COUNTRY = /^[A-Z]{2}$/;
/** More than this in a day from one device is not reading; it is capped. */
const CHAPTERS_MAX = 2000;
const LIST_MAX = 20;
const TIMES_MAX = 10000;
export const FEATURES = Object.freeze(['search', 'speech', 'parallel', 'note', 'mark', 'ink', 'card', 'menu']);
export const SOURCES = Object.freeze(['getbible', 'ebible', 'other']);
export const OUTCOMES = Object.freeze(['ok', 'relay', 'offline', 'unreachable', 'cors', 'status', 'signin', 'busy', 'app', 'error']);
export const PERIODS = Object.freeze([1, 7, 30, 365]);
const PLATFORMS = ['android', 'ios', 'web', 'desktop'];
/** A sitting with a pulse this recently is "reading now", unless the Overview asks for 2 or 5. */
const NOW_MINUTES = 3;
const NOW_CHOICES = [2, 3, 5];
const LIVE_MINUTES = 30;

/**
 * @typedef {import('../lib/analytics-engine.js').AnalyticsEnv & {
 *   APP: D1Database, ENV_NAME?: string,
 *   RATE_PING?: { limit(o: { key: string }): Promise<{ success: boolean }> },
 *   RATE_PULSE?: { limit(o: { key: string }): Promise<{ success: boolean }> },
 * }} UsageEnv
 */

async function limited(request, binding, name) {
  if (!binding) throw new AppError('internal', `Rate limit binding ${name} is missing; it is declared in wrangler.toml for each environment.`);
  const { success } = await binding.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
  if (!success) throw new AppError('rate_limited', 'Too many in a short time.');
}

/**
 * Platform, version, country and city of a request. The city is Cloudflare's
 * estimate from the address (request.cf.city), which is not kept; empty
 * where it has none, or where an owner turned cities off (usage.city).
 * @param {Request} request
 * @param {{ city: string }} set
 */
function origin(request, set) {
  const app = appOf(request);
  const country = (request.headers.get('cf-ipcountry') ?? '').toUpperCase();
  const city = set.city === 'on' && typeof request.cf?.city === 'string' ? request.cf.city.replace(/[,:\t\n]/g, ' ').trim().slice(0, 30) : '';
  return {
    platform: app ? app.split('/')[0] : 'web',
    version: app ? app.split('/')[1].replace('+', '.') : VERSION,
    country: COUNTRY.test(country) && country !== 'T1' ? country : 'XX',
    city,
  };
}

const whole = (value, name, most) => {
  const n = value ?? 0;
  if (!Number.isInteger(n) || n < 0) throw new AppError('bad_request', `${name} is a whole number, 0 or more`);
  return Math.min(n, most);
};

/** { name: n } with names from a list. */
function times(value, name, allowed) {
  if (value == null) return [];
  if (typeof value !== 'object' || Array.isArray(value)) throw new AppError('bad_request', `${name} is { name: times }`);
  return Object.entries(value).map(([k, n]) => {
    if (!allowed(k)) throw new AppError('bad_request', `${name} holds ${JSON.stringify(k)}, which is not counted`);
    return [k, whole(n, `${name}.${k}`, TIMES_MAX)];
  }).filter(([, n]) => n > 0);
}

/** @param {Request} request @param {UsageEnv} env */
export async function ping(request, env) {
  await limited(request, env.RATE_PING, 'RATE_PING');
  const usage = writer(env);
  const set = await usageSettings(env);
  const data = await bodyOf(request);
  const chapters = whole(data.chapters, 'chapters', CHAPTERS_MAX);
  const names = (name) => {
    const value = data[name] ?? [];
    if (!Array.isArray(value) || value.length > LIST_MAX) throw new AppError('bad_request', `${name} is a list of at most ${LIST_MAX} translation names`);
    const odd = value.find((v) => typeof v !== 'string' || !IDENTIFY.test(v));
    if (odd !== undefined) throw new AppError('bad_request', `${name} holds ${JSON.stringify(odd)}, not a translation's name`);
    return [...new Set(value)];
  };
  const reading = names('reading');
  const downloads = names('downloads');
  if (typeof data.lang !== 'string' || !LANG.test(data.lang)) throw new AppError('bad_request', 'lang is an interface language code');
  const books = data.books ?? [];
  if (!Array.isArray(books) || books.length > 100 || books.some((b) => !Number.isInteger(b) || b < 1 || b > 99)) {
    throw new AppError('bad_request', 'books is a list of book numbers (1 to 99)');
  }
  if (data.first != null && typeof data.first !== 'boolean') throw new AppError('bad_request', 'first is true or false');
  if (data.again != null && typeof data.again !== 'boolean') throw new AppError('bad_request', 'again is true or false');
  const again = data.again === true;
  const days = whole(data.days, 'days', 7);
  const minutes = whole(data.minutes, 'minutes', 1440);
  const errors = whole(data.errors, 'errors', TIMES_MAX);
  const features = times(data.features, 'features', (k) => FEATURES.includes(k));
  const fetches = times(data.fetches, 'fetches', (k) => {
    const [source, outcome, more] = k.split(':');
    return more === undefined && SOURCES.includes(source) && OUTCOMES.includes(outcome);
  });

  // Turned off by an owner: taken, so the app does not keep it to send again, and not kept.
  if (set.counting === 'off') return json({ ok: true, counted: false }, NO_STORE);
  const { platform, version, country, city } = origin(request, set);
  usage.writeDataPoint({
    // A top-up is kept apart, so the rollup does not count its device again.
    indexes: [again ? 'more' : 'ping'],
    blobs: [platform, version, country, data.lang, reading.join(','), downloads.join(','), [...new Set(books)].join(','),
      features.map(([k, n]) => `${k}:${n}`).join(','), fetches.map(([k, n]) => `${k}:${n}`).join(','), city],
    doubles: [chapters, !again && data.first ? 1 : 0, again ? 0 : days, minutes, errors],
  });
  return json({ ok: true }, NO_STORE);
}

/** @param {Request} request @param {UsageEnv} env */
export async function pulse(request, env) {
  await limited(request, env.RATE_PULSE, 'RATE_PULSE');
  const usage = writer(env);
  const set = await usageSettings(env);
  const data = await bodyOf(request);
  if (typeof data.sitting !== 'string' || !SITTING.test(data.sitting)) throw new AppError('bad_request', 'sitting is a random id of 8 to 32 letters and digits');
  if (typeof data.view !== 'string' || !VIEW.test(data.view)) throw new AppError('bad_request', 'view is the name of what is in front');
  if (set.counting === 'off' || set.live === 'off') return json({ ok: true, counted: false }, NO_STORE);
  const { platform, version, country, city } = origin(request, set);
  usage.writeDataPoint({ indexes: ['pulse'], blobs: [platform, version, country, data.view, data.sitting, city] });
  return json({ ok: true }, NO_STORE);
}

function admin(actor) {
  if (!atLeast(actor.role, 'admin')) throw new AppError('forbidden', 'Only admins and owners see the statistics.');
}

/**
 * @param {Request} request @param {UsageEnv} env
 * @param {import('../lib/session.js').Member} actor
 */
export async function stats(request, env, actor) {
  admin(actor);
  const days = Number(new URL(request.url).searchParams.get('days') ?? 7);
  if (!PERIODS.includes(days)) throw new AppError('bad_request', `days is one of ${PERIODS.join(', ')}`);
  const site = siteOf(env);
  const today = new Date();
  const back = (n) => dayOf(new Date(today.getTime() - n * 86400000));
  const from = back(days - 1);
  const before = back(2 * days - 1);
  const { results } = await env.APP.prepare(
    'SELECT day, metric, key, n FROM usage_daily WHERE site = ?1 AND day >= ?2 ORDER BY day',
  ).bind(site, before).all();

  const now = results.filter((r) => r.day >= from);
  const was = results.filter((r) => r.day < from);
  const sum = (rows, metric) => rows.filter((r) => r.metric === metric).reduce((a, r) => a + Number(r.n), 0);
  const byKey = (rows, metric) => {
    const out = new Map();
    for (const r of rows) if (r.metric === metric) out.set(r.key, (out.get(r.key) ?? 0) + Number(r.n));
    return [...out].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
  };
  const dayList = Array.from({ length: days }, (_, i) => back(days - 1 - i));
  const at = new Map();
  for (const r of now) {
    if (!at.has(r.day)) at.set(r.day, []);
    at.get(r.day).push(r);
  }
  const versions = byKey(now, 'version');
  const top = versions.slice(0, 4).map((v) => v.key);
  const daily = dayList.map((day) => {
    const rows = at.get(day) ?? [];
    const of = (metric, key = '') => Number(rows.find((r) => r.metric === metric && r.key === key)?.n ?? 0);
    const all = rows.filter((r) => r.metric === 'version').reduce((a, r) => a + Number(r.n), 0);
    return {
      day,
      devices: Object.fromEntries(PLATFORMS.map((p) => [p, of('devices', p)])),
      chapters: of('chapters'),
      // For the trend lines under the Overview's numbers.
      newDevices: PLATFORMS.reduce((a, p) => a + of('new', p), 0),
      sittings: of('sittings'),
      minutes: of('minutes'),
      reporting: rows.filter((r) => r.metric === 'regular').reduce((a, r) => a + Number(r.n), 0),
      downloads: rows.filter((r) => r.metric === 'download').reduce((a, r) => a + Number(r.n), 0),
      versions: [...top.map((v) => of('version', v)), all - top.reduce((a, v) => a + of('version', v), 0)],
    };
  });
  const hours = Array.from({ length: 24 }, (_, h) => sum(now.filter((r) => r.key === String(h).padStart(2, '0')), 'hour'));
  const members = /** @type {{ all: number, fresh: number, apps: number }} */ (await env.APP.prepare(
    `SELECT (SELECT count(*) FROM users) AS "all",
            (SELECT count(*) FROM users WHERE created_at >= unixepoch(?1)) AS fresh,
            (SELECT count(DISTINCT user_id) FROM sessions WHERE device IS NOT NULL AND expires_at > unixepoch()) AS apps`,
  ).bind(from).first());
  const ran = await env.APP.prepare('SELECT ran_at, ok, message FROM usage_rollups WHERE site = ?1').bind(site).first();
  return json({
    days, from, to: back(0), site,
    totals: {
      devices: sum(now, 'devices'), chapters: sum(now, 'chapters'), downloads: sum(now, 'download'),
      translations: byKey(now, 'download').length, newDevices: sum(now, 'new'), minutes: sum(now, 'minutes'),
      // Devices that report minutes and days used: those on the app since these were counted
      // (each such count falls in one of the regular groups). Older versions send neither.
      reporting: sum(now, 'regular'),
      sittings: sum(now, 'sittings'), errors: sum(now, 'errors'),
    },
    previous: {
      devices: sum(was, 'devices'), chapters: sum(was, 'chapters'), downloads: sum(was, 'download'),
      newDevices: sum(was, 'new'), minutes: sum(was, 'minutes'), reporting: sum(was, 'regular'),
    },
    daily,
    adoption: top,
    reading: byKey(now, 'reading').slice(0, 10),
    downloads: byKey(now, 'download').slice(0, 10),
    versions: versions.slice(0, 6),
    languages: byKey(now, 'lang'),
    countries: byKey(now, 'country').slice(0, 12),
    cities: byKey(now, 'city').slice(0, 12),
    books: byKey(now, 'book').slice(0, 10),
    features: byKey(now, 'feature'),
    fetches: byKey(now, 'fetch'),
    errors: byKey(now, 'errors').slice(0, 6),
    regular: ['1', '2-3', '4-6', '7'].map((key) => ({ key, n: Number(byKey(now, 'regular').find((r) => r.key === key)?.n ?? 0) })),
    views: byKey(now, 'view').slice(0, 8),
    hours,
    members: { all: Number(members.all), fresh: Number(members.fresh), apps: Number(members.apps) },
    rollup: ran ? { at: new Date(Number(ran.ran_at) * 1000).toISOString(), ok: Number(ran.ok) === 1, message: ran.message } : null,
  }, NO_STORE);
}

/**
 * @param {Request} request @param {UsageEnv} env
 * @param {import('../lib/session.js').Member} actor
 * @param {typeof fetch} [fetcher]
 */
export async function rollupNow(request, env, actor, fetcher = fetch) {
  admin(actor);
  return json(await rollup(env, { fetcher }), NO_STORE);
}

/**
 * The last 30 minutes: per minute, the sittings in front; reading now; and
 * by country, platform, version and view.
 * @param {Request} request @param {UsageEnv} env
 * @param {import('../lib/session.js').Member} actor
 * @param {typeof fetch} [fetcher]
 */
export async function live(request, env, actor, fetcher = fetch) {
  admin(actor);
  const asked = new URL(request.url).searchParams.get('window');
  const window = asked === null ? NOW_MINUTES : Number(asked);
  if (!NOW_CHOICES.includes(window)) throw new AppError('bad_request', `window is one of ${NOW_CHOICES.join(', ')} (minutes)`);
  const ds = dataset(env);
  const recent = `index1 = 'pulse' AND timestamp > now() - INTERVAL '${LIVE_MINUTES}' MINUTE`;
  const [minutes, sittings] = await Promise.all([
    query(env, `SELECT toStartOfInterval(timestamp, INTERVAL '1' MINUTE) AS minute, count(DISTINCT blob5) AS n FROM ${ds} WHERE ${recent} GROUP BY minute ORDER BY minute`, fetcher),
    query(env, `SELECT blob5 AS sitting, argMax(blob1, timestamp) AS platform, argMax(blob2, timestamp) AS version, argMax(blob3, timestamp) AS country, argMax(blob4, timestamp) AS view, argMax(blob6, timestamp) AS city, toUnixTimestamp(max(timestamp)) AS last FROM ${ds} WHERE ${recent} GROUP BY sitting`, fetcher),
  ]);
  const at = Math.floor(Date.now() / 1000);
  const start = Math.floor(at / 60) * 60 - (LIVE_MINUTES - 1) * 60;
  const per = new Map(minutes.map((r) => [Math.floor(Date.parse(`${String(r.minute).replace(' ', 'T')}Z`) / 1000), Number(r.n)]));
  const nowOnes = sittings.filter((s) => at - Number(s.last) <= window * 60);
  const tally = (rows, field) => {
    const out = new Map();
    for (const r of rows) out.set(String(r[field]), (out.get(String(r[field])) ?? 0) + 1);
    return [...out].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
  };
  return json({
    at: new Date(at * 1000).toISOString(),
    window,
    now: nowOnes.length,
    recent: sittings.length,
    minutes: Array.from({ length: LIVE_MINUTES }, (_, i) => per.get(start + i * 60) ?? 0),
    countries: tally(sittings, 'country').slice(0, 6),
    cities: tally(sittings.filter((s) => s.city).map((s) => ({ place: `${s.country}:${s.city}` })), 'place').slice(0, 6),
    platforms: tally(sittings, 'platform'),
    versions: tally(sittings, 'version').slice(0, 4),
    views: tally(nowOnes, 'view').slice(0, 6),
  }, NO_STORE);
}
