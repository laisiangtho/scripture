/**
 * Reading groups in the browser, against the site's own Worker code over an
 * in-memory database (test/d1.js): an owner starts a private group with a
 * plan, makes an invite link; a member joins by it, marks the day read and
 * shares a verse from the reading; replies, love, a report about the leader
 * that reaches the site, the people's places, a prayer request, and the group
 * opened to people who ask: listed by the site, found, asked and let in. The page is the same on the desktop and on a
 * phone; the phone reaches it from More.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import worker from '../../worker/index.js';
import { memberFor } from '../../worker/routes/auth.js';
import { startSession } from '../../worker/lib/session.js';
import { d1 } from '../d1.js';
import { available, ENGINE, headOf, installFromLibrary, launch } from './harness.mjs';

const SHOTS = process.env.E2E_SHOTS ?? null;
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

/** The site: the Worker over a fresh database, owner and member signed up, groups for chosen people. */
async function site(page) {
  const env = { APP: d1(), ASSETS: { fetch: async () => new Response('page') }, ENV_NAME: 'beta' };
  const ids = {
    owner: await memberFor(env, 'google', { id: 'g-owner', name: 'Khen', email: 'owner@example.com', avatar: null }, null),
    cing: await memberFor(env, 'google', { id: 'g-cing', name: 'Cing Niang', email: 'cing@example.com', avatar: null }, null),
    mang: await memberFor(env, 'google', { id: 'g-mang', name: 'Mang Pau', email: 'mang@example.com', avatar: null }, null),
  };
  env.APP.raw.exec(`UPDATE users SET role = 'owner' WHERE id = ${ids.owner}`);
  env.APP.raw.exec(`INSERT INTO settings (key, value) VALUES ('groups.enabled', '"chosen"')`);
  const cookies = {
    owner: (await startSession(env, ids.owner)).split(';')[0],
    cing: (await startSession(env, ids.cing)).split(';')[0],
    mang: (await startSession(env, ids.mang)).split(';')[0],
  };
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
    await page.locator('.grc-reading', { hasText: 'Day 1 of 150' }).waitFor();
    // The week: seven days, today ringed, the days before the plan began left out.
    assert.equal(await page.locator('.grc-week .grc-day-cell').count(), 7);
    assert.equal(await page.locator('.grc-day-cell[data-state="today"]').count(), 1);
    assert.equal(await page.locator('.grc-day-cell[data-state="missed"]').count(), 0);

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
    // A short code to read out, the share sheet (copied where there is none), a QR code.
    const shown = await page.locator('.grc-code-text').innerText();
    assert.match(shown, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    code = shown.replace('-', '');
    // WebKit has no clipboard-write to grant: writing is allowed there anyway.
    await page.context().grantPermissions(ENGINE === 'webkit' ? ['clipboard-read'] : ['clipboard-read', 'clipboard-write']);
    await page.locator('.grc-invite .btn', { hasText: 'Share' }).click();
    const shared = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(shared, new RegExp(`Join Family on Lai Siangtho: open the link, or enter the code ${shown} in Groups\\.\\n.+/g/${code}$`));
    await page.locator('.grc-invite .btn', { hasText: 'QR code' }).click();
    const qr = page.locator('.grc-dialog.grc-qr');
    await qr.locator('.grc-qr-art svg').waitFor();
    assert.equal(await qr.locator('.grc-qr-code b').innerText(), shown);
    await shot(page, 'groups-qr');
    await qr.locator('.btn.primary', { hasText: 'Done' }).click();
    await page.waitForFunction(() => !document.querySelector('.grc-qr'));
    await shot(page, 'groups-info');

    // The code typed in Find a group, in any case and with or without the dash, opens the invite.
    await page.goto(`${app.origin}/?doc=groups`);
    await page.locator('.grc-list-head .grc-tool[aria-label="Join with a code, or find a group"]').click();
    await page.locator('.grc-code-field').fill(`${shown.slice(0, 4).toLowerCase()} ${shown.slice(5)}`);
    await shot(page, 'groups-code');
    await page.locator('.grc-code-form .btn', { hasText: 'Open' }).click();
    await page.locator('.grc-join h1', { hasText: 'Family' }).waitFor();
    await page.locator('.grc-join .btn.primary', { hasText: 'Open the group' }).click();
    await page.locator('.grc-head .grc-who b', { hasText: 'Family' }).waitFor();

    // A link made before codes were short: the info says so, and gets one.
    s.env.APP.raw.exec(`UPDATE groups SET invite_code = 'abcdEFGH23' WHERE name = 'Family'`);
    await page.goto(`${app.origin}/?doc=groups`);
    await page.locator('.grc-row', { hasText: 'Family' }).click();
    await page.locator('.grc-head .grc-who').click();
    const old = page.locator('.grc-code.is-old');
    await old.waitFor();
    await shot(page, 'groups-oldcode');
    await old.locator('.btn', { hasText: 'Get a code' }).click();
    await page.locator('.confirm .btn.primary, [role="alertdialog"] .btn.primary, .scrim .btn.primary').first().click();
    const fresh = await page.locator('.grc-code-text').innerText();
    assert.match(fresh, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    code = fresh.replace('-', '');
  });

  await t.test('a member joins by the link, reads beside the chat, and shares a verse', async () => {
    s.who.now = 'cing';
    await page.goto(`${app.origin}/?g=${code}`);
    await page.locator('.grc-join h1', { hasText: 'Family' }).waitFor();
    assert.match(await page.locator('.grc-join').innerText(), /1 person · led by Khen/);
    await page.locator('.grc-join .btn.primary', { hasText: 'Join the group' }).click();
    await page.locator('.grc-reading .grc-reading-text').waitFor();
    assert.match(await page.locator('.grc-welcome').innerText(), /Welcome to Family/);

    // Today's reading opens beside the conversation, not in place of it.
    await page.locator('.grc-reading .btn.primary', { hasText: 'Read' }).click();
    await page.locator('.grc-passage .grc-v').first().waitFor();
    assert.ok(await page.locator('.grc-conv').isVisible(), 'the conversation stays');
    await page.locator('.grc-side-foot .btn', { hasText: 'I have read it' }).click();
    await page.locator('.grc-side-foot .btn.is-on').waitFor();
    assert.match(await page.locator('.grc-reading').innerText(), /1 of 2 has read/);
    assert.equal(await page.locator('.grc-day-cell[data-state="read"]').count(), 1, 'today filled in the week');
    // Read: what stood out, asked; a verse pressed is quoted in the box.
    await page.locator('.grc-stood').waitFor();
    assert.equal(await page.locator('.grc-input').getAttribute('placeholder'), 'What stood out to you in Psalm 1?');
    await page.locator('.grc-passage .grc-v[data-verse="2"]').click();
    await page.locator('.popover.menu .menu-item[data-id="quote"]').click();
    await page.locator('.grc-pending.is-verse', { hasText: ':2' }).waitFor();
    await shot(page, 'groups-read');
    await page.locator('.grc-pending.is-verse button').click();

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
    // A dot on the ribbon: a message waits.
    await page.locator('.rib[data-command="groups"].has-dot').waitFor();
    await page.locator('.rib[data-command="groups"]').click();
    // No group open: the day's passages (each once, with the groups that read
    // it), not the groups again; what is unread is the list's.
    const due = page.locator('.grc-today .grc-today-row', { hasText: 'Psalm 1' });
    await due.waitFor();
    assert.match(await due.innerText(), /Family/);
    assert.equal(await page.locator('.grc-today').getByText('1 new message').count(), 0, 'not said twice');
    assert.match(await page.locator('.grc-today-sum').innerText(), /0 of 1 read today/);
    await shot(page, 'groups-today');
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
    assert.equal(await page.locator('.rib[data-command="groups"].has-dot').count(), 0, 'seen: the dot goes');

    // Held at the top: her message, then a verse from the reading.
    await page.locator('.grc-msg:not(.is-mine)').first().locator('.grc-text').click();
    await page.locator('.grc-msg:not(.is-mine)').first().locator('.grc-more').click();
    await page.locator('.popover.menu .menu-item[data-id="pin"]').click();
    await page.locator('.grc-pin', { hasText: 'all I need' }).waitFor();
    await page.locator('.grc-reading .btn', { hasText: 'Read' }).click();
    await page.locator('.grc-passage .grc-v[data-verse="1"]').click();
    await page.locator('.popover.menu .menu-item[data-id="pin"]').click();
    await page.locator('.grc-pin.is-verse .grc-pin-words').waitFor();
    assert.match(await page.locator('.grc-pin-ref').innerText(), /Psalm 1:1/);
    await shot(page, 'groups-pin');
    await page.locator('.grc-side-head .grc-tool').click();

    // Cing reports the leader's reply… through the site, as her app would.
    const pid = await mineReply.getAttribute('data-post');
    const gid = (await s.env.APP.raw.prepare('SELECT id FROM groups').get()).id;
    s.who.now = 'cing';
    await page.evaluate(async ([g, p]) => {
      const r = await fetch(`/api/groups/${g}/posts/${p}/report`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'Testing reports' }) });
      if (!r.ok) throw new Error(await r.text());
    }, [gid, pid]);
    s.who.now = 'owner';
    // A report about the leader goes to the site's team, not to the leader (the Workspace, below).
    await page.locator('.grc-head .grc-who').click();
    await page.locator('.grc-info .grc-person').first().waitFor();
    assert.equal(await page.locator('.gr-report').count(), 0);

    // The people: Cing made a helper.
    await page.locator('.grc-person', { hasText: 'Cing Niang' }).locator('.grc-icon').click();
    await page.locator('.popover.menu .menu-item[data-id="helper"]').click();
    await page.locator('.grc-person', { hasText: 'Cing Niang' }).locator('.gr-tag.is-helper').waitFor();
    await shot(page, 'groups-people');
  });

  await t.test('notified of the answer; a prayer request, for the leaders only; prayed for, and answered', async () => {
    s.who.now = 'cing';
    await page.goto(app.origin);
    // The leader's answer to her message: the bell has a dot; the notification opens the group at it.
    await page.locator('.rib[data-command="notifications"].has-dot').waitFor();
    await page.locator('.rib[data-command="notifications"]').click();
    const told = page.locator('.nt-row.is-unread', { hasText: 'Khen replied to you in Family' });
    await told.waitFor();
    assert.match(await told.innerText(), /Amen\./);
    await shot(page, 'groups-notifications');
    // What to be told: each kind; this site sends no pushes (no keys here), and says so.
    await page.locator('.nt-bar .grc-tool[aria-label="What to be told"]').click();
    await page.locator('.nt-kinds input[type="checkbox"]').first().waitFor();
    assert.equal(await page.locator('.nt-kinds input[type="checkbox"]').count(), 8);
    assert.match(await page.locator('.nt-device').innerText(), /keeps notifications here/);
    await page.waitForFunction(() => !document.querySelector('.rib[data-command="notifications"].has-dot'));
    await told.click();
    await page.locator('.grc-msg.is-flash', { hasText: 'Amen.' }).waitFor();
    await page.locator('.rib[data-command="groups"]').click();
    await page.locator('.grc-row', { hasText: 'Family' }).click();
    await page.locator('.grc-plus').click();
    await page.locator('.popover.menu .menu-item[data-id="prayer"]').click();
    await page.locator('.grc-pending.is-prayer').waitFor();
    assert.equal(await page.locator('.grc-input').getAttribute('placeholder'), 'What should we pray for?');
    await page.locator('.grc-ptoggle', { hasText: 'Leaders only' }).click();
    assert.equal(await page.locator('.grc-ptoggle', { hasText: 'Leaders only' }).getAttribute('aria-pressed'), 'true');
    await page.locator('.grc-input').fill('Pray for my exams next week.');
    await page.locator('.grc-send').click();
    const mineCard = page.locator('.grc-msg.is-mine:not(.is-sending) .grc-prayer', { hasText: 'my exams' });
    await mineCard.waitFor();
    assert.match(await mineCard.innerText(), /Leaders only/);
    await shot(page, 'groups-prayer-ask');

    s.who.now = 'owner';
    await page.goto(app.origin);
    await page.locator('.rib[data-command="groups"]').click();
    await page.locator('.grc-row', { hasText: 'Family' }).click();
    const card = page.locator('.grc-prayer', { hasText: 'my exams' });
    await card.waitFor();
    await card.locator('.grc-prayed').click();
    await card.locator('.grc-prayed.is-on', { hasText: 'I prayed' }).waitFor();
    assert.match(await card.innerText(), /1 praying/);
    await card.locator('.grc-link', { hasText: 'Answered' }).click();
    await page.locator('.grc-prayer.is-answered', { hasText: 'my exams' }).waitFor();
    await page.locator('.grc-head .grc-who').click();
    await page.locator('.grc-answered-list summary', { hasText: '1 answered' }).waitFor();
    await shot(page, 'groups-prayer');
  });

  await t.test('opened to anyone who asks: the site lists it, someone finds it and is let in', async () => {
    s.env.APP.raw.exec(`UPDATE settings SET value = '"everyone"' WHERE key = 'groups.enabled'`);
    // The leader opens it to people who ask.
    await page.locator('.grc-info .gr-seg button', { hasText: 'Asks to join' }).click();
    await page.locator('.grc-info small.is-waiting').waitFor();

    // The Workspace: it waits to be looked at; listed.
    await page.evaluate(() => localStorage.setItem('laisiangtho:workspace:section', 'groups'));
    await page.goto(app.origin);
    await page.locator('.rib[data-command="workspace"]').click();
    const row = page.locator('.wk-groups tr', { hasText: 'Family' });
    await row.locator('.wk-tag.is-waiting').waitFor();
    // The report about the leader, passed on to the site.
    const passed = page.locator('.wk-greport', { hasText: 'Testing reports' });
    assert.match(await passed.innerText(), /Leader/);
    await shot(page, 'groups-workspace');
    await row.locator('.wk-more-btn').click();
    await page.locator('.popover.menu .menu-item[data-id="list"]').click();
    await page.locator('.wk-groups tr', { hasText: 'Family' }).locator('.wk-tag.is-listed').waitFor();
    await page.locator('.wk-greport .btn', { hasText: 'Keep it' }).click();
    await page.waitForFunction(() => !document.querySelector('.wk-greport'));

    // Someone in no group finds it, and asks.
    s.who.now = 'mang';
    await page.goto(app.origin);
    await page.locator('.rib[data-command="groups"]').click();
    await page.locator('.grc-none .btn', { hasText: 'Find a group' }).click();
    const card = page.locator('.grc-found', { hasText: 'Family' });
    await card.waitFor();
    assert.match(await card.innerText(), /2 people · led by Khen/);
    await shot(page, 'groups-find');
    await card.locator('.btn.primary', { hasText: 'Ask to join' }).click();
    await page.locator('.grc-found .btn', { hasText: 'Asked' }).waitFor();

    // The leader sees who asks, and lets them in.
    s.who.now = 'owner';
    await page.goto(app.origin);
    await page.locator('.rib[data-command="groups"]').click();
    await page.locator('.grc-row', { hasText: 'Family' }).locator('.grc-chip.is-asking', { hasText: '1 asking to join' }).waitFor();
    await page.locator('.grc-row', { hasText: 'Family' }).click();
    await page.locator('.grc-head .grc-who').click();
    await page.locator('.grc-info-card.is-asking', { hasText: 'Mang Pau' }).locator('.btn.primary', { hasText: 'Let in' }).click();
    await page.locator('.grc-person', { hasText: 'Mang Pau' }).waitFor();

    s.who.now = 'mang';
    await page.goto(app.origin);
    await page.locator('.rib[data-command="groups"]').click();
    await page.locator('.grc-row', { hasText: 'Family' }).waitFor();
  });

  await t.test('a leader invites people they know, by name and the group in common; asked, they say yes', async () => {
    s.who.now = 'owner';
    const choir = (await s.env.APP.raw.prepare("INSERT INTO groups (created_by, name) VALUES (?, 'Choir') RETURNING id").get(s.ids.owner)).id;
    s.env.APP.raw.exec(`INSERT INTO group_members (group_id, user_id, role) VALUES (${choir}, ${s.ids.owner}, 'leader')`);
    await page.goto(`${app.origin}/?doc=groups`);
    await page.locator('.grc-row', { hasText: 'Choir' }).click();
    await page.locator('.grc-head .grc-who').click();
    await page.locator('.grc-invite-people').click();
    const dialog = page.locator('.grc-dialog.grc-people');
    const cing = dialog.locator('.grc-people-list li', { hasText: 'Cing Niang' });
    await cing.waitFor();
    assert.match(await cing.innerText(), /In Family/);
    assert.equal(/@/.test(await dialog.innerText()), false, 'no email addresses');
    await shot(page, 'groups-invite-people');
    await cing.locator('.btn', { hasText: 'Invite' }).click();
    await cing.locator('.btn', { hasText: 'Invited' }).waitFor();
    // By email: saved, and said that this site sends no email yet.
    await dialog.locator('.gr-seg button', { hasText: 'By email' }).click();
    await dialog.locator('.grc-people-mail').fill('someone@example.org');
    await dialog.locator('.btn.primary', { hasText: 'Send' }).click();
    await dialog.locator('.gr-result.is-warn', { hasText: /Invite to s•+@example\.org saved\. This site does not send email yet/ }).waitFor();
    await shot(page, 'groups-invite-email');
    await dialog.locator('.btn', { hasText: 'Done' }).click();
    await page.locator('.grc-sent li.is-pending', { hasText: 'Cing Niang' }).waitFor();
    assert.equal(await page.locator('.grc-sent li.is-pending').count(), 2);

    // Cing finds it above her groups, and joins.
    s.who.now = 'cing';
    await page.goto(`${app.origin}/?doc=groups`);
    const asked = page.locator('.grc-asked-card', { hasText: 'Choir' });
    await asked.waitFor();
    assert.match(await asked.innerText(), /Khen invites you/);
    await shot(page, 'groups-invited');
    await asked.locator('.btn.primary', { hasText: 'Join' }).click();
    await page.locator('.grc-head .grc-who b', { hasText: 'Choir' }).waitFor();
    assert.equal(await page.locator('.grc-asked-card').count(), 0);
  });
});

test('reading groups on a phone: a tab of their own, one part at a time', { skip: !(await available()) }, async (t) => {
  const app = await launch({ viewport: { width: 390, height: 844 }, phone: true, colorScheme: 'light' });
  const { page } = app;
  const s = await site(page);
  t.after(() => app.close());
  // A group already there, with a plan, for the owner.
  const gid = (await s.env.APP.raw.prepare("INSERT INTO groups (created_by, name, plan) VALUES (?, 'Tuesday group', ?) RETURNING id").get(s.ids.owner, JSON.stringify({ kind: 'ready', id: 'psalms30', start: '2026-12-01' }))).id;
  s.env.APP.raw.exec(`INSERT INTO group_members (group_id, user_id, role) VALUES (${gid}, ${s.ids.owner}, 'leader')`);
  // A verse held at the top, and a conversation long enough to scroll.
  s.env.APP.raw.prepare('UPDATE groups SET pin = ? WHERE id = ?').run(JSON.stringify({ verse: { book: 19, chapter: 23, verse: 1, to: null, translation: 'kjv1611', quote: 'The LORD is my shepherd; I shall not want.' } }), gid);
  for (let i = 1; i <= 30; i += 1) s.env.APP.raw.exec(`INSERT INTO group_posts (group_id, user_id, kind, body) VALUES (${gid}, ${s.ids.owner}, 'thought', 'Message ${i}')`);
  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  // Groups takes Study's place in the bar; Study is at the top of More.
  assert.deepEqual(await page.locator('.ph-tab').evaluateAll((els) => els.map((el) => el.dataset.tab)), ['read', 'search', 'library', 'groups', 'more']);
  await page.locator('.ph-tab[data-tab="more"]').tap();
  await page.locator('.ph-study .ph-tile').first().waitFor();
  assert.equal(await page.locator('.ph-screen .ph-row', { hasText: /^Groups$/ }).count(), 0, 'not listed in More as well');
  await shot(page, 'groups-phone-more');
  // A page's Back, to hold Groups' to (phone-heads.test.mjs walks every other page).
  await page.locator('.ph-screen .ph-row', { hasText: 'Settings' }).first().tap();
  await page.waitForFunction(() => document.body.dataset.phoneView === 'page');
  // The bar laid out, part by part: what WebKit is asked to place and where it puts it.
  const navLayout = () => page.evaluate(() => {
    const nav = document.querySelector('.ph-nav');
    return { columns: getComputedStyle(nav).gridTemplateColumns, view: document.body.dataset.phoneView, parts: [...nav.children].map((el) => {
      const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
      return `${el.className}|${cs.display}|js=${cs.justifySelf}|col=${cs.gridColumnStart}/${cs.gridColumnEnd}|pad=${cs.paddingLeft}|${Math.round(r.left)}..${Math.round(r.right)}`;
    }) };
  });
  // The page slides in: Back measured once it has stopped moving.
  let pageBack = null;
  for (let i = 0; i < 40; i += 1) {
    await page.waitForTimeout(100);
    const now = (await headOf(page)).back;
    if (now && pageBack && now.x === pageBack.x && now.y === pageBack.y) break;
    pageBack = now;
  }
  const pageNav = await navLayout();
  await page.locator('.ph-nav .ph-back').tap();
  await page.waitForFunction(() => document.body.dataset.phoneView !== 'page');
  await page.locator('.ph-tab[data-tab="groups"]').tap();
  await page.locator('.grc-row', { hasText: 'Tuesday group' }).waitFor();
  // The large title comes in with its page: measured once it is there to measure.
  let head = await headOf(page);
  for (let i = 0; i < 30 && head.middle === null; i += 1) {
    await page.waitForTimeout(100);
    head = await headOf(page);
  }
  {
    assert.deepEqual(head.strays, [], 'no Back of its own');
    assert.ok(Math.abs(head.middle - head.width / 2) <= 2, `the title in the middle (${head.middle})`);
  }
  // The bar is the shell's, as on every page: the large title centred, Find and Start at the end.
  assert.match(await page.locator('.ph-root-title').innerText(), /Groups/);
  assert.equal(await page.locator('.ph-nav .ph-trail-btn').count(), 2, 'Find and Start');
  assert.equal(await page.locator('.ph-nav .ph-back').count(), 0, 'the list is a tab: no Back');
  assert.equal(await page.locator('.grc-list-head').isVisible(), false, 'its own head is the desktop\'s');
  await shot(page, 'groups-phone-list');
  await page.locator('.grc-row', { hasText: 'Tuesday group' }).tap();
  await page.locator('.grc-reading').waitFor();
  // In the group, the tab bar steps aside for the composer.
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.ph-tabs')).opacity === '0');
  assert.match(await page.locator('.ph-nav .ph-title small').innerText(), /1 person · Today: Psalm/);
  {
    const head = await headOf(page);
    if (head.back?.x !== pageBack?.x) console.log('NAV group', JSON.stringify(await navLayout()), 'page', JSON.stringify(pageNav));
    assert.deepEqual(head.back, pageBack, 'Back where every page\'s is');
    assert.deepEqual(head.strays, [], 'no Back of its own');
  }
  assert.match(await page.locator('.ph-nav .ph-title').innerText(), /Tuesday group/);
  // Thirty messages are longer than the screen: the name is in the bar from the start.
  assert.ok(await page.evaluate(() => document.body.classList.contains('ph-fixed-title')));
  await page.locator('.grc-pin.is-verse').waitFor();
  // A phone opens with the top folded, a line each; a press opens it, and going up folds it again.
  await page.locator('.grc-top.is-folded').waitFor();
  await page.waitForTimeout(400);
  await shot(page, 'groups-phone-folded');
  await page.locator('.grc-reading-text').tap();
  await page.waitForFunction(() => !document.querySelector('.grc-top.is-folded'));
  await page.locator('.grc-week').waitFor();
  await shot(page, 'groups-phone-open');
  await page.locator('.grc-msgs').evaluate((el) => { el.scrollTop = 0; });
  await page.locator('.grc-top.is-folded').waitFor();
  await page.locator('.grc-msgs').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  assert.equal(await page.locator('.grc-list').isVisible(), false, 'the list makes way for the conversation');
  const box = await page.locator('.grc-reading').boundingBox();
  assert.ok(box.width <= 390 - 20, `inside the phone's width (${Math.round(box.width)})`);
  assert.match(await page.locator('.grc-reading').innerText(), /Psalm/);
  await page.locator('.grc-input').fill('Good morning');
  await page.locator('.grc-send').tap();
  await page.locator('.grc-msg.is-mine:not(.is-sending)', { hasText: 'Good morning' }).waitFor();
  // Writing keeps the keyboard after Send, for the next; the box sits on the
  // keyboard, as the phone reports it (shell/phone.js: --ph-kb), the newest above it.
  assert.ok(await page.evaluate(() => document.querySelector('.grc-conv').classList.contains('is-writing')), 'still writing after Send');
  await page.evaluate(() => { document.body.style.setProperty('--ph-kb', '320px'); document.body.classList.add('ph-kb-up'); });
  await page.waitForTimeout(400);
  const writer = await page.locator('.grc-box').boundingBox();
  const msgs = await page.locator('.grc-msgs').boundingBox();
  assert.ok(writer.y > msgs.y, 'the box under the conversation');
  assert.ok(Math.abs(writer.y + writer.height - (844 - 320)) <= 4, `on the keyboard (${Math.round(writer.y + writer.height)})`);
  await shot(page, 'groups-phone-writing');
  // The keyboard put away: the box goes back to the foot, the day's reading comes back.
  await page.evaluate(() => { document.activeElement.blur(); document.body.style.setProperty('--ph-kb', '0px'); document.body.classList.remove('ph-kb-up'); });
  await page.waitForFunction(() => !document.querySelector('.grc-conv').classList.contains('is-writing'));
  await shot(page, 'groups-phone');
  await page.locator('.grc-reading .btn.primary').tap();
  await page.locator('.grc-side .grc-passage').waitFor();
  assert.equal(await page.locator('.grc-conv').isVisible(), false, 'the reading takes the screen');
  await shot(page, 'groups-phone-read');
  await page.locator('.ph-nav .ph-back').tap();
  await page.locator('.grc-conv').waitFor();
  // A dialog is the phone's own sheet: its head has the title and Done, no box over the page.
  await page.locator('.grc-plus').tap();
  await page.locator('.ph-sheet .menu-item', { hasText: 'Choose a passage' }).tap();
  await page.locator('.ph-sheet .grc-dialog.is-sheet.is-picker').waitFor();
  assert.match(await page.locator('.ph-sheet-name').innerText(), /Choose a passage/);
  assert.equal(await page.locator('.grc-veil').count(), 0);
  assert.equal(await page.locator('.ph-sheet .grc-dialog .is-dismiss').isVisible(), false, 'Cancel is the sheet\'s Done');
  await shot(page, 'groups-phone-pick');
  await page.locator('.ph-sheet .grc-dialog .btn.primary').tap();
  // Chosen: the sheet goes (with no translation here, nothing is quoted).
  await page.waitForFunction(() => !document.querySelector('.ph-sheet.is-on'));
  // The info, and back from it by its own round Back.
  await page.locator('.ph-nav .ph-trail-btn[aria-label="Group info"]').tap();
  await page.locator('.grc-info').waitFor();
  assert.equal(await page.locator('.ph-root-title').innerText(), 'Tuesday group', 'the info\'s title is the group\'s name');
  if (ENGINE === 'chromium') {
    // Taken back by a finger from the edge: the conversation is drawn under the info as it goes.
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await page.waitForTimeout(400);
    await touch('touchStart', 100, 450);
    for (let i = 1; i <= 10; i += 1) { await touch('touchMove', 100 + 16 * i, 451); await page.waitForTimeout(20); }
    assert.equal(await page.locator('.grc').getAttribute('data-under'), 'conv', 'the conversation under the info');
    assert.ok(await page.locator('.grc-conv').isVisible(), 'drawn, not a blank');
    assert.match(await page.locator('.grc-side').evaluate((el) => el.style.transform), /translateX\(/, 'the info follows the finger');
    await touch('touchEnd');
    await page.waitForFunction(() => document.querySelector('.grc').dataset.show === 'conv');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.grc').getAttribute('data-under'), null, 'nothing left under');
    assert.equal(await page.locator('.grc-conv').evaluate((el) => el.style.transform + el.style.filter), '', 'nothing left moved');
  } else {
    await page.locator('.ph-nav .ph-back').tap();
  }
  await page.locator('.grc-conv').waitFor();
  await page.locator('.ph-nav .ph-back').tap();
  await page.locator('.grc-list .grc-row').waitFor();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.ph-tabs')).opacity === '1', null, { timeout: 3000 });
});
