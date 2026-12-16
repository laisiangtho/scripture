/**
 * The app's view of its account (app/services/account.js): what it concludes
 * from the site's answers, and what it refuses to swallow.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AccountError, createAccount, tokenStore } from '../app/services/account.js';
import { initialOf } from '../app/shell/avatar.js';

const answer = (status, body, json = true) => new Response(json ? JSON.stringify(body) : body, { status, headers: json ? { 'content-type': 'application/json' } : {} });
const site = (routes) => createAccount({ fetch: async (url, init = {}) => {
  const path = new URL(url, 'https://x.test').pathname;
  const found = routes[`${init.method ?? 'GET'} ${path}`] ?? routes[path];
  if (!found) return answer(404, 'not found', false);
  return typeof found === 'function' ? found(init) : found;
} });

test('a site with accounts: who is signed in and what it offers', async () => {
  const account = site({ '/api/site': answer(200, { signin: ['google'] }), '/api/me': answer(200, { member: { id: 1, name: 'Khen', role: 'owner', providers: ['google'] } }) });
  const seen = [];
  account.onChange((m) => seen.push(m?.name ?? null));
  assert.equal((await account.refresh()).name, 'Khen');
  assert.equal(account.available, true);
  assert.deepEqual(account.providers, ['google']);
  assert.deepEqual(seen, ['Khen']);
  assert.equal(account.signInUrl('google', '/?doc=account#/1/1'), '/api/auth/google/start?return=%2F%3Fdoc%3Daccount%23%2F1%2F1');
  assert.throws(() => account.signInUrl('apple'), (e) => e.code === 'not_offered');
});

test('no accounts, no API, or no network: not available, and nothing to say', async () => {
  const noAccounts = site({ '/api/site': answer(503, { error: { code: 'unavailable', message: 'no database' } }) });
  assert.equal(await noAccounts.refresh(), null);
  assert.equal(noAccounts.available, false);

  const noApi = site({});
  assert.equal(await noApi.refresh(), null, 'a plain file server answers 404 with no JSON');
  assert.equal(noApi.available, false);

  const offline = createAccount({ fetch: async () => { throw new TypeError('Failed to fetch'); } });
  assert.equal(await offline.refresh(), null);
  assert.equal(offline.available, false);
});

test('an answer the site did give and the app cannot use is an error, with its code', async () => {
  const broken = site({ '/api/site': answer(500, { error: { code: 'internal', message: 'Something went wrong on the server' } }) });
  await assert.rejects(broken.refresh(), (e) => e instanceof AccountError && e.code === 'internal' && e.status === 500);
  const forbidden = site({ '/api/site': answer(200, { signin: [] }), '/api/me': answer(200, { member: null }), 'POST /api/auth/signout': answer(403, { error: { code: 'forbidden', message: 'Sign out from this site or the app.' } }) });
  await forbidden.refresh();
  await assert.rejects(forbidden.signOut(), /Sign out from this site/);
});

test('the initial is the first letter as the script writes it', () => {
  assert.equal(initialOf('khen solomon'), 'K');
  assert.equal(initialOf('  ø '), 'Ø');
  assert.equal(initialOf(''), '?');
  assert.equal(initialOf('ကျွန်'), 'ကျွ', 'a Burmese syllable is one letter to the eye');
});

// ------------------------------------------------------------ an app: linked

/** A storage the size of what tokenStore needs. */
const storage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

test('an app is linked by a code, keeps the token it is handed, and sends it', async () => {
  const kept = storage();
  const sent = [];
  const TOKEN = 'tok_abcdefghijklmnopqrstuvwxyz';
  let polls = 0;
  const routes = {
    'GET /api/site': () => answer(200, { signin: ['google'] }),
    'GET /api/me': (init) => answer(200, { member: init.token === TOKEN ? { id: 1, name: 'Khen', role: 'member', providers: ['google'] } : null }),
    'POST /api/link/start': () => answer(200, { device_code: 'd'.repeat(30), user_code: 'ACDE-FGHJ', url: 'https://x.test/link?code=ACDE-FGHJ', expires_in: 600, interval: 4 }),
    'POST /api/link/poll': (init) => {
      assert.deepEqual(JSON.parse(init.body), { device_code: 'd'.repeat(30) });
      return answer(200, ++polls < 2 ? { status: 'pending' } : { status: 'approved', token: TOKEN });
    },
    'POST /api/auth/signout': () => answer(200, { ok: true }),
  };
  const account = createAccount({
    apiBase: 'https://x.test',
    tokens: tokenStore(kept),
    fetch: async (url, init = {}) => {
      sent.push({ path: new URL(url).pathname, token: init.token, credentials: init.credentials });
      return routes[`${init.method ?? 'GET'} ${new URL(url).pathname}`](init);
    },
  });
  assert.equal(account.app, true);
  assert.equal(account.siteUrl('/privacy'), 'https://x.test/privacy');
  assert.equal(await account.refresh(), null, 'not linked yet');

  const started = await account.startLink();
  assert.equal(started.user_code, 'ACDE-FGHJ');
  assert.equal(await account.pollLink(started.device_code), 'pending');
  assert.equal(kept.getItem('laisiangtho:app-token'), null);
  assert.equal(await account.pollLink(started.device_code), 'approved');
  assert.equal(kept.getItem('laisiangtho:app-token'), TOKEN);
  assert.equal(account.member.name, 'Khen', 'the member is read as soon as the app is linked');
  assert.equal(sent.at(-1).token, TOKEN);
  assert.ok(sent.every((s) => s.credentials === undefined), 'an app sends no cookie');

  await account.signOut();
  assert.equal(kept.getItem('laisiangtho:app-token'), null);
  assert.equal(account.member, null);
});

test('a token the site no longer knows is forgotten; an approval with no token is refused', async () => {
  const kept = storage();
  kept.setItem('laisiangtho:app-token', 'tok_removed_on_the_account_page');
  const gone = createAccount({ apiBase: 'https://x.test', tokens: tokenStore(kept), fetch: async () => answer(401, { error: { code: 'unauthorized', message: 'Sign in first' } }) });
  await assert.rejects(gone.devices(), (e) => e.code === 'unauthorized');
  assert.equal(kept.getItem('laisiangtho:app-token'), null);

  const broken = createAccount({ apiBase: 'https://x.test', tokens: tokenStore(storage()), fetch: async () => answer(200, { status: 'approved' }) });
  await assert.rejects(broken.pollLink('d'.repeat(30)), (e) => e.code === 'bad_answer');
});

test('the website does not link itself, and answers an app\'s code', async () => {
  const asked = [];
  const account = site({
    'GET /api/link/code/ACDE-FGHJ': () => answer(200, { code: 'ACDE-FGHJ', device: 'android' }),
    'POST /api/link/code/ACDE-FGHJ': (init) => { asked.push(JSON.parse(init.body)); return answer(200, { ok: true }); },
  });
  assert.equal(account.app, false);
  await assert.rejects(account.startLink(), (e) => e.code === 'not_an_app');
  assert.equal((await account.linkRequest('ACDE-FGHJ')).device, 'android');
  await account.answerLink('ACDE-FGHJ', true);
  await account.answerLink('ACDE-FGHJ', 'yes');
  assert.deepEqual(asked, [{ approve: true }, { approve: false }], 'only true approves');
});

test('an app signed in as a test account keeps its own token, and goes back to it; also when the 12 hours run out', async () => {
  const kept = storage();
  const OWN = 'own_abcdefghijklmnopqrstuvwxyz';
  const TEST = 'test_abcdefghijklmnopqrstuvwxy';
  const TEST2 = 'test2_abcdefghijklmnopqrstuvw';
  kept.setItem('laisiangtho:app-token', OWN);
  const live = new Set([OWN, TEST, TEST2]);
  const who = { [OWN]: { id: 1, name: 'Khen', role: 'owner' }, [TEST]: { id: 5, name: 'Test Ben', role: 'member', acting: { id: 1, name: 'Khen' } }, [TEST2]: { id: 6, name: 'Test Cia', role: 'member', acting: { id: 1, name: 'Khen' } } };
  const routes = {
    'GET /api/site': () => answer(200, { signin: ['google'] }),
    'GET /api/me': (init) => answer(200, { member: live.has(init.token) ? who[init.token] : null }),
    'POST /api/members/5/act': () => answer(200, { ok: true, token: TEST }),
    'POST /api/members/6/act': () => answer(200, { ok: true, token: TEST2 }),
    'POST /api/auth/back': (init) => { live.delete(init.token); return answer(200, { ok: true }); },
  };
  const account = createAccount({
    apiBase: 'https://x.test',
    tokens: tokenStore(kept),
    fetch: async (url, init = {}) => routes[`${init.method ?? 'GET'} ${new URL(url).pathname}`](init),
  });
  await account.refresh();
  await account.testing.signInAs(5);
  assert.equal(account.member.name, 'Test Ben');
  await account.testing.signInAs(6);
  assert.equal(account.member.name, 'Test Cia');
  assert.equal(kept.getItem('laisiangtho:app-token:back'), OWN, 'the first token is the way back');
  await account.goBack();
  assert.equal(account.member.name, 'Khen');
  assert.equal(kept.getItem('laisiangtho:app-token'), OWN);
  assert.equal(kept.getItem('laisiangtho:app-token:back'), null);
  assert.ok(!live.has(TEST2), 'the test account’s session ended');

  // The test session runs out: the next look finds the app's own again.
  await account.testing.signInAs(5);
  live.delete(TEST);
  await account.refresh();
  assert.equal(account.member.name, 'Khen');
  assert.equal(kept.getItem('laisiangtho:app-token:back'), null);
});
