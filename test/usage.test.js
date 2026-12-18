/**
 * Daily totals of use on the Worker: a ping counts a device once and adds its
 * numbers; the statistics are for admins, by day and in all.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import worker from '../worker/index.js';
import { memberFor } from '../worker/routes/auth.js';
import { dayOf } from '../worker/routes/usage.js';
import { startSession } from '../worker/lib/session.js';
import { d1 } from './d1.js';

const SITE = 'https://beta.laisiangtho.com';
const limiter = (allow = 100) => ({ async limit() { allow -= 1; return { success: allow >= 0 }; } });
const envOf = (extra = {}) => ({ APP: d1(), ASSETS: { fetch: async () => new Response('') }, ENV_NAME: 'beta', RATE_MESSAGES: limiter(), RATE_PING: limiter(), ...extra });
const call = (env, path, init = {}) => worker.fetch(new Request(`${SITE}${path}`, init), env);
const fromApp = (app) => ({ 'content-type': 'application/json', 'x-laisiangtho-app': app });
const fromSite = { 'content-type': 'application/json', origin: SITE };
const ping = (env, headers, body) => call(env, '/api/ping', { method: 'POST', headers, body: JSON.stringify(body) });

const SITTING = 'k3j9x2m1q8w7';
/** Analytics Engine's binding, keeping what is written. */
const engine = () => ({ points: [], writeDataPoint(p) { this.points.push(p); } });
const envUsage = (extra = {}) => envOf({ USAGE: engine(), USAGE_DATASET: 'laisiangtho_beta', RATE_PULSE: limiter(), CF_ACCOUNT_ID: 'acc', CF_ANALYTICS_TOKEN: 'tok', ...extra });

test('a ping is one data point: what the device did, with nothing that names it', async () => {
  const env = envUsage();
  const full = {
    chapters: 12, reading: ['tedim1977'], downloads: ['tedim1977', 'kjv1611'], lang: 'ctd', books: [43, 19, 43],
    first: true, days: 3, minutes: 25, errors: 2,
    features: { search: 4, speech: 1, parallel: 0 }, fetches: { 'getbible:ok': 1, 'ebible:cors': 2 },
  };
  assert.equal((await ping(env, { ...fromApp('android/26.12.08+223'), 'cf-ipcountry': 'mm' }, full)).status, 200);
  assert.equal((await ping(env, fromApp('ios/26.12.08+223'), { chapters: 5000, lang: 'en' })).status, 200);
  assert.equal((await ping(env, { ...fromSite, 'cf-ipcountry': 'T1' }, { lang: 'my' })).status, 200);
  const [a, b, c] = env.USAGE.points;
  assert.deepEqual(a, {
    indexes: ['ping'],
    blobs: ['android', '26.12.08.223', 'MM', 'ctd', 'tedim1977', 'tedim1977,kjv1611', '43,19', 'search:4,speech:1', 'getbible:ok:1,ebible:cors:2', ''],
    doubles: [12, 1, 3, 25, 2],
  });
  assert.deepEqual(b.doubles, [2000, 0, 0, 0, 0], 'chapters capped');
  assert.equal(b.blobs[2], 'XX', 'no country: XX');
  assert.equal(c.blobs[0], 'web');
  assert.equal(c.blobs[2], 'XX', 'Tor is no country');
  assert.equal(env.APP.raw.prepare('SELECT count(*) AS n FROM usage_daily').get().n, 0, 'nothing written to the database as it comes');
});

test('a ping is checked, limited, and comes only from the site or the app', async () => {
  const env = envUsage();
  assert.equal((await call(env, '/api/ping', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"lang":"en"}' })).status, 403);
  assert.equal((await ping(env, fromSite, { lang: 'en', chapters: -1 })).status, 400);
  assert.equal((await ping(env, fromSite, { lang: 'en', reading: ['../x'] })).status, 400);
  assert.equal((await ping(env, fromSite, { lang: 'en', reading: ['1', 'tedim1932'], downloads: ['gb-kjv'] })).status, 200, 'a one-letter name, as the King James Version\'s "1", is a name');
  assert.equal((await ping(env, fromSite, { lang: 'en', books: [0] })).status, 400);
  assert.equal((await ping(env, fromSite, { lang: 'en', first: 'yes' })).status, 400);
  assert.equal((await ping(env, fromSite, { lang: 'en', features: { dance: 1 } })).status, 400, 'only the features counted');
  assert.equal((await ping(env, fromSite, { lang: 'en', fetches: { 'getbible:ok:x': 1 } })).status, 400);
  assert.equal((await ping(env, fromSite, { lang: 'en', fetches: { 'mysite:ok': 1 } })).status, 400);
  assert.equal((await ping(env, fromSite, { lang: 'en', minutes: 1.5 })).status, 400);
  const opened = await call(env, '/api/ping');
  assert.equal(opened.status, 405, 'opened in a browser: told it is sent, not that it is missing');
  assert.equal((await ping(env, fromSite, { lang: 'english' })).status, 400);
  const limited = envUsage({ RATE_PING: limiter(1) });
  assert.equal((await ping(limited, fromSite, { lang: 'en' })).status, 200);
  assert.equal((await ping(limited, fromSite, { lang: 'en' })).status, 429, 'the rate limit');
  assert.equal((await ping(envUsage({ RATE_PING: undefined }), fromSite, { lang: 'en' })).status, 500, 'a missing binding is said');
  const noEngine = await ping(envUsage({ USAGE: undefined }), fromSite, { lang: 'en' });
  assert.equal(noEngine.status, 500);
  assert.match((await noEngine.json()).error.message, /binding USAGE/);
});

test('a pulse: what is in front, and the sitting, and nothing else', async () => {
  const env = envUsage();
  const pulse = (headers, body) => call(env, '/api/pulse', { method: 'POST', headers, body: JSON.stringify(body) });
  assert.equal((await pulse({ ...fromApp('android/26.12.08+223'), 'cf-ipcountry': 'IN' }, { view: 'reading', sitting: SITTING })).status, 200);
  assert.deepEqual(env.USAGE.points[0], { indexes: ['pulse'], blobs: ['android', '26.12.08.223', 'IN', 'reading', SITTING, ''] });
  // Cloudflare's estimate of the city, from the address, which is not kept.
  const placed = new Request(`${SITE}/api/pulse`, { method: 'POST', headers: { ...fromSite, 'cf-ipcountry': 'NO' }, body: JSON.stringify({ view: 'library', sitting: SITTING }) });
  Object.defineProperty(placed, 'cf', { value: { city: 'Oslo, Norway:x' } });
  assert.equal((await worker.fetch(placed, env)).status, 200);
  assert.deepEqual(env.USAGE.points[1].blobs.slice(2), ['NO', 'library', SITTING, 'Oslo  Norway x']);
  assert.equal((await pulse(fromSite, { view: 'reading', sitting: 'short' })).status, 400);
  assert.equal((await pulse(fromSite, { view: '<b>', sitting: SITTING })).status, 400);
  assert.equal((await pulse({ 'content-type': 'application/json' }, { view: 'reading', sitting: SITTING })).status, 403);
  assert.equal((await call(env, '/api/pulse')).status, 405);
});

/** Analytics Engine's SQL API, answering each query by what it asks. */
function sqlApi(answers, seen = []) {
  return async (url, init) => {
    assert.match(url, /\/accounts\/acc\/analytics_engine\/sql$/);
    assert.equal(init.headers.authorization, 'Bearer tok');
    seen.push(init.body);
    const hit = answers.find(([re]) => re.test(init.body));
    if (!hit) throw new Error(`no answer for ${init.body}`);
    return new Response(JSON.stringify({ meta: [], data: hit[1], rows: hit[1].length }), { status: 200 });
  };
}

const PINGS = [
  { blob1: 'android', blob2: '26.12.08.223', blob3: 'MM', blob4: 'ctd', blob5: 'tedim1977', blob6: 'tedim1977', blob7: '43,19', blob8: 'search:4', blob9: 'ebible:cors:2', blob10: 'Yangon', double1: 12, double2: 1, double3: 3, double4: 25, double5: 1, _sample_interval: 1 },
  { blob1: 'ios', blob2: '26.12.08.224', blob3: 'NO', blob4: 'en', blob5: 'tedim1977,1', blob6: '', blob7: '43', blob8: '', blob9: '', double1: 5000, double2: 0, double3: 7, double4: 2000, double5: 0, _sample_interval: 2 },
];
const ANSWERS = [
  [/index1 IN \('ping', 'more'\)/, PINGS],
  [/formatDateTime/, [{ hour: '09', n: '3' }, { hour: '20', n: '1' }]],
  [/GROUP BY view/, [{ view: 'reading', n: '40' }, { view: 'library', n: '5' }]],
  [/count\(DISTINCT blob5\) AS n FROM/, [{ n: '4' }]],
];

test('the rollup: the day\'s totals from Analytics Engine, kept in the database, only ever raised', async () => {
  const { rollup, totalsOf } = await import('../worker/lib/usage-rollup.js');
  const env = envUsage();
  const seen = [];
  const noon = new Date('2026-12-13T12:00:00Z');
  const out = await rollup(env, { now: noon, fetcher: sqlApi(ANSWERS, seen) });
  assert.deepEqual(out.days, ['2026-12-13']);
  assert.ok(seen.every((q) => q.includes('FROM laisiangtho_beta') && q.endsWith('FORMAT JSON')));
  assert.ok(seen[0].includes("timestamp >= toDateTime('2026-12-13 00:00:00', 'Etc/UTC') AND timestamp < toDateTime('2026-12-14 00:00:00', 'Etc/UTC')"));
  const rows = Object.fromEntries(env.APP.raw.prepare("SELECT metric, key, n FROM usage_daily WHERE site = 'beta' AND day = '2026-12-13'").all().map((r) => [`${r.metric}:${r.key}`, r.n]));
  assert.deepEqual(rows, {
    'devices:android': 1, 'devices:ios': 2, 'version:26.12.08.223': 1, 'version:26.12.08.224': 2,
    'country:MM': 1, 'country:NO': 2, 'city:MM:Yangon': 1, 'lang:ctd': 1, 'lang:en': 2,
    'reading:tedim1977': 3, 'reading:1': 2, 'download:tedim1977': 1, 'book:43': 3, 'book:19': 1,
    'feature:search': 4, 'fetch:ebible:cors': 2, 'chapters:': 12 + 4000, 'new:android': 1,
    'regular:2-3': 1, 'regular:7': 2, 'minutes:': 25 + 2880, 'errors:26.12.08.223': 1,
    'hour:09': 3, 'hour:20': 1, 'view:reading': 40, 'view:library': 5, 'sittings:': 4,
  });
  assert.equal(out.written, Object.keys(rows).length);
  const again = await rollup(env, { now: noon, fetcher: sqlApi(ANSWERS) });
  assert.equal(again.written, 0, 'nothing changed: nothing written');
  const fewer = ANSWERS.map(([re, data]) => [re, re.source.includes('ping') ? data.slice(0, 1) : data]);
  await rollup(env, { now: noon, fetcher: sqlApi(fewer) });
  assert.equal(env.APP.raw.prepare("SELECT n FROM usage_daily WHERE metric = 'devices' AND key = 'ios'").get().n, 2, 'never lowered');
  const early = await rollup(env, { now: new Date('2026-12-14T01:00:00Z'), fetcher: sqlApi(ANSWERS) });
  assert.deepEqual(early.days, ['2026-12-13', '2026-12-14'], 'yesterday again in the first hours');
  const status = env.APP.raw.prepare("SELECT ok, message FROM usage_rollups WHERE site = 'beta'").get();
  assert.equal(status.ok, 1);
  assert.equal(totalsOf([], { hours: [], views: [], sittings: 0 }).size, 0);

  const refused = async () => new Response('{"errors":[{"code":10000}]}', { status: 403 });
  await assert.rejects(rollup(env, { now: noon, fetcher: refused }), /Account Analytics: Read/);
  const failed = env.APP.raw.prepare("SELECT ok, message FROM usage_rollups WHERE site = 'beta'").get();
  assert.equal(failed.ok, 0, 'a failure is kept, for the Overview to say');
  assert.match(failed.message, /HTTP 403/);
  await assert.rejects(rollup(envUsage({ CF_ANALYTICS_TOKEN: undefined }), { now: noon, fetcher: refused }), /CF_ACCOUNT_ID and CF_ANALYTICS_TOKEN/);
  await assert.rejects(rollup(envUsage({ USAGE_DATASET: 'x; DROP' }), { now: noon, fetcher: refused }), /not a dataset name/);
});

test('the statistics: for admins, by day and in all, with the period before', async () => {
  const env = envUsage();
  const admin = await memberFor(env, 'google', { id: 'g1', name: 'A', email: 'a@example.com', avatar: null }, null);
  const member = await memberFor(env, 'google', { id: 'g2', name: 'M', email: 'm@example.com', avatar: null }, null);
  env.APP.raw.exec(`UPDATE users SET role = 'admin' WHERE id = ${admin}`);
  const day = (n) => dayOf(new Date(Date.now() - n * 86400000));
  env.APP.raw.exec(`INSERT INTO usage_daily VALUES
    ('beta', '${day(0)}', 'devices', 'android', 40), ('beta', '${day(0)}', 'devices', 'ios', 10), ('beta', '${day(0)}', 'chapters', '', 300),
    ('beta', '${day(3)}', 'devices', 'web', 5), ('beta', '${day(3)}', 'reading', 'kjv1611', 2), ('beta', '${day(0)}', 'reading', 'tedim1977', 30),
    ('beta', '${day(9)}', 'devices', 'android', 20), ('beta', '${day(0)}', 'download', 'tedim1977', 4),
    ('beta', '${day(0)}', 'new', 'android', 6), ('beta', '${day(0)}', 'minutes', '', 900), ('beta', '${day(0)}', 'country', 'MM', 30),
    ('beta', '${day(0)}', 'hour', '09', 7), ('beta', '${day(1)}', 'hour', '09', 3), ('beta', '${day(0)}', 'regular', '7', 12),
    ('beta', '${day(0)}', 'version', '26.12.08.224', 45), ('beta', '${day(0)}', 'version', '26.12.08.223', 5),
    ('live', '${day(0)}', 'devices', 'android', 999)`);
  env.APP.raw.exec("INSERT INTO usage_rollups VALUES ('beta', 1797160000, 1, 'ok', 12)");
  const as = async (id) => (await startSession(env, id)).split(';')[0];
  assert.equal((await call(env, '/api/stats', { headers: { cookie: await as(member) } })).status, 403);
  assert.equal((await call(env, '/api/stats?days=5', { headers: { cookie: await as(admin) } })).status, 400);
  const s = await (await call(env, '/api/stats?days=7', { headers: { cookie: await as(admin) } })).json();
  assert.equal(s.site, 'beta');
  assert.deepEqual(s.totals, { devices: 55, chapters: 300, downloads: 4, translations: 1, newDevices: 6, minutes: 900, reporting: 12, sittings: 0, errors: 0 });
  assert.deepEqual(s.previous, { devices: 20, chapters: 0, downloads: 0, newDevices: 0, minutes: 0, reporting: 0 });
  assert.equal(s.daily.length, 7);
  assert.deepEqual(s.daily.at(-1), { day: day(0), devices: { android: 40, ios: 10, web: 0, desktop: 0 }, chapters: 300, newDevices: 6, sittings: 0, minutes: 900, reporting: 12, downloads: 4, versions: [45, 5, 0] });
  assert.deepEqual(s.adoption, ['26.12.08.224', '26.12.08.223']);
  assert.deepEqual(s.reading.map((r) => r.key), ['tedim1977', 'kjv1611']);
  assert.deepEqual(s.countries, [{ key: 'MM', n: 30 }]);
  assert.equal(s.hours.length, 24);
  assert.equal(s.hours[9], 10);
  assert.deepEqual(s.regular.map((r) => r.n), [0, 0, 0, 12]);
  assert.equal(s.members.all, 2);
  assert.equal(s.rollup.ok, true);
});

test('live: the last 30 minutes from the pulses, for admins', async () => {
  const env = envUsage();
  const admin = await memberFor(env, 'google', { id: 'g1', name: 'A', email: 'a@example.com', avatar: null }, null);
  const member = await memberFor(env, 'google', { id: 'g2', name: 'M', email: 'm@example.com', avatar: null }, null);
  env.APP.raw.exec(`UPDATE users SET role = 'admin' WHERE id = ${admin}`);
  const as = async (id) => (await startSession(env, id)).split(';')[0];
  const now = Math.floor(Date.now() / 1000);
  const minute = (ago) => new Date((Math.floor(now / 60) * 60 - ago * 60) * 1000).toISOString().slice(0, 19).replace('T', ' ');
  const real = globalThis.fetch;
  globalThis.fetch = sqlApi([
    [/toStartOfInterval/, [{ minute: minute(0), n: '2' }, { minute: minute(10), n: '1' }]],
    [/argMax/, [
      { sitting: 'a', platform: 'android', version: 'v1', country: 'MM', view: 'reading', city: 'Yangon', last: String(now - 30) },
      { sitting: 'b', platform: 'ios', version: 'v1', country: 'MM', view: 'library', last: String(now - 60) },
      { sitting: 'c', platform: 'android', version: 'v0', country: 'IN', view: 'reading', last: String(now - 600) },
    ]],
  ]);
  try {
    assert.equal((await call(env, '/api/live', { headers: { cookie: await as(member) } })).status, 403);
    const l = await (await call(env, '/api/live', { headers: { cookie: await as(admin) } })).json();
    assert.equal(l.now, 2);
    assert.equal(l.recent, 3);
    assert.equal(l.minutes.length, 30);
    assert.equal(l.minutes[29], 2);
    assert.equal(l.minutes[19], 1);
    assert.deepEqual(l.countries, [{ key: 'MM', n: 2 }, { key: 'IN', n: 1 }]);
    assert.deepEqual(l.cities, [{ key: 'MM:Yangon', n: 1 }], 'only where Cloudflare knew the city');
    assert.deepEqual(l.platforms, [{ key: 'android', n: 2 }, { key: 'ios', n: 1 }]);
    assert.deepEqual(l.views, [{ key: 'library', n: 1 }, { key: 'reading', n: 1 }], 'what is in front of those reading now');
  } finally {
    globalThis.fetch = real;
  }
  const without = envUsage({ CF_ANALYTICS_TOKEN: undefined });
  without.APP = env.APP;
  const r = await call(without, '/api/live', { headers: { cookie: await as(admin) } });
  assert.equal(r.status, 503);
  assert.match((await r.json()).error.message, /CF_ANALYTICS_TOKEN/);
});

test('the site no longer speaks of consent: nothing is asked before the app\'s own counts', async () => {
  const env = envOf();
  const site = await (await call(env, '/api/site', { headers: { 'cf-ipcountry': 'NO' } })).json();
  assert.equal('consent' in site, false);
});

test('code ahead of the database says which migration is missing, not "something went wrong"', async () => {
  const env = envUsage();
  const admin = await memberFor(env, 'google', { id: 'g1', name: 'A', email: 'a@example.com', avatar: null }, null);
  env.APP.raw.exec(`UPDATE users SET role = 'admin' WHERE id = ${admin}`);
  const cookie = (await startSession(env, admin)).split(';')[0];
  env.APP.raw.exec('DROP TABLE usage_daily');
  const r = await call(env, '/api/stats?days=7', { headers: { cookie } });
  assert.equal(r.status, 503);
  assert.match((await r.json()).error.message, /no table usage_daily yet: a migration is waiting/);
});

test('owners\' settings: counting, the live signal, cities, admins\' devices, how long totals are kept', async () => {
  const env = envUsage();
  const set = (key, value) => env.APP.raw.prepare('INSERT OR REPLACE INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, NULL, 0)').run(key, JSON.stringify(value));
  const site = async () => (await (await call(env, '/api/site')).json()).usage;
  assert.deepEqual(await site(), { counting: 'on', live: 'on', pulse: 60, staff: 'skipped' }, 'the defaults, for the apps');
  const pulse = (headers = fromSite) => {
    const r = new Request(`${SITE}/api/pulse`, { method: 'POST', headers: { ...headers, 'cf-ipcountry': 'NO' }, body: JSON.stringify({ view: 'reading', sitting: SITTING }) });
    Object.defineProperty(r, 'cf', { value: { city: 'Oslo' } });
    return worker.fetch(r, env);
  };
  set('usage.city', 'off');
  await pulse();
  assert.equal(env.USAGE.points.at(-1).blobs[5], '', 'no city');
  set('usage.live', 'off');
  const before = env.USAGE.points.length;
  assert.deepEqual(await (await pulse()).json(), { ok: true, counted: false });
  assert.equal(env.USAGE.points.length, before, 'no live signal kept');
  assert.equal((await ping(env, fromSite, { lang: 'en' })).status, 200);
  assert.equal(env.USAGE.points.length, before + 1, 'the daily count still is');
  set('usage.counting', 'off');
  assert.deepEqual(await (await ping(env, fromSite, { lang: 'en' })).json(), { ok: true, counted: false });
  assert.equal(env.USAGE.points.length, before + 1, 'nothing kept');
  set('usage.pulse', '30');
  set('usage.staff', 'counted');
  assert.deepEqual(await site(), { counting: 'off', live: 'off', pulse: 30, staff: 'counted' });

  const { rollup } = await import('../worker/lib/usage-rollup.js');
  env.APP.raw.exec("INSERT INTO usage_daily VALUES ('beta', '2023-01-01', 'devices', 'web', 3), ('beta', '2026-06-01', 'devices', 'web', 4), ('live', '2023-01-01', 'devices', 'web', 5)");
  set('usage.keep', '1y');
  await rollup(env, { now: new Date('2026-12-13T12:00:00Z'), fetcher: sqlApi(ANSWERS) });
  const left = env.APP.raw.prepare("SELECT site, day FROM usage_daily WHERE day < '2026-12-01' ORDER BY site").all().map((r) => `${r.site} ${r.day}`);
  assert.deepEqual(left, ['beta 2026-06-01', 'live 2023-01-01'], 'beta\'s older than a year gone; live\'s is live\'s own');
  assert.equal((await call(env, '/api/settings')).status, 401);
});

test('live: "reading now" within the window the Overview asks for', async () => {
  const env = envUsage();
  const admin = await memberFor(env, 'google', { id: 'g1', name: 'A', email: 'a@example.com', avatar: null }, null);
  env.APP.raw.exec(`UPDATE users SET role = 'admin' WHERE id = ${admin}`);
  const cookie = (await startSession(env, admin)).split(';')[0];
  const now = Math.floor(Date.now() / 1000);
  const real = globalThis.fetch;
  globalThis.fetch = sqlApi([[/toStartOfInterval/, []], [/argMax/, [
    { sitting: 'a', platform: 'web', version: 'v', country: 'NO', view: 'reading', city: '', last: String(now - 100) },
    { sitting: 'b', platform: 'web', version: 'v', country: 'NO', view: 'reading', city: '', last: String(now - 250) },
  ]]]);
  try {
    const at = async (w) => (await (await call(env, `/api/live${w ? `?window=${w}` : ''}`, { headers: { cookie } })).json());
    assert.equal((await at()).now, 1, 'three minutes, unless asked');
    assert.equal((await at(2)).now, 1);
    assert.equal((await at(5)).now, 2);
    assert.equal((await call(env, '/api/live?window=9', { headers: { cookie } })).status, 400);
  } finally {
    globalThis.fetch = real;
  }
});

test('beta and live count together: the site of the counts is USAGE_SITE where set', async () => {
  const { siteOf } = await import('../worker/lib/usage-rollup.js');
  assert.equal(siteOf({ ENV_NAME: 'beta', USAGE_SITE: 'live' }), 'live');
  assert.equal(siteOf({ ENV_NAME: 'beta' }), 'beta');
  assert.throws(() => siteOf({ ENV_NAME: 'staging' }), /not local, beta or live/);
  const toml = (await import('node:fs')).readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const beta = toml.slice(toml.indexOf('[env.beta]'), toml.indexOf('[env.live]'));
  assert.match(beta, /USAGE_SITE = "live"/);
  assert.match(beta, /dataset = "laisiangtho_live"/);
  // Beta's hourly run is for the reading reminder only: the totals are worked out once, by live.
  const scheduled = (await import('node:fs')).readFileSync(new URL('../worker/index.js', import.meta.url), 'utf8');
  assert.match(scheduled, /if \(env\.ENV_NAME === 'beta'\) return;\s*await rollup\(env\);/, 'the totals are worked out once, by live');
});

test('a top-up later the same day adds to what was done, never to who', async () => {
  const env = envUsage();
  assert.equal((await ping(env, { ...fromApp('android/26.12.08+223'), 'cf-ipcountry': 'MM' }, { lang: 'en', chapters: 4, minutes: 12, books: [43], features: { search: 2 }, again: true, first: true, days: 3 })).status, 200);
  assert.deepEqual(env.USAGE.points[0].indexes, ['more']);
  assert.deepEqual(env.USAGE.points[0].doubles, [4, 0, 0, 12, 0], 'no first day, no days used: those were said in the morning');
  assert.equal((await ping(env, fromSite, { lang: 'en', again: 'yes' })).status, 400);

  const { totalsOf } = await import('../worker/lib/usage-rollup.js');
  const morning = { index1: 'ping', blob1: 'android', blob2: 'v1', blob3: 'MM', blob4: 'en', blob5: 'tedim1977', blob6: '', blob7: '43', blob8: '', blob9: '', blob10: 'Yangon', double1: 3, double2: 1, double3: 2, double4: 5, double5: 0, _sample_interval: 1 };
  const later = { ...morning, index1: 'more', blob5: '', blob7: '19', blob8: 'search:2', double1: 4, double2: 0, double3: 0, double4: 12 };
  const t = Object.fromEntries(totalsOf([morning, later], { hours: [], views: [], sittings: 0 }));
  assert.equal(t['devices\tandroid'], 1, 'one device, however many top-ups');
  assert.equal(t['country\tMM'], 1);
  assert.equal(t['city\tMM:Yangon'], 1);
  assert.equal(t['new\tandroid'], 1);
  assert.equal(t['regular\t2-3'], 1);
  assert.equal(t['chapters\t'], 7, 'chapters from both');
  assert.equal(t['minutes\t'], 17);
  assert.equal(t['book\t19'], 1);
  assert.equal(t['feature\tsearch'], 2);
});
