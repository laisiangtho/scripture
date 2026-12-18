/**
 * Reading groups on the Worker, against the real schema: who may start and
 * join, what a group's people see, the leader's and helpers' part, reports,
 * hiding someone, and what deleting an account leaves.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import worker from '../worker/index.js';
import { memberFor } from '../worker/routes/auth.js';
import { sha256hex, startSession } from '../worker/lib/session.js';
import { d1 } from './d1.js';
import { openInvite, useInvite } from '../worker/routes/invites.js';

const SITE = 'https://beta.laisiangtho.com';
const files = { fetch: async () => new Response('page') };
const call = (env, path, init = {}) => worker.fetch(new Request(`${SITE}${path}`, init), env);
const cookieOf = (set) => set.split(';')[0];
const profile = (id, email, name) => ({ id, name, email, avatar: null });

async function site({ env: name = 'beta', email = null } = {}) {
  const sent = [];
  const env = {
    APP: d1(), ASSETS: files, ENV_NAME: name,
    ...(email ? { EMAIL: { send: async (m) => { sent.push(m); return { messageId: 'm1' }; } }, EMAIL_FROM: 'noreply@laisiangtho.com' } : {}),
  };
  const ids = {};
  for (const [key, who] of [['owner', 'Owner'], ['admin', 'Admin'], ['ana', 'Ana']]) {
    ids[key] = await memberFor(env, 'google', profile(`g-${key}`, `${key}@example.com`, who), null);
  }
  env.APP.raw.exec(`UPDATE users SET role = 'owner' WHERE id = ${ids.owner}`);
  env.APP.raw.exec(`UPDATE users SET role = 'admin' WHERE id = ${ids.admin}`);
  const cookies = {};
  for (const [key, id] of Object.entries(ids)) cookies[key] = cookieOf(await startSession(env, id));
  const req = async (path, init, cookie) => {
    const r = await call(env, path, { ...init, headers: { ...(init.headers ?? {}), cookie } });
    const setCookies = r.headers.getSetCookie?.() ?? [];
    return { status: r.status, body: await r.json(), setCookies };
  };
  const as = (who) => ({
    get: (path) => req(path, {}, typeof who === 'string' ? cookies[who] : who()),
    post: (path, data = {}) => req(path, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify(data) }, typeof who === 'string' ? cookies[who] : who()),
  });
  return { env, ids, as, cookies, sent };
}

test('marking test or real: owners and admins, never an owner; test accounts counted apart', async () => {
  const { as, ids } = await site();
  assert.equal((await as('ana').post(`/api/members/${ids.admin}`, { test: true })).status, 403, 'a member does not');
  assert.equal((await as('admin').post(`/api/members/${ids.owner}`, { test: true })).status, 403, 'never an owner');
  assert.equal((await as('admin').post(`/api/members/${ids.ana}`, { test: 'yes' })).status, 400);
  const marked = await as('admin').post(`/api/members/${ids.ana}`, { test: true });
  assert.deepEqual([marked.status, marked.body.member.test], [200, true]);
  const list = (await as('owner').get('/api/members')).body;
  assert.deepEqual(list.counts, { all: 2, owner: 1, admin: 1, member: 0, suspended: 0, test: 1 });
  assert.equal(list.members.find((m) => m.id === ids.ana).test, true);
  assert.deepEqual((await as('owner').get('/api/members?test=1')).body.members.map((m) => m.name), ['Ana']);
  assert.equal((await as('owner').post(`/api/members/${ids.ana}`, { role: 'owner' })).status, 403, 'a test account is never an owner');
  assert.equal((await as('admin').post(`/api/members/${ids.ana}`, { test: false })).body.member.test, false);
  assert.equal((await as('ana').get('/api/me')).body.member.test, false);
});

test('test people, signed in as on beta only, and back again', async () => {
  const { as, ids, cookies, env } = await site();
  assert.equal((await as('admin').post('/api/members/test', { name: 'Test Admin', role: 'admin' })).status, 403, 'only an owner makes a test admin');
  const ben = (await as('admin').post('/api/members/test', { name: ' Test  Ben ' })).body.member;
  assert.deepEqual([ben.name, ben.role, ben.test], ['Test Ben', 'member', true]);
  const cia = (await as('owner').post('/api/members/test', { name: 'Test Cia', role: 'admin' })).body.member;

  assert.equal((await as('admin').post(`/api/members/${ids.ana}/act`)).status, 403, 'never a real account');
  assert.equal((await as('ana').post(`/api/members/${ben.id}/act`)).status, 403, 'not by a member');
  const acted = await as('admin').post(`/api/members/${ben.id}/act`);
  assert.equal(acted.status, 200);
  const jar = {};
  for (const c of acted.setCookies) { const [kv] = c.split(';'); const [k, ...v] = kv.split('='); jar[k] = v.join('='); }
  assert.equal(jar['__Host-ls_back'], cookies.admin.split('=').slice(1).join('='), 'the way back is the admin’s own session');
  const asBen = () => `__Host-ls_session=${jar['__Host-ls_session']}; __Host-ls_back=${jar['__Host-ls_back']}`;
  const me = (await as(asBen).get('/api/me')).body.member;
  assert.deepEqual([me.name, me.test, me.acting.name], ['Test Ben', true, 'Admin']);

  // As Ben, the admin still looks after test people; and moves to another test account, the way back kept.
  assert.equal((await as(asBen).get('/api/members')).status, 200, 'the one who started it decides');
  assert.equal((await as(asBen).post('/api/members/test/remove')).status, 409, 'not from a test account');
  const moved = await as(asBen).post(`/api/members/${cia.id}/act`);
  const next = {};
  for (const c of moved.setCookies) { const [kv] = c.split(';'); const [k, ...v] = kv.split('='); next[k] = v.join('='); }
  assert.equal(next['__Host-ls_back'], undefined, 'the way back is not replaced');
  const asCia = () => `__Host-ls_session=${next['__Host-ls_session']}; __Host-ls_back=${jar['__Host-ls_back']}`;
  assert.equal((await as(asCia).get('/api/me')).body.member.name, 'Test Cia');
  assert.equal((await as(asBen).get('/api/me')).body.member, null, 'Ben’s session ended');

  const back = await as(asCia).post('/api/auth/back');
  assert.equal(back.body.ok, true);
  const home = back.setCookies.find((c) => c.startsWith('__Host-ls_session=')).split(';')[0];
  assert.equal((await as(() => home).get('/api/me')).body.member.name, 'Admin');
  assert.equal(env.APP.raw.prepare('SELECT count(*) AS n FROM test_signins').get().n, 2, 'each switch recorded');

  // Removing all test accounts, and all they made.
  const removed = await as('owner').post('/api/members/test/remove');
  assert.equal(removed.body.removed, 2);
  assert.equal(env.APP.raw.prepare('SELECT count(*) AS n FROM users WHERE test = 1').get().n, 0);
});

test('live never makes test people nor signs in as one', async () => {
  const { as, ids } = await site({ env: 'live' });
  assert.equal((await as('owner').post('/api/members/test', { name: 'X' })).status, 403);
  await as('owner').post(`/api/members/${ids.ana}`, { test: true });
  assert.equal((await as('owner').post(`/api/members/${ids.ana}/act`)).status, 403);
});

test('invites: made with the level, emailed when the site can, taken by signing in', async () => {
  const { as, env, ids, sent } = await site({ email: true });
  assert.equal((await as('ana').post('/api/members/invites', { email: 'new@example.com' })).status, 403);
  assert.equal((await as('admin').post('/api/members/invites', { email: 'x@example.com', role: 'admin' })).status, 403, 'only owners invite an admin');
  assert.equal((await as('owner').post('/api/members/invites', { email: 'not an email' })).status, 400);
  assert.equal((await as('owner').post('/api/members/invites', { email: 'ana@example.com' })).status, 409, 'a member already');
  const made = await as('owner').post('/api/members/invites', { email: 'Mang@Example.com', role: 'admin', send: true });
  assert.equal(made.status, 200);
  const inv = made.body.invite;
  assert.match(inv.link, /^https:\/\/beta\.laisiangtho\.com\/\?invite=[A-Za-z0-9_-]{24}$/);
  assert.deepEqual([inv.email, inv.role, inv.emailed], ['mang@example.com', 'admin', true]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'mang@example.com');
  assert.match(sent[0].text, /Owner invites you to Lai Siangtho, as an admin/);
  assert.ok(sent[0].text.includes(inv.link));
  const listed = (await as('admin').get('/api/members/invites')).body;
  assert.deepEqual([listed.invites.length, listed.email], [1, true]);
  assert.equal((await as('owner').get('/api/members')).body.members.find((m) => m.email === 'mang@example.com').invited.until > 0, true);

  // What the one invited sees, before signing in.
  const shown = (await call(env, `/api/invites/${inv.code}`)).json ? await (await call(env, `/api/invites/${inv.code}`)).json() : null;
  assert.deepEqual([shown.invite.by, shown.invite.role, shown.invite.state, shown.invite.email], ['Owner', 'admin', 'open', 'm•••@example.com']);

  // Signing in through it with a provider account of another address: the member it made.
  const open = await openInvite(env, inv.code);
  env.APP.raw.exec("UPDATE settings SET value = '\"off\"' WHERE key = 'signup.open'");
  env.APP.raw.exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('signup.open', '\"off\"')");
  const uid = await memberFor(env, 'github', profile('gh-mang', 'mang.pau@other.org', 'Mang Pau'), null, true, open.user_id);
  await useInvite(env, open, uid);
  assert.equal(uid, open.user_id, 'even with sign-ups closed');
  const mang = env.APP.raw.prepare('SELECT name, email, role, test FROM users WHERE id = ?').get(uid);
  assert.deepEqual({ ...mang }, { name: 'mang', email: 'mang@example.com', role: 'admin', test: 0 });
  assert.equal((await (await call(env, `/api/invites/${inv.code}`)).json()).invite.state, 'used');
  await assert.rejects(openInvite(env, inv.code), /used/);
});

test('invites: taken by someone signed in already; resent; taken back', async () => {
  const { as, env, ids } = await site();
  const made = (await as('owner').post('/api/members/invites', { email: 'helper@example.com', role: 'admin', test: true, send: true })).body;
  assert.equal(made.invite.emailed, false, 'no email here');
  assert.match(made.problem, /does not send email/);
  assert.equal((await as('owner').post(`/api/members/invites/${made.invite.id}/send`)).status, 503);
  const taken = await as('ana').post(`/api/invites/${made.invite.code}/accept`);
  assert.equal(taken.status, 200);
  assert.equal(env.APP.raw.prepare('SELECT role FROM users WHERE id = ?').get(ids.ana).role, 'admin', 'Ana gets the level');
  assert.equal(env.APP.raw.prepare("SELECT count(*) AS n FROM users WHERE email = 'helper@example.com'").get().n, 0, 'the member it made goes');
  assert.equal((await as('ana').post(`/api/invites/${made.invite.code}/accept`)).body.already, true);

  const other = (await as('admin').post('/api/members/invites', { email: 'gone@example.com' })).body.invite;
  assert.equal((await as('admin').post(`/api/members/invites/${other.id}/revoke`)).status, 200);
  assert.equal(env.APP.raw.prepare("SELECT count(*) AS n FROM users WHERE email = 'gone@example.com'").get().n, 0);
  assert.equal((await call(env, `/api/invites/${other.code}`)).status, 404);
});

test('a group led by a test account is never in Find a group', async () => {
  const { as, ids, env } = await site();
  env.APP.raw.exec(`INSERT INTO settings (key, value) VALUES ('groups.enabled', '"everyone"')`);
  const gid = (await as('admin').post('/api/groups', { name: 'Testers' })).body.id;
  await as('admin').post(`/api/groups/${gid}`, { visibility: 'open' });
  await as('owner').post(`/api/groups/review/${gid}`, { listed: true });
  assert.equal((await as('ana').get('/api/groups/find')).body.groups.length, 1);
  await as('owner').post(`/api/members/${ids.admin}`, { test: true });
  assert.equal((await as('ana').get('/api/groups/find')).body.groups.length, 0);
});

test('an app signs in as a test account by token, and goes back to its own', async () => {
  const { as, ids, env } = await site();
  const appToken = 'a'.repeat(43);
  env.APP.raw.exec(`INSERT INTO sessions (id_hash, user_id, expires_at, device) VALUES ('${await sha256hex(appToken)}', ${ids.admin}, unixepoch() + 3600, 'desktop')`);
  const app = (token) => ({
    post: async (path, data = {}) => {
      const r = await call(env, path, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-laisiangtho-app': 'desktop/26.12.16+1', 'content-type': 'application/json' }, body: JSON.stringify(data) });
      return { status: r.status, body: await r.json(), cookies: r.headers.getSetCookie() };
    },
    get: async (path) => (await call(env, path, { headers: { authorization: `Bearer ${token}`, 'x-laisiangtho-app': 'desktop/26.12.16+1' } })).json(),
  });
  const ben = (await as('admin').post('/api/members/test', { name: 'Test Ben' })).body.member;
  const acted = await app(appToken).post(`/api/members/${ben.id}/act`);
  assert.equal(acted.status, 200);
  assert.match(acted.body.token, /^[A-Za-z0-9_-]{20,100}$/);
  assert.deepEqual(acted.cookies, [], 'no cookies for an app');
  const me = (await app(acted.body.token).get('/api/me')).member;
  assert.deepEqual([me.name, me.acting.name], ['Test Ben', 'Admin']);
  assert.equal(env.APP.raw.prepare('SELECT device FROM sessions WHERE acting_from IS NOT NULL').get().device, 'desktop');
  assert.equal((await app(acted.body.token).post('/api/auth/back')).body.ok, true);
  assert.equal((await app(acted.body.token).get('/api/me')).member, null, 'the test account’s session ended');
  assert.equal((await app(appToken).get('/api/me')).member.name, 'Admin', 'the app’s own still works');
});
