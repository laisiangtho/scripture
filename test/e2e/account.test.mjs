/**
 * The account, against a stand-in for the site's API: the sign-in buttons,
 * and deleting the account from the app, behind its email typed out.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { available, launch } from './harness.mjs';

const SHOTS = process.env.E2E_SHOTS ?? null;

/** The site's API, as far as the account page asks it. */
function site(page, { member }) {
  const state = { member, deleted: null };
  // On the context, not the page: the web build's service worker asks too.
  page.context().route(/\/api\//, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const answer = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/api/site') return answer({ signin: ['google', 'github', 'apple'] });
    if (path === '/api/me') return answer({ member: state.member });
    if (path === '/api/devices') return answer({ devices: [] });
    if (path === '/api/account/delete' && request.method() === 'POST') {
      const { confirm } = request.postDataJSON();
      if (confirm.toLowerCase() !== state.member.email) return answer({ error: { code: 'bad_request', message: 'Type the email address of the account to confirm.' } }, 400);
      state.deleted = confirm;
      state.member = null;
      return answer({ ok: true });
    }
    return answer({ error: { code: 'not_found', message: `No stand-in for ${path}` } }, 404);
  });
  return state;
}

const MEMBER = { id: 7, name: 'Khen', email: 'khen@example.com', avatar_url: null, role: 'member', providers: ['google'] };

test('the account on a phone', { skip: !(await available()) }, async (t) => {
  const app = await launch({ viewport: { width: 390, height: 844 }, phone: true });
  const { page } = app;
  const state = site(page, { member: MEMBER });
  t.after(() => app.close());
  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();

  await t.test('deleted from the account page, once its email is typed', async () => {
    await page.locator('.ph-tab[data-tab="more"]').tap();
    await page.locator('.ph-screen .ph-row', { hasText: 'Khen' }).tap();
    await page.locator('.acct-devices', { hasText: 'No app is linked' }).waitFor();
    const fold = page.locator('.acct-delete');
    await fold.locator('summary').scrollIntoViewIfNeeded();
    await fold.locator('summary').tap();
    const go = fold.locator('button[type=submit]');
    assert.equal(await go.isDisabled(), true, 'nothing typed, nothing deleted');
    await fold.locator('input').fill('someone@example.com');
    assert.equal(await go.isDisabled(), true, 'another email deletes nothing');
    await fold.locator('input').fill('Khen@Example.com');
    assert.equal(await go.isDisabled(), false);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/delete-phone.png` });
    await go.tap();
    await page.waitForFunction(() => !document.querySelector('.acct-delete'));
    assert.equal(state.deleted, 'Khen@Example.com');
  });

  await t.test('signed out, the sign-in buttons are back, all three alike', async () => {
    await page.locator('.ph-tab[data-tab="more"]').tap();
    const buttons = page.locator('.ph-screen .signin-provider');
    await buttons.first().waitFor();
    assert.equal(await buttons.count(), 3);
    const looks = await buttons.evaluateAll((els) => els.map((el) => {
      const s = getComputedStyle(el);
      return `${s.backgroundColor}|${s.color}|${s.borderTopColor}|${el.querySelectorAll('svg').length}`;
    }));
    assert.equal(new Set(looks).size, 1, `one style for every provider: ${looks.join(' / ')}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/signin-phone.png` });
  });
});
