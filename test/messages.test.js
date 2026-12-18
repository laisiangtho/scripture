/**
 * The contact form and the Inbox on the Worker, against the real schema:
 * who may send and read what, answers a member reads in the app, the trap
 * for scripts, the rate limit, and what deleting an account takes with it.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import worker from '../worker/index.js';
import { memberFor } from '../worker/routes/auth.js';
import { startDeviceSession, startSession } from '../worker/lib/session.js';
import { d1 } from './d1.js';

const SITE = 'https://beta.laisiangtho.com';
const files = { fetch: async () => new Response('file') };
/** A limiter that lets `allow` requests through, then refuses. */
const limiter = (allow = 100) => ({ async limit() { allow -= 1; return { success: allow >= 0 }; } });
const envOf = (extra = {}) => ({ APP: d1(), ASSETS: files, ENV_NAME: 'beta', RATE_MESSAGES: limiter(), ...extra });
const call = (env, path, init = {}) => worker.fetch(new Request(`${SITE}${path}`, init), env);
const own = (cookie) => ({ origin: SITE, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) });
const cookieOf = (set) => set.split(';')[0];
const profile = (id, email, name) => ({ id, name, email, avatar: null });
const send = (env, message, cookie) => call(env, '/api/messages', { method: 'POST', headers: own(cookie), body: JSON.stringify(message) });

async function people(env) {
  const admin = await memberFor(env, 'google', profile('g1', 'admin@example.com', 'Admin'), null);
  const member = await memberFor(env, 'google', profile('g2', 'member@example.com', 'Member'), null);
  env.APP.raw.exec(`UPDATE users SET role = 'owner' WHERE id = ${admin}`);
  return { admin, member, as: async (id) => cookieOf(await startSession(env, id)) };
}

test('anyone writes; admins read, answer and note; the member reads the answer', async () => {
  const env = envOf();
  const { admin, member, as } = await people(env);
  const adminCookie = await as(admin);
  const memberCookie = await as(member);

  assert.equal((await send(env, { kind: 'feedback', body: 'Thank you for the app.', reply_to: 'visitor@example.com', lang: 'ctd', page: '/contact' })).status, 200);
  assert.equal((await send(env, { kind: 'question', body: 'Will Mara come?', lang: 'en' }, memberCookie)).status, 200);
  assert.equal((await call(env, '/api/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"kind":"feedback","body":"x"}' })).status, 403, 'only from the site or the app');
  assert.equal((await send(env, { kind: 'spam', body: 'x' })).status, 400);
  assert.equal((await send(env, { kind: 'feedback', body: '   ' })).status, 400);
  assert.equal((await send(env, { kind: 'feedback', body: 'x', reply_to: 'not an address' })).status, 400);

  assert.equal((await call(env, '/api/inbox', { headers: { cookie: memberCookie } })).status, 403, 'members do not read the Inbox');
  const box = await (await call(env, '/api/inbox', { headers: { cookie: adminCookie } })).json();
  assert.deepEqual(box.messages.map((m) => [m.kind, m.member, m.lang]), [['question', 'Member', 'en'], ['feedback', null, 'ctd']]);
  assert.deepEqual(box.counts, { new: 2, read: 0, replied: 0, done: 0 });
  assert.equal((await (await call(env, '/api/me', { headers: { cookie: adminCookie } })).json()).member.unread, 2, 'the badge');

  const [question, visitor] = box.messages;
  const mark = (id, data) => call(env, `/api/inbox/${id}`, { method: 'POST', headers: own(adminCookie), body: JSON.stringify(data) });
  assert.equal((await mark(visitor.id, { answer: 'Thanks!' })).status, 400, 'a visitor has nowhere to read an answer');
  const answered = await (await mark(question.id, { answer: 'Next year.', note: 'asked twice' })).json();
  assert.equal(answered.status, 'replied');

  const me = await (await call(env, '/api/me', { headers: { cookie: memberCookie } })).json();
  assert.equal(me.member.answers, 1);
  assert.equal(me.member.unread, undefined, 'a member has no Inbox count');
  const mine = await (await call(env, '/api/messages', { headers: { cookie: memberCookie } })).json();
  assert.deepEqual(mine.messages.map((m) => [m.answer, m.unseen, m.note]), [['Next year.', true, undefined]], 'the note stays the admins\'');
  assert.equal((await call(env, '/api/messages/seen', { method: 'POST', headers: own(memberCookie) })).status, 200);
  assert.equal((await (await call(env, '/api/me', { headers: { cookie: memberCookie } })).json()).member.answers, 0);

  const found = await (await call(env, '/api/inbox?status=all&q=Mara', { headers: { cookie: adminCookie } })).json();
  assert.deepEqual(found.messages.map((m) => m.id), [question.id]);
  assert.equal((await call(env, `/api/inbox/${visitor.id}/delete`, { method: 'POST', headers: own(adminCookie) })).status, 200);
  assert.equal((await call(env, `/api/inbox/${visitor.id}/delete`, { method: 'POST', headers: own(adminCookie) })).status, 404);
});

test('a script that fills the hidden field is answered as sent, and nothing is kept', async () => {
  const env = envOf();
  assert.equal((await send(env, { kind: 'feedback', body: 'Buy now', website: 'https://spam.example' })).status, 200);
  assert.equal(env.APP.raw.prepare('SELECT count(*) AS n FROM messages').get().n, 0);
});

test('a few messages a minute from one address, and none when the form is closed', async () => {
  const env = envOf({ RATE_MESSAGES: limiter(2) });
  for (let i = 0; i < 2; i++) assert.equal((await send(env, { kind: 'feedback', body: `m${i}` })).status, 200);
  assert.equal((await send(env, { kind: 'feedback', body: 'one too many' })).status, 429);

  const closed = envOf();
  closed.APP.raw.exec(`INSERT INTO settings (key, value) VALUES ('contact.open', '"off"')`);
  assert.equal((await send(closed, { kind: 'feedback', body: 'x' })).status, 503);
  assert.equal((await (await call(closed, '/api/site')).json()).contact, false);

  const unbound = envOf({ RATE_MESSAGES: undefined });
  const res = await send(unbound, { kind: 'feedback', body: 'x' });
  assert.equal(res.status, 500, 'a missing binding is said, not skipped');
});

test('a deleted account takes its messages; answers it gave stay, unsigned', async () => {
  const env = envOf();
  env.APP.raw.exec('PRAGMA foreign_keys = ON');
  const { admin, member, as } = await people(env);
  const second = await memberFor(env, 'github', profile('h3', 'second@example.com', 'Second'), null);
  env.APP.raw.exec(`UPDATE users SET role = 'owner' WHERE id = ${second}`);
  const memberCookie = await as(member);
  await send(env, { kind: 'question', body: 'mine' }, memberCookie);
  await send(env, { kind: 'question', body: 'theirs' }, await as(second));
  const adminCookie = await as(admin);
  const { messages } = await (await call(env, '/api/inbox', { headers: { cookie: adminCookie } })).json();
  for (const m of messages) await call(env, `/api/inbox/${m.id}`, { method: 'POST', headers: own(adminCookie), body: '{"answer":"ok"}' });

  const del = (cookie, confirm) => call(env, '/api/account/delete', { method: 'POST', headers: own(cookie), body: JSON.stringify({ confirm }) });
  assert.equal((await del(memberCookie, 'member@example.com')).status, 200);
  assert.deepEqual(env.APP.raw.prepare('SELECT body FROM messages').all().map((r) => r.body), ['theirs']);
  assert.equal((await del(adminCookie, 'admin@example.com')).status, 200);
  assert.deepEqual({ ...env.APP.raw.prepare('SELECT answer, answered_by, handled_by FROM messages').get() }, { answer: 'ok', answered_by: null, handled_by: null });
});

test('every new message marked read at once, by an admin only; the others left as they are', async () => {
  const env = envOf();
  const { admin, member, as } = await people(env);
  const adminCookie = await as(admin);
  for (const body of ['one', 'two', 'three']) assert.equal((await send(env, { kind: 'feedback', body, lang: 'en' })).status, 200);
  const box = await (await call(env, '/api/inbox', { headers: { cookie: adminCookie } })).json();
  await call(env, `/api/inbox/${box.messages[0].id}`, { method: 'POST', headers: own(adminCookie), body: JSON.stringify({ status: 'done' }) });
  assert.equal((await call(env, '/api/inbox/read', { method: 'POST', headers: own(await as(member)) })).status, 403);
  const done = await (await call(env, '/api/inbox/read', { method: 'POST', headers: own(adminCookie) })).json();
  assert.equal(done.marked, 2);
  const after = await (await call(env, '/api/inbox?status=all', { headers: { cookie: adminCookie } })).json();
  assert.deepEqual(after.counts, { new: 0, read: 2, replied: 0, done: 1 });
  const members = await (await call(env, '/api/members', { headers: { cookie: adminCookie } })).json();
  assert.deepEqual(members.counts, { all: 2, owner: 1, admin: 0, member: 1, suspended: 0, test: 0 }, 'the members list counts everyone by level');
});

test('the lists come a page at a time: as many as asked, the next below the last shown, none twice', async () => {
  const env = envOf();
  const { admin, as } = await people(env);
  const cookie = await as(admin);
  for (let i = 0; i < 23; i += 1) await memberFor(env, 'google', profile(`p${i}`, `p${i}@example.com`, `Person ${i}`), null);
  const get = async (path) => (await call(env, path, { headers: { cookie } })).json();
  const seen = [];
  let page = await get('/api/members?limit=10');
  seen.push(...page.members.map((m) => m.id));
  while (page.next != null) {
    page = await get(`/api/members?limit=10&before=${page.next}`);
    seen.push(...page.members.map((m) => m.id));
  }
  assert.equal(seen.length, 25, 'everyone, the owner and the first member too');
  assert.equal(new Set(seen).size, 25, 'none twice');
  assert.deepEqual(seen, [...seen].sort((a, b) => b - a), 'newest first');
  assert.equal((await get('/api/members')).members.length, 25, 'fifty a page when none is asked for');
  const found = await get('/api/members?q=person%201');
  assert.equal(found.counts.all, 11, 'counts follow the search: Person 1 and 10–19');
  for (const bad of ['5', '101', 'x']) assert.equal((await call(env, `/api/members?limit=${bad}`, { headers: { cookie } })).status, 400, `limit ${bad}`);
  assert.equal((await call(env, '/api/members?before=-3', { headers: { cookie } })).status, 400);

  // Sorted by a column: a page at a time by offset, everyone once, in that order.
  const byName = [];
  page = await get('/api/members?limit=10&sort=name&dir=asc');
  byName.push(...page.members.map((m) => m.name));
  while (page.next != null) {
    page = await get(`/api/members?limit=10&sort=name&dir=asc&offset=${page.next}`);
    byName.push(...page.members.map((m) => m.name));
  }
  assert.equal(byName.length, 25);
  assert.deepEqual(byName, [...byName].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase(), 'en', { numeric: false })).sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0)));
  const byLevel = (await get('/api/members?sort=role&dir=asc')).members.map((m) => m.role);
  const rank = { owner: 0, admin: 1, member: 2 };
  assert.equal(byLevel[0], 'owner');
  assert.ok(byLevel.every((r, i) => i === 0 || rank[byLevel[i - 1]] <= rank[r]), 'owners, then admins, then members');
  assert.equal((await get('/api/members?sort=role&dir=desc')).members[0].role, 'member');
  const bySeen = (await get('/api/members?sort=seen&dir=desc')).members;
  assert.ok(bySeen.findIndex((m) => m.seen_at == null) > bySeen.findLastIndex((m) => m.seen_at != null), 'never seen go last');
  for (const bad of ['sort=email', 'sort=name&dir=up', 'sort=name&offset=-1']) {
    assert.equal((await call(env, `/api/members?${bad}`, { headers: { cookie } })).status, 400, bad);
  }

  for (let i = 0; i < 12; i += 1) await send(env, { kind: 'feedback', body: `note ${i}`, lang: 'en' });
  const first = await get('/api/inbox?limit=10');
  assert.equal(first.messages.length, 10);
  assert.equal(first.more, true);
  const rest = await get(`/api/inbox?limit=10&before=${first.messages.at(-1).id}`);
  assert.deepEqual(rest.messages.map((m) => m.body), ['note 1', 'note 0']);
  assert.equal(rest.more, false);
});

test('a member is seen when they use the site, not only when they sign in; their apps are listed by kind', async () => {
  const env = envOf();
  const { admin, member, as } = await people(env);
  const cookie = await as(admin);
  await startDeviceSession(env, member, 'android');
  await startDeviceSession(env, member, 'android');
  await startDeviceSession(env, member, 'ios');
  // Signed in two days ago, and reading since.
  env.APP.raw.exec(`UPDATE users SET seen_at = unixepoch() - 172800 WHERE id = ${admin}`);
  await call(env, '/api/me', { headers: { cookie } });
  const seen = () => env.APP.raw.prepare(`SELECT seen_at FROM users WHERE id = ${admin}`).get().seen_at;
  const now = Math.floor(Date.now() / 1000);
  assert.ok(Math.abs(seen() - now) <= 2, 'brought up to date by the request');
  // Within five minutes, a request does not write it again.
  env.APP.raw.exec(`UPDATE users SET seen_at = unixepoch() - 60 WHERE id = ${admin}`);
  await call(env, '/api/me', { headers: { cookie } });
  assert.ok(now - seen() >= 59, 'not written on every request');

  const { members } = await (await call(env, '/api/members', { headers: { cookie } })).json();
  assert.deepEqual(members.find((m) => m.id === member).apps, ['android', 'ios'], 'each kind once');
  assert.deepEqual(members.find((m) => m.id === admin).apps, []);
});
