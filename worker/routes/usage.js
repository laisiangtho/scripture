/**
 * How Lai Siangtho is used, in daily totals (migration 0003): what the
 * Workspace's Overview shows.
 *
 *   POST /api/ping    { chapters, reading?, downloads?, lang }
 *                     each device, once a day it is used: what it did since
 *                     it last said, with nothing that names it
 *   GET  /api/stats?days=7|30|365
 *                     admins and owners: the totals, by day and in all, with
 *                     the period before for comparison
 *
 * A ping adds one to the devices of its platform for the day (UTC), and its
 * numbers to the day's totals. The platform and version are the app's own
 * header (`x-laisiangtho-app`); a page of the site is the web, at the
 * site's own version. Nothing about the device, the reader or the address is
 * kept; an address only meets the rate limit (RATE_PING), as Cloudflare
 * counts it.
 */
import { VERSION } from '../../app/version.js';
import { appOf } from '../lib/app.js';
import { AppError } from '../lib/errors.js';
import { body as bodyOf, json } from '../lib/http.js';
import { atLeast } from '../lib/roles.js';

const NO_STORE = { headers: { 'cache-control': 'no-store' } };
// A translation's name as the catalog has it (app/core/catalog.js): one
// character or more, so the King James Version's "1" is one.
export const IDENTIFY = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
/** More than this in a day from one device is not reading; it is capped. */
const CHAPTERS_MAX = 2000;
const LIST_MAX = 20;
export const PERIODS = Object.freeze([1, 7, 30, 365]);

/**
 * @typedef {{ APP: D1Database, RATE_PING?: { limit(o: { key: string }): Promise<{ success: boolean }> } }} UsageEnv
 */

/** The day a moment falls on, in UTC: 2026-12-08. @param {Date} [at] */
export const dayOf = (at = new Date()) => at.toISOString().slice(0, 10);

/** @param {Request} request @param {UsageEnv} env */
export async function ping(request, env) {
  if (!env.RATE_PING) throw new AppError('internal', 'Rate limit binding RATE_PING is missing; it is declared in wrangler.toml for each environment.');
  const { success } = await env.RATE_PING.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
  if (!success) throw new AppError('rate_limited', 'Too many in a short time.');
  const data = await bodyOf(request);
  const chapters = data.chapters ?? 0;
  if (!Number.isInteger(chapters) || chapters < 0) throw new AppError('bad_request', 'chapters is a whole number, 0 or more');
  const list = (name) => {
    const value = data[name] ?? [];
    if (!Array.isArray(value) || value.length > LIST_MAX) throw new AppError('bad_request', `${name} is a list of at most ${LIST_MAX} translation names`);
    const odd = value.find((v) => typeof v !== 'string' || !IDENTIFY.test(v));
    if (odd !== undefined) {
      throw new AppError('bad_request', `${name} holds ${JSON.stringify(odd)}, not a translation's name`);
    }
    return [...new Set(value)];
  };
  const reading = list('reading');
  const downloads = list('downloads');
  if (typeof data.lang !== 'string' || !LANG.test(data.lang)) throw new AppError('bad_request', 'lang is an interface language code');

  const app = appOf(request);
  const platform = app ? app.split('/')[0] : 'web';
  const version = app ? app.split('/')[1].replace('+', '.') : VERSION;
  const day = dayOf();
  const rows = [
    ['devices', platform, 1],
    ['version', version, 1],
    ['lang', data.lang, 1],
    ...(chapters ? [['chapters', '', Math.min(chapters, CHAPTERS_MAX)]] : []),
    ...reading.map((id) => ['reading', id, 1]),
    ...downloads.map((id) => ['download', id, 1]),
  ];
  const db = env.APP;
  await db.batch(rows.map(([metric, key, n]) => db.prepare(
    'INSERT INTO daily_counts (day, metric, key, n) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (day, metric, key) DO UPDATE SET n = n + excluded.n',
  ).bind(day, metric, key, n)));
  return json({ ok: true }, NO_STORE);
}

/**
 * @param {Request} request @param {UsageEnv} env
 * @param {import('../lib/session.js').Member} actor
 */
export async function stats(request, env, actor) {
  if (!atLeast(actor.role, 'admin')) throw new AppError('forbidden', 'Only admins and owners see the statistics.');
  const days = Number(new URL(request.url).searchParams.get('days') ?? 7);
  if (!PERIODS.includes(days)) throw new AppError('bad_request', `days is one of ${PERIODS.join(', ')}`);
  const today = new Date();
  const back = (n) => dayOf(new Date(today.getTime() - n * 86400000));
  const from = back(days - 1);
  const before = back(2 * days - 1);
  const { results } = await env.APP.prepare(
    'SELECT day, metric, key, n FROM daily_counts WHERE day >= ?1 ORDER BY day',
  ).bind(before).all();

  const now = results.filter((r) => r.day >= from);
  const was = results.filter((r) => r.day < from);
  const sum = (rows, metric) => rows.filter((r) => r.metric === metric).reduce((a, r) => a + Number(r.n), 0);
  const byKey = (rows, metric) => {
    const out = new Map();
    for (const r of rows) if (r.metric === metric) out.set(r.key, (out.get(r.key) ?? 0) + Number(r.n));
    return [...out].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
  };
  const dayList = Array.from({ length: days }, (_, i) => back(days - 1 - i));
  const platforms = ['android', 'ios', 'web', 'desktop'];
  const daily = dayList.map((day) => ({
    day,
    devices: Object.fromEntries(platforms.map((p) => [p, Number(now.find((r) => r.day === day && r.metric === 'devices' && r.key === p)?.n ?? 0)])),
    chapters: Number(now.find((r) => r.day === day && r.metric === 'chapters')?.n ?? 0),
  }));
  const members = /** @type {{ all: number, fresh: number, apps: number }} */ (await env.APP.prepare(
    `SELECT (SELECT count(*) FROM users) AS "all",
            (SELECT count(*) FROM users WHERE created_at >= unixepoch(?1)) AS fresh,
            (SELECT count(DISTINCT user_id) FROM sessions WHERE device IS NOT NULL AND expires_at > unixepoch()) AS apps`,
  ).bind(from).first());
  return json({
    days, from, to: back(0),
    totals: {
      devices: sum(now, 'devices'), chapters: sum(now, 'chapters'), downloads: sum(now, 'download'),
      translations: byKey(now, 'download').length,
    },
    previous: { devices: sum(was, 'devices'), chapters: sum(was, 'chapters'), downloads: sum(was, 'download') },
    daily,
    reading: byKey(now, 'reading').slice(0, 10),
    downloads: byKey(now, 'download').slice(0, 10),
    versions: byKey(now, 'version').slice(0, 6),
    languages: byKey(now, 'lang'),
    members: { all: Number(members.all), fresh: Number(members.fresh), apps: Number(members.apps) },
  }, NO_STORE);
}
