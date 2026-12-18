/**
 * Test accounts and invites in the browser, against the site's own Worker
 * code over an in-memory database (test/d1.js): an owner adds a test
 * person, signs in as them and comes back; marks a member as a test
 * account; invites someone by email (here a link to copy: the stand-in site
 * sends no email); and the invite's page, signed out, carries the invite
 * into every sign-in.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import worker from '../../worker/index.js';
import { memberFor } from '../../worker/routes/auth.js';
import { startSession } from '../../worker/lib/session.js';
import { d1 } from '../d1.js';
import { available, launch } from './harness.mjs';

const SHOTS = process.env.E2E_SHOTS ?? null;
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

/**
 * The site: the Worker over a fresh database, an owner and a member. The
 * browser's cookies for the site are kept here (they are `__Host-` cookies,
 * which a page served over http does not keep), Set-Cookie and all.
 */
async function site(page) {
  const env = {
    APP: d1(), ASSETS: { fetch: async () => new Response('page') }, ENV_NAME: 'beta',
    GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'g', GITHUB_CLIENT_ID: 'h', GITHUB_CLIENT_SECRET: 'h',
  };
  const ids = {
    owner: await memberFor(env, 'google', { id: 'g-owner', name: 'Khen', email: 'owner@example.com', avatar: null }, null),
    cing: await memberFor(env, 'google', { id: 'g-cing', name: 'Cing Niang', email: 'cing@example.com', avatar: null }, null),
  };
  env.APP.raw.exec(`UPDATE users SET role = 'owner' WHERE id = ${ids.owner}`);
  const owner = (await startSession(env, ids.owner)).split(';')[0];
  const jar = new Map([owner.split(/=(.*)/s).slice(0, 2)]);
  await page.context().route(/\/api\//, async (route) => {
    const request = route.request();
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const headers = { ...request.headers(), cookie };
    const body = ['GET', 'HEAD'].includes(request.method()) ? undefined : request.postData() ?? undefined;
    const answer = await worker.fetch(new Request(request.url(), { method: request.method(), headers, body }), env);
    for (const c of answer.headers.getSetCookie()) {
      const [kv, ...attrs] = c.split(';');
      const [k, v] = kv.split(/=(.*)/s);
      if (!v || attrs.some((a) => /max-age=0\b/i.test(a.trim()))) jar.delete(k.trim()); else jar.set(k.trim(), v);
    }
    const out = Object.fromEntries([...answer.headers].filter(([k]) => k !== 'set-cookie'));
    await route.fulfill({ status: answer.status, headers: out, body: Buffer.from(await answer.arrayBuffer()) });
  });
  return { env, ids, jar };
}

test('test accounts and invites', { skip: !(await available()) }, async (t) => {
  const app = await launch();
  const { page } = app;
  const s = await site(page);
  t.after(() => app.close());
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.addInitScript(() => localStorage.setItem('laisiangtho:workspace:section', 'members'));
  await app.open();
  const toast = () => page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  const members = page.locator('.wk-table tbody');

  await t.test('an owner adds a test person: marked, and counted apart', async () => {
    await page.locator('.rib[data-command="workspace"]').click();
    await members.locator('tr', { hasText: 'Cing Niang' }).waitFor();
    await page.locator('.wk-people-btn').click();
    await page.locator('.menu-item', { hasText: 'Add a test person' }).click();
    await page.locator('.fd-row[data-field="name"] input').fill('Test Ben');
    await page.locator('.fd .btn.primary', { hasText: 'Add' }).click();
    const ben = members.locator('tr', { hasText: 'Test Ben' });
    await ben.locator('.wk-flag.is-test').waitFor();
    // The list turned to the test accounts, with their count.
    assert.match(await page.locator('.wk-levels [aria-pressed="true"]').innerText(), /Test\s*1/);
    assert.equal(await members.locator('tr', { hasText: 'Cing Niang' }).count(), 0);
    await shot(page, 'testaccounts-list');
  });

  await t.test('signed in as the test person, and back', async () => {
    await members.locator('tr', { hasText: 'Test Ben' }).locator('.wk-more-btn').click();
    await page.locator('.menu-item', { hasText: 'Sign in as Test Ben' }).click();
    // Said where the member is shown, never over the reading: a line across the top, the account button ringed.
    await page.waitForFunction(() => document.body.classList.contains('is-acting'));
    const mark = page.locator('.rib-account.is-acting');
    await mark.waitFor();
    assert.equal(await mark.getAttribute('title'), 'Testing as Test Ben');
    // A member now: the Workspace has nothing to show them.
    await page.waitForFunction(() => !document.querySelector('.wk-table'));
    // The Account page says so too, with the way back.
    await page.locator('.rib-account').click();
    await page.locator('.menu-item', { hasText: 'Account' }).click();
    const card = page.locator('.acct-acting');
    await card.waitFor();
    assert.match(await card.innerText(), /Testing as Test Ben/);
    await shot(page, 'testaccounts-acting');
    // The way back, from the account button's menu.
    await page.locator('.rib-account').click();
    await page.locator('.menu-item', { hasText: 'Back to Khen' }).click();
    await page.waitForFunction(() => !document.body.classList.contains('is-acting'));
    await page.locator('.rib[data-command="workspace"]').click();
    // The owner again: the Workspace drawn again.
    await members.locator('tr', { hasText: 'Test Ben' }).waitFor();
    assert.equal(s.env.APP.raw.prepare('SELECT count(*) AS n FROM test_signins').get().n, 1, 'the switch recorded');
    await toast();
  });

  await t.test('a member marked as a test account, and real again', async () => {
    await page.locator('.wk-levels button', { hasText: 'All' }).click();
    const cing = members.locator('tr', { hasText: 'Cing Niang' });
    await cing.waitFor();
    await cing.locator('.wk-more-btn').click();
    await page.locator('.menu-item', { hasText: 'Mark as a test account' }).click();
    await members.locator('tr', { hasText: 'Cing Niang' }).locator('.wk-flag.is-test').waitFor();
    await members.locator('tr', { hasText: 'Cing Niang' }).locator('.wk-more-btn').click();
    await page.locator('.menu-item', { hasText: 'Mark as a real account' }).click();
    await page.waitForFunction(() => ![...document.querySelectorAll('.wk-table tbody tr')].some((r) => r.textContent.includes('Cing Niang') && r.querySelector('.wk-flag.is-test')));
  });

  await t.test('the members list sorts by a column, and back the other way', async () => {
    const names = () => members.locator('tr .wk-name, tr td:first-child b').allInnerTexts();
    const head = page.locator('th.wk-col-name .wk-sort');
    await head.click();
    await page.waitForFunction(() => document.querySelector('th.wk-col-name')?.getAttribute('aria-sort') === 'ascending');
    await page.waitForTimeout(400);
    const up = await members.locator('tr').evaluateAll((rows) => rows.map((r) => r.querySelector('td')?.innerText.split('\n')[0].trim()));
    assert.deepEqual(up, [...up].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())), up.join(', '));
    await head.click();
    await page.waitForFunction(() => document.querySelector('th.wk-col-name')?.getAttribute('aria-sort') === 'descending');
    await page.waitForTimeout(400);
    const down = await members.locator('tr').evaluateAll((rows) => rows.map((r) => r.querySelector('td')?.innerText.split('\n')[0].trim()));
    assert.deepEqual(down, [...up].reverse());
    await shot(page, 'members-sorted');
    void names;
  });

  let code;
  await t.test('an invite by email: a link to copy here, waiting above the list', async () => {
    await page.locator('.wk-people-btn').click();
    await page.locator('.menu-item', { hasText: 'Invite someone' }).click();
    assert.match(await page.locator('.fd-lede').innerText(), /does not send email yet/);
    await page.locator('.fd-row[data-field="email"] input').fill('Mang@Example.com');
    await page.locator('.fd-opt', { hasText: 'admin' }).click();
    await shot(page, 'testaccounts-invite');
    await page.locator('.fd .btn.primary', { hasText: 'Make the link' }).click();
    const waiting = page.locator('.wk-invites');
    await waiting.locator('.wk-invite', { hasText: 'mang@example.com' }).waitFor();
    assert.match(await waiting.innerText(), /1 invite not yet taken/);
    assert.match(await waiting.innerText(), /Admin/);
    await members.locator('tr', { hasText: 'mang' }).locator('.wk-flag.is-invited').waitFor();
    code = s.env.APP.raw.prepare('SELECT code FROM invites').get().code;
    await shot(page, 'testaccounts-invites');
    await toast();
  });

  await t.test('the invite’s page, signed out: who asks, and sign-in that carries it', async () => {
    s.jar.clear();
    await page.goto(`${app.origin}/?invite=${code}`);
    const card = page.locator('.invite-card');
    await card.locator('.link-lead', { hasText: 'Khen invites you to join Lai Siangtho as an admin.' }).waitFor();
    assert.match(await card.innerText(), /m•••@example\.com/);
    assert.ok(!(await page.evaluate(() => window.location.search)).includes('invite'), 'taken off the address');
    const hrefs = await card.locator('.signin-provider').evaluateAll((links) => links.map((a) => a.getAttribute('href')));
    assert.ok(hrefs.length > 0);
    for (const href of hrefs) assert.ok(href.includes(`invite=${code}`), href);
    await shot(page, 'testaccounts-landing');
  });
});
