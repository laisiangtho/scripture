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

test('reading groups: start, invite, join, read and talk', { skip: !(await available()) }, async (t) => {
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
  let listWidth;
  await t.test('an owner starts a group, chooses what it reads, and makes an invite link', async () => {
    const button = page.locator('.rib[data-command="groups"]');
    await button.waitFor();
    await button.click();
    await page.locator('.grc-empty .btn.primary', { hasText: 'Start a group' }).click();
    await page.locator('.grc-dialog input[type="text"]').fill('Family');
    await shot(page, 'groups-new');
    await page.locator('.grc-dialog .btn.primary', { hasText: 'Start the group' }).click();
    // A new group opens on its empty conversation, with what to do first.
    await page.locator('.grc-welcome').waitFor();
    assert.match(await page.locator('.grc-head .grc-who b').innerText(), /Family/);
    assert.match(await page.locator('.grc-list').innerText(), /Family/);

    await page.locator('.grc-card', { hasText: 'Choose what to read' }).click();
    await page.locator('.grc-fills .btn', { hasText: 'A book, a chapter a day' }).click();
    await page.locator('.grc-dialog.is-small select').selectOption('19');
    await page.locator('.grc-dialog.is-small .btn.primary').click();
    assert.equal(await page.locator('.grc-readings li').count(), 150);
    assert.match(await page.locator('.grc-readings li').first().innerText(), /Today/);
    await shot(page, 'groups-readings');
    await page.locator('.grc-dialog-head .btn.primary', { hasText: 'Save' }).click();
    await page.waitForFunction(() => !document.querySelector('.grc-veil'));
    await page.locator('.grc-banner .grc-banner-text').waitFor();
    assert.match(await page.locator('.grc-banner').innerText(), /Day 1 of 150/);

    // Each group's mark is a picture drawn from its name.
    assert.equal(await page.locator('.grc-row .grc-mark svg.grc-art').count(), 1);
    assert.equal(await page.locator('.grc-row .grc-art-letter').textContent(), 'F');

    // The list is widened by its edge, and stays as wide.
    const before = (await page.locator('.grc-list').boundingBox()).width;
    const edge = await page.locator('.grc-grip.is-left .resizer').boundingBox();
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(edge.x + edge.width / 2 + 60, edge.y + edge.height / 2, { steps: 4 });
    await page.mouse.up();
    const after = (await page.locator('.grc-list').boundingBox()).width;
    assert.ok(Math.abs(after - before - 60) <= 2, `widened by the drag (${before} → ${after})`);
    listWidth = after;

    await page.locator('.grc-head .grc-who').click();
    await page.locator('.grc-info .btn', { hasText: 'Make an invite link' }).click();
    const link = await page.locator('.gr-link code').innerText();
    assert.match(link, /\/\?g=[A-Za-z0-9]{10}$/);
    code = link.split('?g=')[1];
    await shot(page, 'groups-info');
  });

  await t.test('a member joins by the link, reads beside the chat, and shares a verse', async () => {
    s.who.now = 'cing';
    await page.goto(`${app.origin}/?g=${code}`);
    await page.locator('.grc-join h1', { hasText: 'Family' }).waitFor();
    assert.match(await page.locator('.grc-join').innerText(), /1 person · led by Khen/);
    await page.locator('.grc-join .btn.primary', { hasText: 'Join the group' }).click();
    await page.locator('.grc-banner .grc-banner-text').waitFor();

    // Today's reading opens beside the conversation, not in place of it.
    await page.locator('.grc-banner .btn.primary', { hasText: 'Read' }).click();
    await page.locator('.grc-passage .grc-v').first().waitFor();
    assert.ok(await page.locator('.grc-conv').isVisible(), 'the conversation stays');
    await page.locator('.grc-side-foot .btn', { hasText: 'I have read it' }).click();
    await page.locator('.grc-side-foot .btn.is-on').waitFor();
    assert.match(await page.locator('.grc-banner').innerText(), /1 of 2 has read/);
    await shot(page, 'groups-read');

    // From the reading: the verse's own menu, Share with a group.
    await page.locator('.grc-side-foot .btn', { hasText: 'Open in reading' }).click();
    await page.waitForSelector('.leaf[data-pane="0"] .vblock[data-verse="1"]');
    await toast();
    await page.locator('.leaf[data-pane="0"] .vblock[data-verse="1"] .verse .vtext').first().click({ button: 'right' });
    await page.locator('.popover.menu .menu-item[data-id="groups.share"]').click();
    await page.locator('.grc-pending.is-verse').waitFor();
    await page.locator('.grc-input').fill('The LORD is my shepherd: all I need.');
    await page.locator('.grc-input').press('Enter');
    await page.locator('.grc-msg.is-mine:not(.is-sending) .grc-verse').waitFor();
    assert.match(await page.locator('.grc-msg.is-mine .grc-verse b').first().innerText(), /:1/);
    assert.equal(await page.locator('.grc-pending').count(), 0);
    await shot(page, 'groups-chat');
  });

  await t.test('the leader sees it, loves it, replies, and settles a report', async () => {
    s.who.now = 'owner';
    await page.goto(app.origin);
    await page.locator('.rib[data-command="groups"]').click();
    const row = page.locator('.grc-row', { hasText: 'Family' });
    assert.match(await row.locator('.grc-unread').innerText(), /^1$/);
    assert.ok(Math.abs((await page.locator('.grc-list').boundingBox()).width - listWidth) <= 2, 'the list as wide as it was left');
    assert.match(await row.innerText(), /Cing Niang: The LORD is my shepherd/);
    await row.click();
    const theirs = page.locator('.grc-msg:not(.is-mine)').first();
    await theirs.waitFor();
    await theirs.locator('.grc-text').click();
    await theirs.locator('.grc-tools button[aria-label="Love"]').click();
    await theirs.locator('.grc-react.is-on').waitFor();
    await page.locator('.grc-msg:not(.is-mine)').first().locator('.grc-text').click();
    await page.locator('.grc-msg:not(.is-mine)').first().locator('.grc-tools button[aria-label="Reply"]').click();
    await page.locator('.grc-pending', { hasText: 'Replying to Cing Niang' }).waitFor();
    await page.locator('.grc-input').fill('Amen.');
    await page.locator('.grc-send').click();
    const mineReply = page.locator('.grc-msg.is-mine:not(.is-sending)', { hasText: 'Amen.' });
    await mineReply.locator('.grc-quoted').waitFor();
    assert.equal(await page.locator('.grc-row', { hasText: 'Family' }).locator('.grc-unread').count(), 0);

    // Cing reports the leader's reply… through the site, as her app would.
    const pid = await mineReply.getAttribute('data-post');
    const gid = (await s.env.APP.raw.prepare('SELECT id FROM groups').get()).id;
    s.who.now = 'cing';
    await page.evaluate(async ([g, p]) => {
      const r = await fetch(`/api/groups/${g}/posts/${p}/report`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'Testing reports' }) });
      if (!r.ok) throw new Error(await r.text());
    }, [gid, pid]);
    s.who.now = 'owner';
    await page.locator('.grc-head .grc-who').click();
    await page.locator('.gr-report').waitFor();
    assert.match(await page.locator('.gr-report').innerText(), /Testing reports/);
    await page.locator('.gr-report .btn', { hasText: 'Keep it' }).click();
    await page.waitForFunction(() => !document.querySelector('.gr-report'));

    // The people: Cing made a helper.
    await page.locator('.grc-person', { hasText: 'Cing Niang' }).locator('.grc-icon').click();
    await page.locator('.popover.menu .menu-item[data-id="helper"]').click();
    await page.locator('.grc-person', { hasText: 'Cing Niang' }).locator('.gr-tag.is-helper').waitFor();
    await shot(page, 'groups-people');
  });
});

test('reading groups on a phone: from More, one part at a time', { skip: !(await available()) }, async (t) => {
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
  await page.locator('.grc-row', { hasText: 'Tuesday group' }).waitFor();
  await shot(page, 'groups-phone-list');
  await page.locator('.grc-row', { hasText: 'Tuesday group' }).tap();
  await page.locator('.grc-banner').waitFor();
  await shot(page, 'groups-phone-open');
  assert.equal(await page.locator('.grc-list').isVisible(), false, 'the list makes way for the conversation');
  const box = await page.locator('.grc-banner').boundingBox();
  assert.ok(box.width <= 390 - 20, `inside the phone's width (${Math.round(box.width)})`);
  assert.match(await page.locator('.grc-banner').innerText(), /Psalm/);
  await page.locator('.grc-input').fill('Good morning');
  await page.locator('.grc-send').tap();
  await page.locator('.grc-msg.is-mine:not(.is-sending)', { hasText: 'Good morning' }).waitFor();
  await shot(page, 'groups-phone');
  await page.locator('.grc-banner .btn.primary').tap();
  await page.locator('.grc-side .grc-passage').waitFor();
  assert.equal(await page.locator('.grc-conv').isVisible(), false, 'the reading takes the screen');
  await shot(page, 'groups-phone-read');
  await page.locator('.grc-side-head .grc-tool').tap();
  await page.locator('.grc-conv').waitFor();
  await page.locator('.grc-head .grc-tool').first().tap();
  await page.locator('.grc-list .grc-row').waitFor();
});
