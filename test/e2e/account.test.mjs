/**
 * The account, against a stand-in for the site's API: the sign-in buttons,
 * deleting the account from the app, the contact form, the member's
 * messages and answers, and the Workspace's Inbox.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { available, launch } from './harness.mjs';

const SHOTS = process.env.E2E_SHOTS ?? null;
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

/** The site's API, as far as the app asks it; what it was sent is kept. */
function site(page, { member, inbox = [], mine = [], people = null }) {
  const state = { member, deleted: null, sent: [], marks: [], seen: 0, inbox, mine, people, asked: [], statsAsked: [], pings: [] };
  // On the context, not the page: the web build's service worker asks too.
  page.context().route(/\/api\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const post = request.method() === 'POST';
    const answer = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/api/site') return answer({ signin: ['google', 'github', 'apple'], contact: true });
    if (path === '/api/me') return answer({ member: state.member && { ...state.member, unread: state.inbox.filter((m) => m.status === 'new').length, answers: state.mine.filter((m) => m.unseen).length } });
    if (path === '/api/devices') return answer({ devices: [] });
    if (path === '/api/account/delete' && post) {
      const { confirm } = request.postDataJSON();
      if (confirm.toLowerCase() !== state.member.email) return answer({ error: { code: 'bad_request', message: 'Type the email address of the account to confirm.' } }, 400);
      state.deleted = confirm;
      state.member = null;
      return answer({ ok: true });
    }
    if (path === '/api/messages' && post) { state.sent.push(request.postDataJSON()); return answer({ ok: true }); }
    if (path === '/api/messages') return answer({ messages: state.mine });
    if (path === '/api/messages/seen') { state.seen += 1; for (const m of state.mine) m.unseen = false; return answer({ ok: true }); }
    if (path === '/api/inbox') {
      const status = url.searchParams.get('status') ?? 'new';
      const counts = Object.fromEntries(['new', 'read', 'replied', 'done'].map((s) => [s, state.inbox.filter((m) => m.status === s).length]));
      const limit = Number(url.searchParams.get('limit') || 30);
      const before = Number(url.searchParams.get('before') || Infinity);
      const all = state.inbox.filter((m) => (status === 'all' || m.status === status) && m.id < before);
      return answer({ messages: all.slice(0, limit), more: all.length > limit, counts });
    }
    const one = path.match(/^\/api\/inbox\/(\d+)$/);
    if (one && post) {
      const m = state.inbox.find((x) => x.id === Number(one[1]));
      const change = request.postDataJSON();
      state.marks.push({ id: m.id, ...change });
      Object.assign(m, change, change.answer ? { status: change.status ?? 'replied' } : {});
      return answer({ ok: true, status: m.status, note: m.note ?? null, answer: m.answer ?? null, answered_at: m.answer ? 1765000000 : null });
    }
    if (path === '/api/stats') {
      const days = Number(url.searchParams.get('days'));
      const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
      const daily = Array.from({ length: days }, (_, i) => ({ day: day(days - 1 - i), devices: { android: 20 + i, ios: 10, web: 5, desktop: i % 2 }, chapters: 300 + i, newDevices: i % 3, sittings: 50 + i * 3, minutes: 500 + i * 20, reporting: 30 + i, downloads: 4 + (i % 4), versions: [30 + i, Math.max(0, 6 - i), 2] }));
      state.statsAsked.push(days);
      return answer({
        days, from: day(days - 1), to: day(0),
        totals: { devices: daily.reduce((a, d) => a + d.devices.android + d.devices.ios + d.devices.web + d.devices.desktop, 0), chapters: 2200, downloads: 41, translations: 6, newDevices: 9, minutes: 4200, reporting: 260, sittings: 410, errors: 3 },
        previous: { devices: 200, chapters: 2000, downloads: 30, newDevices: 6, minutes: 3600, reporting: 200 },
        daily,
        adoption: ['26.12.08.224', '26.12.08.223'],
        countries: [{ key: 'MM', n: 120 }, { key: 'IN', n: 60 }, { key: 'NO', n: 20 }, { key: 'XX', n: 4 }],
        cities: [{ key: 'MM:Yangon', n: 70 }, { key: 'MM:Mandalay', n: 30 }, { key: 'NO:Oslo', n: 12 }],
        books: [{ key: '43', n: 40 }, { key: '19', n: 31 }, { key: '1', n: 12 }],
        features: [{ key: 'search', n: 52 }, { key: 'speech', n: 14 }, { key: 'mark', n: 9 }],
        fetches: [{ key: 'getbible:ok', n: 7 }, { key: 'ebible:cors', n: 3 }, { key: 'getbible:app', n: 1 }],
        errors: [{ key: '26.12.08.223', n: 3 }],
        regular: [{ key: '1', n: 40 }, { key: '2-3', n: 30 }, { key: '4-6', n: 20 }, { key: '7', n: 25 }],
        views: [{ key: 'reading', n: 3000 }, { key: 'library', n: 400 }, { key: 'settings', n: 60 }],
        hours: Array.from({ length: 24 }, (_, h) => (h > 5 && h < 23 ? 10 + ((h * 7) % 13) : 1)),
        rollup: { at: new Date(Date.now() - 20 * 60000).toISOString(), ok: true, message: 'ok' },
        reading: [{ key: 'kjv1611', n: 30 }, { key: 'tedim1977', n: 12 }],
        downloads: [{ key: 'kjv1611', n: 20 }],
        versions: [{ key: '26.12.08.224', n: 50 }, { key: '26.12.08.223', n: 10 }],
        languages: [{ key: 'en', n: 40 }, { key: 'ctd', n: 20 }],
        members: { all: 87, fresh: 6, apps: 52 },
      });
    }
    if (path === '/api/ping') { state.pings.push(request.postDataJSON()); return answer({ ok: true }); }
    if (path === '/api/live') {
      state.liveAsked = (state.liveAsked ?? 0) + 1;
      (state.liveWindows ??= []).push(Number(url.searchParams.get('window')));
      return answer({
        at: new Date().toISOString(), now: 12, recent: 31,
        minutes: Array.from({ length: 30 }, (_, i) => 5 + ((i * 5) % 9)),
        countries: [{ key: 'MM', n: 11 }, { key: 'IN', n: 7 }, { key: 'NO', n: 5 }],
        cities: [{ key: 'MM:Yangon', n: 6 }, { key: 'NO:Oslo', n: 4 }],
        platforms: [{ key: 'android', n: 18 }, { key: 'ios', n: 9 }, { key: 'web', n: 4 }],
        versions: [{ key: '26.12.08.224', n: 28 }], views: [{ key: 'reading', n: 10 }, { key: 'library', n: 2 }],
      });
    }
    if (path === '/api/stats/rollup' && post) return answer({ site: 'beta', days: [new Date().toISOString().slice(0, 10)], written: 14 });
    if (path === '/api/settings') return answer({ settings: [{ key: 'signup.open', value: 'on', about: 'New accounts.' }, { key: 'contact.open', value: 'on', about: 'The contact form.' }] });
    if (path === '/api/members') {
      const people = state.people ?? [{ ...state.member, status: 'active', providers: ['google'], apps: ['android'], seen_at: 1765000000 }];
      const limit = Number(url.searchParams.get('limit') || 50);
      const before = Number(url.searchParams.get('before') || Infinity);
      state.asked.push({ limit, before });
      const below = people.filter((m) => m.id < before);
      const rows = below.slice(0, limit);
      const counts = { all: people.length, owner: 1, admin: 0, member: people.length - 1, suspended: 0 };
      return answer({ members: rows, next: below.length > limit ? rows.at(-1).id : null, counts });
    }
    return answer({ error: { code: 'not_found', message: `No stand-in for ${path}` } }, 404);
  });
  return state;
}

const MEMBER = { id: 7, name: 'Khen', email: 'khen@example.com', avatar_url: null, role: 'member', providers: ['google'] };

async function phone(t, data) {
  const app = await launch({ viewport: { width: 390, height: 844 }, phone: true });
  const { page } = app;
  const state = site(page, data);
  t.after(() => app.close());
  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  const more = async () => { await page.locator('.ph-tab[data-tab="more"]').tap(); await page.locator('.ph-big').first().waitFor(); };
  return { page, state, more };
}

test('the account on a phone', { skip: !(await available()) }, async (t) => {
  const mine = [{ id: 2, created_at: 1765000000, kind: 'question', body: 'Will the Mara Bible come?', status: 'replied', answer: 'Yes, early next year.', answered_at: 1765100000, unseen: true }];
  const { page, state, more } = await phone(t, { member: MEMBER, mine });

  await t.test('the messages sent, with the answer, which is then read', async () => {
    await more();
    await page.locator('.ph-screen .ph-row', { hasText: 'Khen' }).tap();
    const answer = page.locator('.acct-messages .acct-answer');
    await answer.waitFor();
    assert.match(await answer.innerText(), /early next year/);
    await page.waitForFunction(() => true);
    await page.waitForTimeout(300);
    assert.equal(state.seen, 1, 'shown, the answer is read');
    await answer.scrollIntoViewIfNeeded();
    await shot(page, 'account-messages-phone');
  });

  await t.test('the app in both stores, from the website, before the deletion', async () => {
    const stores = page.locator('.acct-stores a.acct-store');
    assert.equal(await stores.count(), 2);
    assert.deepEqual(await stores.evaluateAll((list) => list.map((a) => new URL(a.href).host)), ['apps.apple.com', 'play.google.com']);
    assert.equal(await page.locator('.acct-stores + .acct-delete, .acct-stores ~ .acct-delete').count(), 1, 'the deletion stays last');
  });

  await t.test('deleted from the account page, once its email is typed', async () => {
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
    await shot(page, 'delete-phone');
    await go.tap();
    await page.waitForFunction(() => !document.querySelector('.acct-delete'));
    assert.equal(state.deleted, 'Khen@Example.com');
  });

  await t.test('signed out, the sign-in buttons are back, all three alike', async () => {
    await more();
    const buttons = page.locator('.ph-screen .signin-provider');
    await buttons.first().waitFor();
    assert.equal(await buttons.count(), 3);
    const looks = await buttons.evaluateAll((els) => els.map((el) => {
      const s = getComputedStyle(el);
      return `${s.backgroundColor}|${s.color}|${s.borderTopColor}|${el.querySelectorAll('svg').length}`;
    }));
    assert.equal(new Set(looks).size, 1, `one style for every provider: ${looks.join(' / ')}`);
    await shot(page, 'signin-phone');
  });

  await t.test('a visitor writes through Contact, and may leave an address', async () => {
    // Signed out, More is drawn again as the site answers; the row is
    // looked for afresh each try.
    await page.locator('.ph-screen .ph-row', { hasText: 'Contact' }).tap();
    await page.locator('.contact-kinds button[data-kind="translation"]').tap();
    await page.locator('.contact-form textarea').fill('Please add the Mara Bible.');
    await page.locator('.contact-form input[type=email]').fill('reader@example.com');
    await shot(page, 'contact-phone');
    await page.locator('.contact-form button[type=submit]').tap();
    await page.locator('.contact-done').waitFor();
    assert.equal(state.sent.length, 1);
    assert.deepEqual({ ...state.sent[0], lang: undefined }, { kind: 'translation', body: 'Please add the Mara Bible.', reply_to: 'reader@example.com', lang: undefined, website: '' });
    assert.match(await page.locator('.contact-done').innerText(), /reader@example\.com/);
  });
});

test('the Workspace on a phone, for an admin', { skip: !(await available()) }, async (t) => {
  const inbox = [
    { id: 11, created_at: 1765100000, kind: 'problem', body: 'The search does not find "agape" in the KJV.', reply_to: null, page: null, lang: 'en', app: 'ios/26.12.07+222', status: 'new', note: null, member: 'Ngun', answer: null },
    { id: 10, created_at: 1765000000, kind: 'feedback', body: 'Thank you for the Zolai interface!', reply_to: 'visitor@example.com', page: '/contact', lang: 'ctd', app: null, status: 'new', note: null, member: null, answer: null },
  ];
  const people = [
    { ...MEMBER, role: 'owner', status: 'active', providers: ['google'], apps: ['android'], created_at: 1765000000, seen_at: Math.floor(Date.now() / 1000) },
    { id: 6, name: 'Cing Niang', email: 'cing@example.com', avatar_url: null, role: 'admin', status: 'active', providers: ['google'], apps: [], created_at: 1765000000, seen_at: 1765000000 },
    { id: 5, name: 'Thang Pau', email: 'thang@example.com', avatar_url: null, role: 'member', status: 'active', providers: ['google', 'email'], apps: ['ios'], created_at: 1765000000, seen_at: 1765000000 },
    { id: 4, name: 'Ngaih Lun', email: 'ngaih@example.com', avatar_url: null, role: 'member', status: 'suspended', providers: ['email'], apps: [], created_at: 1765000000, seen_at: null },
  ];
  const { page, state, more } = await phone(t, { member: { ...MEMBER, role: 'owner' }, inbox, people });

  await t.test('More has the Workspace, with the unread count; it opens on the Overview', async () => {
    await more();
    const row = page.locator('.ph-screen .ph-row', { hasText: 'Workspace' });
    await row.waitFor();
    assert.equal(await row.locator('.wk-badge').innerText(), '2');
    await row.tap();
    await page.locator('.wk-page.is-overview .wk-kpi').first().waitFor();
    assert.equal(await page.locator('.wk-titles h1').innerText(), 'Overview');
    assert.equal(await page.locator('.ph-nav .ph-trail-btn .ph-badge').innerText(), '2', 'the unread count on the menu button, top right');
    assert.equal(await page.locator('.wk-menu-btn').isVisible(), false, 'the page\'s own button is the bar\'s on a phone');
    assert.equal(await page.locator('.wk-bar').count(), 7, 'a bar a day');
    assert.equal(await page.locator('.wk-bar-n').count(), 7, 'a week: the number over each bar');
    assert.match(await page.locator('.wk-counts .wk-readout').innerText(), /devices/, 'the last day read out');
    await page.locator('.wk-period button', { hasText: '30 days' }).tap();
    await page.waitForFunction(() => document.querySelectorAll('.wk-bar').length === 30);
    assert.deepEqual(state.statsAsked, [7, 30]);
    await page.locator('.wk-period button', { hasText: '7 days' }).tap();
    await page.waitForFunction(() => document.querySelectorAll('.wk-bar').length === 7);
    await shot(page, 'workspace-overview-phone');
  });

  await t.test('the menu: its sections, grouped, the one open ticked', async () => {
    await page.locator('.ph-trail-btn').tap();
    const items = await page.locator('.wk-menu [role="menuitem"]').allInnerTexts();
    assert.deepEqual(items.map((x) => x.split('\n')[0].trim()), ['Overview', 'Inbox', 'Members', 'Site settings', 'Tools']);
    assert.equal(await page.locator('.wk-menu [aria-current="page"]').innerText(), 'Overview');
    await shot(page, 'workspace-menu-phone');
    await page.locator('.wk-menu [role="menuitem"]', { hasText: 'Inbox' }).tap();
    await page.locator('.wk-page.is-inbox .wk-msg').first().waitFor();
    assert.equal(await page.locator('.wk-msg').count(), 2);
  });

  await t.test('on a phone the Inbox is the list, then the message; a member is answered in the app', async () => {
    await page.locator('.wk-msg', { hasText: 'Ngun' }).tap();
    await page.locator('.wk-answer').waitFor();
    assert.equal(await page.locator('.wk-list-col').isVisible(), false, 'the message covers the list');
    await page.waitForFunction(() => !document.querySelector('.wk-msg.is-new .wk-from')?.textContent.includes('Ngun'));
    assert.deepEqual(state.marks[0], { id: 11, status: 'read' });
    await page.locator('.wk-answer').fill('Fixed in the next build.');
    await shot(page, 'workspace-answer-phone');
    await page.locator('.wk-msg-actions .btn.primary').tap();
    await page.waitForFunction(() => document.querySelectorAll('.wk-msg').length === 1);
    assert.equal(state.marks.at(-1).answer, 'Fixed in the next build.');
    // Back is the page's, where every page has it: the message first, the list stays.
    assert.equal(await page.locator('.wk-back').isVisible(), false, 'no Back of its own');
    await page.locator('.ph-nav .ph-back').tap();
    await page.locator('.wk-list-col').waitFor();
    assert.equal(await page.evaluate(() => document.body.dataset.phoneView), 'page', 'still the Inbox');
  });

  await t.test('a visitor is answered by email, to the address left', async () => {
    await page.locator('.wk-msg').first().tap();
    await page.locator('.wk-facts a[href^="mailto:visitor@example.com"]').waitFor();
    assert.equal(await page.locator('.wk-answer').count(), 0, 'no answer box for a visitor');
  });

  await t.test('Members on a phone: one line each, the level as a tag, the member opened as a sheet', async () => {
    await page.locator('.ph-trail-btn').tap();
    await page.locator('.wk-menu [role="menuitem"]', { hasText: 'Members' }).tap();
    const row = (name) => page.locator('.wk-table tbody tr', { hasText: name });
    await row('Thang Pau').waitFor();
    const box = await row('Thang Pau').boundingBox();
    assert.ok(box.height < 80, `one line, not two (${Math.round(box.height)}px)`);
    assert.equal(await row('Thang Pau').locator('.wk-col-level').isVisible(), false, 'no level picker in the line');
    assert.match(await row('Thang Pau').locator('.wk-line').innerText(), /^Seen .+ · iPhone or iPad$/);
    assert.equal(await row('Thang Pau').locator('.wk-tag').count(), 0, 'Member, the usual case, has no tag');
    assert.equal(await row('Cing Niang').locator('.wk-tag').innerText(), 'Admin');
    assert.equal(await row('Ngaih Lun').locator('.wk-tag').innerText(), 'Suspended');
    assert.match(await row('Khen').locator('.wk-line').innerText(), /^You · Active now/);
    assert.equal(await row('Khen').locator('.wk-face.is-now').count(), 1, 'a dot for the one seen just now');
    await shot(page, 'workspace-members-phone');

    await row('Thang Pau').tap();
    const sheet = page.locator('.ph-sheet.is-on');
    await sheet.waitFor();
    assert.equal(await page.locator('#ph-sheet-title').innerText(), 'Thang Pau');
    assert.deepEqual(await sheet.locator('.wk-seg button').allInnerTexts(), ['Owner', 'Admin', 'Member']);
    assert.equal(await sheet.locator('.wk-seg button[aria-pressed="true"]').innerText(), 'Member');
    assert.ok((await sheet.locator('.wk-member-facts dt').allInnerTexts()).includes('Signs in with'));
    assert.ok((await sheet.locator('.wk-deed').allInnerTexts()).some((x) => /Suspend/.test(x)));
    await shot(page, 'workspace-member-phone');
    await page.locator('.ph-done').tap();
    await page.waitForFunction(() => !document.querySelector('.ph-sheet.is-on'));
    // The levels: a row of chips that does not wrap.
    const levels = await page.locator('.wk-levels').boundingBox();
    assert.ok(levels.height < 50, `one row of chips (${Math.round(levels.height)}px)`);
  });

  await t.test('Members, Settings and Tools, from the menu; the title says which', async () => {
    for (const [label, sel] of [['Members', '.wk-table tbody tr'], ['Site settings', '.wk-body .acct-list li'], ['Tools', '.tools-page']]) {
      await page.locator('.ph-trail-btn').tap();
      await page.locator('.wk-menu [role="menuitem"]', { hasText: label }).tap();
      await page.locator(sel).first().waitFor();
      assert.equal(await page.locator('.wk-titles h1').innerText(), label);
    }
    await page.locator('.wk-crumb').tap();
    await page.locator('.wk-page.is-overview').waitFor();
  });
});

test('the Workspace on the desktop: a button of the rail, once an admin is signed in', { skip: !(await available()) }, async (t) => {
  const app = await launch();
  const { page } = app;
  const state = site(page, { member: { ...MEMBER, role: 'admin' }, inbox: [{ id: 5, created_at: 1765100000, kind: 'feedback', body: 'Thank you!', reply_to: null, page: null, lang: 'en', app: null, status: 'new', note: null, member: 'Cing', answer: null }] });
  t.after(() => app.close());
  await app.open();
  const button = page.locator('.rib[data-command="workspace"]');
  await button.waitFor();
  assert.equal(await button.locator('use').getAttribute('href'), '#i-briefcase', 'its own icon, not the Settings one');
  await button.click();
  await page.locator('.wk-page.is-overview .wk-kpi').first().waitFor();
  await shot(page, 'workspace-desktop');
  // One slim bar, as Projects and Cards have: Workspace / the section, which opens the menu.
  assert.equal(await page.locator('.wk-crumb').isVisible(), false, 'the bar says where, not a crumb over a title');
  assert.equal(await page.locator('.wk-where').isVisible(), true);
  assert.match(await page.locator('.wk-switch').innerText(), /Overview/);
  assert.ok((await page.locator('.wk-head').boundingBox()).height <= 48, 'a slim bar, not a header');
  assert.equal(await page.locator('.wk-status').isVisible(), true, 'the totals at the foot');
  assert.match(await page.locator('.wk-status').innerText(), /Totals worked out 20 min/, 'when the totals were last worked out');
  // The Now card: the last 30 minutes, from the pulses.
  await page.locator('.wk-now-nums').waitFor();
  assert.equal(await page.locator('.wk-now-nums b').first().innerText(), '12');
  assert.equal(await page.locator('.wk-minutes i').count(), 30, 'a bar a minute');
  assert.match(await page.locator('.wk-now-lists').innerText(), /Yangon, Myanmar/, 'the city, with its country');
  assert.match(await page.locator('.wk-now-chart .wk-readout').innerText(), /\d{1,2}:\d{2}[^\n]*\s+\d+ reading/, 'the last minute read out');
  await page.locator('.wk-minutes i').nth(3).hover();
  assert.match(await page.locator('.wk-now-chart .wk-readout').innerText(), new RegExp(`${5 + ((3 * 5) % 9)} reading`), 'the minute pointed at');
  // The counts the app now sends, each where it is read.
  const text = await page.locator('.wk-counts').textContent();
  for (const want of ['New devices', 'Sittings', 'Reading time', 'Reading by hour', 'Busiest:', 'How regular', 'Where the time goes', 'Books read most', 'John', 'What is used', 'Read aloud', 'Where readers are', 'Not known', 'Cities', 'Mandalay, Myanmar', 'eBible.org · refused to web pages', 'Errors the app met']) {
    assert.ok(text.includes(want), `the Overview has "${want}"`);
  }
  assert.equal(await page.locator('.wk-hours i').count(), 24, 'a bar an hour');
  // Sections of cards, each card titled and saying what it counts.
  assert.deepEqual(await page.locator('.wk-section').evaluateAll((els) => els.map((e) => e.dataset.section)), ['now', 'readers', 'reading', 'health']);
  assert.equal(await page.locator('.wk-counts .wk-card:not(.wk-kpi)').evaluateAll((els) => els.filter((e) => !e.querySelector('.wk-card-t') || !e.querySelector('.wk-card-sub')).length), 0, 'every card: a title and what it counts');
  assert.equal(await page.locator('.wk-kpi .wk-spark').count(), 6, 'the numbers with their days\' line');
  const devices = await page.locator('[data-card="devices"]').boundingBox();
  const places = await page.locator('[data-card="places"]').boundingBox();
  assert.ok(Math.abs(devices.y - places.y) < 2 && Math.abs(devices.height - places.height) < 2, 'side by side, the same height');
  assert.equal(await page.locator('.wk-adopt-day').count(), 7, 'the versions, day by day');
  await page.locator('.wk-grid > .wk-card').last().scrollIntoViewIfNeeded();
  await shot(page, 'workspace-desktop-lower');
  // Arranged by each admin, here: a card hidden, another moved first, the clock in UTC; kept over a repaint.
  await page.locator('.wk-text-btn', { hasText: 'Arrange' }).click();
  await page.locator('.wk-custom-card', { hasText: 'Books read most' }).locator('input').uncheck();
  await page.waitForFunction(() => !document.querySelector('.wk-grid [data-card="books"]'));
  for (let i = 0; i < 10; i += 1) {
    const first = await page.locator('[data-section="readers"] .wk-grid > .wk-card').first().getAttribute('data-card');
    if (first === 'languages') break;
    await page.locator('.wk-custom-card', { hasText: 'Interface languages' }).getByRole('button', { name: /up/ }).click();
    await page.waitForTimeout(150);
  }
  assert.equal(await page.locator('[data-section="readers"] .wk-grid > .wk-card').first().getAttribute('data-card'), 'languages', 'moved to the front of its section');
  await page.locator('.wk-custom-section[data-section="health"] .wk-custom-sub input').uncheck();
  await page.waitForFunction(() => !document.querySelector('.wk-counts [data-section="health"]'));
  await page.locator('.wk-custom-field', { hasText: 'Time zone' }).locator('select').selectOption('UTC');
  await page.locator('.wk-card[data-card="hours"] .wk-card-sub', { hasText: 'in UTC' }).waitFor();
  await page.locator('.wk-custom-field', { hasText: 'Reading now' }).locator('select').selectOption('5');
  await page.waitForFunction(() => document.querySelector('.wk-custom-field:nth-child(3) select')?.value === '5');
  assert.equal(await page.locator('.wk-custom').isVisible(), true, 'the panel stays open as it is drawn again');
  await shot(page, 'workspace-arrange');
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('laisiangtho:workspace:overview:')))));
  assert.deepEqual([kept.hidden, kept.sections.readers[0], kept.zone, kept.window], [['books', 'health'], 'languages', 'UTC', 5]);
  assert.ok(state.liveWindows.includes(5), 'the Now card asks with the window chosen');
  await page.locator('.wk-custom .wk-text-btn', { hasText: 'Back to the usual' }).click();
  await page.locator('.wk-grid [data-card="books"]').waitFor();
  await page.locator('.wk-text-btn', { hasText: 'Arrange' }).click();
  const download = page.waitForEvent('download');
  await page.locator('.wk-text-btn', { hasText: 'Export CSV' }).click();
  const csv = await (await download).path().then((p) => import('node:fs').then((fs) => fs.readFileSync(p, 'utf8')));
  assert.match(csv, /^day,android,ios,web,desktop,chapters,version 26\.12\.08\.224,version 26\.12\.08\.223,other versions\n/);
  assert.match(csv, /\ncountry,MM,120\n/);
  await page.locator('.wk-now-roll').click();
  await page.locator('.toast', { hasText: 'Totals worked out: 14 changed.' }).waitFor();
  await page.locator('.wk-bar').nth(2).hover();
  assert.equal(await page.locator('.wk-bar.is-on').count(), 1, 'the bar pointed at is read out');
  await page.locator('.wk-switch').click();
  assert.equal(await page.locator('.wk-menu [role="menuitem"]', { hasText: 'Site settings' }).count(), 0, 'site settings are the owners\'');
  await shot(page, 'workspace-menu-desktop');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.wk-menu').isVisible(), false, 'Escape closes the menu');
  await page.locator('.wk-switch').click();
  await page.locator('.wk-menu [role="menuitem"]', { hasText: 'Inbox' }).click();
  await page.locator('.wk-page.is-inbox .wk-pane-empty').waitFor();
  assert.equal(await page.locator('.wk-list-col').isVisible(), true, 'wide: the list beside the pane');
  assert.equal(await page.locator('.wk-list-col input[type="search"]').isVisible(), true, 'its search at the head of the list');
  // The list's edge dragged wider, kept over a repaint, and put back with a double click.
  const col = page.locator('.wk-list-col');
  const was = (await col.boundingBox()).width;
  const edge = await page.locator('.wk-resize').boundingBox();
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 200);
  await page.mouse.down();
  await page.mouse.move(edge.x + 140, edge.y + 200, { steps: 6 });
  await page.mouse.up();
  const wider = (await col.boundingBox()).width;
  assert.ok(wider > was + 100, `dragged wider (${was} → ${wider})`);
  assert.equal(await page.evaluate(() => localStorage.getItem('laisiangtho:workspace:list-width')), String(Math.round(wider)));
  await page.locator('.wk-resize').dblclick();
  assert.equal(Math.round((await col.boundingBox()).width), 360, 'a double click: its usual width');
  assert.equal(await page.locator('.wk-switch-setting').count(), 0, 'the contact form\'s switch is the owners\'');
  await page.locator('.wk-text-btn', { hasText: 'Mark all as read' }).waitFor();

  // Taken off the rail, put back from "Add a button", and kept over a reload,
  // when the site answers after the rail is first drawn.
  await page.locator('.rib-add').click();
  await page.locator('.picker-item, [role=option]', { hasText: 'Contact' }).first().click();
  await page.locator('.rib[data-command="contact"]').waitFor();
  // The settings are written to the device's database a moment later.
  await page.waitForTimeout(600);
  await page.reload();
  await page.locator('.rib[data-command="workspace"]').waitFor();
  await page.locator('.rib[data-command="contact"]').waitFor();
});

test('Members and the Inbox come a page at a time: what fits, then more as the end comes into view', { skip: !(await available()) }, async (t) => {
  const app = await launch();
  const { page } = app;
  const people = Array.from({ length: 140 }, (_, i) => ({ id: 1000 - i, name: `Person ${1000 - i}`, email: `p${i}@example.com`, avatar: null, role: i ? 'member' : 'owner', status: 'active', providers: ['google'], apps: [], created_at: 1765000000, seen_at: 1765000000 }));
  const inbox = Array.from({ length: 75 }, (_, i) => ({ id: 500 - i, created_at: 1765100000 - i * 60, kind: 'feedback', body: `Message ${500 - i}`, reply_to: null, page: null, lang: 'en', app: null, status: 'new', note: null, member: 'Cing', answer: null }));
  const state = site(page, { member: { ...MEMBER, id: 1000, role: 'owner' }, people, inbox });
  t.after(() => app.close());
  await app.open();
  await page.locator('.rib[data-command="workspace"]').click();
  await page.locator('.wk-switch').click();
  await page.locator('.wk-menu [role="menuitem"]', { hasText: 'Members' }).click();
  const rows = page.locator('.wk-table tbody tr');
  await rows.first().waitFor();
  const shown = page.locator('.wk-page.is-members .wk-shown');
  await shown.waitFor();
  const first = state.asked[0].limit;
  assert.ok(first >= 10 && first <= 100, `a page the size of the window (${first})`);
  const fits = await page.evaluate(() => window.innerHeight);
  assert.ok((await rows.count()) * 40 >= fits, 'the window filled');
  // To the end: the next pages come by themselves, none twice, none missed.
  for (let i = 0; i < 12 && (await rows.count()) < 140; i += 1) {
    await page.locator('.wk-page.is-members .wk-pager').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
  }
  const names = await rows.locator('.wk-col-name b').evaluateAll((els) => els.map((e) => e.firstChild.textContent));
  assert.equal(names.length, 140);
  assert.equal(new Set(names).size, 140, 'none twice');
  assert.equal(await shown.innerText(), 'Showing 140 of 140');
  assert.equal(await page.locator('.wk-page.is-members .wk-pager button').isVisible(), false, 'no Load more at the very end');
  const befores = state.asked.slice(1).map((a) => a.before);
  assert.ok(befores.length >= 1 && befores.every((b, i) => names.includes(`Person ${b}`) && (i === 0 || b < befores[i - 1])), 'each page asked below the last one shown');
  await shot(page, 'workspace-members-paged');

  // Tools: the form and what it builds, across the page's width.
  await page.locator('.wk-switch').click();
  await page.locator('.wk-menu [role="menuitem"]', { hasText: 'Tools' }).click();
  const tools = page.locator('.wk-wide .tools-page');
  await tools.waitFor();
  const width = await tools.evaluate((el) => el.getBoundingClientRect().width);
  const room = await page.locator('.wk-body').evaluate((el) => el.getBoundingClientRect().width);
  assert.ok(width > room - 80, `Tools uses the width it is given (${Math.round(width)} of ${Math.round(room)})`);
  await shot(page, 'workspace-tools');

  // The Inbox: its list scrolls on its own; the end of it brings the next page.
  await page.locator('.wk-switch').click();
  await page.locator('.wk-menu [role="menuitem"]', { hasText: 'Inbox' }).click();
  const msgs = page.locator('.wk-page.is-inbox .wk-msg');
  await msgs.first().waitFor();
  const before = await msgs.count();
  assert.ok(before < 75, `a page, not all (${before})`);
  assert.match(await page.locator('.wk-page.is-inbox .wk-shown').innerText(), new RegExp(`^Showing ${before} of 75$`));
  await page.locator('.wk-list-scroll').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForFunction((n) => document.querySelectorAll('.wk-page.is-inbox .wk-msg').length > n, before);
  const ids = await msgs.evaluateAll((els) => els.map((e) => e.dataset.id));
  assert.equal(new Set(ids).size, ids.length, 'none twice');
  assert.deepEqual(ids.map(Number), [...ids].map(Number).sort((a, b) => b - a), 'in order, none missed between pages');
  assert.equal(Number(ids.at(-1)), 500 - ids.length + 1);
});
