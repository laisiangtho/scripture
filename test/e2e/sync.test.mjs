/**
 * A member's notes and bookmarks on two devices: two browsers, each with the
 * real build and its own storage, and one stand-in for the site that keeps
 * what they send as the Worker does (the later change of two; worker/routes/
 * sync.js is tested against the real schema in test/sync.test.js).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { available, installFromLibrary, launch, until } from './harness.mjs';

const MEMBER = { id: 7, name: 'Reader', email: 'reader@example.com', avatar: null, role: 'member', providers: ['google'] };

/** The site, for every device given to it. */
function site() {
  const state = { items: new Map(), rev: 0, signedIn: true, down: false, posts: 0 };
  const serve = (app) => app.page.context().route(/\/api\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const answer = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname === '/api/site') return answer({ signin: ['google'], contact: false });
    if (url.pathname === '/api/me') return answer({ member: state.signedIn ? MEMBER : null });
    if (url.pathname === '/api/devices') return answer({ devices: [] });
    if (url.pathname === '/api/messages') return answer({ messages: [] });
    if (url.pathname === '/api/sync') {
      if (state.down) return route.abort('internetdisconnected');
      if (!state.signedIn) return answer({ error: { code: 'unauthorized', message: 'Sign in to do this.' } }, 401);
      if (request.method() === 'GET') {
        const since = Number(url.searchParams.get('since') ?? 0);
        const items = [...state.items.values()].filter((i) => i.rev > since).sort((a, b) => a.rev - b.rev);
        return answer({ items, rev: items.length ? items.at(-1).rev : since, more: false });
      }
      state.posts += 1;
      let kept = 0;
      for (const item of request.postDataJSON().items) {
        const key = `${item.kind}:${item.id}`;
        const had = state.items.get(key);
        if (had && had.changed >= item.changed) continue;
        state.rev += 1;
        kept += 1;
        state.items.set(key, { kind: item.kind, id: item.id, changed: item.changed, deleted: item.deleted === true, body: item.deleted ? null : item.body, rev: state.rev });
      }
      return answer({ rev: state.rev, kept });
    }
    if (url.pathname === '/api/corrections/mine') return answer({ corrections: [] });
    return answer({ ok: true });
  });
  /** As if another of the member's devices had sent it. */
  const give = (kind, id, body) => { state.rev += 1; state.items.set(`${kind}:${id}`, { kind, id, changed: Date.now(), deleted: false, body, rev: state.rev }); };
  return { state, serve, give, has: (key) => state.items.get(key) };
}

/** A device, on its first run, with one translation. */
async function device(server) {
  const app = await launch();
  await server.serve(app);
  await app.open();
  await app.page.waitForSelector('.wl', { timeout: 20000 });
  await app.page.locator('.wl .btn.primary').click();
  await installFromLibrary(app.page, 'kjv1611');
  await app.page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  return app;
}

const palette = async (page, text) => {
  await page.keyboard.press('Control+p');
  await page.locator('.modal-input').fill(text);
  await page.waitForTimeout(250);
  await page.keyboard.press('Enter');
};
/** The reading brought to the front at a chapter. */
const chapter = async (page, hash) => {
  await page.keyboard.press('Escape');
  await page.locator('.tabstrip .tab[data-kind="chapter"]').first().click();
  await page.waitForSelector('.vblock');
  // The tab coming to the front writes its own place in the address: the new one after.
  await page.waitForTimeout(400);
  await page.evaluate((h) => { location.hash = h; }, hash);
  const [, book, number] = hash.split('/');
  await page.waitForFunction(([b, c]) => {
    const tab = document.querySelector('.tabstrip .tab.is-active');
    return location.hash === `#/${b}/${c}` && document.querySelector('.vblock') && tab?.dataset.kind === 'chapter';
  }, [book, number]);
  await page.waitForTimeout(300);
};
const marked = (page) => page.locator('.vblock .verse.is-marked').evaluateAll((els) => els.map((el) => el.closest('.vblock').dataset.verse));
/** Back in front, as a reader switching to the app is: the engine asks the site. */
const toFront = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('sync: a bookmark and a note made on one device are on the other; a deletion too', async (t) => {
  const ready = await available();
  if (!ready.ok) { t.skip(ready.why); return; }
  const server = site();
  const a = await device(server);
  const b = await device(server);
  t.after(async () => { await a.close(); await b.close(); });

  await t.test('made on the first, sent a few seconds after', async () => {
    await palette(a.page, 'mark exo 2:3');
    await a.page.waitForFunction(() => document.querySelectorAll('.verse.is-marked').length === 1);
    await until(async () => server.has('marks:2.2.3'), (item) => Boolean(item) && !item.deleted, { what: 'the bookmark on the site', timeout: 15000, every: 200 });
    await palette(a.page, 'note gen 1:1');
    await a.page.waitForSelector('.composer:not([hidden])');
    await a.page.locator('.composer textarea').fill('Written on the first device.');
    await until(async () => [...server.state.items.values()].find((i) => i.kind === 'notes'), (item) => item?.body?.text === 'Written on the first device.', { what: 'the note on the site', timeout: 20000, every: 200 });
  });

  await t.test('on the second when it comes to the front, in the reading and in storage that outlives a reload', async () => {
    await toFront(b.page);
    await chapter(b.page, '#/2/2');
    await until(() => marked(b.page), (verses) => verses.includes('3'), { what: 'Exodus 2:3 marked on the second device', timeout: 20000, every: 200 });
    await b.page.reload();
    await b.page.waitForSelector('#app .body-row');
    await chapter(b.page, '#/2/2');
    await until(() => marked(b.page), (verses) => verses.includes('3'), { what: 'still marked after a reload', timeout: 15000, every: 200 });
    await chapter(b.page, '#/1/1');
    await b.page.waitForFunction(() => document.querySelector('.vblock[data-verse="1"] .verse-note-dot'), null, { timeout: 15000 });
  });

  await t.test('the Account page says when, and Sync now asks at once', async () => {
    await palette(b.page, 'Account');
    const line = b.page.locator('.acct-sync-line');
    await line.waitFor();
    await b.page.waitForFunction(() => document.querySelector('.acct-sync-line')?.dataset.status === 'idle');
    assert.match(await line.innerText(), /^Last synced /);
    const before = server.state.posts;
    await b.page.locator('.acct-sync .btn').click();
    await b.page.waitForFunction(() => document.querySelector('.acct-sync-line')?.dataset.status === 'idle');
    assert.equal(server.state.posts, before, 'nothing of its own to send');
  });

  await t.test('how the text is set goes too, and a record from another device is kept by this one', async () => {
    const theme = (page) => page.evaluate(() => document.documentElement.dataset.theme);
    const was = await theme(a.page);
    // Theme goes round system, dark and light: pressed until the page itself has changed.
    await a.page.keyboard.press('Escape');
    for (let i = 0; i < 3 && await theme(a.page) === was; i += 1) {
      await palette(a.page, 'Theme');
      await a.page.waitForTimeout(400);
    }
    assert.notEqual(await theme(a.page), was, 'the theme changed on the first device');
    const sent = await until(async () => server.has('settings:reader'), (item) => Boolean(item), { what: 'the settings on the site', timeout: 15000, every: 200 });
    assert.ok(['dark', 'light', 'system'].includes(sent.body.values.theme), JSON.stringify(sent.body));
    assert.ok(!('readingSize' in sent.body.values) && !('book' in sent.body.values), 'sizes and the place read stay with the device');
    server.give('records', 'ink', { id: 'ink', value: { '2.2': [] } });
    await palette(b.page, 'Account');
    await b.page.locator('.acct-sync .btn').click();
    await b.page.waitForFunction((t) => document.documentElement.dataset.theme === t, await theme(a.page), { timeout: 15000 });
    const kept = await b.page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('lai-siangtho');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => { const get = open.result.transaction('records').objectStore('records').get('ink'); get.onsuccess = () => resolve(get.result ?? null); };
    }));
    assert.deepEqual(kept, { id: 'ink', value: { '2.2': [] } });
    assert.match(await b.page.locator('.acct-sync > .acct-note').first().innerText(), /reading plan and memory verses/);
  });

  await t.test('removed on the second, gone from the first', async () => {
    await palette(b.page, 'mark exo 2:3');
    await until(async () => server.has('marks:2.2.3'), (item) => item?.deleted === true, { what: 'the deletion on the site', timeout: 15000, every: 200 });
    await chapter(a.page, '#/2/2');
    await toFront(a.page);
    // Coming to the front asks at most once a minute; Sync now does not wait.
    await palette(a.page, 'Account');
    await a.page.locator('.acct-sync .btn').click();
    await a.page.waitForFunction(() => document.querySelector('.acct-sync-line')?.dataset.status === 'idle');
    await chapter(a.page, '#/2/2');
    await until(() => marked(a.page), (verses) => !verses.includes('3'), { what: 'the mark gone from the first device', timeout: 15000, every: 200 });
  });

  await t.test('with the site out of reach the change waits and is said to; it goes when the site is back', async () => {
    server.state.down = true;
    await palette(a.page, 'mark exo 2:4');
    await palette(a.page, 'Account');
    await a.page.locator('.acct-sync .btn').click();
    await a.page.waitForFunction(() => document.querySelector('.acct-sync-line')?.dataset.status === 'failed', null, { timeout: 15000 });
    assert.match(await a.page.locator('.acct-sync-line').innerText(), /1 change is waiting/);
    server.state.down = false;
    await a.page.locator('.acct-sync .btn').click();
    await until(async () => server.has('marks:2.2.4'), (item) => Boolean(item), { what: 'the waiting bookmark on the site', timeout: 15000, every: 200 });
  });

  await t.test('nothing went wrong on either', () => {
    const quiet = (problems) => problems.filter((p) => !/internetdisconnected|ERR_INTERNET_DISCONNECTED|Failed to fetch|Load failed/.test(p));
    assert.deepEqual(quiet(a.problems), []);
    assert.deepEqual(quiet(b.problems), []);
  });
});
