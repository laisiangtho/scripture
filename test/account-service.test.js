/**
 * The app's view of its account (app/services/account.js): what it concludes
 * from the site's answers, and what it refuses to swallow.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AccountError, createAccount } from '../app/services/account.js';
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
