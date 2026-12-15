/**
 * Reading groups in the browser, against the site's own Worker code over an
 * in-memory database (test/d1.js): an owner starts a private group with a
 * plan, makes an invite link; a member joins by it, marks the day read and
 * shares a verse from the reading; replies, love, a report the leader acts
 * on, and the people's places. The page is the same on the desktop and on a
 * phone; the phone reaches it from More.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import worker from '../../worker/index.js';
import { memberFor } from '../../worker/routes/auth.js';
import { startSession } from '../../worker/lib/session.js';
import { d1 } from '../d1.js';
import { available, installFromLibrary, launch } from './harness.mjs';

const SHOTS = process.env.E2E_SHOTS ?? null;
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

/** The site: the Worker over a fresh database, owner and member signed up, groups for chosen people. */
async function site(page) {
  const env = { APP: d1(), ASSETS: { fetch: async () => new Response('page') }, ENV_NAME: 'beta' };
  const ids = {
    owner: await memberFor(env, 'google', { id: 'g-owner', name: 'Khen', email: 'owner@example.com', avatar: null }, null),
    cing: await memberFor(env, 'google', { id: 'g-cing', name: 'Cing Niang', email: 'cing@example.com', avatar: null }, null),
  };
  env.APP.raw.exec(`UPDATE users SET role = 'owner' WHERE id = ${ids.owner}`);
  env.APP.raw.exec(`INSERT INTO settings (key, value) VALUES ('groups.enabled', '"chosen"')`);
  const cookies = { owner: (await startSession(env, ids.owner)).split(';')[0], cing: (await startSession(env, ids.cing)).split(';')[0] };
  const who = { now: 'owner' };
  await page.context().route(/\/api\//, async (route) => {
    const request = route.request();
    const headers = { ...request.headers(), cookie: cookies[who.now] };
    const body = ['GET', 'HEAD'].includes(request.method()) ? undefined : request.postData() ?? undefined;
    const answer = await worker.fetch(new Request(request.url(), { method: request.method(), headers, body }), env);
    await route.fulfill({ status: answer.status, headers: Object.fromEntries(answer.headers), body: Buffer.from(await answer.arrayBuffer()) });
  });
  return { env, ids, who };
}

test('reading groups: start, invite, join, read and share', { skip: !(await available()) }, async (t) => {
  const app = await launch();
  const { page } = app;
  const s = await site(page);
  t.after(() => app.close());
  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await installFromLibrary(page, 'kjv1611');
  const toast = () => page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));

  let code;
  await t.test('an owner starts a private group with a plan of its own, and makes an invite link', async () => {
    const button = page.locator('.rib[data-command="groups"]');
    await button.waitFor();
    await button.click();
    await page.locator('.groups .gr-empty').waitFor();
    await page.locator('.groups .gr-top .btn.primary').click();
    await page.locator('.gr-form input[type="text"]').fill('Family');
    await page.locator('.gr-kinds button', { hasText: 'Your own' }).click();
    await page.locator('.gr-own select').selectOption('19');
    await page.locator('.gr-plan input[type="date"]').fill('2026-12-14');
    assert.match(await page.locator('.gr-own .gr-faint').last().innerText(), /150 chapters/);
    await shot(page, 'groups-start');
    await page.locator('.gr-form .btn.primary', { hasText: 'Start the group' }).click();
    // A new group opens on its people, where the invite link is made.
    await page.locator('.gr-people').waitFor();
    assert.match(await page.locator('.gr-head h1').innerText(), /Family/);
    await page.locator('.gr-invite .btn', { hasText: 'Make an invite link' }).click();
    const link = await page.locator('.gr-link code').innerText();
    assert.match(link, /\/\?g=[A-Za-z0-9]{10}$/);
    code = link.split('?g=')[1];
  });

  await t.test('a member opens the link, joins, marks the day read and shares a verse', async () => {
    s.who.now = 'cing';
    await page.goto(`${app.origin}/?g=${code}`);
    await page.locator('.gr-join h1', { hasText: 'Family' }).waitFor();
    assert.match(await page.locator('.gr-join').innerText(), /1 person · led by Khen/);
    await shot(page, 'groups-join');
    await page.locator('.gr-join .btn.primary', { hasText: 'Join the group' }).click();
    await page.locator('.gr-day').waitFor();
    assert.match(await page.locator('.gr-day .gr-label').innerText(), /DAY \d+ OF 150|Day \d+ of 150/i);
    await page.locator('.gr-day .btn', { hasText: 'I have read it' }).click();
    await page.locator('.gr-day .btn.is-on').waitFor();
    assert.match(await page.locator('.gr-readers').innerText(), /1 of 2 has read/);

    // From the reading: the verse's own menu, Share with a group.
    await page.locator('.gr-day .btn.primary', { hasText: 'Read' }).click();
    await page.waitForSelector('.leaf[data-pane="0"] .vblock[data-verse="1"]');
    await toast();
    await page.locator('.leaf[data-pane="0"] .vblock[data-verse="1"] .verse .vtext').first().click({ button: 'right' });
    await page.locator('.popover.menu .menu-item[data-id="groups.share"]').click();
    await page.locator('.gr-compose .gr-quote.is-draft').waitFor();
    await page.locator('.gr-compose textarea').fill('The LORD is my shepherd: all I need.');
    await page.locator('.gr-compose .btn.primary').click();
    await page.locator('.gr-post .gr-quote').waitFor();
    assert.match(await page.locator('.gr-post .gr-quote-ref').first().innerText(), /:1/);
    await shot(page, 'groups-today');
  });

  await t.test('the leader replies, loves it, and a report is settled', async () => {
    s.who.now = 'owner';
    await page.reload();
    await page.locator('.rib[data-command="groups"]').click();
    await page.locator('.gr-card', { hasText: 'Family' }).click();
    await page.locator('.gr-post').first().waitFor();
    await page.locator('.gr-post .gr-love').first().click();
    await page.locator('.gr-post .gr-love.is-on').waitFor();
    await page.locator('.gr-post .gr-reply-btn').first().click();
    await page.locator('.gr-reply textarea').fill('Amen.');
    await page.locator('.gr-reply .btn.primary').click();
    await page.locator('.gr-post.is-reply', { hasText: 'Amen.' }).waitFor();

    // Cing reports the leader's reply… through the site, as her app would.
    const pid = await page.locator('.gr-post.is-reply').first().getAttribute('data-post');
    const gid = (await s.env.APP.raw.prepare('SELECT id FROM groups').get()).id;
    s.who.now = 'cing';
    await page.evaluate(async ([g, p]) => {
      const r = await fetch(`/api/groups/${g}/posts/${p}/report`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'Testing reports' }) });
      if (!r.ok) throw new Error(await r.text());
    }, [gid, pid]);
    s.who.now = 'owner';
    await page.locator('.gr-tabs button[data-tab="people"]').click();
    await page.locator('.gr-tabs button[data-tab="today"]').click();
    await page.locator('.gr-reported').waitFor();
    await page.locator('.gr-reported').click();
    await page.locator('.gr-report').waitFor();
    assert.match(await page.locator('.gr-report').innerText(), /Testing reports/);
    await page.locator('.gr-report .btn', { hasText: 'Keep it' }).click();
    await page.waitForFunction(() => !document.querySelector('.gr-report'));

    // The people: Cing made a helper.
    await page.locator('.gr-row', { hasText: 'Cing Niang' }).locator('.gr-menu').click();
    await page.locator('.popover.menu .menu-item[data-id="helper"]').click();
    await page.locator('.gr-row', { hasText: 'Cing Niang' }).locator('.gr-tag.is-helper').waitFor();
    await shot(page, 'groups-people');
  });
});

test('reading groups on a phone: from More, the same page', { skip: !(await available()) }, async (t) => {
  const app = await launch({ viewport: { width: 390, height: 844 }, phone: true });
  const { page } = app;
  const s = await site(page);
  t.after(() => app.close());
  // A group already there, with a plan, for the owner.
  const gid = (await s.env.APP.raw.prepare("INSERT INTO groups (created_by, name, plan) VALUES (?, 'Tuesday group', ?) RETURNING id").get(s.ids.owner, JSON.stringify({ kind: 'ready', id: 'psalms30', start: '2026-12-01' }))).id;
  s.env.APP.raw.exec(`INSERT INTO group_members (group_id, user_id, role) VALUES (${gid}, ${s.ids.owner}, 'leader')`);
  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await page.locator('.ph-tab[data-tab="more"]').tap();
  await page.locator('.ph-screen .ph-row', { hasText: 'Groups' }).tap();
  await page.locator('.gr-card', { hasText: 'Tuesday group' }).tap();
  await page.locator('.gr-day').waitFor();
  const box = await page.locator('.gr-day').boundingBox();
  assert.ok(box.width <= 390 - 24, `inside the phone's width (${Math.round(box.width)})`);
  assert.match(await page.locator('.gr-day').innerText(), /Psalm/);
  await shot(page, 'groups-phone');
});
