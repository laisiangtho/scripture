/**
 * Search on a phone (features/search/phone.js): at rest, focused, typing,
 * asked; recent and saved searches kept on the device; a passage typed is a
 * place to go; a saved one slid aside can be removed.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { available, installFromLibrary, launch, NO_TOUCH, settled, settledBox, until } from './harness.mjs';

const ready = await available();
const options = ready.ok ? {} : { skip: `end-to-end: ${ready.why}` };

test('Search, as a phone has it', options, async (t) => {
  const app = await launch({ viewport: { width: 390, height: 844 }, phone: true });
  const { page } = app;
  t.after(() => app.close());
  const phase = () => page.locator('.search-pane').getAttribute('data-phase');
  const field = page.locator('.search-pane input[type="search"]').first();
  const box = (selector) => page.locator(selector).first().evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; });

  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await installFromLibrary(page, 'kjv1611');
  await page.evaluate(() => { document.querySelectorAll('.toast').forEach((el) => el.remove()); localStorage.removeItem('lai.search.recent'); localStorage.removeItem('lai.search.saved'); });
  await page.locator('.ph-tab[data-tab="search"]').tap();

  await t.test('at rest: the field, what it searches, and what can be asked', async () => {
    assert.equal(await phase(), 'home');
    assert.match(await page.locator('.sp-chips').innerText(), /KJV/);
    assert.equal(await page.locator('.sp-try').count(), 2);
    assert.equal(await page.locator('.sp-clear').isVisible(), false, 'nothing to clear');
  });

  await t.test('focused: the page rises, the tabs step aside, Cancel is offered', async () => {
    await field.tap();
    await page.waitForFunction(() => document.querySelector('.search-pane').dataset.phase === 'focus');
    await page.waitForTimeout(450);
    assert.ok((await box('.search-pane .search-field')).top < 30, 'the field at the top');
    assert.equal(await page.locator('.ph-tabs').evaluate((el) => getComputedStyle(el).opacity), '0', 'the tabs gone');
    assert.equal(await page.locator('.sp-cancel').isVisible(), true);
    assert.equal(await page.locator('.sp-where button').count(), 4, 'whole, two testaments, the book being read');
  });

  await t.test('typing: the first verses, and the clear button', async () => {
    await field.fill('reading');
    await page.waitForSelector('.sp-peek-v');
    assert.equal(await phase(), 'typing');
    assert.ok(await page.locator('.sp-peek-v').count() <= 3);
    assert.equal(await page.locator('.sp-clear').isVisible(), true);
    await page.locator('.sp-clear').tap();
    assert.equal(await field.inputValue(), '');
    assert.equal(await phase(), 'focus', 'cleared, it is still focused');
  });

  await t.test('with the keyboard up, the list scrolls: the caret is left alone until it is at rest', async () => {
    await field.fill('the');
    await page.waitForSelector('.sp-peek-v');
    // The keyboard as the shell sees it (phone.js, kb), and a count of every
    // time the field's caret is set.
    await page.evaluate(() => {
      document.body.classList.add('ph-kb-up');
      document.body.style.setProperty('--ph-kb', '300px');
      const input = document.querySelector('.search-pane input[type="search"]');
      window.__carets = 0;
      const set = input.setSelectionRange.bind(input);
      input.setSelectionRange = (...args) => { window.__carets += 1; return set(...args); };
    });
    const scroller = page.locator('.leaf-pane > .pane-view > .pane-body').first();
    assert.ok(await scroller.evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom)) >= 300, 'room for the list\'s end above the keyboard');
    // A finger moving the list: a scroll every 40 ms for half a second.
    await scroller.evaluate(async (el) => {
      for (let i = 0; i < 12; i += 1) {
        el.scrollTop += 20;
        el.dispatchEvent(new Event('scroll'));
        await new Promise((r) => setTimeout(r, 40));
      }
    });
    assert.equal(await page.evaluate(() => window.__carets), 0, 'nothing done to the field while the list moves');
    await page.waitForTimeout(400);
    assert.ok(await page.evaluate(() => window.__carets) > 0, 'the caret placed again once it is at rest');
    assert.equal(await field.inputValue(), 'the', 'and what was typed is as it was');
    await page.evaluate(() => { document.body.classList.remove('ph-kb-up'); document.body.style.removeProperty('--ph-kb'); });
    await page.locator('.sp-clear').tap();
  });

  await t.test('a passage typed is somewhere to go', async () => {
    await field.fill('gen 1:3');
    await page.waitForSelector('.sp-goto');
    assert.match(await page.locator('.sp-goto-ref').innerText(), /Genesis 1:3/);
    assert.match(await page.locator('.sp-goto-text').innerText(), /Genesis 1:3/);
    assert.equal(await page.locator('.sp-peek-v').count(), 0, 'not the letters of the book name as words');
    await page.locator('.sp-cancel').tap();
    assert.equal(await phase(), 'home', 'Cancel puts back what was there: nothing');
  });

  await t.test('asked: results by book, the search kept as recent, then saved', async () => {
    await field.tap();
    await field.fill('reading');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.sp-book-h');
    assert.equal(await phase(), 'results');
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'INPUT', 'the keyboard is put away');
    assert.match(await page.locator('.sp-sum-t').innerText(), /verses/);
    const recent = await page.evaluate(() => JSON.parse(localStorage.getItem('lai.search.recent')));
    assert.equal(recent[0].q, 'reading');
    await page.locator('.sp-star').tap();
    assert.equal(await page.locator('.sp-star').getAttribute('aria-pressed'), 'true');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lai.search.saved')));
    assert.equal(saved[0].q, 'reading');
    assert.ok(saved[0].n > 0, 'with how many it found');
    // Whole words, from its chip, asks again.
    const run = await page.locator('.search-pane').getAttribute('data-run');
    await page.locator('.sp-chip', { hasText: 'Whole words' }).tap();
    await page.waitForFunction((was) => document.querySelector('.search-pane').dataset.run !== was, run);
    assert.equal(await page.locator('.sp-star').getAttribute('aria-pressed'), 'false', 'a different search is not the one saved');
    await page.locator('.sp-chip', { hasText: 'Whole words' }).tap();
    await page.waitForFunction(() => document.querySelector('.sp-star').getAttribute('aria-pressed') === 'true');
  });

  await t.test('the bar of books: a finger moved along it takes the list to the book under it', async () => {
    const bar = page.locator('.sp-bar');
    await bar.waitFor();
    assert.equal(await bar.getAttribute('role'), 'slider');
    const box = await bar.boundingBox();
    assert.ok(box.height >= 24, `a finger can find it (${box.height}px)`);
    const books = await page.locator('.sp-bar > span').evaluateAll((parts) => parts.map((p) => p.dataset.book));
    assert.ok(books.length > 3, 'several books');
    (await import('node:fs')).mkdirSync('/tmp/look', { recursive: true });
    // Pressed past the middle, then moved back, without letting go.
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * 0.6, y);
    await page.mouse.down();
    const bubble = page.locator('.sp-bubble');
    await bubble.waitFor({ state: 'visible' });
    const first = await page.locator('.sp-bar > .is-on').getAttribute('data-book');
    const topOf = (id) => page.locator(`.sp-book[data-book="${id}"]`).evaluate((el) => el.getBoundingClientRect().top);
    const barBottom = async () => (await bar.boundingBox()).y + (await bar.boundingBox()).height;
    assert.ok(Math.abs(await topOf(first) - await barBottom()) < 140, `the book is up under the bar (${await topOf(first)} / ${await barBottom()})`);
    await page.mouse.move(box.x + box.width * 0.3, y, { steps: 6 });
    const on = await page.locator('.sp-bar > .is-on').getAttribute('data-book');
    assert.notEqual(on, first);
    assert.equal(await bar.getAttribute('aria-valuetext'), await page.locator(`.sp-book[data-book="${on}"] h2`).innerText());
    assert.match(await bubble.innerText(), /verse/);
    await page.screenshot({ path: '/tmp/look/scrub.png' });
    assert.ok(Math.abs(await topOf(on) - await barBottom()) < 140, 'and follows the finger');
    assert.ok((await bar.boundingBox()).y >= 0, 'the bar stays in sight as the list moves');
    await page.mouse.up();
    await page.waitForFunction(() => !document.querySelector('.sp-bubble'));
    assert.equal(await page.locator('.sp-bar > .is-on').count(), 0);
    // The keys go book by book.
    await bar.focus();
    await page.keyboard.press('Home');
    assert.equal(await bar.getAttribute('aria-valuenow'), '0');
    await page.keyboard.press('ArrowRight');
    assert.equal(await bar.getAttribute('aria-valuenow'), '1');
    await page.evaluate(() => document.activeElement.blur());
    await page.locator('.leaf-pane > .pane-view > .pane-body').first().evaluate((el) => { el.scrollTop = 0; });
  });

  await t.test('the page is at its top before the field is taken (iOS places the caret as it is focused)', async () => {
    await page.locator('.sp-book:not(.is-open) .sp-book-h').first().tap();
    await page.waitForSelector('.sp-v');
    const scrolled = await page.locator('.leaf-pane > .pane-view > .pane-body').evaluate((el) => { el.scrollTop = 200; return el.scrollTop; });
    assert.ok(scrolled > 100, 'the results scrolled');
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => document.body.classList.contains('ph-scrolled')), true, 'the field docked as a capsule');
    await page.evaluate(() => {
      const input = document.querySelector('.search-pane input[type="search"]');
      input.addEventListener('focus', () => {
        const r = input.getBoundingClientRect();
        window.atFocus = { top: document.querySelector('.leaf-pane > .pane-view > .pane-body').scrollTop, phase: document.querySelector('.search-pane').dataset.phase, box: [r.left, r.top, r.width, r.height] };
      }, { once: true });
    });
    await field.tap();
    const at = await page.evaluate(() => window.atFocus);
    assert.equal(at.top, 0, 'scrolled to the top before the focus, not after');
    assert.notEqual(at.phase, 'results', 'and already in its focused shape');
    // Nothing eases the field into place after it is focused: the caret is placed at the focus.
    await page.waitForTimeout(600);
    const now = await field.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
    assert.deepEqual(now.map(Math.round), at.box.map(Math.round), 'the field where it was when focused');
    await page.locator('.sp-cancel').tap();
  });

  await t.test('Cancel from results puts the results back', async () => {
    await field.tap();
    await field.fill('somethingelse');
    await page.locator('.sp-cancel').tap();
    assert.equal(await field.inputValue(), 'reading');
    assert.equal(await phase(), 'results');
  });

  await t.test('home again: saved and recent; a recent one removed; a saved one slid aside and removed', async () => {
    await page.locator('.sp-clear').tap();
    await field.evaluate((el) => el.blur());
    await page.waitForFunction(() => document.querySelector('.search-pane').dataset.phase === 'home');
    assert.equal(await page.locator('.sp-row.is-saved').count(), 1);
    assert.equal(await page.locator('.sp-home .sp-pill').count(), 1);

    await field.tap();
    await page.locator('.sp-line-x').first().tap();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('lai.search.recent')).length), 0);
    await page.locator('.sp-cancel').tap();

    // Edit stands every saved one open on its Remove.
    await page.locator('.sp-home .sp-link', { hasText: 'Edit' }).tap();
    await until(() => page.locator('.sp-row-face').first().boundingBox(), (b) => b.x < 0, { what: 'the row slid aside' });
    await settledBox(page.locator('.sp-row-face').first());
    assert.ok((await page.locator('.sp-row-del').first().boundingBox()).x < 390);
    assert.ok((await page.locator('.sp-row-face').first().boundingBox()).x < 0, 'the row moved aside');
    await page.locator('.sp-home .sp-link', { hasText: 'Done' }).tap();
    await until(() => page.locator('.sp-row-face').first().boundingBox(), (b) => b.x >= 0, { what: 'the row back in place' });
    await settledBox(page.locator('.sp-row-face').first());
    if (NO_TOUCH) {
      // No finger to slide it with here: Edit stands it open on its Remove.
      await page.locator('.sp-home .sp-link', { hasText: 'Edit' }).tap();
    } else {
      // Slid aside by a finger.
      const face = await page.locator('.sp-row-face').first().boundingBox();
      const cdp = await page.context().newCDPSession(page);
      const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const y = face.y + face.height / 2;
      await touch('touchStart', face.x + 300, y);
      for (let i = 1; i <= 8; i++) { await touch('touchMove', face.x + 300 - i * 18, y); await page.waitForTimeout(16); }
      await touch('touchEnd');
    }
    const del = page.locator('.sp-row-del').first();
    await until(() => page.locator('.sp-row-face').first().boundingBox(), (b) => b.x < 0, { what: 'the row slid aside' });
    await settledBox(del);
    assert.ok((await del.boundingBox()).x < 390, 'Remove is under it');
    await del.tap();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('lai.search.saved')).length), 0);
    assert.equal(await page.locator('.sp-row.is-saved').count(), 0);
  });

  await t.test('on its side: the field in the top row, the books an index beside the verses', async () => {
    await page.setViewportSize({ width: 844, height: 390 });
    await field.tap();
    await field.fill('reading');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.sp-index-b');
    await page.waitForTimeout(400);
    const tabs = await box('.ph-tabs');
    const top = await box('.search-pane .search-field');
    assert.ok(Math.abs(top.top - tabs.top) < 2, 'beside the tabs');
    const index = await page.locator('.sp-index').boundingBox();
    const list = await page.locator('.sp-list').boundingBox();
    assert.ok(index.x + index.width <= list.x, 'the index to the side');
    await page.setViewportSize({ width: 390, height: 844 });
  });
});
