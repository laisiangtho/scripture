/**
 * The website's Worker and its configuration: what the Worker answers, the
 * headers each environment's files get, and that live cannot be deployed by
 * a push alone.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { VERSION } from '../app/version.js';
import worker from '../worker/index.js';
import { headersFor } from '../scripts/web-headers.mjs';
import { root } from './helpers.js';

const files = { fetch: async (request) => new Response(`file ${new URL(request.url).pathname}`) };
const ask = (path, init) => worker.fetch(new Request(`https://beta.laisiangtho.com${path}`, init), { ASSETS: files, ENV_NAME: 'beta' });

test('the Worker reports its build and environment at /health', async () => {
  const response = await ask('/health');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { ok: true, version: VERSION, env: 'beta', accounts: false });
  assert.equal((await ask('/health', { method: 'POST' })).status, 405);
  assert.equal(await (await ask('/link?code=ABCD-EFGH')).text(), 'file /', 'the app\'s page answers /link');
});

test('without its database the API says what is missing; everything else is a file', async () => {
  const api = await ask('/api/me');
  assert.equal(api.status, 503);
  assert.equal((await api.json()).error.code, 'unavailable');
  assert.equal(await (await ask('/index.html')).text(), 'file /index.html');
  assert.equal(await (await ask('/apiary.png')).text(), 'file /apiary.png', 'only /api and /api/… are the API');
});

test('beta is kept out of search results; live is not', () => {
  assert.match(headersFor('beta'), /X-Robots-Tag: noindex/);
  assert.doesNotMatch(headersFor('live'), /noindex/);
  for (const env of ['beta', 'live']) {
    const text = headersFor(env);
    assert.match(text, /^\/\*\n {2}X-Content-Type-Options: nosniff\n {2}X-Frame-Options: DENY/);
    assert.match(text, /\/sw\.js\n {2}Cache-Control: no-cache/, 'a new service worker is seen at once');
    assert.match(text, /\/assets\/\*\n {2}Cache-Control: public, max-age=31536000, immutable/);
  }
  assert.throws(() => headersFor('staging'), /unknown --env staging/);
});

test('each environment is its own Worker on its own domain, and live needs LIVE_ENABLED', () => {
  const toml = readFileSync(root('wrangler.toml'), 'utf8');
  assert.match(toml, /^name = "laisiangtho-local"$/m, 'a deploy without --env never replaces a site');
  assert.match(toml, /\[env\.beta\]\nname = "laisiangtho-beta"[\s\S]*?pattern = "beta\.laisiangtho\.com", custom_domain = true/);
  assert.match(toml, /\[env\.live\]\nname = "laisiangtho-live"[\s\S]*?pattern = "laisiangtho\.com", custom_domain = true/);
  assert.match(toml, /run_worker_first = \["\/health", "\/link", "\/contact", "\/account", "\/api\/\*"\]/);
  for (const env of ['', 'env.beta.', 'env.live.']) {
    assert.match(toml, new RegExp(`\\[\\[${env.replaceAll('.', '\\.')}d1_databases\\]\\]\\nbinding = "APP"\\ndatabase_name = "laisiangtho-app"\\ndatabase_id = "39194ac6-4d2f-40f5-858f-3ea8bb34bead"`), `${env || 'top level'}: the one accounts database`);
  }

  const deploy = readFileSync(root('.github/workflows/deploy.yml'), 'utf8');
  assert.match(deploy, /if: github\.ref == 'refs\/heads\/master' && vars\.LIVE_ENABLED == 'true'/);
  assert.match(deploy, /if: github\.ref == 'refs\/heads\/dev'\n/);
  assert.match(deploy, /node scripts\/web-headers\.mjs --env beta --apply\n[\s\S]*npx wrangler deploy --env beta/);
});
