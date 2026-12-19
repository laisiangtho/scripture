/**
 * The phone shell: five places in a floating tab bar, the reading's controls
 * over the text, and everything chosen or done from a sheet. The desktop's
 * frame is not on screen at all; a window made wider gets it back.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { available, ENGINE, installFromLibrary, launch, NO_TOUCH, settled, settledBox, until } from './harness.mjs';

const ready = await available();
const options = ready.ok ? {} : { skip: `end-to-end: ${ready.why}` };

test('the phone shell', options, async (t) => {
  const app = await launch({ viewport: { width: 390, height: 844 }, phone: true });
  const { page } = app;
  t.after(() => app.close());
  const tab = (id) => page.locator(`.ph-tab[data-tab="${id}"]`);
  const sheet = page.locator('.ph-sheet.is-on');
  const closeSheet = async () => { await page.locator('.ph-done').tap(); await page.waitForFunction(() => !document.querySelector('.ph-sheet.is-on')); };
  const where = () => page.locator('.ph-where span').innerText();

  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await installFromLibrary(page, 'kjv1611');
  await installFromLibrary(page, 'ddb1931');
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));

  await t.test('five places, and none of the desktop\'s frame', async () => {
    assert.deepEqual(await page.locator('.ph-tab').evaluateAll((els) => els.map((el) => el.dataset.tab)), ['read', 'search', 'library', 'study', 'more']);
    assert.equal(await tab('library').getAttribute('aria-current'), 'page', 'the Library, where the first run left off');
    for (const part of ['.tabbar', '.ribbon', '.statusbar', '.mobile-bar', '.sidebar.left', '.leaf-head']) {
      assert.equal(await page.locator(part).first().isVisible(), false, `${part} is not on a phone`);
    }
    const names = await page.locator('.ph-tab').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
    assert.deepEqual(names, ['Read', 'Search', 'Library', 'Study', 'More'], 'each tab has its name, for a screen reader');
    const size = await tab('read').boundingBox();
    assert.ok(size.height >= 44 && size.width >= 44, 'a tab is big enough for a finger');
  });

  await t.test('Read: the translation, the passage, text and the chapter\'s menu over the text', async () => {
    await tab('read').tap();
    await page.waitForSelector('.leaf[data-pane="0"] .vblock');
    assert.equal(await where(), 'Genesis 1');
    assert.ok(await page.locator('.ph-tr').isVisible() && await page.locator('.ph-aa').isVisible() && await page.locator('.ph-menu').isVisible());
    const text = await page.locator('.leaf[data-pane="0"] .note').boundingBox();
    assert.ok(text.width >= 388, 'the reading runs edge to edge');
    // The status bar in the colour of what is at the top: the reading's page here, the ground elsewhere.
    const bar = () => page.evaluate(() => document.querySelector('meta[name="theme-color"]')?.content);
    const css = (name) => page.evaluate((n) => getComputedStyle(document.body).getPropertyValue(n).trim(), name);
    assert.equal(await bar(), await css('--bg-primary'));
    await tab('library').tap();
    await page.waitForFunction((c) => document.querySelector('meta[name="theme-color"]')?.content === c, await css('--ph-ground'));
    await tab('read').tap();
    await page.waitForFunction((c) => document.querySelector('meta[name="theme-color"]')?.content === c, await css('--bg-primary'));
  });

  await t.test('a verse number is pointed out once, and Got it puts that away for good', async () => {
    await page.waitForSelector('.ph-hint', { timeout: 5000 });
    assert.match(await page.locator('.ph-hint b').innerText(), /verse number/);
    // The chapter may be drawn once more as the tip comes (WebKit): the mark settles on one number.
    await page.waitForFunction(() => document.querySelectorAll('.leaf[data-pane="0"] .vnum.is-pointed').length === 1, null, { timeout: 5000 }).catch(() => {});
    assert.equal(await page.locator('.leaf[data-pane="0"] .vnum.is-pointed').count(), 1, 'one number is the one pointed at');
    // It points at the reading: on another tab it is not there, and it is back with the reading.
    await tab('search').tap();
    await page.waitForFunction(() => !document.querySelector('.ph-hint'));
    assert.equal(await page.locator('.vnum.is-pointed').count(), 0, 'nor is a number left marked');
    await tab('read').tap();
    await page.waitForSelector('.ph-hint', { timeout: 5000 });
    await page.locator('.ph-hint-ok').tap();
    await page.waitForFunction(() => !document.querySelector('.ph-hint'));
    await page.waitForTimeout(800);
    assert.equal(await page.locator('.ph-hint').count(), 0, 'and it does not come back');
  });

  await t.test('a button that opens a sheet puts it away: pressed again, the sheet goes and stays gone', async () => {
    const aa = await page.locator('.ph-aa').boundingBox();
    const press = () => page.touchscreen.tap(aa.x + aa.width / 2, aa.y + aa.height / 2);
    await press();
    await sheet.waitFor();
    await page.waitForTimeout(450);
    await press();
    await page.waitForFunction(() => !document.querySelector('.ph-sheet.is-on'));
    await page.waitForTimeout(500);
    assert.equal(await sheet.count(), 0, 'not opened again by the same press');
    await press();
    await sheet.waitFor();
    await closeSheet();
  });

  await t.test('the passage opens a sheet of books; a chapter pressed goes there', async () => {
    await page.locator('.ph-where').tap();
    await sheet.waitFor();
    assert.equal(await page.locator('#ph-sheet-title').innerText(), 'Books');
    assert.equal(await page.locator('.ph-book.is-open').getAttribute('data-book'), '1', 'the book being read is open');
    assert.equal(await page.locator('.ph-chapters .is-here').innerText(), '1');
    // The testaments and the kinds are part of the head, never under it, and the list starts below them.
    const [name, tool, list] = await page.evaluate(() => ['.ph-sheet-name', '.ph-sheet-tool', '.ph-sheet-b'].map((s) => document.querySelector(s).getBoundingClientRect()).map((r) => ({ top: r.top, bottom: r.bottom })));
    assert.ok(tool.top >= name.bottom, 'the controls under the name');
    const room = await page.evaluate(() => getComputedStyle(document.querySelector('.ph-sheet-b')).paddingTop.replace('px', '') * 1);
    const head = await page.evaluate(() => { const top = document.querySelector('.ph-sheet-top'); const r = top.getBoundingClientRect(); return { offset: top.offsetHeight, top: Math.round(r.top), bottom: Math.round(r.bottom), style: top.getAttribute('style'), tool: getComputedStyle(document.querySelector('.ph-sheet-tool')).position }; });
    assert.ok(room >= tool.bottom - list.top, `the list starts below the controls (its room ${room}, the controls' foot ${Math.round(tool.bottom - list.top)} below its top; name ${JSON.stringify(name)}, tool ${JSON.stringify(tool)}, list ${JSON.stringify(list)}, head ${JSON.stringify(head)})`);
    // The row of kinds slides under a finger (a touch drawn through Chromium's own protocol).
    if (ENGINE === 'chromium') {
      const row = await page.locator('.ph-bk-kinds').boundingBox();
      const cdp = await page.context().newCDPSession(page);
      const y = row.y + row.height / 2;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 320, y }] });
      for (let x = 320; x >= 60; x -= 20) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForFunction(() => document.querySelector('.ph-bk-kinds').scrollLeft > 20);
    }
    // Every kind of both testaments is in the row; one of the other testament brings it along.
    assert.equal(await page.locator('.ph-bk-kinds button').count(), 11);
    await page.locator('.ph-bk-kinds button', { hasText: 'Gospels' }).click();
    await page.waitForFunction(() => document.querySelector('.ph-bk-seg [aria-selected="true"]')?.dataset.testament === '2');
    // A kind pressed takes the list to it.
    await page.locator('.ph-bk-kinds button', { hasText: 'Poetry' }).click();
    await page.waitForFunction(() => {
      const sec = document.querySelector('.ph-bk-sec[data-section="3"]').getBoundingClientRect().top;
      const bar = document.querySelector('.ph-sheet-tool').getBoundingClientRect().bottom;
      return Math.abs(sec - bar) < 30;
    });
    assert.equal(await page.locator('.ph-bk-kinds [aria-pressed="true"]').innerText(), 'Poetry');
    assert.equal(await page.locator('.ph-book[data-book="19"] .ph-bk-n').innerText(), '19', 'each book with its number');
    await page.locator('.ph-book[data-book="19"] > .ph-row').tap();
    await page.locator('.ph-book[data-book="19"] .ph-chapters button').nth(22).tap();
    await page.waitForFunction(() => / 23$/.test(document.querySelector('.ph-where span')?.textContent ?? ''));
    assert.equal(await sheet.count(), 0, 'and the sheet is put away');
  });

  await t.test('a verse pressed opens its actions, each with its name', async () => {
    const before = await page.evaluate(() => {
      const v = document.querySelectorAll('.leaf[data-pane="0"] .verse')[1];
      if (v) v.dataset.probe = '1';
      return { width: document.documentElement.clientWidth, leaf: Math.round(document.querySelector('.leaf[data-pane="0"]')?.getBoundingClientRect().width ?? 0) };
    });
    await page.locator('.leaf[data-pane="0"] .vnum').nth(1).tap();
    await sheet.waitFor();
    const after = await page.evaluate(() => ({
      same: Boolean(document.querySelector('.leaf[data-pane="0"] .verse[data-probe]')),
      selected: document.querySelectorAll('.verse.is-selected').length,
      width: document.documentElement.clientWidth,
      leaf: Math.round(document.querySelector('.leaf[data-pane="0"]')?.getBoundingClientRect().width ?? 0),
    }));
    const probe = JSON.stringify({ before, after });
    assert.equal(await page.locator('#ph-sheet-title').innerText(), 'Psalm 23:2');
    assert.equal(await page.locator('.vbar').isVisible(), false, 'not the desktop\'s popover');
    const names = await page.locator('.ph-act span').allInnerTexts();
    assert.ok(names.includes('Bookmark') && names.includes('Note') && names.includes('Copy verse'), names.join(', '));
    assert.equal(await page.locator('.leaf[data-pane="0"] .verse.is-selected').count(), 1, `the verse is tinted while the sheet is up ${probe}`);
    assert.deepEqual(await page.locator('.ph-dot-name').allInnerTexts(), ['None', 'Yellow', 'Green', 'Blue', 'Purple', 'Red'], 'each colour says its name');
    await page.locator('.ph-dot[data-colour="green"]').tap();
    await page.waitForSelector('.leaf[data-pane="0"] .verse.is-marked[data-colour="green"]');
    assert.equal(await page.locator('.leaf[data-pane="0"] .verse.is-selected').count(), 0);
    await page.locator('.leaf[data-pane="0"] .vnum').nth(1).tap();
    await sheet.waitFor();
    assert.equal(await page.locator('.ph-dot[data-colour="green"]').getAttribute('aria-pressed'), 'true');
    await page.locator('.ph-dot').first().tap();
    await page.waitForFunction(() => !document.querySelector('.leaf[data-pane="0"] .verse.is-marked'));
  });

  await t.test('words held: the verse in the top bar, its actions in the bottom one, the reading where it was', async () => {
    const hold = () => page.evaluate(() => {
      const node = document.querySelector('.leaf[data-pane="0"] .vblock[data-verse="3"] .vtext');
      const first = document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode();
      const range = document.createRange();
      range.setStart(first, 0);
      range.setEnd(first, Math.min(first.length, 12));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    const at = () => page.evaluate(() => document.querySelector('.leaf[data-pane="0"] .vblock[data-verse="3"]').getBoundingClientRect().top);
    const before = await at();
    await hold();
    await page.waitForFunction(() => document.body.classList.contains('ph-selecting'));
    assert.match(await page.locator('.ph-sel-ref').innerText(), /^Psalm 23:3/);
    assert.match(await page.locator('.ph-sel-quote').innerText(), /^“.+”$/);
    assert.equal(await page.locator('.ph-sel-dot').count(), 5);
    assert.equal(await at(), before, 'nothing in the reading moved');
    const bar = await settledBox(page.locator('.ph-sel-bar'));
    const tabs = await settledBox(page.locator('.ph-tabs'));
    assert.ok(Math.abs(bar.y + bar.height - (tabs.y + tabs.height)) < 2 && Math.abs(bar.height - tabs.height) < 2,
      `in the tab bar's place and size (${JSON.stringify(bar)} over ${JSON.stringify(tabs)})`);

    // A colour marks the verse and lets go of the words.
    await page.locator('.ph-sel-dot[data-colour="blue"]').tap();
    await page.waitForSelector('.leaf[data-pane="0"] .vblock[data-verse="3"] .verse.is-marked[data-colour="blue"]');
    await page.waitForFunction(() => !document.body.classList.contains('ph-selecting'));

    // More: the verse's sheet, the words first.
    await hold();
    await page.waitForFunction(() => document.body.classList.contains('ph-selecting'));
    await page.locator('.ph-sel-b[data-act="more"]').tap();
    await sheet.waitFor();
    assert.equal(await page.locator('#ph-sheet-title').innerText(), 'Psalm 23:3');
    const acts = await page.locator('.ph-acts.is-words .ph-act').evaluateAll((els) => els.map((el) => el.dataset.action));
    assert.deepEqual(acts.slice(0, 2), ['sel.copy', 'sel.copyRef'], acts.join(', '));
    assert.equal(await page.locator('.ph-dot[data-colour="blue"]').getAttribute('aria-pressed'), 'true');
    await page.locator('.ph-dot').first().tap();
    await page.waitForFunction(() => !document.querySelector('.leaf[data-pane="0"] .vblock[data-verse="3"] .verse.is-marked'));

    // × lets go.
    await hold();
    await page.waitForFunction(() => document.body.classList.contains('ph-selecting'));
    await page.locator('.ph-sel-x').tap();
    await page.waitForFunction(() => !document.body.classList.contains('ph-selecting') && !getSelection().toString());
  });

  await t.test('the translation is changed from a sheet', async () => {
    await page.locator('.ph-tr').tap();
    await sheet.waitFor();
    assert.equal(await sheet.locator('.ph-row-check').count(), 1);
    await sheet.locator('.ph-row', { hasText: 'Det Danske Bibel' }).tap();
    await page.waitForFunction(() => document.querySelector('.leaf[data-pane="0"]')?.dataset.translation === 'ddb1931');
    assert.equal(await page.locator('.ph-pill').innerText(), 'Danske');
  });

  await t.test('the tab bar follows the scroll and settles; the controls thin out', async () => {
    const off = () => page.evaluate(() => Number(document.body.style.getPropertyValue('--ph-off') || 0));
    const scrollTo = (y) => page.evaluate((top) => { document.querySelector('.leaf[data-pane="0"] .leaf-scroll').scrollTop = top; }, y);
    await page.locator('.ph-where').tap();
    await page.locator('.ph-book[data-book="19"] .ph-chapters button').nth(118).tap();
    await page.waitForFunction(() => /119$/.test(document.querySelector('.ph-where span')?.textContent ?? ''));
    // A chapter just put on the page holds the bar still for a moment (it is not the reader scrolling).
    await page.waitForTimeout(800);
    await scrollTo(40);
    await page.waitForTimeout(40);
    assert.equal(await off(), 40, 'as far as the page has moved');
    assert.ok(await page.evaluate(() => document.body.classList.contains('ph-scrolled')));
    await page.waitForTimeout(400);
    assert.equal(await off(), 0, 'less than half way: back in');
    await scrollTo(400);
    await page.waitForTimeout(400);
    assert.equal(await off(), 96, 'further down: out of the way');
    await scrollTo(300);
    await page.waitForTimeout(400);
    assert.equal(await off(), 0, 'and back on the way up');
  });

  await t.test('every page has the whole screen: it runs under the controls, and the bar gets out of its way', async () => {
    const off = () => page.evaluate(() => Number(document.body.style.getPropertyValue('--ph-off') || 0));
    const box = (selector) => page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; }, selector);
    await tab('library').tap();
    await page.waitForSelector('.library-item');
    const scroller = await box('.leaf-scroll');
    assert.equal(scroller.top, 0, 'the page starts at the top of the screen');
    assert.equal(scroller.bottom, 844, 'and ends at its foot: no band is kept for the tab bar');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.lib-bar')).position), 'static', 'the Library\'s options are the top of the page, not a band over it');

    await tab('more').tap();
    await page.locator('.ph-screen .ph-row', { hasText: 'Data and formats' }).tap();
    await page.waitForSelector('.doc');
    assert.equal(await page.locator('h1.inline-title').isVisible(), false, 'a page\'s title is said once, by the controls over it');
    assert.deepEqual(await box('.leaf-scroll'), { top: 0, bottom: 844 });
    await page.waitForTimeout(500); // the page has arrived; what moves it now is the reader
    // Where the bar ends up once the page has stopped: read at a fixed moment,
    // a slower engine (WebKit) had not yet answered the scroll.
    const settles = (want) => page.waitForFunction((w) => Number(document.body.style.getPropertyValue('--ph-off') || 0) === w, want, { timeout: 5000 }).catch(() => {});
    const moved = await page.evaluate(() => { const el = document.querySelector('.leaf-scroll'); el.scrollTop = 300; return el.scrollTop; });
    assert.equal(moved, 300, 'a long page');
    await settles(96);
    assert.equal(await off(), 96, 'the tab bar gets out of the way here as it does over a chapter');
    assert.ok(await page.evaluate(() => document.body.classList.contains('ph-scrolled')), 'and the controls thin out');
    await page.evaluate(() => { document.querySelector('.leaf-scroll').scrollTop = 200; });
    await settles(0);
    assert.equal(await off(), 0, 'and comes back on the way up');
    await page.locator('.ph-nav .ph-back').tap();
    await tab('read').tap();
    await page.waitForSelector('.leaf[data-pane="0"] .vblock');
  });

  await t.test('a swipe turns the chapter', async () => {
    const swipe = (from, to) => page.evaluate(([x1, x2]) => {
      const el = document.querySelector('.panes');
      // WebKit outside iOS lets no page make a Touch; there the event carries
      // the same points as plain objects, which is all the app reads of them.
      let made = true;
      try { new Touch({ identifier: 1, target: el, clientX: 0, clientY: 0 }); } catch { made = false; }
      const touch = (x) => (made ? new Touch({ identifier: 1, target: el, clientX: x, clientY: 400 }) : { identifier: 1, target: el, clientX: x, clientY: 400 });
      const fire = (type, touches, changedTouches) => {
        if (made) { el.dispatchEvent(new TouchEvent(type, { touches, changedTouches, bubbles: true })); return; }
        const event = new Event(type, { bubbles: true });
        Object.defineProperties(event, { touches: { value: touches }, changedTouches: { value: changedTouches } });
        el.dispatchEvent(event);
      };
      // The page follows the finger, so the finger is moved, a step at a time.
      fire('touchstart', [touch(x1)], [touch(x1)]);
      const steps = 8;
      for (let i = 1; i <= steps; i++) { const x = x1 + ((x2 - x1) * i) / steps; fire('touchmove', [touch(x)], [touch(x)]); }
      fire('touchend', [], [touch(x2)]);
    }, [from, to]);
    await swipe(320, 60);
    await page.waitForFunction(() => /120$/.test(document.querySelector('.ph-where span')?.textContent ?? ''));
    // The next chapter has come in, and the page is back where it was.
    await page.waitForFunction(() => !document.querySelector('.panes').style.transform && document.querySelector('.panes').getAnimations().length === 0);
    await swipe(60, 320);
    await page.waitForFunction(() => /119$/.test(document.querySelector('.ph-where span')?.textContent ?? ''));
  });

  await t.test('Study and More list what the build has; a row opens full screen with a way back', async () => {
    await tab('study').tap();
    assert.equal(await page.locator('.ph-big').innerText(), 'Study');
    const rows = await page.locator('.ph-screen .ph-list').first().locator('.ph-row-t').allInnerTexts();
    assert.equal(rows[0], 'Bookmarks');
    assert.equal(new Set(rows).size, rows.length, `no name twice: ${rows.join(', ')}`);
    assert.ok((await page.locator('.ph-screen').innerText()).includes('Første Mosebog 1'), 'History has where the reading has been');
    await page.locator('.ph-screen .ph-row', { hasText: 'Bookmarks' }).tap();
    await page.waitForSelector('.ph-nav .ph-title');
    assert.equal(await page.locator('.ph-nav .ph-title').innerText(), 'Bookmarks');
    assert.equal(await tab('study').getAttribute('aria-current'), 'page', 'still under Study');
    await page.locator('.ph-nav .ph-btn').first().tap();
    await page.waitForFunction(() => document.body.dataset.phoneView === 'list');
    assert.equal(await page.locator('.ph-big').innerText(), 'Study', 'back to the list');
    await tab('more').tap();
    await page.waitForFunction(() => document.querySelector('.ph-big')?.textContent === 'More');
    const more = await page.locator('.ph-screen .ph-row-t').allInnerTexts();
    assert.ok(more.includes('Settings') && more.includes('Guide') && more.includes('About'), more.join(', '));
    assert.ok(!more.includes('Shortcuts'), 'nothing about a keyboard');
  });

  await t.test('History takes the reading back', async () => {
    await tab('study').tap();
    await page.locator('.ph-screen .ph-row', { hasText: 'Første Mosebog 1' }).tap();
    await page.waitForFunction(() => document.querySelector('.ph-where span')?.textContent?.endsWith(' 1'));
    assert.equal(await tab('read').getAttribute('aria-current'), 'page');
  });

  await t.test('Search and Library carry a large title; search waits for the Search key', async () => {
    await tab('library').tap();
    assert.equal(await page.locator('.ph-root-title').innerText(), 'Library');
    await tab('search').tap();
    assert.equal(await page.locator('.ph-root-title').innerText(), 'Search');
    const field = page.locator('.search-pane input[type="search"]').first();
    for (const [name, value] of [['autocorrect', 'off'], ['autocapitalize', 'off'], ['autocomplete', 'off'], ['enterkeyhint', 'search']]) {
      assert.equal(await field.getAttribute(name), value, name);
    }
    assert.ok(parseFloat(await field.evaluate((el) => getComputedStyle(el).fontSize)) >= 16, 'big enough that the browser does not zoom');
    const run = () => page.locator('.search-pane').getAttribute('data-run');
    const before = await run();
    await field.fill('ordet');
    await page.waitForTimeout(700);
    assert.equal(await run(), before, 'typing moves nothing');
    await page.keyboard.press('Enter');
    await page.waitForFunction((was) => document.querySelector('.search-pane')?.dataset.run !== was, before);
    await page.locator('.sp-book-h').first().waitFor();
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'INPUT', 'and the keyboard is put away');
  });

  await t.test('the results run under the controls, and the search field floats over them as the page moves', async () => {
    // Left by the test before: results for a word, books still folded.
    await page.evaluate(() => [...document.querySelectorAll('.sp-book:not(.is-open) > .sp-book-h')].slice(0, 2).forEach((el) => el.click()));
    await page.locator('.sp-v').first().waitFor();
    const scroller = '.leaf-pane > .pane-view > .pane-body';
    const at = (selector) => page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; }, selector);
    const look = () => page.evaluate(() => { const s = getComputedStyle(document.querySelector('.search-pane .search-field')); return { radius: parseFloat(s.borderTopLeftRadius), glass: s.backdropFilter !== 'none' }; });
    assert.deepEqual(await at(scroller), { top: 0, bottom: 844 }, 'the page is the whole screen');
    await page.evaluate((sel) => { document.querySelector(sel).scrollTop = 0; }, scroller);
    await page.waitForTimeout(500);
    const resting = await at('.search-pane .search-field');
    assert.ok(resting.top > 60, 'at the top the field sits under the large title');
    assert.equal((await look()).glass, false);

    await page.evaluate((sel) => { document.querySelector(sel).scrollTop = 500; }, scroller);
    await page.waitForTimeout(600);
    const floating = await at('.search-pane .search-field');
    assert.ok(floating.top >= 38 && floating.top < 60, `the field stays just under the bar's row (${floating.top}px)`);
    const capsule = await look();
    assert.ok(capsule.glass && capsule.radius > 20, 'as a capsule of glass');
    assert.ok(await page.evaluate(() => document.querySelector('.sp-v').getBoundingClientRect().top < 0), 'with the results gone under it');
    assert.equal(await page.evaluate(() => Number(document.body.style.getPropertyValue('--ph-off'))), 96, 'and the tab bar out of the way, as over a chapter');
    await page.evaluate((sel) => { document.querySelector(sel).scrollTop = 0; }, scroller);
    await page.waitForTimeout(600);
    assert.deepEqual(await at('.search-pane .search-field'), resting, 'back where it was');
  });

  await t.test('the Library\'s filter comes down from the top once its heading has gone', async () => {
    await page.setViewportSize({ width: 390, height: 420 });
    await tab('library').tap();
    await page.locator('.lib-tab[data-page="more"]').tap();
    await page.waitForSelector('.library-item');
    const position = () => page.evaluate(() => getComputedStyle(document.querySelector('.lib-find')).position);
    assert.notEqual(await position(), 'fixed');
    // Read where the list starts once the page has finished drawing: the band
    // above it is fitted after the rows appear, and a reading taken in between
    // is 36px off (one run in a few, more often on a slower machine).
    await page.waitForFunction(() => new Promise((done) => {
      const at = () => document.querySelector('.library-item').getBoundingClientRect().top;
      const was = at();
      setTimeout(() => done(at() === was), 300);
    }));
    const first = await page.evaluate(() => document.querySelector('.library-item').getBoundingClientRect().top);
    const moved = await page.evaluate(() => { const el = document.querySelector('.leaf-scroll'); el.scrollTop = 200; return el.scrollTop; });
    assert.ok(moved > 150, `a short screen, so the list scrolls (${moved}px)`);
    await page.waitForTimeout(500);
    assert.equal(await position(), 'fixed', 'the filter floats');
    // Just under the bar, where the page's name has come to stand.
    assert.ok(await page.evaluate(() => {
      const top = document.querySelector('.lib-find').getBoundingClientRect().top;
      const bar = document.querySelector('.ph-nav').getBoundingClientRect().bottom;
      return top >= bar && top < bar + 16;
    }), 'the filter floats under the bar');
    assert.equal(await page.evaluate(() => document.querySelector('.library-item').getBoundingClientRect().top), first - moved, 'and the list has not jumped for it');
    await page.evaluate(() => { document.querySelector('.leaf-scroll').scrollTop = 0; });
    await page.waitForTimeout(500);
    assert.notEqual(await position(), 'fixed');
    await page.locator('.lib-tab[data-page="home"]').tap();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
  });

  await t.test('Settings: a list of sections, one at a time, without the desktop\'s frame', async () => {
    await tab('more').tap();
    await page.locator('.ph-screen .ph-row', { hasText: 'Settings' }).tap();
    await page.waitForSelector('.set-nav-item');
    assert.equal(await page.locator('.set-main').isVisible(), false, 'only the list at first');
    assert.match(await page.locator('.set-nav-item').first().innerText(), /Appearance/);
    await page.locator('.set-nav-item').first().tap();
    await page.waitForSelector('.set-section.is-open');
    assert.equal(await page.locator('.set-section:not(.is-open)').first().isVisible(), false);
    const text = await page.locator('.set-section.is-open').innerText();
    assert.match(text, /Theme/);
    assert.doesNotMatch(text, /Ribbon|Status bar/, 'nothing about a ribbon or a status bar');
    assert.equal(await page.evaluate(() => document.activeElement?.className), 'settings-h', 'focus is on the section opened');
    assert.equal(await page.locator('.ph-nav .ph-back').count(), 1, 'one Back button, the page\'s');
    await page.locator('.ph-nav .ph-back').tap();
    await page.waitForFunction(() => !document.querySelector('.set-section.is-open'));
    await page.waitForTimeout(400);
    assert.ok(await page.locator('.set-nav').isVisible(), 'back to the list of sections first');
    assert.equal(await page.locator('.set-section.is-open').count(), 0);
    await page.locator('.ph-nav .ph-back').tap();
    await page.waitForSelector('.ph-screen:not([hidden])');
  });

  await t.test('a translation read alongside goes under each verse, and is taken away from the sheet', async () => {
    await tab('read').tap();
    await page.waitForSelector('.leaf[data-pane="0"] .vblock');
    await page.locator('.ph-tr').tap();
    await sheet.locator('.ph-row', { hasText: 'Read another alongside' }).tap();
    // In a row of its own first; under each verse is the other way to read them.
    await page.waitForSelector('.leaf[data-role="compare"]');
    await page.locator('.ph-tr').tap();
    await sheet.locator('.ph-row', { hasText: 'Under each verse' }).tap();
    await page.waitForSelector('.verse-under');
    assert.equal(await page.locator('.leaf').count(), 1, 'one column');
    const under = page.locator('.vblock[data-verse="1"] .verse-under');
    assert.equal(await under.getAttribute('data-translation'), 'kjv1611');
    assert.match(await under.innerText(), /^KJV\s*\S/);
    await page.locator('.ph-tr').tap();
    await sheet.locator('[data-beside="kjv1611"]').tap();
    await page.waitForFunction(() => !document.querySelector('.verse-under'));
  });

  await t.test('the second translation is a sheet: put away as a strip, brought up, pulled to any height, and back', async () => {
    const strip = page.locator('.ph-ps');
    const tabsShown = () => page.locator('.ph-tabs').evaluate((el) => Number(getComputedStyle(el).opacity));
    const row = () => page.evaluate(() => parseFloat(document.body.style.getPropertyValue('--ph-row')) || 0);
    // Back to rows of their own, the way they are read first.
    await page.locator('.ph-tr').tap();
    await sheet.locator('.ph-row', { hasText: 'Read another alongside' }).tap();
    await page.waitForSelector('.verse-under');
    await page.locator('.ph-tr').tap();
    await sheet.locator('.ph-row', { hasText: 'One above the other' }).tap();
    await page.waitForSelector('.leaf[data-role="compare"]');
    await page.waitForTimeout(600);

    // Up: the second under the first, as wide; the sheet's heading on its edge; the tab bar gone.
    const boxes = await page.locator('.leaf').evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => ({ top: r.top, bottom: r.bottom, width: r.width })));
    assert.equal(boxes.length, 2, 'a row each');
    assert.ok(boxes[1].top >= boxes[0].bottom - 1 && boxes[1].width === boxes[0].width, 'the second under the first, as wide');
    assert.equal(await page.locator('.verse-under').count(), 0, 'and not under each verse as well');
    assert.equal(await tabsShown(), 0, 'the tab bar has gone down');
    const head = await strip.boundingBox();
    assert.ok(Math.abs(head.y + head.height - boxes[1].top) <= 2, 'the heading stands on the row\'s edge');
    assert.equal(await page.locator('.ph-ps-name').innerText(), 'King James Version');

    // The rows move together, verse for verse.
    await page.locator('.leaf-scroll').first().evaluate((el) => el.scrollBy(0, 400));
    const tops = async () => page.locator('.leaf-scroll').evaluateAll((els) => els.map((el) => {
      const at = el.getBoundingClientRect().top + 8;
      return [...el.querySelectorAll('.vblock')].find((v) => v.getBoundingClientRect().bottom >= at)?.dataset.verse;
    }));
    // The other row follows a moment later: read once both have come to rest.
    const before = await settled(tops, { what: 'the rows after a scroll' });
    assert.equal(before[0], before[1], 'the same verse at the top of both');

    const pull = async (to, { hold = false } = {}) => {
      const grip = await page.locator('.ph-ps-grip').boundingBox();
      const x = grip.x + 90;
      const y = grip.y + 20;
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let i = 1; i <= 6; i++) { await page.mouse.move(x, y + ((to - y) * i) / 6); await page.waitForTimeout(30); }
      await page.waitForTimeout(140);
      if (!hold) { await page.mouse.up(); await page.waitForTimeout(700); }
    };
    // Pulled to another height it stays there, and neither translation moves for it.
    const scrolled = await page.locator('.leaf-scroll').evaluateAll((els) => els.map((el) => Math.round(el.scrollTop)));
    const low = await row();
    await pull(250);
    assert.ok(await row() > low + 60, 'taller, where it was let go');
    assert.deepEqual(await page.locator('.leaf-scroll').evaluateAll((els) => els.map((el) => Math.round(el.scrollTop))), scrolled, 'a resize scrolls nothing');

    // Pulled as high as it goes, its heading stays clear of the controls at the top.
    await pull(5);
    const navBottom = await page.locator('.ph-nav').evaluate((el) => el.offsetTop + el.offsetHeight);
    assert.ok((await strip.boundingBox()).y >= navBottom, 'not under the top bar');
    // Scrolling together: a press on the sheet turns it off and on.
    const sync = page.locator('.ph-ps-b.is-sync');
    assert.equal(await sync.isVisible(), true);
    const was = await sync.getAttribute('aria-pressed');
    await sync.tap();
    await page.waitForFunction((w) => document.querySelector('.ph-ps-b.is-sync').getAttribute('aria-pressed') !== w, was);
    await sync.tap();
    await page.waitForFunction((w) => document.querySelector('.ph-ps-b.is-sync').getAttribute('aria-pressed') === w, was);
    // Long names end in an ellipsis: nothing on the bar or the sheet is pushed off the screen or over another.
    const fits = () => page.evaluate(() => {
      const set = (sel, t) => document.querySelectorAll(sel).forEach((el) => { el.textContent = t; });
      set('.ph-nav .ph-pill', 'Lai Siangtho Thak Zolai Tedim 1977 Revised');
      set('.ph-nav .ph-where span', '1 Thessalonians-Kawlpi Lai Thakhat 128');
      set('.ph-ps-name span', 'Det Danske Bibel Autoriseret Oversaettelse 1931 Ny Udgave');
      const rects = (sel) => [...document.querySelectorAll(sel)].filter((el) => getComputedStyle(el).visibility !== 'hidden').map((el) => el.getBoundingClientRect()).filter((r) => r.width).sort((x, y) => x.left - y.left);
      const bad = [];
      for (const group of [rects('.ph-nav > *'), rects('.ph-ps > button')]) {
        group.forEach((r, i) => {
          if (r.left < 0 || r.right > innerWidth) bad.push(`off the screen: ${Math.round(r.left)}..${Math.round(r.right)}`);
          if (i && r.left < group[i - 1].right - 1) bad.push('over another');
        });
      }
      return bad;
    });
    assert.deepEqual(await fits(), []);
    await pull(250);

    // Under its least, the tab bar comes up with it; let go, it goes back to the strip.
    await pull(780, { hold: true });
    const part = await tabsShown();
    assert.ok(part > 0 && part < 1, `the tab bar on its way up (${part})`);
    await page.mouse.up();
    await page.waitForTimeout(800);
    assert.equal(await row(), 0, 'put away');
    assert.equal(await tabsShown(), 1, 'the tab bar is back');
    const tabsBox = await page.locator('.ph-tabs').boundingBox();
    const put = await strip.boundingBox();
    assert.ok(put.y < tabsBox.y && put.y + put.height >= tabsBox.y + tabsBox.height - 1, 'the strip runs on under the tab bar');
    assert.equal(await page.locator('.ph-ps-name').innerText(), 'King James Version', 'and still names it');

    // Its name brings it back to where it was.
    await page.locator('.ph-ps-name').tap();
    await page.waitForTimeout(700);
    assert.ok(await row() > low + 60, 'back at the height it was left');
    await pull(800);
    assert.equal(await row(), 0);

    // Put away and turned on its side: two columns, the second named over its own.
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => document.querySelectorAll('.panes:not(.is-rows) > .leaf').length === 2);
    await page.waitForSelector('.panes:not(.is-rows) > .leaf[data-role="compare"] .ch-head', { state: 'visible' });
    // Scrolled apart, the other column goes up with the bar, as far as the bar's room and no further.
    if (await page.locator('.ph-nav .ph-sync').getAttribute('aria-pressed') === 'true') await page.locator('.ph-nav .ph-sync').tap();
    await page.waitForFunction(() => document.querySelector('.ph-nav .ph-sync')?.getAttribute('aria-pressed') === 'false');
    await page.waitForTimeout(400);
    await page.locator('.leaf-scroll').evaluateAll((els) => els.forEach((el) => { el.scrollTop = 0; }));
    if (!NO_TOUCH) {
      const lb = await settledBox(page.locator('.panes > .leaf[data-pane="0"] .leaf-scroll'));
      await page.mouse.move(lb.x + 80, lb.y + 150);
      for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 60); await page.waitForTimeout(50); }
      await page.waitForTimeout(800);
      const [first, other] = await page.locator('.panes > .leaf[data-pane] .leaf-scroll').evaluateAll((els) => els.map((el) => el.scrollTop));
      assert.ok(first > 200 && other > 20 && other < 100, `the other column followed the bar only (${first}, ${other})`);
    }
    await page.locator('.ph-nav .ph-sync').tap().catch(() => {});
    await page.evaluate(() => document.body.style.setProperty('--ph-off', '0'));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('.leaf-scroll').evaluateAll((els) => els.forEach((el) => { el.scrollTop = 0; }));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelector('.panes.is-rows'));
    await page.waitForTimeout(500);
    assert.equal(await row(), 0, 'upright again, still put away');
    // Add alongside brings the one put away back, rather than saying every one is open.
    await page.locator('.ph-tr').tap();
    await sheet.getByText('Read another alongside').first().tap();
    await page.waitForTimeout(800);
    assert.ok(await row() > 0, 'brought back up');
    assert.equal(await page.locator('.toast').filter({ hasText: /already open/i }).count(), 0);
    await pull(800);
    assert.equal(await row(), 0);

    // The strip's shortcuts: the two swapped, and the second under each verse and back.
    const pill = () => page.locator('.ph-nav .ph-pill').innerText();
    const firstName = await pill();
    await page.locator('.ph-ps-b.is-swap').tap();
    await page.waitForFunction((was) => document.querySelector('.ph-nav .ph-pill')?.textContent !== was, firstName);
    await page.locator('.ph-ps-b.is-swap').tap();
    await page.waitForFunction((was) => document.querySelector('.ph-nav .ph-pill')?.textContent === was, firstName);
    await page.locator('.ph-ps-b.is-under').tap();
    await page.waitForFunction(() => document.querySelectorAll('.verse-under').length > 0);
    assert.equal(await page.locator('.ph-ps-b.is-under').getAttribute('aria-pressed'), 'true');
    await page.locator('.ph-ps-b.is-under').tap();
    await page.waitForFunction(() => document.querySelectorAll('.verse-under').length === 0 && document.querySelector('.panes.is-rows'));
    assert.equal(await row(), 0, 'back to the strip, put away');

    // And the strip turns the chapter.
    await page.locator('.ph-ps-b.is-next').tap();
    await page.waitForFunction(() => document.querySelector('.ph-where')?.textContent.includes('2'));
    await page.locator('.ph-ps-b.is-prev').tap();
    await page.waitForFunction(() => document.querySelector('.ph-where')?.textContent.includes('1'));
    await page.waitForSelector('.leaf[data-pane="0"] .vblock');
    // Done with the second: taken away from the translations sheet.
    await page.locator('.ph-tr').tap();
    await sheet.locator('[data-beside="kjv1611"]').tap();
    await page.waitForFunction(() => document.querySelectorAll('.leaf').length === 1);
    await page.locator('.leaf-scroll').first().evaluate((el) => el.scrollTo(0, 0));
  });

  await t.test('a sheet pulled up grows to its tallest and dims the page; pulled back, it rests', { skip: NO_TOUCH }, async () => {
    await page.locator('.ph-tr').tap();
    await sheet.waitFor();
    const rest = (await settledBox(sheet)).height;
    const pull = async (by) => {
      const grab = await page.locator('.ph-grab').boundingBox();
      await page.mouse.move(grab.x + grab.width / 2, grab.y + 6);
      await page.mouse.down();
      await page.mouse.move(grab.x + grab.width / 2, grab.y + 6 + by, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(450);
    };
    await pull(-400);
    const tall = await sheet.boundingBox();
    assert.ok(tall.height > rest + 100, 'taller');
    assert.ok(Math.abs(tall.y + tall.height - 844) <= 1, 'standing on the bottom edge');
    assert.equal(await page.locator('.ph-scrim').evaluate((el) => el.style.getPropertyValue('--ph-dim')), '1', 'the page behind at its dimmest');
    await pull(200);
    assert.ok(Math.abs((await sheet.boundingBox()).height - rest) <= 2, 'back to where it rests');

    // A flick is told by its speed, not its length: a short quick one down
    // puts the sheet away, where a slow pull as short leaves it.
    const short = async (steps) => {
      const grab = await page.locator('.ph-grab').boundingBox();
      await page.mouse.move(grab.x + grab.width / 2, grab.y + 6);
      await page.mouse.down();
      for (let i = 1; i <= steps; i++) { await page.mouse.move(grab.x + grab.width / 2, grab.y + 6 + (50 * i) / steps); if (steps > 2) await page.waitForTimeout(60); }
      if (steps > 2) await page.waitForTimeout(120);
      await page.mouse.up();
      await page.waitForTimeout(450);
    };
    await short(6);
    assert.equal(await sheet.count(), 1, 'a slow short pull leaves it');
    await short(2);
    await page.waitForFunction(() => !document.querySelector('.ph-sheet.is-on'));
  });

  await t.test('a finger takes a sheet anywhere on it: what it holds as well as its handle', { skip: NO_TOUCH }, async () => {
    const touches = await page.context().newCDPSession(page);
    /** A finger down at (x, y), moved by `by` in steps, and lifted; `pause` ms between steps. */
    const swipe = async (x, y, by, pause) => {
      await touches.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let i = 1; i <= 8; i++) {
        await touches.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (by * i) / 8 }] });
        await page.waitForTimeout(pause);
      }
      await touches.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const translation = () => page.locator('.ph-tr').innerText();
    const before = await translation();
    await page.locator('.ph-tr').tap();
    await sheet.waitFor();
    // On a row of what it holds, a little way down and slowly: the sheet
    // goes with the finger and comes back, and the row was not pressed.
    const at = await settledBox(sheet);
    const row = await sheet.locator('.ph-row').first().boundingBox();
    await swipe(row.x + row.width / 2, row.y + row.height / 2, 40, 60);
    const back = await until(() => sheet.boundingBox(), (b) => b && Math.abs(b.y - at.y) <= 1, { what: 'the sheet back where it rested' });
    assert.equal(await sheet.count(), 1, 'still up');
    assert.ok(Math.abs(back.y - at.y) <= 1, 'back where it rested');
    assert.equal(await translation(), before, 'a drag is not a press on the row under it');
    // The same place, further: it is put away, from where the finger left it.
    await swipe(row.x + row.width / 2, row.y + row.height / 2, 260, 16);
    await page.waitForFunction(() => !document.querySelector('.ph-sheet.is-on'));
    assert.equal(await translation(), before);
    await touches.detach();
    await page.waitForTimeout(450);
  });

  await t.test('a word studied comes up as a sheet over the reading', async () => {
    assert.match(await where(), / 1$/, 'Genesis 1, where History left the reading');
    await page.waitForSelector('.leaf[data-pane="0"] .strongs');
    await page.locator('.leaf[data-pane="0"] .strongs').first().tap();
    await page.locator('.popover button', { hasText: 'Study this word' }).tap();
    await sheet.waitFor();
    assert.equal(await page.locator('#ph-sheet-title').innerText(), 'Word study');
    await page.locator('.ph-sheet .ws').waitFor();
    assert.equal(await tab('read').getAttribute('aria-current'), 'page', 'still reading');
    assert.ok(await page.locator('.leaf[data-pane="0"] .vblock').first().isVisible(), 'the text is still there above it');
    assert.ok(await page.evaluate(() => document.querySelector('.ph-sheet').contains(document.activeElement)), 'focus is in the sheet');
    assert.ok(await page.evaluate(() => document.querySelector('.ph-tabs').inert && !document.querySelector('.ph-sheet').inert), 'and what is behind it is out of reach');
    const handle = page.locator('.ph-grab');
    assert.equal(await handle.getAttribute('aria-expanded'), 'false');
    await handle.press('Enter');
    assert.equal(await handle.getAttribute('aria-expanded'), 'true', 'the handle raises the sheet without a drag');
    assert.ok(await page.locator('.ph-sheet.is-full').count());
    await handle.press('Enter');
    assert.equal(await page.locator('.ph-sheet.is-full').count(), 0);
    await closeSheet();
    assert.equal(await page.locator('.ph-sheet .ws').count(), 0, 'and the pane goes back');
    assert.ok(await page.evaluate(() => document.querySelector('.ph-sheet').inert && !document.querySelector('.ph-tabs').inert), 'a sheet put away is out of reach itself');
  });

  await t.test('a sheet is pulled down to put it away', async () => {
    await page.locator('.ph-menu').tap();
    await sheet.waitFor();
    // The sheet arrives: its handle measured once it has stopped moving (a
    // fixed wait was too short on a slow machine, and the drag missed it).
    const grab = await settledBox(page.locator('.ph-grab'));
    await page.mouse.move(grab.x + grab.width / 2, grab.y + 6);
    await page.mouse.down();
    await page.mouse.move(grab.x + grab.width / 2, grab.y + 160, { steps: 4 });
    await page.mouse.up();
    await page.waitForFunction(() => !document.querySelector('.ph-sheet.is-on'));
  });

  await t.test('reading aloud: the strip over the tab bar stays; the player in the top bar, or above the strip', async () => {
    await tab('read').tap();
    await page.waitForSelector('.leaf[data-pane="0"] .vblock');
    const tag = await page.evaluate(() => document.querySelector('.leaf[data-role="primary"] [lang]')?.getAttribute('lang') ?? 'en');
    // No voice for the language on screen: the menu says so, and where to look.
    await page.evaluate(() => {
      window.speechSynthesis.getVoices = () => [{ name: 'Other', lang: 'ja-JP', voiceURI: 'o', localService: true, default: true }];
      window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    });
    await page.waitForTimeout(300);
    await page.locator('.ph-menu').tap();
    await sheet.waitFor();
    const unready = sheet.locator('.ph-row.is-unready', { hasText: 'Read aloud' });
    await unready.waitFor();
    assert.match(await unready.innerText(), /no voice/i);
    assert.equal(await sheet.locator('.ph-row', { hasText: 'Voices on this device' }).count(), 1);
    assert.equal(await sheet.locator('.ph-row-check').count(), 0, 'nothing ticked that is not on');
    await closeSheet();
    await page.evaluate((lang) => {
      const made = [{ name: 'Reader', lang, voiceURI: 'r', localService: true, default: true }];
      window.speechSynthesis.getVoices = () => made;
      let held = null;
      window.speechSynthesis.speak = (u) => { held = u; setTimeout(() => { if (held === u) u.onend?.(); }, 1200); };
      window.speechSynthesis.cancel = () => { held = null; };
      window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    }, tag);
    await page.waitForTimeout(300);
    await page.locator('.ph-menu').tap();
    await sheet.waitFor();
    await sheet.locator('.ph-row', { hasText: 'Read aloud' }).tap();
    await page.waitForFunction(() => !document.querySelector('.ph-sheet.is-on'));

    // In the top bar, in place of the chapter's name; the strip as it was.
    const pill = page.locator('.ph-nav .ra-pill');
    await pill.waitFor();
    assert.equal(await page.locator('.ph-nav .ph-where').count(), 0, 'the chapter\'s name gives way to the player');
    assert.ok(await page.locator('.ph-ps').isVisible(), 'the strip over the tab bar stays');
    assert.equal(await page.locator('.ra-player').isVisible(), false, 'nothing floats over the reading');
    await page.waitForFunction(() => document.querySelectorAll('.verse.is-spoken').length === 1);
    await page.waitForTimeout(300);
    if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/read-aloud-top.png` });

    // The verse opens the rest: in a sheet, with the way to another chapter.
    await page.locator('.ra-pill-what').tap();
    await sheet.waitFor();
    assert.ok(await sheet.locator('.ra-options-body.is-full').isVisible());
    assert.ok(await sheet.locator('.ra-goto').isVisible());
    await page.waitForTimeout(400);
    if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/read-aloud-sheet.png` });
    await page.waitForTimeout(300);
    await closeSheet();

    // Above the strip instead, from Settings.
    await tab('more').tap();
    await page.locator('.ph-screen .ph-row', { hasText: 'Settings' }).tap();
    await page.waitForSelector('.set-nav-item');
    await page.locator('.set-nav-item', { hasText: 'Reading' }).first().tap();
    await page.locator('.set-section.is-open .rp-seg button[data-value="strip"]').tap();
    // The page scrolled to the section, which may have put the tab bar away;
    // what is tried here is the player, not the bar, so the tab is pressed as is.
    await tab('read').evaluate((el) => el.click());
    const player = page.locator('.ra-player.is-strip');
    await player.waitFor();
    assert.equal(await page.locator('.ph-nav .ra-pill').count(), 0);
    assert.ok(await page.locator('.ph-nav .ph-where').isVisible(), 'the chapter\'s name is back');
    const above = await player.boundingBox();
    const strip = await page.locator('.ph-ps').boundingBox();
    assert.ok(above.y + above.height <= strip.y, `above the strip (${above.y + above.height} ≤ ${strip.y})`);
    await page.waitForTimeout(300);
    if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/read-aloud-strip.png` });

    await player.locator('.ra-what').tap();
    await sheet.waitFor();
    await sheet.locator('.ra-stopbig').tap();
    await page.waitForFunction(() => !document.querySelector('.ph-sheet.is-on'));
    assert.equal(await page.locator('.ra-player').isVisible(), false);
    assert.equal(await page.locator('.verse.is-spoken').count(), 0);
  });

  await t.test('nothing runs off the side, on any tab', async () => {
    for (const id of ['read', 'search', 'library', 'study', 'more']) {
      await tab(id).tap();
      await page.waitForTimeout(300);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert.equal(wide, false, `${id} fits`);
    }
  });

  await t.test('a window made wider gets the desktop\'s frame back', async () => {
    await tab('read').tap();
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.waitForTimeout(400);
    assert.equal(await page.locator('.ph-tabs').isVisible(), false);
    assert.ok(await page.locator('.tabbar').isVisible());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    assert.ok(await page.locator('.ph-tabs').isVisible());
  });

  await t.test('nothing went wrong on the way', () => assert.deepEqual(app.problems, []));
});
