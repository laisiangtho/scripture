/**
 * A screen that folds: the place kept when a phone opens to its wider screen
 * and closes again, two readings meeting at the fold, and the desk on the
 * lower half of a device standing half open.
 *
 * The fold is reported the way an app's native side reports it (the
 * `laisiangtho:fold` event, app/shell/fold.js): the browser these checks run
 * in has no folding screen to read.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { available, installFromLibrary, launch, settled, until } from './harness.mjs';

/** A closed and an open iPhone Duo, in points. */
const CLOSED = { width: 466, height: 678 };
const OPEN = { width: 669, height: 951 };
const SEATED = { width: 951, height: 669 };

const report = (page, detail) => page.evaluate((d) => { window.dispatchEvent(new CustomEvent('laisiangtho:fold', { detail: d })); }, detail);
/** The first verse with any of it under the top of its reading, and how far down it starts. */
const top = (page, leaf = 0) => page.evaluate((i) => {
  const el = document.querySelectorAll('.panes .leaf-scroll')[i];
  const from = el.getBoundingClientRect().top + (parseFloat(getComputedStyle(el).paddingTop) || 0);
  const verse = [...el.querySelectorAll('.verse[id]')].find((v) => v.getBoundingClientRect().bottom > from + 1);
  return { id: verse?.id ?? null, offset: verse ? Math.round(verse.getBoundingClientRect().top - from) : null };
}, leaf);

/**
 * Verse 6 with its first line just past the top of the reading. A verse well
 * short of the chapter's end: nearer it, the wider page has too little below
 * the verse to bring it to the top, and stops at its foot.
 */
const toVerse6 = (page) => page.evaluate(() => {
  const verse = document.getElementById('v6');
  const leaf = verse.closest('.leaf-scroll');
  leaf.scrollTop += verse.getBoundingClientRect().top - leaf.getBoundingClientRect().top - (parseFloat(getComputedStyle(leaf).paddingTop) || 0) + 10;
  // The page is told now. A browser sends `scroll` with its next drawing, and
  // the engine these checks also run in (WebKit, with no screen) draws rarely:
  // the window had changed before the page heard of the scrolling.
  leaf.dispatchEvent(new Event('scroll'));
});

test('a folding phone', { skip: !(await available()) }, async (t) => {
  const app = await launch({ viewport: CLOSED, phone: true, colorScheme: 'light' });
  const { page } = app;
  t.after(() => app.close());
  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await installFromLibrary(page, 'kjv1611');
  await installFromLibrary(page, 'ddb1931');
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  // Pressed through the page: the Library's own bar may lie over the tab.
  await page.evaluate(() => document.querySelector('.ph-tab[data-tab="read"]').click());
  await page.evaluate(() => { location.hash = '#/1/1'; });
  await page.waitForSelector('.verse');
  await page.evaluate(() => document.querySelector('.ph-hint-ok')?.click());

  await t.test('opened and closed mid-chapter, the reader is at the same verse', async () => {
    assert.equal(await page.evaluate(() => document.body.dataset.phone), 'on', 'closed, it is a phone');
    await toVerse6(page);
    const before = await settled(() => top(page), { what: 'the place, closed' });
    assert.equal(before.id, 'v6');

    await page.setViewportSize(OPEN);
    await page.waitForFunction(() => document.body.dataset.phone !== 'on');
    const open = await settled(() => top(page), { what: 'the place, open' });
    assert.equal(open.id, 'v6', 'the same verse at the top of the wider page');
    assert.ok(Math.abs(open.offset - before.offset) <= 2, `as far down as it was (${open.offset} for ${before.offset})`);

    await page.setViewportSize(CLOSED);
    await page.waitForFunction(() => document.body.dataset.phone === 'on');
    const closed = await settled(() => top(page), { what: 'the place, closed again' });
    assert.equal(closed.id, 'v6', 'and closed again');
    assert.ok(Math.abs(closed.offset - before.offset) <= 2, `as far down as it was (${closed.offset} for ${before.offset})`);
  });

  await t.test('at the top of a chapter nothing is moved', async () => {
    // Once the page has done putting the last place back (it holds it for a
    // moment against anything but the reader's hand).
    await page.waitForTimeout(500);
    // Told at once, as above.
    await page.evaluate(() => { const leaf = document.querySelector('.panes .leaf-scroll'); leaf.scrollTop = 0; leaf.dispatchEvent(new Event('scroll')); });
    await page.waitForTimeout(200);
    await page.setViewportSize(OPEN);
    await page.waitForFunction(() => document.body.dataset.phone !== 'on');
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => document.querySelector('.panes .leaf-scroll').scrollTop), 0);
  });

  await t.test('a place noted in one chapter is not kept in the next', async () => {
    await page.waitForTimeout(500);
    await toVerse6(page);
    assert.equal((await settled(() => top(page), { what: 'the place' })).id, 'v6');
    // The next chapter opens at its top, with no scrolling to note it by.
    await page.evaluate(() => { location.hash = '#/1/2'; });
    await page.waitForFunction(() => document.querySelector('.panes .leaf-scroll')?.scrollTop === 0 && document.querySelectorAll('.panes .verse').length === 25);
    await page.waitForTimeout(300);
    await page.setViewportSize({ width: 720, height: 951 });
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => document.querySelector('.panes .leaf-scroll').scrollTop), 0, 'the new chapter is still at its top');
    await page.setViewportSize(OPEN);
    await page.evaluate(() => { location.hash = '#/1/1'; });
    await page.waitForFunction(() => document.querySelectorAll('.panes .verse').length === 31);
  });

  await t.test('open, the phone\'s layout can be kept, from Settings', async () => {
    assert.equal(await page.evaluate(() => document.body.dataset.phone ?? null), null, 'open, it is a tablet\'s by itself');
    await page.keyboard.press('Control+p');
    await page.locator('.modal-input').fill('Settings');
    await page.waitForTimeout(300);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.doc.settings');
    const keep = page.locator('.doc.settings input[role="switch"][aria-label="Phone layout on this screen"]');
    assert.equal(await keep.count(), 1, 'offered on a screen wide enough for either');
    assert.equal(await keep.isChecked(), false);
    await keep.evaluate((el) => el.click());
    await page.waitForFunction(() => document.body.dataset.phone === 'on');
    assert.ok(await page.locator('.ph-tabs').isVisible(), 'the phone\'s bar of tabs');
    // Back to the reading: the verse it was at, and the chapter.
    await page.evaluate(() => document.querySelector('.ph-tab[data-tab="read"]').click());
    await page.waitForFunction(() => document.body.dataset.phoneView === 'read');
    assert.equal(await page.evaluate(() => location.hash), '#/1/1');
    // Closed, it is a phone's whatever is set, and Settings does not offer it there.
    await page.setViewportSize(CLOSED);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => document.body.dataset.phone), 'on');
    await page.setViewportSize(OPEN);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => document.body.dataset.phone), 'on', 'opened again, still the phone\'s');
    // Put back, for what follows.
    await page.evaluate(() => document.querySelector('.ph-tab[data-tab="more"]').click());
    // The row on show: another page's row of the same name may be in the page, not drawn.
    await page.locator('.ph-screen .ph-row:visible', { hasText: 'Settings' }).first().tap();
    await page.waitForSelector('.doc.settings');
    const again = page.locator('.doc.settings input[role="switch"][aria-label="Phone layout on this screen"]');
    assert.equal(await again.isChecked(), true);
    await again.evaluate((el) => el.click());
    await page.waitForFunction(() => document.body.dataset.phone !== 'on');
    // Settings closed, and the reading's tab pressed: it is in front again.
    await page.evaluate(() => document.querySelector('.tabstrip .tab.is-active .t-close').click());
    await page.locator('.tabstrip .tab[data-kind="chapter"]').click();
    await until(() => page.evaluate(() => [...document.querySelectorAll('.panes .verse')].filter((v) => v.getClientRects().length).length), (n) => n === 31, { what: 'the reading' });
  });

  await t.test('open like a book, two readings meet at the fold', async () => {
    // A second reading beside the first.
    await page.evaluate(() => document.querySelector('button[aria-label="Open parallel pane"]')?.click());
    await page.waitForFunction(() => document.querySelectorAll('.panes > .leaf').length === 2);
    const leaves = () => page.evaluate(() => [...document.querySelectorAll('.panes > .leaf')].map((el) => { const b = el.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right) }; }));
    const even = await settled(leaves, { what: 'the readings' });
    // The fold a little off the middle, with a strip kept clear: the panes
    // follow it, which an even split would not.
    await report(page, { segments: [{ x: 0, y: 0, width: 350, height: 951 }, { x: 362, y: 0, width: 307, height: 951 }], posture: 'continuous' });
    await page.waitForFunction(() => document.body.dataset.fold === 'book');
    const split = await settled(leaves, { what: 'the readings at the fold' });
    assert.equal(split[0].right, 350, 'the first ends at the fold');
    assert.equal(split[1].left, 362, 'the second starts past it');
    assert.notDeepEqual(split, even);
    // Nothing of either reading is under the fold.
    const under = await page.evaluate(() => [...document.querySelectorAll('.panes .verse')].filter((v) => { const b = v.getBoundingClientRect(); return b.width && b.left < 362 && b.right > 350; }).length);
    assert.equal(under, 0, 'no verse across the fold');
    // Nor is the bar of buttons over the foot of the reading.
    const bar = await page.evaluate(() => { const el = document.querySelector('.mobile-bar'); const b = el.getBoundingClientRect(); return getComputedStyle(el).display === 'none' ? null : { left: b.left, right: b.right }; });
    assert.ok(bar, 'the bar is there at this width');
    assert.ok(bar.right <= 350 && bar.left >= 0, `the bar in the first half (${Math.round(bar.left)}–${Math.round(bar.right)})`);
    // One reading has the whole screen again.
    await page.locator('.leaf[data-role="compare"] .leaf-close').click();
    await page.waitForFunction(() => document.querySelectorAll('.panes > .leaf').length === 1);
  });

  await t.test('a screen in one piece again is laid out as before', async () => {
    await report(page, { segments: null, posture: 'continuous' });
    await page.waitForFunction(() => !document.body.dataset.fold);
    assert.equal(await page.evaluate(() => document.body.style.getPropertyValue('--fold-at')), '');
    assert.equal(await page.evaluate(() => document.querySelector('.fold-desk').hidden), true);
  });

  await t.test('standing half open, the app is the upper half and the desk the lower', async () => {
    await page.setViewportSize(SEATED);
    await page.waitForTimeout(300);
    const halves = [{ x: 0, y: 0, width: 951, height: 328 }, { x: 0, y: 341, width: 951, height: 328 }];
    // Held flat, a fold across the screen changes nothing.
    await report(page, { segments: halves, posture: 'continuous' });
    assert.equal(await page.evaluate(() => document.body.dataset.fold ?? null), null);
    await report(page, { segments: halves, posture: 'folded' });
    await page.waitForFunction(() => document.body.dataset.fold === 'tabletop');
    const boxes = await settled(() => page.evaluate(() => {
      const box = (el) => { const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom) }; };
      return { app: box(document.querySelector('#app')), desk: box(document.querySelector('.fold-desk')), panes: box(document.querySelector('.panes')) };
    }), { what: 'the two halves' });
    assert.equal(boxes.app.bottom, 328, 'the app ends at the fold');
    assert.ok(boxes.panes.bottom <= 328, 'and so does the reading');
    assert.deepEqual(boxes.desk, { top: 341, bottom: 669 }, 'the desk is the lower half');
    assert.match(await page.locator('.fdk-title').innerText(), /Genesis 1/);

    // The desk turns the chapter and sets the text's size.
    await page.locator('.fdk-next').click();
    await page.waitForFunction(() => location.hash.startsWith('#/1/2'));
    assert.match(await page.locator('.fdk-title').innerText(), /Genesis 2/);
    await page.locator('.fdk-prev').click();
    await page.waitForFunction(() => location.hash.startsWith('#/1/1'));
    // Of a verse on show: another tab's reading may be in the page, not drawn.
    const size = () => page.evaluate(() => parseFloat(getComputedStyle([...document.querySelectorAll('.panes .verse')].find((v) => v.getClientRects().length)).fontSize));
    const was = await size();
    await page.locator('.fdk-larger').click();
    assert.equal(await until(size, (now) => now > was, { what: 'larger text' }), was + 1);
    await page.locator('.fdk-smaller').click();
    assert.equal(await until(size, (now) => now < was + 1, { what: 'the text as it was' }), was);
    // A chapter turned from the desk is not put at the last one's verse.
    // Every button has a name.
    assert.deepEqual(await page.locator('.fold-desk button:not([hidden])').evaluateAll((els) => els.filter((b) => !b.getAttribute('aria-label')).length), 0);

    // Opened flat again, the desk goes and the app has the screen.
    await report(page, { segments: halves, posture: 'continuous' });
    await page.waitForFunction(() => !document.body.dataset.fold);
    assert.equal(await page.evaluate(() => Math.round(document.querySelector('#app').getBoundingClientRect().bottom)), 669);
  });

  await t.test('a phone\'s own layout is not divided into a page and a desk', async () => {
    await page.setViewportSize({ width: 412, height: 800 });
    await page.waitForFunction(() => document.body.dataset.phone === 'on');
    await report(page, { segments: [{ x: 0, y: 0, width: 412, height: 394 }, { x: 0, y: 406, width: 412, height: 394 }], posture: 'folded' });
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => document.body.dataset.fold ?? null), null);
    assert.equal(await page.evaluate(() => document.querySelector('.fold-desk').hidden), true);
  });

  await t.test('a report that is not one is refused aloud', async () => {
    const errors = [];
    page.once('pageerror', (e) => errors.push(e.message));
    await page.evaluate(() => { window.dispatchEvent(new CustomEvent('laisiangtho:fold', { detail: 'open' })); });
    await page.waitForTimeout(100);
    assert.match(errors.join(), /laisiangtho:fold: detail is/);
  });
});

test('an iPhone Duo closed: the layout stands beside the system\'s column', { skip: !(await available()) || process.env.E2E_BROWSER === 'webkit' }, async (t) => {
  // The column is a safe area down the right of an upright screen (84 points
  // of 466, and none at the top), which only Chromium can be told to have.
  const app = await launch({ viewport: CLOSED, phone: true, colorScheme: 'light' });
  const { page } = app;
  t.after(() => app.close());
  await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { right: 84, bottom: 34 } });
  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await installFromLibrary(page, 'kjv1611');
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  assert.equal(await page.evaluate(() => document.body.dataset.insetRight), 'on');
  const clear = 466 - 84;
  /** Everything on show that is fixed to the screen, and how far right it reaches. */
  const reach = () => page.evaluate(() => [...document.querySelectorAll('body > *, .ph-nav *, .ph-tabs *, .library-item, .lib-tab, .leaf-scroll')]
    .filter((el) => { const b = el.getBoundingClientRect(); const cs = getComputedStyle(el); return b.width > 0 && b.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05; })
    .map((el) => ({ what: el.outerHTML.slice(0, 70), right: Math.round(el.getBoundingClientRect().right) }))
    .sort((a, b) => b.right - a.right)[0]);
  // The Library, with its bar of tabs and its sticky choices.
  let far = await reach();
  assert.ok(far.right <= clear, `the Library keeps to the left of the column (${far.what} reaches ${far.right} of ${clear})`);
  // The reading, its bar and the tabs at the foot.
  await page.evaluate(() => document.querySelector('.ph-tab[data-tab="read"]').click());
  await page.evaluate(() => { location.hash = '#/1/1'; });
  await page.waitForSelector('.panes .verse');
  await page.waitForTimeout(400);
  far = await reach();
  assert.ok(far.right <= clear, `the reading keeps to the left of the column (${far.what} reaches ${far.right} of ${clear})`);
  const bar = await page.evaluate(() => { const b = document.querySelector('.ph-tabs').getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right) }; });
  assert.ok(bar.left >= 0 && bar.right <= clear && bar.right > clear - 40, `the tabs span what is left (${bar.left}–${bar.right})`);
  // A sheet opened over it too.
  await page.evaluate(() => document.querySelector('.ph-nav .ph-aa, .ph-nav [aria-label="Text and layout"]')?.click());
  await page.waitForTimeout(600);
  const sheet = await page.evaluate(() => { const el = document.querySelector('.ph-sheet'); const b = el.getBoundingClientRect(); return { open: !el.inert, right: Math.round(b.right) }; });
  assert.ok(sheet.right <= clear, `a sheet keeps to the left of it (${sheet.right})`);
  // With no such area the page is the whole screen, as on any phone.
  await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34 } });
  await page.setViewportSize({ width: 430, height: 932 });
  await page.waitForFunction(() => !document.body.dataset.insetRight);
  assert.equal(await page.evaluate(() => Math.round(document.body.getBoundingClientRect().right)), 430);
});

test('an iPhone Duo open, as its simulator reports it', { skip: !(await available()) }, async (t) => {
  // What iOS said of the open screen (run 50757783575): 951 by 669, a division
  // 40 wide down the middle that is active only while half open, and the
  // clock's corner at the top of the far end, reaching below the safe area.
  const regions = (active) => ({
    width: 951, height: 669,
    divisions: [{ active, x: 455.5, y: 0, width: 40, height: 669 }],
    occlusions: [{ active: false, x: 677.3, y: 21, width: 37, height: 37 }, { active: true, x: 867, y: 0, width: 84, height: 124 }],
  });
  const say = (page, detail) => page.evaluate((d) => { window.dispatchEvent(new CustomEvent('laisiangtho:regions', { detail: d })); }, detail);
  const app = await launch({ viewport: { width: 951, height: 669 }, colorScheme: 'light' });
  const { page } = app;
  t.after(() => app.close());
  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await installFromLibrary(page, 'kjv1611');
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await page.evaluate(() => { location.hash = '#/1/1'; });
  await page.locator('.tabbar .tab', { hasText: 'Genesis 1' }).click();
  await page.waitForSelector('.panes .verse[id]:visible');
  const edges = () => page.evaluate(() => {
    const rect = (sel) => { const el = document.querySelector(sel); const r = el?.getBoundingClientRect(); return r && r.width ? { left: Math.round(r.left), right: Math.round(r.right) } : null; };
    const bar = document.querySelector('.tabbar');
    const last = [...bar.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => b.getBoundingClientRect().right);
    return { fold: document.body.dataset.fold ?? null, side: document.body.dataset.foldSide ?? null, sidebar: rect('.sidebar.left'), work: rect('.workspace'), lastButton: Math.round(Math.max(...last)), left: document.body.dataset.left };
  });

  await say(page, regions(false));
  let now = await edges();
  assert.equal(now.fold, null, 'flat, the screen is one piece');
  assert.equal(now.left, 'open', 'the sidebar is open at this width');
  assert.ok(now.lastButton <= 867, `the top row ends before the clock's corner: ${now.lastButton}`);
  const flat = now.sidebar.right;

  await say(page, regions(true));
  now = await edges();
  assert.equal(now.fold, 'book');
  assert.equal(now.side, 'on');
  assert.ok(Math.abs(now.sidebar.right - 455.5) <= 1, `the sidebar ends at the fold: ${now.sidebar.right}`);
  assert.ok(now.work.left >= 495, `the readings start past it: ${now.work.left}`);

  await say(page, regions(false));
  now = await edges();
  assert.equal(now.side, null);
  assert.equal(now.sidebar.right, flat, 'flat again, the sidebar is its own width');
});
