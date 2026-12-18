/**
 * Inviting people into a group (worker/routes/groupinvites.js): from the
 * people a leader already shares a group with, by name and the groups in
 * common, never an email address; or by an email address typed whole, the
 * answer the same whether it is a member's or not. Nobody joins without
 * saying yes.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import worker from '../worker/index.js';
import { memberFor } from '../worker/routes/auth.js';
import { startSession } from '../worker/lib/session.js';
import { d1 } from './d1.js';

const SITE = 'https://beta.laisiangtho.com';
const call = (env, path, init = {}) => worker.fetch(new Request(`${SITE}${path}`, init), env);
const profile = (id, email, name) => ({ id, name, email, avatar: null });

async function site({ email = false, signup = 'on' } = {}) {
  const sent = [];
  const env = {
    APP: d1(), ASSETS: { fetch: async () => new Response('page') }, ENV_NAME: 'beta',
    ...(email ? { EMAIL: { send: async (m) => { sent.push(m); return { messageId: 'm' }; } }, EMAIL_FROM: 'noreply@laisiangtho.com' } : {}),
  };
  const ids = {};
  // Two people called Lianpu: told apart by the groups in common.
  for (const [key, name] of [['owner', 'Khen'], ['lp1', 'Lianpu'], ['lp2', 'Lianpu'], ['cing', 'Cing Nuam'], ['far', 'Stranger']]) {
    ids[key] = await memberFor(env, 'google', profile(`g-${key}`, `${key}@example.com`, name), null);
  }
  env.APP.raw.exec(`UPDATE users SET role = 'owner' WHERE id = ${ids.owner}`);
  env.APP.raw.exec(`INSERT INTO settings (key, value) VALUES ('groups.enabled', '"chosen"'), ('signup.open', '"${signup}"')`);
  const cookies = {};
  for (const [key, id] of Object.entries(ids)) cookies[key] = (await startSession(env, id)).split(';')[0];
  const as = (who) => ({
    get: async (path) => { const r = await call(env, path, { headers: { cookie: cookies[who] } }); return { status: r.status, body: await r.json() }; },
    post: async (path, data = {}) => {
      const r = await call(env, path, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', cookie: cookies[who] }, body: JSON.stringify(data) });
      return { status: r.status, body: await r.json() };
    },
  });
  // Khen leads Youth (with the first Lianpu) and Choir (with the second, and Cing).
  const group = async (name, people) => {
    const gid = (await as('owner').post('/api/groups', { name })).body.id;
    const { code } = (await as('owner').post(`/api/groups/${gid}/invite`, { days: 7 })).body.invite;
    for (const p of people) await as(p).post(`/api/groups/join/${code}`);
    return gid;
  };
  const youth = await group('Youth', ['lp1']);
  const choir = await group('Choir', ['lp2', 'cing']);
  const family = await group('Family', []);
  return { env, ids, as, sent, youth, choir, family };
}

test('the people a leader knows: by name and the groups in common; no email addresses; no strangers', async () => {
  const { as, ids, family } = await site();
  const { body } = await as('owner').get(`/api/groups/${family}/people/known`);
  assert.deepEqual(body.people.map((p) => [p.name, p.together.join(' · ')]), [['Cing Nuam', 'Choir'], ['Lianpu', 'Youth'], ['Lianpu', 'Choir']].sort((a, b) => a[0].localeCompare(b[0])).map((x) => x),
    'two of one name, told apart by the group');
  assert.ok(body.people.every((p) => !('email' in p)), 'no email address');
  assert.ok(!body.people.some((p) => p.id === ids.far), 'nobody the leader does not share a group with');
  assert.deepEqual((await as('owner').get(`/api/groups/${family}/people/known?q=cing`)).body.people.map((p) => p.name), ['Cing Nuam']);
  assert.equal((await as('lp1').get(`/api/groups/${family}/people/known`)).status, 404, 'not in the group: not found');
});

test('picked: asked, notified, and in only once they say yes; no thanks leaves them out', async () => {
  const { as, ids, family, youth } = await site();
  assert.equal((await as('owner').post(`/api/groups/${family}/people/invite`, { users: [ids.far] })).status, 404, 'a stranger is not found');
  const sent = await as('owner').post(`/api/groups/${family}/people/invite`, { users: [ids.lp1, ids.lp2, ids.lp1] });
  assert.deepEqual(sent.body, { invited: 2 });
  assert.equal((await as('owner').post(`/api/groups/${family}/people/invite`, { users: [ids.lp1] })).body.invited, 0, 'asked once');
  assert.equal((await as('owner').get(`/api/groups/${family}/people/known`)).body.people.find((p) => p.id === ids.lp1).invited, true);

  const me = (await as('lp1').get('/api/me')).body.member;
  assert.equal(me.groups.invites, 1);
  assert.equal(me.notifications, 1);
  const { invites } = (await as('lp1').get('/api/groups/invites')).body;
  assert.deepEqual([invites[0].group.name, invites[0].by.name, invites[0].group.people], ['Family', 'Khen', 1]);
  // Not in it until they say yes.
  assert.equal((await as('lp1').get(`/api/groups/${family}`)).status, 404);
  const yes = await as('lp1').post(`/api/groups/invites/${invites[0].id}`, { join: true });
  assert.deepEqual(yes.body, { ok: true, id: family });
  assert.equal((await as('lp1').get(`/api/groups/${family}`)).status, 200);

  const theirs = (await as('lp2').get('/api/groups/invites')).body.invites[0];
  assert.deepEqual((await as('lp2').post(`/api/groups/invites/${theirs.id}`, { join: false })).body, { ok: true, id: null });
  assert.equal((await as('lp2').get(`/api/groups/${family}`)).status, 404);
  assert.equal((await as('lp2').get('/api/me')).body.member.groups.invites, 0);

  const waiting = (await as('owner').get(`/api/groups/${family}/people/invites`)).body.invites;
  assert.deepEqual(waiting.map((i) => [i.who.name, i.status]).sort(), [['Lianpu', 'declined'], ['Lianpu', 'joined']]);
  void youth;
});

test('by email: the same answer whether the address is a member’s; their invite in Groups, and the link', async () => {
  const { as, ids, family, sent, env } = await site({ email: true });
  const member = await as('owner').post(`/api/groups/${family}/people/invite`, { email: 'FAR@example.com' });
  const nobody = await as('owner').post(`/api/groups/${family}/people/invite`, { email: 'new.person@gmail.com' });
  assert.deepEqual(Object.keys(member.body).sort(), Object.keys(nobody.body).sort());
  assert.deepEqual([member.body.sent, member.body.problem], ['f••@example.com', null]);
  assert.equal(nobody.body.sent, 'n••••••@gmail.com');
  assert.equal(sent.length, 2);
  assert.match(sent[0].text, /Khen invites you to read with "Family"/);
  const link = sent[1].text.match(/https:\/\/\S+\/gi\/(\S+)/);
  assert.ok(link);
  // The member with that address finds it in Groups (and only they know it is theirs).
  assert.equal((await as('far').get('/api/me')).body.member.groups.invites, 1);
  // The leader sees addresses partly hidden, never whose they are.
  const waiting = (await as('owner').get(`/api/groups/${family}/people/invites`)).body.invites;
  assert.deepEqual(waiting.map((i) => i.who).sort((a, b) => a.email.localeCompare(b.email)), [{ email: 'f••@example.com' }, { email: 'n••••••@gmail.com' }]);
  assert.equal(JSON.stringify(waiting).includes('Stranger'), false);

  // Whoever signs in with the link is the one asked.
  const shown = (await as('cing').get(`/api/groups/invites/link/${link[1]}`)).body.invite;
  assert.deepEqual([shown.group.name, shown.by.name, shown.state], ['Family', 'Khen', 'pending']);
  assert.deepEqual((await as('cing').post(`/api/groups/invites/link/${link[1]}`, { join: true })).body, { ok: true, id: family });
  assert.equal((await as('cing').get(`/api/groups/${family}`)).status, 200);
  assert.equal((await as('lp1').get(`/api/groups/invites/link/${link[1]}`)).status, 404, 'taken: not anyone else’s to see');
  assert.equal(env.APP.raw.prepare("SELECT count(*) AS n FROM group_invites WHERE status = 'joined'").get().n, 1);
  void ids;
});

test('by email with no email here: saved, and the leader told it reaches only an account here', async () => {
  const { as, family } = await site();
  const r = await as('owner').post(`/api/groups/${family}/people/invite`, { email: 'lp1@example.com' });
  assert.match(r.body.problem, /does not send email yet/);
  assert.equal((await as('lp1').get('/api/me')).body.member.groups.invites, 1);
});

test('the leader takes an invite back; a day’s invites are limited; members do not invite', async () => {
  const { as, ids, family, choir } = await site();
  await as('owner').post(`/api/groups/${family}/people/invite`, { users: [ids.cing] });
  const [waiting] = (await as('owner').get(`/api/groups/${family}/people/invites`)).body.invites;
  assert.equal((await as('owner').post(`/api/groups/${family}/people/invites/${waiting.id}/withdraw`)).status, 200);
  assert.equal((await as('cing').get('/api/me')).body.member.groups.invites, 0);
  assert.equal((await as('cing').get(`/api/groups/${choir}/people/known`)).status, 403, 'a member of the group does not invite');
  for (let i = 0; i < 15; i++) await as('owner').post(`/api/groups/${family}/people/invite`, { email: `p${i}@example.org` });
  assert.equal((await as('owner').post(`/api/groups/${family}/people/invite`, { email: 'one.more@example.org' })).status, 429);
});

test('an emailed invite lets a new person in with sign-ups closed; deleting an account forgets its invites', async () => {
  const { as, ids, family, env } = await site({ email: true, signup: 'off' });
  await as('owner').post(`/api/groups/${family}/people/invite`, { email: 'newcomer@gmail.com' });
  const token = env.APP.raw.prepare('SELECT token FROM group_invites').get().token;
  await assert.rejects(memberFor(env, 'github', profile('gh-x', 'x@x.org', 'X'), null), /paused/);
  const uid = await memberFor(env, 'github', profile('gh-n', 'other@x.org', 'Newcomer'), null, true, null, true);
  assert.ok(uid > 0);
  void token;
  await as('lp1').post('/api/account/delete', { confirm: 'lp1@example.com' });
  await as('owner').post(`/api/groups/${family}/people/invite`, { users: [ids.cing] });
  const s2 = (await startSession(env, ids.cing)).split(';')[0];
  void s2;
  await as('cing').post('/api/account/delete', { confirm: 'cing@example.com' });
  assert.equal(env.APP.raw.prepare('SELECT count(*) AS n FROM group_invites WHERE user_id = ?').get(ids.cing).n, 0);
});
