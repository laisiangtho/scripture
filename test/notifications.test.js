/**
 * Reading groups on the Worker, against the real schema: who may start and
 * join, what a group's people see, the leader's and helpers' part, reports,
 * hiding someone, and what deleting an account leaves.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import worker from '../worker/index.js';
import { memberFor } from '../worker/routes/auth.js';
import { startSession } from '../worker/lib/session.js';
import { d1 } from './d1.js';
import { remind } from '../worker/routes/notifications.js';
import { toB64url } from '../worker/lib/webpush.js';

const SITE = 'https://beta.laisiangtho.com';
const files = { fetch: async () => new Response('page') };
const call = (env, path, init = {}) => worker.fetch(new Request(`${SITE}${path}`, init), env);
const cookieOf = (set) => set.split(';')[0];
const profile = (id, email, name) => ({ id, name, email, avatar: null });

async function keys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { VAPID_PUBLIC_KEY: toB64url(pub), VAPID_PRIVATE_KEY: jwk.d, VAPID_SUBJECT: 'mailto:owner@example.com' };
}

async function browserKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  return { p256dh: toB64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), auth: toB64url(crypto.getRandomValues(new Uint8Array(16))) };
}

async function site({ push = false } = {}) {
  const env = { APP: d1(), ASSETS: files, ENV_NAME: 'beta', ...(push ? await keys() : {}) };
  const ids = {};
  for (const [key, name] of [['owner', 'Owner'], ['ana', 'Ana'], ['ben', 'Ben'], ['out', 'Outsider']]) {
    ids[key] = await memberFor(env, 'google', profile(`g-${key}`, `${key}@example.com`, name), null);
  }
  env.APP.raw.exec(`UPDATE users SET role = 'owner' WHERE id = ${ids.owner}`);
  env.APP.raw.exec(`INSERT INTO settings (key, value) VALUES ('groups.enabled', '"everyone"'), ('corrections.open', '"on"')`);
  const cookies = {};
  for (const [key, id] of Object.entries(ids)) cookies[key] = cookieOf(await startSession(env, id));
  const as = (who) => ({
    get: async (path) => { const r = await call(env, path, { headers: { cookie: cookies[who] } }); return { status: r.status, body: await r.json() }; },
    post: async (path, data = {}) => {
      const r = await call(env, path, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', cookie: cookies[who] }, body: JSON.stringify(data) });
      return { status: r.status, body: await r.json() };
    },
  });
  const gid = (await as('owner').post('/api/groups', { name: 'Family' })).body.id;
  const { code } = (await as('owner').post(`/api/groups/${gid}/invite`, { days: 3 })).body.invite;
  for (const who of ['ana', 'ben']) await as(who).post(`/api/groups/join/${code}`);
  return { env, ids, as, gid };
}

/** The pushes sent while `fn` runs: their addresses, statuses answered as `answer` says. */
async function pushes(fn, answer = () => 201) {
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push({ url: String(url), init }); return new Response(null, { status: answer(String(url)) }); };
  try { await fn(); } finally { globalThis.fetch = real; }
  return sent;
}

test('told of answers, prayers and joining; not of their own doings, nor by someone they hid', async () => {
  const { as, ids, gid } = await site();
  const mine = (await as('ana').post(`/api/groups/${gid}/posts`, { body: 'Psalm 1 spoke to me.' })).body.id;
  await as('ben').post(`/api/groups/${gid}/posts`, { body: 'Me too.', parent: mine });
  await as('ana').post(`/api/groups/${gid}/posts`, { body: 'And more.', parent: mine });
  let list = (await as('ana').get('/api/notifications')).body;
  assert.equal(list.unread, 1);
  assert.deepEqual(list.notifications.map((n) => [n.kind, n.by.name, n.group.name, n.data.body]), [['reply', 'Ben', 'Family', 'Me too.']]);
  assert.equal((await as('ana').get('/api/me')).body.member.notifications, 1);

  // Prayers: one notification a request while unread, its count growing.
  const request = (await as('ana').post(`/api/groups/${gid}/posts`, { body: 'Pray for my mother.', prayer: true })).body.id;
  await as('ben').post(`/api/groups/${gid}/posts/${request}/react`, { kind: 'prayed', on: true });
  await as('owner').post(`/api/groups/${gid}/posts/${request}/react`, { kind: 'prayed', on: true });
  await as('ana').post(`/api/groups/${gid}/posts/${mine}/react`, { kind: 'prayed', on: true });
  list = (await as('ana').get('/api/notifications')).body;
  assert.deepEqual(list.notifications.map((n) => [n.kind, n.count, n.by.name]), [['prayed', 2, 'Owner'], ['reply', 1, 'Ben']]);

  // Hidden: Ben's answers no longer told.
  await as('ana').post(`/api/hidden/${ids.ben}`, { hide: true });
  await as('ben').post(`/api/groups/${gid}/posts`, { body: 'Again.', parent: mine });
  assert.equal((await as('ana').get('/api/notifications')).body.notifications.length, 2);

  // Read: up to one, then all.
  const top = list.notifications[0].id;
  assert.equal((await as('ana').post('/api/notifications/read', { upto: list.notifications[1].id })).body.unread, 1);
  assert.equal((await as('ana').post('/api/notifications/read')).body.unread, 0);
  assert.equal((await as('ana').get('/api/notifications')).body.notifications.find((n) => n.id === top).read, true);

  // Asking to join and being let in.
  await as('owner').post(`/api/groups/${gid}`, { visibility: 'ask' });
  await as('owner').post(`/api/groups/review/${gid}`, { listed: true });
  await as('out').post(`/api/groups/open/${gid}`);
  const first = (await as('owner').get('/api/notifications')).body.notifications[0];
  assert.deepEqual([first.kind, first.by.name, first.group.name], ['asked', 'Outsider', 'Family'], 'the leader is told who asks');
  await as('owner').post(`/api/groups/${gid}/asking/${ids.out}`, { let: true });
  assert.deepEqual((await as('out').get('/api/notifications')).body.notifications.map((n) => [n.kind, n.group.name]), [['let_in', 'Family']]);
});

test('settings: kinds turned off are not kept; a correction answered is told', async () => {
  const { as, gid } = await site();
  assert.deepEqual((await as('ana').get('/api/notifications/settings')).body.settings.kinds.reply, true);
  assert.equal((await as('ana').post('/api/notifications/settings', { kinds: { reply: false } })).status, 200);
  assert.equal((await as('ana').post('/api/notifications/settings', { kinds: { gossip: true } })).status, 400);
  assert.equal((await as('ana').post('/api/notifications/settings', { reminder: { on: true, hour: 25 } })).status, 400);
  assert.equal((await as('ana').post('/api/notifications/settings', { reminder: { zone: 'Mars/Olympus' } })).status, 400);
  const saved = await as('ana').post('/api/notifications/settings', { reminder: { on: true, hour: 6, zone: 'Europe/Oslo' } });
  assert.deepEqual(saved.body.settings.reminder, { on: true, hour: 6, zone: 'Europe/Oslo' });
  const mine = (await as('ana').post(`/api/groups/${gid}/posts`, { body: 'Hello.' })).body.id;
  await as('ben').post(`/api/groups/${gid}/posts`, { body: 'Hi.', parent: mine });
  assert.equal((await as('ana').get('/api/notifications')).body.notifications.length, 0, 'answers not wanted');

  const c = (await as('ana').post('/api/corrections', { translation: 'kjv1611', book: 1, chapter: 1, verse: 1, original: 'In the beginning', suggested: 'In the beginning,', kind: 'punctuation' })).body.id;
  await as('owner').post(`/api/corrections/${c}`, { status: 'accepted', note: 'Thank you.' });
  const told = (await as('ana').get('/api/notifications')).body.notifications[0];
  assert.deepEqual([told.kind, told.data.status, told.data.note, told.data.verse], ['correction', 'accepted', 'Thank you.', 1]);
});

test('pushed to the devices allowed; a device gone is forgotten', async () => {
  const { as, env, gid } = await site({ push: true });
  assert.equal((await as('ana').get('/api/push')).body.push, true);
  assert.equal((await as('ana').post('/api/push/subscribe', { endpoint: 'http://push.example.net/a', keys: await browserKeys() })).status, 400, 'https only');
  assert.equal((await as('ana').post('/api/push/subscribe', { endpoint: 'https://push.example.net/a', keys: { p256dh: 'x', auth: 'y' } })).status, 400);
  await as('ana').post('/api/push/subscribe', { endpoint: 'https://push.example.net/a', keys: await browserKeys(), lang: 'nb' });
  await as('ana').post('/api/push/subscribe', { endpoint: 'https://push.example.net/gone', keys: await browserKeys() });
  const mine = (await as('ana').post(`/api/groups/${gid}/posts`, { body: 'Hello.' })).body.id;
  const sent = await pushes(() => as('ben').post(`/api/groups/${gid}/posts`, { body: 'Hi Ana.', parent: mine }), (url) => (url.endsWith('/gone') ? 410 : 201));
  assert.deepEqual(sent.map((s) => s.url).sort(), ['https://push.example.net/a', 'https://push.example.net/gone']);
  assert.match(sent[0].init.headers.authorization, /^vapid t=/);
  assert.deepEqual(env.APP.raw.prepare('SELECT endpoint FROM push_subscriptions').all().map((r) => r.endpoint), ['https://push.example.net/a'], 'the one gone is forgotten');

  // Push off: kept in the list, not sent.
  await as('ana').post('/api/notifications/settings', { push: false });
  const quiet = await pushes(() => as('ben').post(`/api/groups/${gid}/posts`, { body: 'Again.', parent: mine }));
  assert.equal(quiet.length, 0);
  assert.equal((await as('ana').get('/api/notifications')).body.notifications.length, 2);

  // Without the site's keys, nothing is offered.
  const bare = await site();
  assert.equal((await bare.as('ana').get('/api/push')).body.push, false);
  assert.equal((await bare.as('ana').post('/api/push/subscribe', { endpoint: 'https://push.example.net/a', keys: await browserKeys() })).status, 503);
});

test('the reading reminder: at the member\'s hour, once a day, only for readings not yet read', async () => {
  const { as, env, gid } = await site({ push: true });
  await as('owner').post(`/api/groups/${gid}`, { plan: { kind: 'list', readings: [{ book: 19, chapter: 1 }, { book: 19, chapter: 2 }], start: '2026-12-16' } });
  await as('ana').post('/api/push/subscribe', { endpoint: 'https://push.example.net/a', keys: await browserKeys() });
  await as('ana').post('/api/notifications/settings', { reminder: { on: true, hour: 7, zone: 'Europe/Oslo' } });
  // 06:37 UTC is 07:37 in Oslo in December.
  const at = new Date('2026-12-16T06:37:00Z');
  assert.equal((await pushes(async () => assert.equal(await remind(env, new Date('2026-12-16T05:37:00Z')), 0))).length, 0, 'not their hour');
  const sent = await pushes(async () => assert.equal(await remind(env, at), 1));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].init.headers.topic, 'reading');
  assert.equal((await pushes(async () => assert.equal(await remind(env, at), 0))).length, 0, 'once a day');
  // The next day, read already: nothing to remind of.
  await as('ana').post(`/api/groups/${gid}/read`, { day: '2026-12-17', read: true });
  assert.equal((await pushes(async () => assert.equal(await remind(env, new Date('2026-12-17T06:37:00Z')), 0))).length, 0);
  // After the last reading: nothing either.
  assert.equal((await pushes(async () => assert.equal(await remind(env, new Date('2026-12-19T06:37:00Z')), 0))).length, 0);
});
