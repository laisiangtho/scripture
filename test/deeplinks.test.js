/**
 * Links into the app: passages by readable address (shared/passagepath.js),
 * the Worker that answers them with what a link preview reads, the files a
 * phone asks before it opens them in the app (worker/routes/applinks.js), and
 * the app's own list of those addresses (tauri.conf.json) kept in step.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { createPassagePaths, slugOf } from '../shared/passagepath.js';
import worker from '../worker/index.js';
import { ANDROID_PACKAGE, APP_PATHS, IOS_BUNDLE } from '../worker/routes/applinks.js';
import { servedBySite } from '../app/shell/entry.js';

const root = (path) => new URL(`../${path}`, import.meta.url);
const category = JSON.parse(readFileSync(root('public/category.json'), 'utf8'));
const paths = createPassagePaths(category.book.map((b) => ({ id: b.id, name: b.info.name, abbr: b.info.abbr, chapters: b.clue.c, verses: b.clue.v })));

test('a passage by its English name, read back however it is written', () => {
  assert.equal(slugOf('Song of Solomon'), 'song-of-solomon');
  assert.equal(paths.pathOf({ book: 43, chapter: 3, verse: 16 }), '/john/3/16');
  assert.equal(paths.pathOf({ book: 43, chapter: 3, verse: 16, to: 18 }), '/john/3/16-18');
  assert.equal(paths.pathOf({ book: 9, chapter: 17 }), '/1-samuel/17');
  assert.equal(paths.pathOf({ book: 19, chapter: 23 }), '/psalm/23');
  for (const [path, want] of [
    ['/john/3/16', { book: 43, chapter: 3, verse: 16, to: null }],
    ['/john/3/16-18', { book: 43, chapter: 3, verse: 16, to: 18 }],
    ['/John/3:16', { book: 43, chapter: 3, verse: 16, to: null }],
    ['/john/3/', { book: 43, chapter: 3, verse: null, to: null }],
    ['/john', { book: 43, chapter: 1, verse: null, to: null }],
    ['/psalms/23', { book: 19, chapter: 23, verse: null, to: null }],
    ['/gen/1/1', { book: 1, chapter: 1, verse: 1, to: null }],
    ['/43/3/16', { book: 43, chapter: 3, verse: 16, to: null }],
    ['/song-of-solomon/2', { book: 22, chapter: 2, verse: null, to: null }],
    ['/john/99/1', { book: 43, chapter: 21, verse: 1, to: null }],
    ['/john/3/99', { book: 43, chapter: 3, verse: 36, to: null }],
  ]) assert.deepEqual(paths.read(path), want, path);
  for (const path of ['/', '/link', '/contact', '/account', '/api/me', '/assets/index.js', '/johnny/3', '/john/3/16/4', '/%E0%A4']) {
    assert.equal(paths.read(path), null, path);
  }
  assert.equal(new Set(paths.slugs).size, 66, 'every book its own address');
});

const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="description" content="the app"><title>Lai Siangtho</title><link rel="icon" href="./icons/icon.svg"><script type="module" src="./assets/index-1.js"></script></head><body></body></html>`;
const env = (extra = {}) => ({ ASSETS: { fetch: async (r) => (new URL(r.url).pathname === '/' ? new Response(page, { headers: { 'content-type': 'text/html' } }) : new Response('no', { status: 404 })) }, APPLE_TEAM_ID: 'AY23P8UZ8P', ...extra });
const get = (path, e = env()) => worker.fetch(new Request(`https://beta.laisiangtho.com${path}`), e);

test('the website: a passage page that previews as the passage, its files from the root', async () => {
  const res = await get('/john/3/16-18');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<title>John 3:16–18 · Lai Siangtho<\/title>/);
  assert.match(html, /<meta property="og:title" content="John 3:16–18 · Lai Siangtho">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/beta\.laisiangtho\.com\/john\/3\/16-18">/);
  assert.match(html, /src="\/assets\/index-1\.js"/, 'the page\'s files asked of the root');
  assert.match(html, /href="\/icons\/icon\.svg"/);
  assert.doesNotMatch(html, /="\.\//);

  const other = await get('/jn/3/16?x=1');
  assert.equal(other.status, 301, 'another spelling settles on the passage\'s own address');
  assert.equal(other.headers.get('location'), 'https://beta.laisiangtho.com/john/3/16?x=1');
  assert.equal((await get('/nothing/here')).status, 404, 'what is not a passage is the files\' to answer');
});

test('the website: short invite addresses open the page the invites already use', async () => {
  const g = await get('/g/ABCD2345');
  assert.equal(g.status, 302);
  assert.equal(g.headers.get('location'), 'https://beta.laisiangtho.com/?g=ABCD2345');
  const gi = await get(`/gi/${'t'.repeat(32)}`);
  assert.equal(gi.headers.get('location'), `https://beta.laisiangtho.com/?gi=${'t'.repeat(32)}`);
});

test('what phones ask before opening these in the app', async () => {
  const apple = await (await get('/.well-known/apple-app-site-association')).json();
  const details = apple.applinks.details[0];
  assert.deepEqual(details.appIDs, [`AY23P8UZ8P.${IOS_BUNDLE}`]);
  assert.ok(details.components.some((c) => c['/'] === '/john/*'));
  assert.ok(details.components.some((c) => c['/'] === '/g/*'));
  assert.ok(!details.components.some((c) => c['/'] === '/link' || c['/'] === '/account'), 'the site\'s own pages stay in the browser');

  const none = await get('/.well-known/assetlinks.json');
  assert.equal(none.status, 503, 'no fingerprint, no claim: and it says why');
  assert.match((await none.json()).error.message, /ANDROID_CERT_SHA256 is not set/);
  const print = Array.from({ length: 32 }, () => 'AB').join(':');
  const android = await (await get('/.well-known/assetlinks.json', env({ ANDROID_CERT_SHA256: print }))).json();
  assert.deepEqual(android[0].target, { namespace: 'android_app', package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: [print] });
  assert.equal((await get('/.well-known/assetlinks.json', env({ ANDROID_CERT_SHA256: 'nope' }))).status, 500);
});

test('the app claims the same addresses the site associates with it', () => {
  const conf = JSON.parse(readFileSync(root('targets/tauri/src-tauri/tauri.conf.json'), 'utf8'));
  const links = conf.plugins['deep-link'];
  for (const host of ['laisiangtho.com', 'beta.laisiangtho.com']) {
    const entry = links.mobile.find((m) => m.host === host);
    assert.ok(entry?.appLink, host);
    assert.deepEqual(entry.pathPrefix, APP_PATHS, `${host}: the same list as the Worker's`);
  }
  assert.deepEqual(links.desktop.schemes, ['laisiangtho']);
  assert.equal(JSON.parse(readFileSync(root('targets/tauri/src-tauri/tauri.ios.conf.json'), 'utf8')).identifier, IOS_BUNDLE);
  assert.equal(JSON.parse(readFileSync(root('targets/tauri/src-tauri/tauri.android.conf.json'), 'utf8')).identifier, ANDROID_PACKAGE);
});

test('beta and live name the Android app\'s signing certificate (Play app signing)', () => {
  const toml = readFileSync(root('wrangler.toml'), 'utf8');
  const prints = [...toml.matchAll(/^ANDROID_CERT_SHA256 = "([^"]+)"$/gm)].map((m) => m[1]);
  assert.equal(prints.length, 2, 'set for beta and for live');
  for (const print of prints) assert.match(print, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  assert.equal(new Set(prints).size, 1, 'one app, one key');
});

test('readable addresses only where the website serves the page', () => {
  const at = (href) => new URL(href);
  assert.equal(servedBySite(at('https://laisiangtho.com/')), true);
  assert.equal(servedBySite(at('https://beta.laisiangtho.com/')), true);
  assert.equal(servedBySite(at('http://localhost:8787/')), true);
  assert.equal(servedBySite(at('https://laisiangtho.github.io/scripture/')), false);
  assert.equal(servedBySite(at('http://127.0.0.1:5173/')), false);
  assert.equal(servedBySite(at('tauri://localhost/')), false);
});
