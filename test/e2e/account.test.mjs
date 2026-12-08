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
function site(page, { member, inbox = [], mine = [] }) {
  const state = { member, deleted: null, sent: [], marks: [], seen: 0, inbox, mine };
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
      return answer({ messages: state.inbox.filter((m) => status === 'all' || m.status === status), more: false, counts });
    }
    const one = path.match(/^\/api\/inbox\/(\d+)$/);
    if (one && post) {
      const m = state.inbox.find((x) => x.id === Number(one[1]));
      const change = request.postDataJSON();
      state.marks.push({ id: m.id, ...change });
      Object.assign(m, change, change.answer ? { status: change.status ?? 'replied' } : {});
      return answer({ ok: true, status: m.status, note: m.note ?? null, answer: m.answer ?? null, answered_at: m.answer ? 1765000000 : null });
    }
    if (path === '/api/settings') return answer({ settings: [{ key: 'signup.open', value: 'on', about: 'New accounts.' }, { key: 'contact.open', value: 'on', about: 'The contact form.' }] });
    if (path === '/api/members') return answer({ members: [{ ...state.member, status: 'active', providers: ['google'], apps: 1, seen_at: 1765000000 }], next: null });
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
  const { page, state, more } = await phone(t, { member: { ...MEMBER, role: 'owner' }, inbox });

  await t.test('More has the Workspace, with the unread count', async () => {
    await more();
    const row = page.locator('.ph-screen .ph-row', { hasText: 'Workspace' });
    await row.waitFor();
    assert.equal(await row.locator('.ws-badge').innerText(), '2');
    await row.tap();
    await page.locator('.ws-msg').first().waitFor();
    assert.equal(await page.locator('.ws-msg').count(), 2);
    await shot(page, 'workspace-phone');
  });

  await t.test('a message opened is read; a member is answered in the app', async () => {
    await page.locator('.ws-msg', { hasText: 'Ngun' }).locator('.ws-msg-head').tap();
    await page.locator('.ws-answer').waitFor();
    await page.waitForFunction(() => !document.querySelector('.ws-msg.is-new .ws-from')?.textContent.includes('Ngun'));
    assert.deepEqual(state.marks[0], { id: 11, status: 'read' });
    await page.locator('.ws-answer').fill('Fixed in the next build.');
    await shot(page, 'workspace-answer-phone');
    await page.locator('.ws-msg-actions .btn.primary').tap();
    await page.waitForFunction(() => document.querySelectorAll('.ws-msg').length === 1);
    assert.equal(state.marks.at(-1).answer, 'Fixed in the next build.');
  });

  await t.test('a visitor is answered by email, to the address left', async () => {
    await page.locator('.ws-msg-head').first().tap();
    const mail = page.locator('.ws-facts a[href^="mailto:visitor@example.com"]');
    await mail.waitFor();
    assert.equal(await page.locator('.ws-msg.is-open .ws-answer').count(), 0, 'no answer box for a visitor');
  });

  await t.test('Members, Settings and Tools are its other tabs', async () => {
    for (const [id, sel] of [['members', '.acct-members-list li'], ['settings', '.ws-body .acct-list li'], ['tools', '.tools-page']]) {
      await page.locator(`.ws-tab[data-id="${id}"]`).tap();
      await page.locator(sel).first().waitFor();
    }
    await shot(page, 'workspace-tools-phone');
  });
});

test('the Workspace on the desktop: a button of the rail, once an admin is signed in', { skip: !(await available()) }, async (t) => {
  const app = await launch();
  const { page } = app;
  site(page, { member: { ...MEMBER, role: 'admin' }, inbox: [] });
  t.after(() => app.close());
  await app.open();
  const button = page.locator('.rib[data-command="workspace"]');
  await button.waitFor();
  assert.equal(await button.locator('use').getAttribute('href'), '#i-briefcase', 'its own icon, not the Settings one');
  await button.click();
  await page.locator('.doc.ws-page .ws-tab[data-id="inbox"][aria-selected="true"]').waitFor();
  await page.locator('.ws-empty').waitFor();
  assert.equal(await page.locator('.ws-tab[data-id="settings"]').count(), 0, 'site settings are the owners\'');
  await shot(page, 'workspace-desktop');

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
