/**
 * Counting use: Google Analytics is gone, and what it left on a device is
 * removed; the app's own counts go to the site, without asking, unless
 * Settings › Privacy › Send usage counts is off. The app is served at the
 * beta site's address, as a reader's would be.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { available, installFromLibrary, launch } from './harness.mjs';

test('no Google Analytics; the app\'s own counts, and the switch that stops them', { skip: !(await available()) }, async () => {
  const app = await launch({ viewport: { width: 390, height: 844 }, phone: true });
  const { page } = app;
  const ctx = page.context();
  const google = [];
  const pings = [];
  const pulses = [];
  // The app counts nothing in a browser driven by a script; this one says it is not.
  await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  await ctx.route(/google-analytics\.com|googletagmanager\.com/, (r) => { google.push(r.request().url()); r.abort(); });
  await ctx.route(/beta\.laisiangtho\.com\/api\//, (r) => {
    const p = new URL(r.request().url()).pathname;
    if (p === '/api/ping') pings.push(r.request().postDataJSON());
    if (p === '/api/pulse') pulses.push(r.request().postDataJSON());
    const body = p === '/api/site' ? { signin: [], contact: true } : p === '/api/me' ? { member: null } : { ok: true };
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await ctx.route(/beta\.laisiangtho\.com\/(?!api\/)/, async (r) => {
    const u = new URL(r.request().url());
    const res = await fetch(app.origin + u.pathname + u.search);
    r.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
  });
  // What Google Analytics left on a device that ran it.
  await ctx.addCookies([
    { name: '_ga', value: 'GA1.1.123.456', domain: '.laisiangtho.com', path: '/' },
    { name: '_ga_P493VRQXQJ', value: 'GS1.1.789', domain: '.laisiangtho.com', path: '/' },
  ]);
  await page.goto('https://beta.laisiangtho.com/');
  await page.evaluate(() => { localStorage.setItem('laisiangtho:analytics', 'granted'); localStorage.setItem('laisiangtho:analytics-client', '1.2'); });
  await page.reload();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await installFromLibrary(page, 'kjv1611');
  await page.locator('.ph-tab[data-tab="read"]').tap();

  const left = await page.evaluate(() => ({ cookies: document.cookie, keys: Object.keys(localStorage).filter((k) => k.startsWith('laisiangtho:analytics')) }));
  assert.doesNotMatch(left.cookies, /_ga/, 'the cookies are gone');
  assert.deepEqual(left.keys, [], 'and what it kept on the device');
  assert.equal(await page.locator('.consent, .consent-scrim').count(), 0, 'nothing asked');

  // The day's count, and a pulse, as the app comes up.
  for (let i = 0; i < 40 && !(pings.length && pulses.length); i += 1) await page.waitForTimeout(250);
  assert.equal(pings.length, 1, 'one count a day');
  assert.equal(pings[0].first, true, 'the device\'s first day');
  assert.equal(pings[0].days, 1);
  assert.equal(pings[0].lang, 'en');
  assert.ok(pulses.length >= 1, 'a pulse while in front');
  assert.match(pulses[0].sitting, /^[a-z0-9]{16}$/);
  assert.equal(typeof pulses[0].view, 'string');
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some((k) => /sitting/i.test(k) || localStorage.getItem(k)?.includes?.('sitting'))), false, 'the sitting is never stored');

  // Turned off (Settings keeps the choice under this key): nothing more is sent.
  await page.evaluate(() => localStorage.setItem('laisiangtho:usage-counts', 'off'));
  const sent = pulses.length;
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(800);
  assert.equal(pulses.length, sent, 'no pulse once turned off');

  assert.deepEqual(google, [], 'nothing asked of Google');
  await app.close();
});
