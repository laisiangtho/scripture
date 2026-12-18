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

const SITE = 'https://beta.laisiangtho.com';
const files = { fetch: async () => new Response('page') };
const call = (env, path, init = {}) => worker.fetch(new Request(`${SITE}${path}`, init), env);
const cookieOf = (set) => set.split(';')[0];
const profile = (id, email, name) => ({ id, name, email, avatar: null });

async function site(open = 'on') {
  const env = { APP: d1(), ASSETS: files, ENV_NAME: 'beta' };
  const ids = {};
  for (const [key, name] of [['owner', 'Owner'], ['admin', 'Admin'], ['ana', 'Ana'], ['ben', 'Ben']]) {
    ids[key] = await memberFor(env, 'google', profile(`g-${key}`, `${key}@example.com`, name), null);
  }
  env.APP.raw.exec(`UPDATE users SET role = 'owner' WHERE id = ${ids.owner}`);
  env.APP.raw.exec(`UPDATE users SET role = 'admin' WHERE id = ${ids.admin}`);
  if (open) env.APP.raw.exec(`INSERT INTO settings (key, value) VALUES ('corrections.open', '"${open}"')`);
  const cookies = {};
  for (const [key, id] of Object.entries(ids)) cookies[key] = cookieOf(await startSession(env, id));
  const as = (who) => ({
    get: async (path) => { const r = await call(env, path, { headers: { cookie: cookies[who] } }); return { status: r.status, body: await r.json() }; },
    post: async (path, data = {}) => {
      const r = await call(env, path, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', cookie: cookies[who] }, body: JSON.stringify(data) });
      return { status: r.status, body: await r.json() };
    },
  });
  return { env, ids, as };
}

const verse = { translation: '3561', book: 43, chapter: 3, verse: 16, original: 'Pasian in leitung a it mahmah ahih manin', suggested: 'Pasian in leitung a it mahmah ahih manin,', kind: 'punctuation', note: 'As the 1977 print.' };

test('off by default: nothing is taken', async () => {
  const { as } = await site(null);
  assert.equal((await as('ana').post('/api/corrections', verse)).status, 503);
  assert.equal((await as('ana').get('/api/site')).body.corrections, false);
});

test('a member suggests, sees their own, and takes one back while it is new', async () => {
  const { as } = await site();
  assert.equal((await as('ana').get('/api/site')).body.corrections, true);
  const made = await as('ana').post('/api/corrections', verse);
  assert.equal(made.status, 200);
  for (const [change, why] of [
    [{ suggested: verse.original }, 'the same as now'],
    [{ suggested: '  ' }, 'empty'],
    [{ kind: 'style' }, 'a kind it does not know'],
    [{ book: 67 }, 'no 67th book'],
    [{ translation: '../x' }, 'a translation name'],
  ]) assert.equal((await as('ana').post('/api/corrections', { ...verse, ...change })).status, 400, why);
  const second = (await as('ana').post('/api/corrections', { ...verse, verse: 17, kind: 'spelling', suggested: 'Ziahah' })).body.id;
  const own = await as('ana').get('/api/corrections/mine');
  assert.deepEqual(own.body.corrections.map((c) => [c.verse, c.status]), [[17, 'new'], [16, 'new']]);
  assert.deepEqual((await as('ben').get('/api/corrections/mine')).body.corrections, []);
  assert.equal((await as('ben').post(`/api/corrections/${second}/withdraw`)).status, 404, 'not theirs');
  assert.equal((await as('ana').post(`/api/corrections/${second}/withdraw`)).status, 200);
  assert.equal((await as('ana').get('/api/corrections/mine')).body.corrections.length, 1);
  assert.equal((await as('ana').get('/api/corrections')).status, 403, 'the list is for owners and admins');
});

test('owners and admins look: accept or decline with a note; those accepted go out for the source', async () => {
  const { as } = await site();
  const one = (await as('ana').post('/api/corrections', verse)).body.id;
  const two = (await as('ben').post('/api/corrections', { ...verse, verse: 17, suggested: 'Something else', kind: 'word' })).body.id;
  await as('ben').post('/api/corrections', { ...verse, translation: 'kjv1611', suggested: 'For God so loved the world,', original: 'For God so loved the world' });
  assert.equal((await as('admin').get('/api/me')).body.member.corrections, 3);
  assert.equal((await as('ana').get('/api/me')).body.member.corrections, undefined);

  const listed = await as('admin').get('/api/corrections?translation=3561');
  assert.deepEqual(listed.body.corrections.map((c) => [c.id, c.by.name]), [[two, 'Ben'], [one, 'Ana']]);
  assert.deepEqual(listed.body.counts, { new: 2, accepted: 0, declined: 0 });
  assert.deepEqual(listed.body.translations, [{ id: '3561', n: 2 }, { id: 'kjv1611', n: 1 }]);
  assert.equal((await as('admin').post(`/api/corrections/${one}`, { status: 'done' })).status, 400);
  assert.equal((await as('admin').post(`/api/corrections/${one}`, { status: 'accepted', note: 'Thank you: the print has the comma.' })).status, 200);
  await as('owner').post(`/api/corrections/${two}`, { status: 'declined', note: 'The print reads as the app does.' });
  const theirs = (await as('ana').get('/api/corrections/mine')).body.corrections[0];
  assert.deepEqual([theirs.status, theirs.review_note], ['accepted', 'Thank you: the print has the comma.'], 'the member reads the answer');
  assert.equal((await as('ana').post(`/api/corrections/${one}/withdraw`)).status, 409, 'looked at: not taken back');
  assert.deepEqual((await as('admin').get('/api/corrections?status=new')).body.corrections.map((c) => c.translation), ['kjv1611']);

  const out = await as('owner').get('/api/corrections/export?translation=3561');
  assert.deepEqual(out.body.corrections.map((c) => [c.chapter, c.verse, c.suggested, c.before]), [[3, 16, verse.suggested, null]]);
  const again = await as('owner').get('/api/corrections/export?translation=3561');
  assert.ok(again.body.corrections[0].before > 0, 'says when it went out before');
  assert.equal((await as('owner').get('/api/corrections/export')).status, 400);
});
