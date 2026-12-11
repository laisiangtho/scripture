/**
 * Accounts on the Worker, against the real schema (test/d1.js): who a
 * sign-in belongs to, sessions, linking the app, what admins and owners may
 * change, and what the API refuses.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import worker from '../worker/index.js';
import { memberFor, safeReturn } from '../worker/routes/auth.js';
import { currentMember, startSession } from '../worker/lib/session.js';
import { grantSql } from '../scripts/grant.mjs';
import { d1 } from './d1.js';

const SITE = 'https://beta.laisiangtho.com';
const files = { fetch: async (request) => new Response(`file ${new URL(request.url).pathname}`) };
const envOf = (extra = {}) => ({ APP: d1(), ASSETS: files, ENV_NAME: 'beta', ...extra });
const call = (env, path, init = {}) => worker.fetch(new Request(`${SITE}${path}`, init), env);
const own = (cookie, extra = {}) => ({ origin: SITE, 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...extra });
const cookieOf = (setCookie) => setCookie.split(';')[0];
const profile = (id, email, name = 'Khen') => ({ id, name, email, avatar: null });

test('one person keeps one account across providers, by verified email only', async () => {
  const env = envOf();
  const a = await memberFor(env, 'google', profile('g1', 'khen@example.com'), null);
  assert.equal(await memberFor(env, 'google', profile('g1', 'khen@example.com'), null), a, 'the same provider account again');
  assert.equal(await memberFor(env, 'github', profile('h1', 'khen@example.com'), null), a, 'a second provider with the same verified email');
  const b = await memberFor(env, 'apple', profile('a1', null), null);
  assert.notEqual(b, a, 'no verified email: a new member');
  assert.equal(await memberFor(env, 'apple', profile('a2', null), a), a, 'signed in already: linked to that member');
  await assert.rejects(memberFor(env, 'apple', profile('a1', null), a), (err) => err.code === 'linked_elsewhere');

  env.APP.raw.exec(`INSERT INTO settings (key, value) VALUES ('signup.open', '"off"')`);
  await assert.rejects(memberFor(env, 'google', profile('g9', 'new@example.com'), null), (err) => err.code === 'signups_closed');
  env.APP.raw.exec(`UPDATE users SET status = 'suspended' WHERE id = ${a}`);
  await assert.rejects(memberFor(env, 'google', profile('g1', 'khen@example.com'), null), (err) => err.code === 'suspended');
});

test('a session is a cookie whose token is stored only as a hash, and ends at sign-out', async () => {
  const env = envOf();
  const id = await memberFor(env, 'google', profile('g1', 'khen@example.com'), null);
  const set = await startSession(env, id);
  assert.match(set, /^__Host-ls_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000$/);
  const cookie = cookieOf(set);
  const stored = env.APP.raw.prepare('SELECT id_hash FROM sessions').get().id_hash;
  assert.match(stored, /^[0-9a-f]{64}$/);
  assert.ok(!cookie.includes(stored));

  const me = await (await call(env, '/api/me', { headers: { cookie } })).json();
  assert.equal(me.member.email, 'khen@example.com');
  assert.deepEqual(me.member.providers, ['google']);

  assert.equal((await call(env, '/api/auth/signout', { method: 'POST', headers: { cookie } })).status, 403, 'not from another site');
  const out = await call(env, '/api/auth/signout', { method: 'POST', headers: own(cookie) });
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
  assert.deepEqual(await (await call(env, '/api/me', { headers: { cookie } })).json(), { member: null });
});

test('the app links through the website with a code, and its token signs it in', async () => {
  const env = envOf();
  const id = await memberFor(env, 'google', profile('g1', 'khen@example.com'), null);
  const cookie = cookieOf(await startSession(env, id));
  const app = { 'x-laisiangtho-app': 'android/26.10.18+1', 'content-type': 'application/json' };

  assert.equal((await call(env, '/api/link/start', { method: 'POST', headers: own() })).status, 403, 'only the app starts a link');
  const started = await (await call(env, '/api/link/start', { method: 'POST', headers: app })).json();
  assert.match(started.user_code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(started.url, `${SITE}/link?code=${started.user_code}`);
  const poll = () => call(env, '/api/link/poll', { method: 'POST', headers: app, body: JSON.stringify({ device_code: started.device_code }) }).then((r) => r.json());
  assert.deepEqual(await poll(), { status: 'pending' });

  const seen = await (await call(env, `/api/link/code/${started.user_code}`, { headers: { cookie } })).json();
  assert.equal(seen.device, 'android');
  assert.equal((await call(env, `/api/link/code/${started.user_code}`, { method: 'POST', headers: { ...app, cookie }, body: '{"approve":true}' })).status, 403, 'approved on the site, not by the app');
  assert.equal((await call(env, `/api/link/code/${started.user_code}`, { method: 'POST', headers: own(cookie), body: '{"approve":true}' })).status, 200);

  const answer = await poll();
  assert.equal(answer.status, 'approved');
  assert.deepEqual(await poll(), { status: 'expired' }, 'a token is given once');
  const bearer = { authorization: `Bearer ${answer.token}` };
  assert.equal((await (await call(env, '/api/me', { headers: bearer })).json()).member.id, id);

  const listed = await (await call(env, '/api/devices', { headers: { cookie } })).json();
  assert.equal(listed.devices.length, 1);
  assert.equal((await call(env, `/api/devices/${listed.devices[0].id}/remove`, { method: 'POST', headers: own(cookie) })).status, 200);
  assert.deepEqual(await (await call(env, '/api/me', { headers: bearer })).json(), { member: null }, 'removed: the app is signed out');
});

test('admins suspend members; only owners give levels; the site keeps an owner', async () => {
  const env = envOf();
  const owner = await memberFor(env, 'google', profile('g1', 'owner@example.com', 'Owner'), null);
  const admin = await memberFor(env, 'google', profile('g2', 'admin@example.com', 'Admin'), null);
  const member = await memberFor(env, 'google', profile('g3', 'member@example.com', 'Member'), null);
  env.APP.raw.exec(`UPDATE users SET role = 'owner' WHERE id = ${owner}; UPDATE users SET role = 'admin' WHERE id = ${admin}`);
  const as = async (id) => cookieOf(await startSession(env, id));
  const post = async (who, id, data) => call(env, `/api/members/${id}`, { method: 'POST', headers: own(await as(who)), body: JSON.stringify(data) });

  assert.equal((await call(env, '/api/members', { headers: { cookie: await as(member) } })).status, 403);
  const list = await (await call(env, '/api/members', { headers: { cookie: await as(admin) } })).json();
  assert.deepEqual(list.members.map((m) => m.name), ['Member', 'Admin', 'Owner']);

  const memberSession = await as(member);
  assert.equal((await post(admin, member, { status: 'suspended' })).status, 200);
  assert.deepEqual(await (await call(env, '/api/me', { headers: { cookie: memberSession } })).json(), { member: null }, 'suspended: signed out everywhere');
  assert.equal((await post(admin, member, { role: 'admin' })).status, 403, 'admins give no levels');
  assert.equal((await post(admin, owner, { status: 'suspended' })).status, 403, 'admins suspend members only');
  assert.equal((await post(owner, owner, { role: 'admin' })).status, 403, 'nobody changes their own level');

  assert.equal((await post(owner, admin, { role: 'owner' })).status, 200);
  assert.equal(env.APP.raw.prepare('SELECT count(*) AS n FROM role_grants WHERE user_id = ? AND granted_by = ?').get(admin, owner).n, 1, 'the grant is kept with who made it');
  assert.equal((await post(admin, owner, { role: 'member' })).status, 200, 'an owner may take another owner\'s level');
  assert.equal((await post(owner, admin, { role: 'member' })).status, 403, 'a former owner gives no levels');
});

test('a member deletes their own account, from the site or the app, with everything kept with it', async () => {
  const env = envOf();
  env.APP.raw.exec('PRAGMA foreign_keys = ON');
  const owner = await memberFor(env, 'google', profile('g1', 'owner@example.com', 'Owner'), null);
  const member = await memberFor(env, 'google', profile('g2', 'member@example.com', 'Member'), null);
  await memberFor(env, 'apple', profile('a2', 'member@example.com', 'Member'), member);
  env.APP.raw.exec(`UPDATE users SET role = 'owner' WHERE id = ${owner}`);
  const as = async (id) => cookieOf(await startSession(env, id));
  const ownerCookie = await as(owner);
  const third = await memberFor(env, 'github', profile('h3', 'third@example.com', 'Third'), null);
  const del = async (cookie, confirm) => call(env, '/api/account/delete', { method: 'POST', headers: own(cookie), body: JSON.stringify({ confirm }) });

  assert.equal((await call(env, '/api/account/delete', { method: 'POST', headers: own(), body: '{"confirm":"x"}' })).status, 401, 'signed in only');
  const cookie = await as(member);
  const other = await as(member);
  assert.equal((await del(cookie, 'someone@example.com')).status, 400, 'the account\'s own email confirms it');
  assert.equal((await del(ownerCookie, 'owner@example.com')).status, 409, 'the only owner stays');

  // A second owner, who gives a level and then goes: the record of the level
  // stays, without the name.
  assert.equal((await call(env, `/api/members/${member}`, { method: 'POST', headers: own(ownerCookie), body: '{"role":"owner"}' })).status, 200);
  assert.equal((await call(env, `/api/members/${third}`, { method: 'POST', headers: own(cookie), body: '{"role":"admin"}' })).status, 200);
  const gone = await del(cookie, ' Member@Example.com ');
  assert.equal(gone.status, 200);
  assert.match(gone.headers.get('set-cookie'), /Max-Age=0/);
  for (const table of ['users WHERE id = ?', 'identities WHERE user_id = ?', 'sessions WHERE user_id = ?', 'role_grants WHERE user_id = ?']) {
    assert.equal(env.APP.raw.prepare(`SELECT count(*) AS n FROM ${table}`).get(member).n, 0, table);
  }
  assert.deepEqual(await (await call(env, '/api/me', { headers: { cookie: other } })).json(), { member: null }, 'signed out everywhere');
  assert.deepEqual({ ...env.APP.raw.prepare('SELECT role, granted_by FROM role_grants WHERE user_id = ?').get(third) }, { role: 'admin', granted_by: null });
  assert.equal((await (await call(env, '/api/me', { headers: { cookie: ownerCookie } })).json()).member.id, owner, 'nobody else');
});

test('the API refuses, by name, what it cannot do', async () => {
  const bare = { ASSETS: files, ENV_NAME: 'beta' };
  const missing = await call(bare, '/api/me');
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).error.message, /database \(binding APP\) is missing/);
  assert.equal((await call(bare, '/health')).status, 200, 'the site itself works without accounts');
  assert.equal((await (await call(bare, '/health')).json()).accounts, false);

  const env = envOf();
  assert.equal((await call(env, '/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403, 'a write from elsewhere');
  assert.equal((await call(env, '/api/settings')).status, 401);
  assert.equal((await call(env, '/api/nothing')).status, 404);
  assert.equal(await (await call(env, '/link?code=ABCD-EFGH')).text(), 'file /', '/link is the app\'s page');
  assert.deepEqual((await (await call(env, '/api/site')).json()).signin, [], 'no provider configured, none offered');
});

test('sign-in starts at the provider with a state cookie, and failures come back to the page', async () => {
  const env = envOf({ GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 's' });
  assert.deepEqual((await (await call(env, '/api/site')).json()).signin, ['google']);
  const start = await call(env, '/api/auth/google/start?return=/%23/1/1', { redirect: 'manual' });
  assert.equal(start.status, 302);
  const to = new URL(start.headers.get('location'));
  assert.equal(to.origin + to.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(to.searchParams.get('redirect_uri'), `${SITE}/api/auth/google/callback`);
  assert.equal(to.searchParams.get('code_challenge_method'), 'S256');
  assert.match(start.headers.get('set-cookie'), /^__Host-ls_oauth=/);

  const github = await call(env, '/api/auth/github/start', { redirect: 'manual' });
  assert.equal(github.headers.get('location'), '/?account=not_configured&missing=GITHUB_CLIENT_ID');
  const late = await call(env, '/api/auth/google/callback?code=x&state=y', { redirect: 'manual' });
  assert.equal(late.headers.get('location'), '/?account=expired');

  assert.equal(safeReturn('/#/1/1'), '/#/1/1');
  for (const bad of [null, 'https://evil.example', '//evil.example', '/api/me', '/\\evil']) assert.equal(safeReturn(bad), '/');
});

test('the first owner is made by email from the command line, and nothing else gets through', () => {
  assert.match(grantSql('Khen@Example.com', 'owner'), /UPDATE users SET role = 'owner' WHERE email = 'khen@example\.com';/);
  assert.throws(() => grantSql("x'; DROP TABLE users; --@a.bc", 'owner'), /not an email address/);
  assert.throws(() => grantSql('a@b.co', 'king'), /--role must be one of member, admin, owner/);
});
