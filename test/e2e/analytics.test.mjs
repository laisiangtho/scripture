/**
 * Google Analytics: asked first where the site says the law asks, loaded
 * only after the answer; on without asking elsewhere. The app is served at
 * the beta site's address, as analytics runs only on the site's own hosts,
 * and Google's script is a stand-in.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { available, launch } from './harness.mjs';

test('usage statistics: asked where the law asks, and only loaded after a yes', { skip: !(await available()) }, async () => {
  const app = await launch({ viewport: { width: 390, height: 844 }, phone: true });
  const { page } = app;
  const ctx = page.context();
  let consent = true; let tag = 0;
  // The app counts nothing in a browser driven by a script; this one says it is not.
  await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  await ctx.route('https://www.googletagmanager.com/**', (r) => { tag += 1; r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.__tag = true;' }); });
  await ctx.route(/beta\.laisiangtho\.com\/api\//, (r) => {
    const p = new URL(r.request().url()).pathname;
    const body = p === '/api/site' ? { signin: [], contact: true, consent } : p === '/api/me' ? { member: null } : { ok: true };
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await ctx.route(/beta\.laisiangtho\.com\/(?!api\/)/, async (r) => {
    const u = new URL(r.request().url());
    const res = await fetch(app.origin + u.pathname + u.search);
    r.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
  });
  await page.goto('https://beta.laisiangtho.com/');
  await page.waitForSelector('.consent', { timeout: 20000 });
  assert.equal(tag, 0, 'nothing loaded before the answer');
  await page.locator('.consent .btn.primary').click();
  await page.waitForFunction(() => window.__tag === true);
  const layer = await page.evaluate(() => window.dataLayer.map((a) => [...a][0] + ':' + JSON.stringify([...a][1]).slice(0, 60)));
  assert.ok(layer.some((x) => x.startsWith('event:"page_view"')));
  // Not asked where not required: on without a card.
  await page.evaluate(() => localStorage.clear());
  consent = false; tag = 0;
  await page.reload();
  await page.waitForFunction(() => window.__tag === true, null, { timeout: 20000 });
  assert.equal(await page.locator('.consent').count(), 0);
  await app.close();
});
