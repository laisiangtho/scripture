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

test('a ping counts the device once and adds what it did; nothing names it', async () => {
  const env = envOf();
  assert.equal((await ping(env, fromApp('android/26.12.08+223'), { chapters: 12, reading: ['tedim1977'], downloads: ['tedim1977', 'kjv1611'], lang: 'ctd' })).status, 200);
  assert.equal((await ping(env, fromApp('ios/26.12.08+223'), { chapters: 5000, reading: ['tedim1977'], lang: 'en' })).status, 200);
  assert.equal((await ping(env, fromSite, { lang: 'my' })).status, 200);
  const rows = Object.fromEntries(env.APP.raw.prepare('SELECT metric, key, n FROM daily_counts').all().map((r) => [`${r.metric}:${r.key}`, r.n]));
  assert.deepEqual(rows, {
    'devices:android': 1, 'devices:ios': 1, 'devices:web': 1,
    'version:26.12.08.223': 2, [`version:${(await import('../app/version.js')).VERSION}`]: rows[`version:${(await import('../app/version.js')).VERSION}`],
    'lang:ctd': 1, 'lang:en': 1, 'lang:my': 1,
    'chapters:': 2012, 'reading:tedim1977': 2, 'download:tedim1977': 1, 'download:kjv1611': 1,
  });
  assert.equal(env.APP.raw.prepare('SELECT DISTINCT day FROM daily_counts').get().day, dayOf());
  assert.equal(Object.keys(env.APP.raw.prepare('SELECT * FROM daily_counts').get()).join(','), 'day,metric,key,n', 'no column for who');
});

test('a ping is checked, limited, and comes only from the site or the app', async () => {
  const env = envOf();
  assert.equal((await call(env, '/api/ping', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"lang":"en"}' })).status, 403);
  assert.equal((await ping(env, fromSite, { lang: 'en', chapters: -1 })).status, 400);
  assert.equal((await ping(env, fromSite, { lang: 'en', reading: ['../x'] })).status, 400);
  assert.equal((await ping(env, fromSite, { lang: 'en', reading: ['1', 'tedim1932'], downloads: ['gb-kjv'] })).status, 200, 'a one-letter name, as the King James Version\'s "1", is a name');
  const opened = await call(env, '/api/ping');
  assert.equal(opened.status, 405, 'opened in a browser: told it is sent, not that it is missing');
  assert.equal((await ping(env, fromSite, { lang: 'english' })).status, 400);
  const limited = envOf({ RATE_PING: limiter(1) });
  assert.equal((await ping(limited, fromSite, { lang: 'en' })).status, 200);
  assert.equal((await ping(limited, fromSite, { lang: 'en' })).status, 429, 'the rate limit');
  assert.equal((await ping(envOf({ RATE_PING: undefined }), fromSite, { lang: 'en' })).status, 500, 'a missing binding is said');
});

test('the statistics: for admins, by day and in all, with the period before', async () => {
  const env = envOf();
  const admin = await memberFor(env, 'google', { id: 'g1', name: 'A', email: 'a@example.com', avatar: null }, null);
  const member = await memberFor(env, 'google', { id: 'g2', name: 'M', email: 'm@example.com', avatar: null }, null);
  env.APP.raw.exec(`UPDATE users SET role = 'admin' WHERE id = ${admin}`);
  const day = (n) => dayOf(new Date(Date.now() - n * 86400000));
  env.APP.raw.exec(`INSERT INTO daily_counts VALUES
    ('${day(0)}', 'devices', 'android', 40), ('${day(0)}', 'devices', 'ios', 10), ('${day(0)}', 'chapters', '', 300),
    ('${day(3)}', 'devices', 'web', 5), ('${day(3)}', 'reading', 'kjv1611', 2), ('${day(0)}', 'reading', 'tedim1977', 30),
    ('${day(9)}', 'devices', 'android', 20), ('${day(0)}', 'download', 'tedim1977', 4)`);
  const as = async (id) => (await startSession(env, id)).split(';')[0];
  assert.equal((await call(env, '/api/stats', { headers: { cookie: await as(member) } })).status, 403);
  assert.equal((await call(env, '/api/stats?days=5', { headers: { cookie: await as(admin) } })).status, 400);
  const s = await (await call(env, '/api/stats?days=7', { headers: { cookie: await as(admin) } })).json();
  assert.deepEqual(s.totals, { devices: 55, chapters: 300, downloads: 4, translations: 1 });
  assert.deepEqual(s.previous, { devices: 20, chapters: 0, downloads: 0 });
  assert.equal(s.daily.length, 7);
  assert.deepEqual(s.daily.at(-1), { day: day(0), devices: { android: 40, ios: 10, web: 0, desktop: 0 }, chapters: 300 });
  assert.deepEqual(s.reading.map((r) => r.key), ['tedim1977', 'kjv1611']);
  assert.equal(s.members.all, 2);
});

test('the site says whether a reader is asked before analytics, by the country of the request', async () => {
  const env = envOf();
  const site = (country) => call(env, '/api/site', { headers: country ? { 'cf-ipcountry': country } : {} }).then((r) => r.json());
  assert.equal((await site('NO')).consent, true, 'Norway');
  assert.equal((await site('DE')).consent, true, 'the EU');
  assert.equal((await site('GB')).consent, true);
  assert.equal((await site('MM')).consent, false, 'Myanmar');
  assert.equal((await site('IN')).consent, false);
  assert.equal((await site('US')).consent, false);
  assert.equal((await site(null)).consent, true, 'not known: asked');
  assert.equal((await site('XX')).consent, true);
});
