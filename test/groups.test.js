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
import { checkPlan, planDay, planEnd } from '../app/core/groupplan.js';
import { artOf } from '../app/features/groups/art.js';
import { d1 } from './d1.js';

const SITE = 'https://beta.laisiangtho.com';
const files = { fetch: async () => new Response('page') };
const call = (env, path, init = {}) => worker.fetch(new Request(`${SITE}${path}`, init), env);
const cookieOf = (set) => set.split(';')[0];
const profile = (id, email, name) => ({ id, name, email, avatar: null });

async function site(groups = 'chosen') {
  const env = { APP: d1(), ASSETS: files, ENV_NAME: 'beta' };
  const ids = {};
  for (const [key, name] of [['owner', 'Owner'], ['ana', 'Ana'], ['ben', 'Ben'], ['cia', 'Cia'], ['out', 'Outsider']]) {
    ids[key] = await memberFor(env, 'google', profile(`g-${key}`, `${key}@example.com`, name), null);
  }
  env.APP.raw.exec(`UPDATE users SET role = 'owner' WHERE id = ${ids.owner}`);
  if (groups !== 'off') env.APP.raw.exec(`INSERT INTO settings (key, value) VALUES ('groups.enabled', '"${groups}"')`);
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

test('off by default: the site says so, and /api/me says they are not open', async () => {
  const { as } = await site('off');
  assert.equal((await as('owner').get('/api/groups')).status, 503);
  assert.deepEqual((await as('owner').get('/api/me')).body.member.groups, { use: false, start: false, unread: 0 });
  assert.equal((await as('owner').get('/api/site')).body.groups, 'off');
});

test('chosen: owners start groups; the people they invite take part, and nobody else', async () => {
  const { as, ids } = await site('chosen');
  assert.deepEqual((await as('owner').get('/api/me')).body.member.groups, { use: true, start: true, unread: 0, invites: 0, review: { groups: 0, reports: 0 } });
  assert.deepEqual((await as('ana').get('/api/me')).body.member.groups, { use: false, start: false, unread: 0, invites: 0 });
  assert.equal((await as('ana').post('/api/groups', { name: 'Mine' })).status, 403, 'a member does not start one');

  assert.equal((await as('owner').post('/api/groups', { name: '  ' })).status, 400);
  assert.equal((await as('owner').post('/api/groups', { name: 'Family', plan: { kind: 'ready', id: 'nope', start: '2026-12-15' } })).status, 400, 'a plan this build cannot read');
  const made = await as('owner').post('/api/groups', { name: 'Family', about: 'Us', lang: 'ctd', plan: { kind: 'own', books: [19], perDay: 1, rest: [0], start: '2026-12-15' } });
  assert.equal(made.status, 200);
  const gid = made.body.id;

  // Somebody outside is not told the group is there.
  assert.equal((await as('out').get(`/api/groups/${gid}`)).status, 404);

  const link = await as('owner').post(`/api/groups/${gid}/invite`, { days: 7 });
  assert.match(link.body.invite.code, /^[A-HJ-NP-Z2-9]{8}$/, 'eight capitals and digits, no look-alikes');
  const code = link.body.invite.code;
  assert.equal((await as('ana').get(`/api/groups/join/${code.toLowerCase()}`)).status, 200, 'typed in lower case, it is the same code');
  const preview = await as('ana').get(`/api/groups/join/${code}`);
  assert.deepEqual([preview.body.group.name, preview.body.group.people, preview.body.group.leader, preview.body.group.member], ['Family', 1, 'Owner', false]);
  assert.equal((await as('ana').post(`/api/groups/join/${code}`)).status, 200);
  await as('ben').post(`/api/groups/join/${code}`);
  assert.deepEqual((await as('ana').get('/api/me')).body.member.groups, { use: true, start: false, unread: 0, invites: 0 }, 'in a group, they take part');
  await as('owner').post(`/api/groups/${gid}/posts`, { body: 'Welcome both.' });
  assert.equal((await as('ana').get('/api/me')).body.member.groups.unread, 1, 'what waits, across groups');
  assert.equal((await as('owner').get('/api/me')).body.member.groups.unread, 0, 'not their own');

  // A new link stops the old one.
  await as('owner').post(`/api/groups/${gid}/invite`, { days: 7 });
  assert.equal((await as('cia').post(`/api/groups/join/${code}`)).status, 404);

  // A member does not see the link, the leader does.
  assert.equal((await as('ana').get(`/api/groups/${gid}`)).body.group.invite, null);
  assert.ok((await as('owner').get(`/api/groups/${gid}`)).body.group.invite.code);

  const mine = await as('ana').get('/api/groups');
  assert.deepEqual(mine.body.groups.map((g) => [g.name, g.role, g.people, g.plan.kind]), [['Family', 'member', 3, 'own']]);
  assert.equal(mine.body.start, false);
  assert.ok(ids.ana);
});

/** A group of four: owner leads, ana helps, ben and cia are members. */
async function four() {
  const s = await site('everyone');
  const gid = (await s.as('owner').post('/api/groups', { name: 'Tuesday' })).body.id;
  const { code } = (await s.as('owner').post(`/api/groups/${gid}/invite`, { days: 3 })).body.invite;
  for (const who of ['ana', 'ben', 'cia']) await s.as(who).post(`/api/groups/join/${code}`);
  await s.as('owner').post(`/api/groups/${gid}/members/${s.ids.ana}`, { role: 'helper' });
  return { ...s, gid };
}

test('who has read the day, as each chooses to show it', async () => {
  const { as, gid } = await four();
  await as('ben').post(`/api/groups/${gid}/read`, { day: '2026-12-15', read: true });
  await as('cia').post(`/api/groups/${gid}/read`, { day: '2026-12-15', read: true });
  await as('cia').post(`/api/groups/${gid}/read`, { day: '2026-12-15', read: false });
  const seen = await as('ana').get(`/api/groups/${gid}?day=2026-12-15`);
  assert.deepEqual(seen.body.people.map((p) => [p.name, p.role, p.read]), [['Owner', 'leader', false], ['Ana', 'helper', false], ['Ben', 'member', true], ['Cia', 'member', false]]);
  assert.equal((await as('ana').post(`/api/groups/${gid}/read`, { day: 'today', read: true })).status, 400);
});

test('the week a member read, and whether each group is read today', async () => {
  const { as, gid } = await four();
  for (const day of ['2026-12-10', '2026-12-14', '2026-12-16']) await as('ben').post(`/api/groups/${gid}/read`, { day, read: true });
  const week = await as('ben').get(`/api/groups/${gid}?day=2026-12-16&from=2026-12-14`);
  assert.deepEqual(week.body.group.read_days, ['2026-12-14', '2026-12-16'], 'only the days asked for, and only their own');
  assert.deepEqual((await as('ana').get(`/api/groups/${gid}?day=2026-12-16&from=2026-12-14`)).body.group.read_days, []);
  assert.equal((await as('ben').get(`/api/groups/${gid}?day=2026-12-16&from=soon`)).status, 400);
  const list = await as('ben').get('/api/groups?day=2026-12-16');
  assert.equal(list.body.groups[0].read, true);
  assert.equal((await as('ben').get('/api/groups')).body.groups[0].read, null, 'not asked: not said');
});

test('a pin: a message or a verse at the top, set by the leader and helpers', async () => {
  const { as, gid } = await four();
  const said = (await as('ben').post(`/api/groups/${gid}/posts`, { body: 'We meet Thursday at seven.' })).body.id;
  assert.equal((await as('ben').post(`/api/groups/${gid}/pin`, { pin: { post: said } })).status, 403, 'a member does not pin');
  const pinned = await as('ana').post(`/api/groups/${gid}/pin`, { pin: { post: said } });
  assert.equal(pinned.status, 200);
  assert.deepEqual([pinned.body.pin.kind, pinned.body.pin.body, pinned.body.pin.by.name], ['post', 'We meet Thursday at seven.', 'Ben']);
  assert.equal((await as('cia').get(`/api/groups/${gid}`)).body.group.pin.id, said);
  assert.equal((await as('cia').get('/api/groups')).body.groups[0].pin.kind, 'post', 'the list carries it too');

  // Hidden by the one who hid its writer; gone when the message goes.
  await as('cia').post(`/api/hidden/${(await as('ben').get('/api/me')).body.member.id}`, { hide: true });
  assert.equal((await as('cia').get(`/api/groups/${gid}`)).body.group.pin, null);
  await as('ben').post(`/api/groups/${gid}/posts/${said}/remove`);
  assert.equal((await as('owner').get(`/api/groups/${gid}`)).body.group.pin, null);

  const verse = { book: 19, chapter: 23, verse: 1, translation: 'kjv1611', quote: 'The LORD is my shepherd; I shall not want.' };
  const held = await as('owner').post(`/api/groups/${gid}/pin`, { pin: { verse } });
  assert.deepEqual(held.body.pin, { kind: 'verse', verse: { ...verse, to: null } });
  assert.equal((await as('owner').post(`/api/groups/${gid}/pin`, { pin: { verse: { ...verse, quote: '' } } })).status, 400);
  assert.equal((await as('owner').post(`/api/groups/${gid}/pin`, { pin: { post: 99999 } })).status, 404);
  assert.equal((await as('owner').post(`/api/groups/${gid}/pin`, { pin: 'that' })).status, 400);
  assert.equal((await as('owner').post(`/api/groups/${gid}/pin`, { pin: null })).body.pin, null);
  assert.equal((await as('ana').get(`/api/groups/${gid}`)).body.group.pin, null);
});

test('a conversation: messages oldest first, replies quote what they answer, what came since, unread', async () => {
  const { as, gid, ids } = await four();
  const verse = { book: 19, chapter: 23, verse: 4, translation: 'kjv', quote: 'for thou art with me' };
  assert.equal((await as('ben').post(`/api/groups/${gid}/posts`, { body: '' })).status, 400);
  assert.equal((await as('ben').post(`/api/groups/${gid}/posts`, { body: 'x', verse: { ...verse, quote: '' } })).status, 400);
  const first = (await as('ben').post(`/api/groups/${gid}/posts`, { body: 'He walks it with us.', verse })).body.id;
  const reply = (await as('cia').post(`/api/groups/${gid}/posts`, { body: 'Amen.', parent: first })).body.id;
  await as('ana').post(`/api/groups/${gid}/posts`, { body: 'Yes.', parent: reply });
  await as('cia').post(`/api/groups/${gid}/posts/${first}/react`, { kind: 'love', on: true });
  await as('ana').post(`/api/groups/${gid}/posts/${first}/react`, { kind: 'prayed', on: true });
  await as('ana').post(`/api/groups/${gid}/posts/${first}/react`, { kind: 'love', on: true });
  await as('ana').post(`/api/groups/${gid}/posts/${first}/react`, { kind: 'love', on: false });
  assert.equal((await as('ana').post(`/api/groups/${gid}/posts/${first}/react`, { kind: 'wow', on: true })).status, 400);

  const feed = (await as('cia').get(`/api/groups/${gid}/posts`)).body;
  assert.deepEqual(feed.posts.map((p) => [p.body, p.by.name, p.parent?.body ?? null]), [['He walks it with us.', 'Ben', null], ['Amen.', 'Cia', 'He walks it with us.'], ['Yes.', 'Ana', 'Amen.']]);
  const [post] = feed.posts;
  assert.deepEqual([post.verse.quote, post.verse.verse, post.reactions, post.reacted], ['for thou art with me', 4, { love: 1, prayed: 1 }, { love: true, prayed: false }]);
  assert.equal(feed.more, false);

  // What came since the last one held.
  const last = feed.posts.at(-1).id;
  assert.deepEqual((await as('cia').get(`/api/groups/${gid}/posts?after=${last}`)).body.posts, []);
  await as('ben').post(`/api/groups/${gid}/posts`, { body: 'Good night.' });
  assert.deepEqual((await as('cia').get(`/api/groups/${gid}/posts?after=${last}`)).body.posts.map((p) => p.body), ['Good night.']);

  // Unread, in the list: what others wrote since the member last read.
  const list = async (who) => (await as(who).get('/api/groups')).body.groups[0];
  assert.equal((await list('cia')).unread, 2, 'Ana and Ben since Cia last wrote: writing is reading what came before');
  assert.deepEqual([(await list('cia')).last.body, (await list('cia')).last.name], ['Good night.', 'Ben']);
  await as('cia').post(`/api/groups/${gid}/seen`, { upto: (await list('cia')).last.id });
  assert.equal((await list('cia')).unread, 0);

  // Cia hides Ben: his messages go for her, in every group; the others still see them.
  await as('cia').post(`/api/hidden/${ids.ben}`, { hide: true });
  assert.deepEqual((await as('cia').get(`/api/groups/${gid}/posts`)).body.posts.map((p) => p.body), ['Amen.', 'Yes.']);
  assert.equal((await as('ana').get(`/api/groups/${gid}/posts`)).body.posts.length, 4);
  assert.deepEqual((await as('cia').get('/api/hidden')).body.people.map((p) => p.name), ['Ben']);
  await as('cia').post(`/api/hidden/${ids.ben}`, { hide: false });
  assert.equal((await as('cia').post(`/api/hidden/${ids.cia}`, { hide: true })).status, 400);
});

test('a page before: scrolling up a long conversation', async () => {
  const { as, gid } = await four();
  for (let i = 1; i <= 55; i += 1) await as('ben').post(`/api/groups/${gid}/posts`, { body: `m${i}` });
  const latest = (await as('cia').get(`/api/groups/${gid}/posts`)).body;
  assert.equal(latest.posts.length, 50);
  assert.deepEqual([latest.posts[0].body, latest.posts.at(-1).body, latest.more], ['m6', 'm55', true]);
  const older = (await as('cia').get(`/api/groups/${gid}/posts?before=${latest.posts[0].id}`)).body;
  assert.deepEqual(older.posts.map((p) => p.body), ['m1', 'm2', 'm3', 'm4', 'm5']);
  assert.equal(older.more, false);
});

test('a report reaches the leader and helpers, who remove or keep the post', async () => {
  const { as, gid } = await four();
  const post = (await as('ben').post(`/api/groups/${gid}/posts`, { body: 'Cheap phone cards' })).body.id;
  assert.equal((await as('ben').post(`/api/groups/${gid}/posts/${post}/report`, { reason: 'mine' })).status, 400, 'not one’s own');
  assert.equal((await as('cia').post(`/api/groups/${gid}/posts/${post}/report`, { reason: 'Selling something' })).status, 200);
  assert.equal((await as('cia').get(`/api/groups/${gid}/reports`)).status, 403, 'a member does not read reports');
  assert.equal((await as('owner').get(`/api/groups/${gid}`)).body.group.reports, 1);
  const open = (await as('ana').get(`/api/groups/${gid}/reports`)).body.reports;
  assert.deepEqual(open.map((r) => [r.body, r.writer, r.reports, r.reasons]), [['Cheap phone cards', 'Ben', 1, ['Selling something']]]);
  assert.equal((await as('ana').post(`/api/groups/${gid}/reports/${post}`, { action: 'remove' })).status, 200);
  assert.equal((await as('cia').get(`/api/groups/${gid}/posts`)).body.posts.length, 0);
  assert.equal((await as('owner').get(`/api/groups/${gid}/reports`)).body.reports.length, 0);
  // A member removes only their own.
  const other = (await as('ana').post(`/api/groups/${gid}/posts`, { body: 'Hello' })).body.id;
  assert.equal((await as('cia').post(`/api/groups/${gid}/posts/${other}/remove`)).status, 403);
  assert.equal((await as('ana').post(`/api/groups/${gid}/posts/${other}/remove`)).status, 200);
});

test('the leader chooses helpers and hands the group on; a helper removes members only', async () => {
  const { as, gid, ids } = await four();
  assert.equal((await as('ana').post(`/api/groups/${gid}/members/${ids.ben}`, { role: 'helper' })).status, 403, 'helpers do not choose helpers');
  await as('owner').post(`/api/groups/${gid}/members/${ids.ben}`, { role: 'helper' });
  assert.equal((await as('ana').post(`/api/groups/${gid}/members/${ids.ben}/remove`)).status, 403, 'a helper does not remove a helper');
  assert.equal((await as('ana').post(`/api/groups/${gid}/members/${ids.owner}/remove`)).status, 403);
  assert.equal((await as('ana').post(`/api/groups/${gid}/members/${ids.cia}/remove`)).status, 200);
  assert.equal((await as('cia').get(`/api/groups/${gid}`)).status, 404, 'gone from it');

  assert.equal((await as('owner').post(`/api/groups/${gid}/leave`)).status, 409, 'the leader hands it on first');
  await as('owner').post(`/api/groups/${gid}/members/${ids.ana}`, { role: 'leader' });
  const people = (await as('ana').get(`/api/groups/${gid}`)).body.people;
  assert.deepEqual(people.map((p) => [p.name, p.role]), [['Ana', 'leader'], ['Ben', 'helper'], ['Owner', 'helper']]);
  assert.equal((await as('owner').post(`/api/groups/${gid}/leave`)).status, 200);
  assert.equal((await as('ben').post(`/api/groups/${gid}/close`)).status, 403);
  assert.equal((await as('ana').post(`/api/groups/${gid}/close`)).status, 200);
  assert.equal((await as('ben').get(`/api/groups/${gid}`)).status, 404, 'a closed group is gone');
});

test('deleting an account: their posts go, and a group they led passes to a helper', async () => {
  const { as, gid, env } = await four();
  const post = (await as('owner').post(`/api/groups/${gid}/posts`, { body: 'Welcome' })).body.id;
  await as('ben').post(`/api/groups/${gid}/posts`, { body: 'Thanks', parent: post });
  await as('ben').post(`/api/groups/${gid}/posts/${post}/react`, { kind: 'love', on: true });
  const gone = await as('owner').post('/api/account/delete', { confirm: 'owner@example.com' });
  // The only owner cannot be deleted; make another owner first.
  if (gone.status === 409) {
    env.APP.raw.exec("UPDATE users SET role = 'owner' WHERE email = 'ana@example.com'");
    assert.equal((await as('owner').post('/api/account/delete', { confirm: 'owner@example.com' })).status, 200);
  }
  const after = (await as('ana').get(`/api/groups/${gid}`)).body;
  assert.equal(after.people.find((p) => p.name === 'Ana').role, 'leader');
  const left = (await as('ben').get(`/api/groups/${gid}/posts`)).body.posts;
  assert.deepEqual(left.map((p) => [p.body, p.parent]), [['Thanks', null]], 'their message went; the reply to it stays, quoting nothing');
  assert.equal(env.APP.raw.prepare('SELECT count(*) AS n FROM group_reactions').get().n, 0);
});

test('a group plan: checked, and the day worked out with rest days', () => {
  const category = { books: [{ id: 8, chapters: 4, testament: 1 }, { id: 17, chapters: 10, testament: 1 }, { id: 19, chapters: 150, testament: 1 }] };
  const own = { kind: 'own', books: [8, 17], perDay: 1, rest: [0], start: '2026-12-20' }; // a Sunday
  assert.equal(checkPlan(own), null);
  assert.match(checkPlan({ ...own, perDay: 4 }), /perDay/);
  assert.match(checkPlan({ ...own, books: [8, 8] }), /twice/);
  assert.match(checkPlan({ ...own, rest: [0, 1, 2, 3, 4, 5] }), /two reading days/);
  assert.match(checkPlan({ kind: 'ready', id: 'psalms30', start: '2026-12-20', extra: 1 }), /only/);

  assert.deepEqual(planDay(own, category, '2026-12-19'), { day: 0, days: 14, keys: [], rest: false, before: true, finished: false, total: 14, reading: null, index: -1 });
  assert.equal(planDay(own, category, '2026-12-20').rest, true, 'the start is a Sunday, a rest day');
  assert.deepEqual(planDay(own, category, '2026-12-21').keys, ['8.1'], 'Monday reads the first');
  assert.deepEqual(planDay(own, category, '2026-12-28').keys, ['17.3'], 'a week on: six read, one rest');
  assert.equal(planEnd(own, category), '2027-01-05');
  const half = { ...own, perDay: 0.5, rest: [] };
  assert.deepEqual(['2026-12-20', '2026-12-21', '2026-12-22'].map((d) => planDay(half, category, d).keys[0]), ['8.1', '8.1', '8.2'], 'a chapter over two days');
  const list = { kind: 'list', readings: [{ book: 19, chapter: 23 }, { book: 17, chapter: 1, toChapter: 3 }, { book: 19, chapter: 1, verse: 1, toVerse: 3 }], start: '2026-12-21', rest: [0] };
  assert.equal(checkPlan(list), null);
  assert.match(checkPlan({ ...list, readings: [{ book: 19, chapter: 1, toChapter: 2, verse: 1 }] }), /one chapter/);
  assert.match(checkPlan({ ...list, every: 9 }), /every/);
  assert.deepEqual(['2026-12-21', '2026-12-22', '2026-12-23'].map((d) => planDay(list, category, d).keys), [['19.23'], ['17.1', '17.2', '17.3'], ['19.1']]);
  assert.equal(planDay(list, category, '2026-12-27').rest, true);
  assert.equal(planDay(list, category, '2026-12-24').finished, true);
  const ready = { kind: 'ready', id: 'psalms30', start: '2026-12-20' };
  assert.deepEqual(planDay(ready, category, '2026-12-20').keys, ['19.1', '19.2', '19.3', '19.4', '19.5']);
  assert.equal(planDay(ready, category, '2027-01-19').finished, true);
});

test("a group's mark is drawn from its name alone", () => {
  assert.deepEqual(artOf('Family'), artOf('  family '), 'the same name, however written, the same picture');
  assert.equal(artOf('Family').letter, 'F');
  assert.equal(artOf('မိသားစု').letter, 'မိ', 'a Burmese letter keeps its vowel mark');
  assert.equal(artOf('').letter, '·');
  const names = ['Family', 'Tuesday group', 'Youth', 'Sunday school', 'Mothers', 'Choir', 'Zomi fellowship', 'Pastors'];
  const looks = new Set(names.map((n) => { const a = artOf(n); return `${a.hue}/${a.motif}`; }));
  assert.equal(looks.size, names.length, 'different names look different');
  for (const n of names) {
    const a = artOf(n);
    assert.ok(a.hue >= 0 && a.hue < 360 && a.hue2 >= 0 && a.hue2 < 360);
    assert.ok(['sun', 'hills', 'light', 'rays', 'water'].includes(a.motif));
  }
});

test('prayer requests: for everyone, for the leaders only, or without a name, as the group allows', async () => {
  const { as, gid } = await four();
  const post = (who, data) => as(who).post(`/api/groups/${gid}/posts`, data);
  const seen = async (who) => (await as(who).get(`/api/groups/${gid}/posts`)).body.posts;

  // New groups allow the leaders only; nameless waits for the group to allow it.
  const open = (await post('ben', { body: 'Pray for my mother, in hospital.', prayer: true })).body.id;
  assert.equal((await post('ben', { body: 'x', prayer: true, nameless: true })).status, 403);
  assert.equal((await post('ben', { body: 'x', private: true })).status, 400, 'only a request is for the leaders only');
  assert.equal((await post('ben', { body: 'x', prayer: true, parent: open })).status, 400, 'a request is its own message');
  const quiet = (await post('cia', { body: 'A hard week at home.', prayer: true, private: true })).body.id;

  assert.equal((await seen('ben')).find((p) => p.id === open).kind, 'prayer');
  assert.equal((await seen('ben')).some((p) => p.id === quiet), false, 'for the leaders only: not for Ben');
  assert.equal((await seen('ana')).find((p) => p.id === quiet).seen_by, 'leaders', 'a helper sees it');
  // A helper's answer to it stays with the leaders and the one who asked.
  const answer = (await post('ana', { body: 'Praying with you.', parent: quiet })).body.id;
  assert.equal((await seen('cia')).find((p) => p.id === answer).seen_by, 'leaders');
  assert.equal((await seen('ben')).some((p) => p.id === answer), false);
  assert.equal((await as('ana').post(`/api/groups/${gid}/pin`, { pin: { post: quiet } })).status, 400, 'not pinned for all to see');

  // Without a name, once the leader allows it.
  assert.equal((await as('ben').post(`/api/groups/${gid}`, { prayer_nameless: true })).status, 403);
  const changed = await as('owner').post(`/api/groups/${gid}`, { prayer_nameless: true, prayer_private: false });
  assert.deepEqual([changed.body.group.prayer_nameless, changed.body.group.prayer_private], [true, false]);
  assert.equal((await post('cia', { body: 'x', prayer: true, private: true })).status, 403, 'no longer allowed');
  const nameless = (await post('cia', { body: 'For a decision I must make.', prayer: true, nameless: true })).body.id;
  assert.equal((await seen('ben')).find((p) => p.id === nameless).by, null, 'the others do not see who');
  assert.equal((await seen('ana')).find((p) => p.id === nameless).by.name, 'Cia', 'the leader and helpers do');
  assert.equal((await seen('cia')).find((p) => p.id === nameless).mine, true);
  const reply = (await post('ben', { body: 'Praying.', parent: nameless })).body.id;
  assert.equal((await seen('ben')).find((p) => p.id === reply).parent.name, null, 'nor in a reply that quotes it');
  assert.equal((await as('ben').get('/api/groups')).body.groups[0].last.name, 'Ben');

  // I prayed, and answered: by the one who asked, or the leaders.
  await as('ben').post(`/api/groups/${gid}/posts/${open}/react`, { kind: 'prayed', on: true });
  await as('cia').post(`/api/groups/${gid}/posts/${open}/react`, { kind: 'prayed', on: true });
  assert.equal((await as('cia').post(`/api/groups/${gid}/posts/${open}/answered`, { answered: true })).status, 403);
  assert.equal((await as('ben').post(`/api/groups/${gid}/posts/${open}/answered`, { answered: true })).status, 200);
  assert.equal((await as('ana').post(`/api/groups/${gid}/posts/${reply}/answered`, { answered: true })).status, 404, 'only a request');
  const prayers = (await as('ben').get(`/api/groups/${gid}/posts?kind=prayer`)).body.posts;
  assert.deepEqual(prayers.map((p) => p.id), [open, nameless], 'requests only, and only those Ben may see');
  assert.equal(prayers[0].reactions.prayed, 2);
  assert.ok(prayers[0].answered_at > 0);
  assert.equal((await as('ben').get(`/api/groups/${gid}/posts?kind=thought`)).status, 400);
});

test('open groups: listed once the site looked, joined, or asked and let in', async () => {
  const { as, ids, gid } = await four();
  // Only the leader opens it; open, it waits for the site's team, and is not found yet.
  assert.equal((await as('ana').post(`/api/groups/${gid}`, { visibility: 'open' })).status, 403);
  assert.equal((await as('owner').post(`/api/groups/${gid}`, { visibility: 'shared' })).status, 400);
  assert.equal((await as('owner').post(`/api/groups/${gid}`, { visibility: 'ask', about: 'Psalms on Tuesdays' })).status, 200);
  assert.deepEqual((await as('out').get('/api/groups/find')).body.groups, []);
  assert.equal((await as('out').get(`/api/groups/open/${gid}`)).status, 404);
  assert.deepEqual((await as('owner').get('/api/me')).body.member.groups.review, { groups: 1, reports: 0 });

  // The site's team: only owners and admins.
  assert.equal((await as('ana').get('/api/groups/review')).status, 403);
  const listing = await as('owner').get('/api/groups/review');
  assert.deepEqual(listing.body.groups.map((g) => [g.name, g.waiting, g.people, g.leader]), [['Tuesday', true, 4, 'Owner']]);
  assert.equal((await as('owner').post(`/api/groups/review/${gid}`, { listed: true })).status, 200);
  assert.deepEqual((await as('owner').get('/api/me')).body.member.groups.review, { groups: 0, reports: 0 });

  // Found by name or description; asked to join, then let in.
  const found = await as('out').get('/api/groups/find?q=psalm');
  assert.deepEqual(found.body.groups.map((g) => [g.name, g.visibility, g.people, g.member, g.asked]), [['Tuesday', 'ask', 4, false, false]]);
  assert.deepEqual((await as('out').get('/api/groups/find?q=100%')).body.groups, [], 'a % is a percent sign, not a wildcard');
  assert.equal((await as('out').post(`/api/groups/open/${gid}`, {})).body.status, 'asked');
  assert.equal((await as('out').get(`/api/groups/${gid}`)).status, 404, 'asked is not in');
  assert.equal((await as('out').get('/api/groups/find')).body.groups[0].asked, true);
  assert.equal((await as('ana').get('/api/groups')).body.groups[0].asking, 1, 'a helper sees who waits');
  assert.equal((await as('ben').get('/api/groups')).body.groups[0].asking, 0);
  const shown = await as('ana').get(`/api/groups/${gid}`);
  assert.deepEqual(shown.body.asking.map((p) => p.name), ['Outsider']);
  assert.equal(shown.body.group.listed, true);
  assert.equal((await as('ben').post(`/api/groups/${gid}/asking/${ids.out}`, { let: true })).status, 403);
  assert.equal((await as('ana').post(`/api/groups/${gid}/asking/${ids.out}`, { let: true })).status, 200);
  assert.equal((await as('out').get(`/api/groups/${gid}`)).status, 200, 'let in');
  assert.equal((await as('ana').post(`/api/groups/${gid}/asking/${ids.out}`, { let: true })).status, 404, 'no longer waiting');

  // Open: anyone joins at once. Private again: gone from Find a group, and waits again when opened.
  await as('owner').post(`/api/groups/${gid}`, { visibility: 'open' });
  await as('out').post(`/api/groups/${gid}/leave`);
  assert.equal((await as('out').post(`/api/groups/open/${gid}`, {})).body.status, 'active');
  await as('owner').post(`/api/groups/${gid}`, { visibility: 'private' });
  assert.equal((await as('out').get(`/api/groups/open/${gid}`)).status, 404);
  assert.equal((await as('owner').post(`/api/groups/review/${gid}`, { listed: true })).status, 409, 'a private group is not listed');
  await as('owner').post(`/api/groups/${gid}`, { visibility: 'open' });
  assert.equal((await as('owner').get('/api/me')).body.member.groups.review.groups, 1);
});

test('the site looks after groups: pause with a reason, and reports passed on', async () => {
  const { as, gid } = await four();
  assert.equal((await as('owner').post(`/api/groups/review/${gid}`, { status: 'paused' })).status, 400, 'a reason is given');
  assert.equal((await as('owner').post(`/api/groups/review/${gid}`, { status: 'paused', note: 'Looking into a report.' })).status, 200);
  const paused = await as('ben').get(`/api/groups/${gid}`);
  assert.deepEqual([paused.body.group.status, paused.body.group.status_note], ['paused', 'Looking into a report.']);
  assert.equal((await as('ben').post(`/api/groups/${gid}/posts`, { body: 'Hello' })).status, 409);
  await as('owner').post(`/api/groups/review/${gid}`, { status: 'active' });

  // A report the helper passes on, and one about the leader, which goes straight to the site.
  const bens = (await as('ben').post(`/api/groups/${gid}/posts`, { body: 'Something unkind.' })).body.id;
  const leaders = (await as('owner').post(`/api/groups/${gid}/posts`, { body: 'Something odd.' })).body.id;
  await as('cia').post(`/api/groups/${gid}/posts/${bens}/report`, { reason: 'Unkind' });
  await as('cia').post(`/api/groups/${gid}/posts/${leaders}/report`, { reason: 'About the leader' });
  assert.deepEqual((await as('ana').get(`/api/groups/${gid}/reports`)).body.reports.map((r) => r.post_id), [bens], 'the group sees only what it judges');
  assert.equal((await as('ana').post(`/api/groups/${gid}/reports/${bens}`, { action: 'pass' })).status, 200);
  assert.deepEqual((await as('ana').get(`/api/groups/${gid}/reports`)).body.reports, []);
  const site = await as('owner').get('/api/groups/review/reports');
  assert.deepEqual(site.body.reports.map((r) => [r.post_id, r.group_name, r.writer_role, r.reasons[0]]).sort(), [[bens, 'Tuesday', 'member', 'Unkind'], [leaders, 'Tuesday', 'leader', 'About the leader']].sort());
  assert.equal((await as('ana').get('/api/groups/review/reports')).status, 403);
  await as('owner').post(`/api/groups/review/reports/${leaders}`, { action: 'keep' });
  await as('owner').post(`/api/groups/review/reports/${bens}`, { action: 'remove' });
  assert.deepEqual((await as('owner').get('/api/groups/review/reports')).body.reports, []);
  assert.equal((await as('cia').get(`/api/groups/${gid}/posts`)).body.posts.some((p) => p.id === bens), false, 'removed');
});
