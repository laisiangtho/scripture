/**
 * A member's notes and bookmarks on the Worker, against the real schema:
 * what one device sends another gets, the later change of two is kept, a
 * deletion travels, nobody reads another's, and deleting the account takes
 * them all.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import worker from '../worker/index.js';
import { memberFor } from '../worker/routes/auth.js';
import { eraseMember } from '../worker/routes/account.js';
import { BODY_MAX, PAGE, POST_MAX, PUSH_MAX } from '../worker/routes/sync.js';
import { startSession } from '../worker/lib/session.js';
import { d1 } from './d1.js';

const SITE = 'https://beta.laisiangtho.com';
const files = { fetch: async () => new Response('page') };
const call = (env, path, init = {}) => worker.fetch(new Request(`${SITE}${path}`, init), env);
const cookieOf = (set) => set.split(';')[0];

async function site() {
  const env = { APP: d1(), ASSETS: files, ENV_NAME: 'beta' };
  const ids = {};
  const cookies = {};
  for (const key of ['ana', 'ben']) {
    ids[key] = await memberFor(env, 'google', { id: `g-${key}`, name: key, email: `${key}@example.com`, avatar: null }, null);
    cookies[key] = cookieOf(await startSession(env, ids[key]));
  }
  const as = (who) => ({
    get: async (path) => { const r = await call(env, path, { headers: who ? { cookie: cookies[who] } : {} }); return { status: r.status, body: await r.json() }; },
    post: async (path, data = {}) => {
      const r = await call(env, path, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', ...(who ? { cookie: cookies[who] } : {}) }, body: JSON.stringify(data) });
      return { status: r.status, body: await r.json() };
    },
  });
  return { env, ids, as };
}

const T = Date.now() - 60_000;
const note = (id, text, changed = T) => ({ kind: 'notes', id, changed, body: { id, book: 43, chapter: 3, verse: 16, to: null, text, created: '2026-12-01T00:00:00.000Z', updated: new Date(changed).toISOString() } });
const mark = (id, colour, changed = T) => ({ kind: 'marks', id, changed, body: { id, book: 43, chapter: 3, verse: 16, to: null, colour, created: '2026-12-01T00:00:00.000Z' } });
const gone = (kind, id, changed) => ({ kind, id, changed, deleted: true });

test('sync: what one device sends, another gets, in the order it was written', async () => {
  const { as } = await site();
  const ana = as('ana');
  assert.deepEqual((await ana.get('/api/sync?since=0')).body, { items: [], rev: 0, more: false });
  const sent = await ana.post('/api/sync', { items: [note('n1', 'first'), mark('43.3.16', 'yellow')] });
  assert.deepEqual(sent, { status: 200, body: { rev: 2, kept: 2 } });
  const got = (await ana.get('/api/sync?since=0')).body;
  assert.deepEqual(got.items.map((i) => [i.kind, i.id, i.rev, i.deleted]), [['notes', 'n1', 1, false], ['marks', '43.3.16', 2, false]]);
  assert.equal(got.items[0].body.text, 'first');
  assert.equal(got.items[0].changed, T);
  assert.equal(got.rev, 2);
  // Only what is new since.
  await ana.post('/api/sync', { items: [note('n2', 'second')] });
  const next = (await ana.get('/api/sync?since=2')).body;
  assert.deepEqual(next.items.map((i) => i.id), ['n2']);
  assert.equal(next.rev, 3);
  assert.deepEqual((await ana.get('/api/sync?since=3')).body, { items: [], rev: 3, more: false });
});

test('sync: of two changes to one item the later is kept, whichever arrives first', async () => {
  const { as } = await site();
  const ana = as('ana');
  await ana.post('/api/sync', { items: [note('n1', 'on the phone', T + 2000)] });
  // The tablet's older edit arrives after: it loses, and nothing is written.
  assert.deepEqual((await ana.post('/api/sync', { items: [note('n1', 'on the tablet', T + 1000)] })).body, { rev: 1, kept: 0 });
  assert.equal((await ana.get('/api/sync')).body.items[0].body.text, 'on the phone');
  // A newer one wins and takes a new rev, so every device hears of it.
  assert.deepEqual((await ana.post('/api/sync', { items: [note('n1', 'again', T + 3000)] })).body, { rev: 2, kept: 1 });
  const all = (await ana.get('/api/sync')).body.items;
  assert.deepEqual(all.map((i) => [i.body.text, i.rev]), [['again', 2]]);
  // The same change sent twice (a reply that was lost) changes nothing.
  assert.equal((await ana.post('/api/sync', { items: [note('n1', 'again', T + 3000)] })).body.kept, 0);
});

test('sync: a deletion travels, and an older edit does not bring the item back', async () => {
  const { as } = await site();
  const ana = as('ana');
  await ana.post('/api/sync', { items: [mark('43.3.16', 'yellow', T)] });
  await ana.post('/api/sync', { items: [gone('marks', '43.3.16', T + 1000)] });
  const after = (await ana.get('/api/sync')).body.items;
  assert.deepEqual(after.map((i) => [i.id, i.deleted, i.body, i.rev]), [['43.3.16', true, null, 2]]);
  assert.equal((await ana.post('/api/sync', { items: [mark('43.3.16', 'green', T + 500)] })).body.kept, 0, 'changed before it was deleted');
  assert.equal((await ana.post('/api/sync', { items: [mark('43.3.16', 'green', T + 2000)] })).body.kept, 1, 'made again after');
  assert.equal((await ana.get('/api/sync?since=2')).body.items[0].body.colour, 'green');
});

test('sync: a clock ahead of the server’s is given the server’s time', async () => {
  const { as } = await site();
  const ana = as('ana');
  const ahead = Date.now() + 86_400_000 * 365;
  await ana.post('/api/sync', { items: [note('n1', 'from a clock a year ahead', ahead)] });
  const kept = (await ana.get('/api/sync')).body.items[0].changed;
  assert.ok(kept <= Date.now() && kept > Date.now() - 10_000, 'not the year ahead');
});

test('sync: each member’s own; signed out, nothing', async () => {
  const { as } = await site();
  await as('ana').post('/api/sync', { items: [note('n1', 'Ana’s')] });
  assert.deepEqual((await as('ben').get('/api/sync')).body.items, []);
  await as('ben').post('/api/sync', { items: [note('n1', 'Ben’s, the same id')] });
  assert.equal((await as('ana').get('/api/sync')).body.items[0].body.text, 'Ana’s');
  assert.equal((await as(null).get('/api/sync')).status, 401);
  assert.equal((await as(null).post('/api/sync', { items: [] })).status, 401);
});

test('sync: what is not an item is refused, with where it is, and nothing of the list is kept', async () => {
  const { as } = await site();
  const ana = as('ana');
  const bad = async (items, re) => {
    const r = await ana.post('/api/sync', { items });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.match(r.body.error.message, re);
  };
  await bad([note('n1', 'fine'), { ...note('n2', 'x'), kind: 'translations' }], /items\[1\]\.kind/);
  await bad([{ ...note('n1', 'x'), id: 'has spaces' }], /items\[0\]\.id/);
  await bad([{ ...note('n1', 'x'), changed: 'yesterday' }], /changed/);
  await bad([{ kind: 'notes', id: 'n1', changed: T, body: { id: 'other' } }], /body\.id/);
  await bad([{ kind: 'notes', id: 'n1', changed: T, deleted: true, body: { id: 'n1' } }], /deleted item has no body/);
  await bad([note('n1', 'a'), note('n1', 'b')], /twice/);
  await bad([note('n1', 'x'.repeat(BODY_MAX.notes))], /at most 64000/);
  await bad(Array.from({ length: PUSH_MAX + 1 }, (_, i) => note(`n${i}`, 'x')), /at most 100/);
  assert.equal((await ana.post('/api/sync', {})).status, 400);
  assert.equal((await ana.get('/api/sync?since=abc')).status, 400);
  assert.deepEqual((await ana.get('/api/sync')).body.items, [], 'nothing of a refused list was kept');
});

test('sync: a record whole and the reader’s settings, as large as a board; too much at once is refused', async () => {
  const { as } = await site();
  const ana = as('ana');
  const record = (id, value, changed = T) => ({ kind: 'records', id, changed, body: { id, value } });
  const big = 'x'.repeat(900_000);
  const sent = await ana.post('/api/sync', { items: [
    record('plan', { id: 'year', start: '2026-12-01', read: { 1: true } }),
    record('ink', { '43.3': big }),
    { kind: 'settings', id: 'reader', changed: T, body: { id: 'reader', values: { theme: 'dark', markNames: { yellow: 'Promises' } } } },
  ] });
  assert.deepEqual(sent.body, { rev: 3, kept: 3 });
  const got = (await ana.get('/api/sync')).body.items;
  assert.deepEqual(got.map((i) => `${i.kind}:${i.id}`), ['records:plan', 'records:ink', 'settings:reader']);
  assert.equal(got[1].body.value['43.3'].length, 900_000);
  assert.equal(got[2].body.values.markNames.yellow, 'Promises');
  // The newer whole record replaces the older.
  await ana.post('/api/sync', { items: [record('plan', { id: 'year', start: '2026-12-01', read: { 1: true, 2: true } }, T + 1000)] });
  assert.deepEqual((await ana.get('/api/sync?since=3')).body.items[0].body.value.read, { 1: true, 2: true });
  // One record over its size, and several that are too much together.
  const over = await ana.post('/api/sync', { items: [record('board', { cards: 'x'.repeat(BODY_MAX.records) })] });
  assert.equal(over.status, 400);
  const many = await ana.post('/api/sync', { items: ['a', 'b', 'c'].map((id) => record(id, big, T + 5000)) });
  assert.equal(many.status, 413);
  assert.match(many.body.error.message, new RegExp(`at most ${POST_MAX}`));
  assert.equal((await ana.get('/api/sync?since=4')).body.items.length, 0, 'nothing of it kept');
});

test('sync: more than a page comes a page at a time, none missed', async () => {
  const { env, ids, as } = await site();
  const insert = env.APP.raw.prepare('INSERT INTO sync_items (user_id, kind, id, body, changed_at, deleted, rev) VALUES (?, ?, ?, ?, ?, 0, ?)');
  for (let i = 1; i <= PAGE + 7; i += 1) insert.run(ids.ana, 'notes', `n${i}`, JSON.stringify({ id: `n${i}` }), T, i);
  const first = (await as('ana').get('/api/sync')).body;
  assert.equal(first.items.length, PAGE);
  assert.equal(first.more, true);
  const rest = (await as('ana').get(`/api/sync?since=${first.rev}`)).body;
  assert.equal(rest.items.length, 7);
  assert.equal(rest.more, false);
  assert.equal(rest.rev, PAGE + 7);
});

test('sync: gone with the account, and only that account’s', async () => {
  const { env, ids, as } = await site();
  await as('ana').post('/api/sync', { items: [note('n1', 'a'), note('n2', 'b'), mark('43.3.16', null), gone('marks', '1.1.1', T)] });
  assert.equal(env.APP.raw.prepare('SELECT COUNT(*) AS n FROM sync_items WHERE user_id = ?').get(ids.ana).n, 4);
  await as('ben').post('/api/sync', { items: [note('n1', 'Ben’s')] });
  await eraseMember(env.APP, ids.ana);
  assert.equal(env.APP.raw.prepare('SELECT COUNT(*) AS n FROM sync_items WHERE user_id = ?').get(ids.ana).n, 0);
  assert.equal(env.APP.raw.prepare('SELECT COUNT(*) AS n FROM sync_items WHERE user_id = ?').get(ids.ben).n, 1);
});
