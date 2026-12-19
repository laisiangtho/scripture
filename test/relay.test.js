/**
 * Translation files fetched for the web app's pages: the Worker's relay
 * (worker/routes/relay.js) and the web app's use of it (services/sources.js).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import worker from '../worker/index.js';
import { memberFor } from '../worker/routes/auth.js';
import { relay, RELAY_CACHE_SECONDS, RELAY_MAX_BYTES } from '../worker/routes/relay.js';
import { startSession } from '../worker/lib/session.js';
import { createSources } from '../app/services/sources.js';
import { d1 } from './d1.js';

const SITE = 'https://beta.laisiangtho.com';
const ZIP = 'https://ebible.org/Scriptures/engkjv_usfx.zip';
const limiter = (allow = 100) => ({ async limit() { allow -= 1; return { success: allow >= 0 }; } });
const own = { 'sec-fetch-site': 'same-origin' };
const ask = (url, headers = own) => new Request(`${SITE}/api/fetch?url=${encodeURIComponent(url)}`, { headers });
const file = (body = 'PK..', type = 'application/zip', more = {}) => new Response(body, { headers: { 'content-type': type, ...more } });

/** A fetcher that answers from `routes` by address and keeps what it was asked. */
function upstream(routes) {
  const asked = [];
  const fetcher = async (url, init) => {
    asked.push({ url, init });
    const answer = routes[url];
    if (!answer) return new Response('missing', { status: 404 });
    return typeof answer === 'function' ? answer() : answer.clone();
  };
  return { fetcher, asked };
}

test('relay: eBible.org for anyone, from the site’s own pages, kept by Cloudflare for a day', async () => {
  const env = { RATE_FETCH: limiter() };
  const { fetcher, asked } = upstream({ [ZIP]: file('PK-data') });
  const res = await relay(ask(ZIP), env, fetcher);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'PK-data');
  assert.equal(res.headers.get('content-type'), 'application/zip');
  assert.equal(res.headers.get('x-relayed-from'), 'ebible.org');
  assert.equal(res.headers.get('content-disposition'), 'attachment', 'never shown as a page of this site');
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
  assert.equal(asked[0].init.cf.cacheTtlByStatus['200-299'], RELAY_CACHE_SECONDS);
  assert.equal(asked[0].init.headers.cookie, undefined, 'nothing of the reader is sent on');

  // Older browsers send no Sec-Fetch-Site: the Referer then says where from.
  assert.equal((await relay(ask(ZIP, { referer: `${SITE}/library` }), env, fetcher)).status, 200);
});

test('relay: refused for other sites’ pages, plain http, and pages', async () => {
  const env = { RATE_FETCH: limiter() };
  const { fetcher } = upstream({
    [ZIP]: file(),
    'https://ebible.org/index.html': file('<html>', 'text/html'),
  });
  const status = async (req) => (await relay(req, env, fetcher).catch((e) => e)).status;
  assert.equal(await status(ask(ZIP, { 'sec-fetch-site': 'cross-site' })), 403);
  assert.equal(await status(ask(ZIP, { referer: 'https://elsewhere.example/' })), 403);
  assert.equal(await status(ask(ZIP, {})), 403, 'no sign of where from');
  assert.equal(await status(ask('http://ebible.org/Scriptures/x.zip')), 400);
  assert.equal(await status(ask('https://user:pw@ebible.org/x.zip')), 400);
  assert.equal(await status(ask('https://ebible.org:8443/x.zip')), 400);
  assert.equal(await status(ask('https://ebible.org/index.html')), 400, 'a page is not a translation file');
  assert.equal(await status(new Request(`${SITE}/api/fetch`, { headers: own })), 400, 'no address');
  assert.equal(await status(new Request(`${SITE}/api/fetch?url=${encodeURIComponent(ZIP)}`, { method: 'POST', headers: { ...own, origin: SITE } })), 405);
});

test('relay: the source’s status comes back as its own, and too large is refused', async () => {
  const env = { RATE_FETCH: limiter() };
  const big = 'https://ebible.org/Scriptures/big_usfx.zip';
  const { fetcher } = upstream({ [big]: file('x', 'application/zip', { 'content-length': String(RELAY_MAX_BYTES + 1) }) });
  const gone = await relay(ask('https://ebible.org/Scriptures/none.zip'), env, fetcher);
  assert.equal(gone.status, 502);
  assert.deepEqual((await gone.json()).error, { code: 'upstream', status: 404, message: 'ebible.org answered with HTTP 404' });
  assert.equal((await relay(ask(big), env, fetcher).catch((e) => e)).status, 400);
});

test('relay: a length is passed on only for a body sent as it came', async () => {
  const env = { RATE_FETCH: limiter() };
  const plain = 'https://ebible.org/Scriptures/plain_usfx.zip';
  const packed = 'https://ebible.org/Scriptures/packed.json';
  const { fetcher } = upstream({
    [plain]: file('abcdef', 'application/zip', { 'content-length': '6' }),
    // As a compressed answer reaches a Worker: unpacked, its headers still the compressed ones.
    [packed]: file('{"a":"unpacked, and longer than it says"}', 'application/json', { 'content-length': '9', 'content-encoding': 'gzip' }),
  });
  assert.equal((await relay(ask(plain), env, fetcher)).headers.get('content-length'), '6');
  const answer = await relay(ask(packed), env, fetcher);
  assert.equal(answer.headers.get('content-length'), null, 'the compressed size is not the size of what is sent');
  assert.equal(await answer.text(), '{"a":"unpacked, and longer than it says"}');
});

test('relay: redirects are followed and checked again, at most three', async () => {
  const env = { RATE_FETCH: limiter() };
  const moved = (to) => () => new Response(null, { status: 302, headers: { location: to } });
  const { fetcher } = upstream({
    'https://ebible.org/a.zip': moved('https://www.ebible.org/b.zip'),
    'https://www.ebible.org/b.zip': file('B'),
    'https://ebible.org/away.zip': moved('https://elsewhere.example/c.zip'),
    'https://ebible.org/loop.zip': moved('https://ebible.org/loop.zip'),
  });
  assert.equal(await (await relay(ask('https://ebible.org/a.zip'), env, fetcher)).text(), 'B');
  assert.equal((await relay(ask('https://ebible.org/away.zip'), env, fetcher).catch((e) => e)).status, 401, 'leaving the sources needs an account');
  assert.equal((await relay(ask('https://ebible.org/loop.zip'), env, fetcher).catch((e) => e)).status, 400);
});

test('relay: any other site for signed-in members only; everyone is rate limited', async () => {
  const env = { APP: d1(), RATE_FETCH: limiter(), ASSETS: { fetch: async () => new Response('file') } };
  const other = 'https://bibles.example/mine.json';
  const { fetcher } = upstream({ [other]: file('{}', 'application/json') });
  const refused = await relay(ask(other), env, fetcher).catch((e) => e);
  assert.equal(refused.status, 401);
  assert.match(refused.message, /Sign in to download from bibles\.example/);

  const id = await memberFor(env, 'google', { id: 'g1', name: 'M', email: 'm@example.com', avatar: null }, null);
  const cookie = (await startSession(env, id)).split(';')[0];
  assert.equal((await relay(ask(other, { ...own, cookie }), env, fetcher)).status, 200);

  const busy = await relay(ask(ZIP), { RATE_FETCH: limiter(0) }, fetcher).catch((e) => e);
  assert.equal(busy.status, 429);
  assert.match((await relay(ask(ZIP), {}, fetcher).catch((e) => e)).message, /RATE_FETCH is missing/);
});

test('relay: answered by the Worker at /api/fetch, with no database', async () => {
  const env = { RATE_FETCH: limiter(), ASSETS: { fetch: async () => new Response('file') } };
  const res = await worker.fetch(new Request(`${SITE}/api/fetch`, { headers: own }), env);
  assert.equal(res.status, 400);
  assert.match((await res.json()).error.message, /url is required/);
});

/** The web app's sources service, with the page's fetch replaced. */
function webSources(answer, config = {}) {
  const asked = [];
  const saved = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    asked.push({ url: String(url), mode: init.mode ?? 'cors' });
    return answer(String(url), init);
  };
  const sources = createSources({ store: {}, platform: { capabilities: {} }, config: { relayUrl: '/api/fetch', ...config } });
  return { sources, asked, done: () => { globalThis.fetch = saved; } };
}
const relayed = (body, type = 'application/zip') => new Response(body, { headers: { 'content-type': type, 'x-relayed-from': 'x' } });
const refusal = (code, message, more = {}) => new Response(JSON.stringify({ error: { code, message, ...more } }), { status: code === 'upstream' ? 502 : 401, headers: { 'content-type': 'application/json' } });

test('web: eBible.org goes straight to the relay', async () => {
  const { sources, asked, done } = webSources((url) => (url.startsWith('/api/fetch') ? relayed('PK') : Promise.reject(new TypeError('cors'))));
  try {
    const got = await sources.download(ZIP, 'KJV');
    assert.equal(got.text(), 'PK');
    assert.deepEqual(asked.map((a) => a.url), [`/api/fetch?url=${encodeURIComponent(ZIP)}`]);
  } finally {
    done();
  }
});

test('web: another site is tried directly, and through the relay once it refuses', async () => {
  const other = 'https://bibles.example/mine.json';
  const { sources, asked, done } = webSources((url, init) => {
    if (url.startsWith('/api/fetch')) return relayed('{}', 'application/json');
    if (init.mode === 'no-cors') return new Response(null);
    return Promise.reject(new TypeError('Failed to fetch'));
  });
  try {
    assert.equal((await sources.download(other, 'Mine')).text(), '{}');
    assert.deepEqual(asked.map((a) => a.mode), ['cors', 'no-cors', 'cors']);
  } finally {
    done();
  }
});

test('web: what the relay says comes back as a code the Library words', async () => {
  const other = 'https://bibles.example/mine.json';
  let next;
  const { sources, done } = webSources((url, init) => {
    if (url.startsWith('/api/fetch')) return next();
    if (init.mode === 'no-cors') return new Response(null);
    return Promise.reject(new TypeError('Failed to fetch'));
  });
  try {
    next = () => refusal('unauthorized', 'Sign in to download from bibles.example on the web');
    assert.equal((await sources.download(other, 'Mine').catch((e) => e)).code, 'signin');
    next = () => refusal('upstream', 'x', { status: 404 });
    const gone = await sources.download(ZIP, 'KJV').catch((e) => e);
    assert.deepEqual([gone.code, gone.status], ['status', 404]);
    next = () => new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'Too many' } }), { status: 429, headers: { 'content-type': 'application/json' } });
    assert.equal((await sources.download(ZIP, 'KJV').catch((e) => e)).code, 'busy');
    // A site without the Worker answers with its page: the direct download's reason stands.
    next = () => new Response('<html>', { headers: { 'content-type': 'text/html' } });
    assert.equal((await sources.download(other, 'Mine').catch((e) => e)).code, 'cors');
  } finally {
    done();
  }
});

test('apps never use the relay', async () => {
  const sources = createSources({
    store: {},
    platform: { capabilities: { fetchBytes: async () => ({ bytes: new Uint8Array([80, 75]), type: 'application/zip' }) } },
    config: { relayUrl: '/api/fetch' },
  });
  const saved = globalThis.fetch;
  globalThis.fetch = () => assert.fail('the page’s fetch is not used in the app');
  try {
    assert.equal((await sources.download(ZIP, 'KJV')).bytes.byteLength, 2);
  } finally {
    globalThis.fetch = saved;
  }
});
