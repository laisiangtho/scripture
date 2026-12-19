/**
 * The phone shell, taken by the finger: a sheet let go between its heights,
 * a chapter turned with the next one beside it, a page taken back with its
 * list underneath, the bar hidden at the top of a chapter, a switch slid.
 * Touches are sent as a phone sends them (CDP), one step at a time.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { available, installFromLibrary, launch, NO_TOUCH, settled } from './harness.mjs';

const ready = await available();
const options = !ready.ok ? { skip: `end-to-end: ${ready.why}` } : NO_TOUCH ? { skip: NO_TOUCH } : {};

test('the phone shell, by the finger', options, async (t) => {
  const app = await launch({ viewport: { width: 390, height: 844 }, phone: true });
  const { page } = app;
  t.after(() => app.close());
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  /** A drag from one point to another, in steps, with the finger held at the end. */
  async function drag([x1, y1], [x2, y2], { steps = 10, end = true } = {}) {
    await touch('touchStart', x1, y1);
    for (let i = 1; i <= steps; i++) {
      await touch('touchMove', x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps);
      await page.waitForTimeout(20);
    }
    if (end) await touch('touchEnd');
  }
  const where = () => page.locator('.ph-where span').innerText();
  /** To the More list: pressed again, the tab goes back a step at a time (out of a section, then out of its page). */
  async function toMore() {
    for (let i = 0; i < 4 && await page.evaluate(() => document.body.dataset.phoneView !== 'list'); i++) {
      await page.locator('.ph-tab[data-tab="more"]').tap();
      await page.waitForTimeout(500);
    }
  }
  const scroller = page.locator('.leaf[data-pane="0"] .leaf-scroll');

  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await installFromLibrary(page, 'kjv1611');
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  await page.locator('.ph-tab[data-tab="read"]').tap();
  await page.waitForSelector('.leaf[data-pane="0"] .verse');

  await t.test('at the top of a chapter, the bar hidden lets the text rise into its room', async () => {
    await scroller.evaluate((el) => { el.scrollTop = 0; });
    await page.waitForTimeout(300);
    await page.locator('.leaf[data-pane="0"] .verse').nth(1).click({ position: { x: 120, y: 8 } });
    await page.waitForFunction(() => document.body.style.getPropertyValue('--ph-off') === '96');
    await page.waitForTimeout(700);
    assert.ok(await scroller.evaluate((el) => el.scrollTop) > 30, 'the text went up into the bar\'s place');
    await page.locator('.leaf[data-pane="0"] .verse').nth(1).click({ position: { x: 120, y: 8 } });
    await page.waitForFunction(() => document.body.style.getPropertyValue('--ph-off') === '0');
    await page.waitForTimeout(700);
    assert.equal(await scroller.evaluate((el) => Math.round(el.scrollTop)), 0, 'and back down under it');
  });

  const { READING: { size: { stops: STOPS } } } = await import('../../app/core/settings.js');
  await t.test('two fingers on the reading: the text grows, in the slider\'s steps, and stays', async () => {
    const size = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--reading-size').trim());
    const before = await size();
    const two = (type, gap) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x: 195 - gap, y: 420, id: 1 }, { x: 195 + gap, y: 420, id: 2 }],
    });
    await two('touchStart', 40);
    for (let i = 1; i <= 8; i++) { await two('touchMove', 40 + i * 8); await page.waitForTimeout(20); }
    assert.equal(await page.locator('.ph-zoom').evaluate((el) => el.classList.contains('is-on')), true, 'the size is shown while pinching');
    assert.match(await page.locator('.ph-zoom b').innerText(), /^\d+$/);
    assert.notEqual(await page.locator('.panes').evaluate((el) => el.style.scale), '', 'the page is scaled under the fingers');
    await two('touchEnd');
    await page.waitForFunction((was) => getComputedStyle(document.documentElement).getPropertyValue('--reading-size').trim() !== was, before);
    const after = parseFloat(await size());
    assert.ok(after > parseFloat(before) && after <= 96 && STOPS.includes(after), `grown, within the slider (${before} → ${after})`);
    assert.equal(await page.locator('.panes').evaluate((el) => el.style.scale), '', 'laid out, not scaled');
    assert.equal(await page.locator('.ph-where span').count(), 1, 'still reading');
    // Back as it was.
    await two('touchStart', 120);
    for (let i = 1; i <= 8; i++) { await two('touchMove', 120 - i * 10); await page.waitForTimeout(20); }
    await two('touchEnd');
    await page.waitForTimeout(300);
    assert.ok(parseFloat(await size()) < after, 'and shrinks');
  });

  await t.test('a chapter turned from the edge, with the next one beside it', async () => {
    const before = await where();
    await drag([386, 520], [170, 524], { steps: 12, end: false });
    await page.waitForFunction(() => document.querySelector('.ph-beside .verse'));
    assert.match(await page.locator('.ph-beside .ch-head').first().innerText(), /2/, 'the next chapter is drawn beside the page');
    await touch('touchEnd');
    await page.waitForFunction((was) => document.querySelector('.ph-where span')?.textContent !== was, before);
    await page.waitForFunction(() => !document.querySelector('.ph-beside') && !document.querySelector('.panes').style.transform);
    // Short of a third, it goes back, and the one beside goes with it.
    const now = await where();
    await drag([300, 520], [250, 522], { steps: 5 });
    await page.waitForTimeout(700);
    assert.equal(await where(), now);
    assert.equal(await page.locator('.ph-beside').count(), 0);
  });

  await t.test('a sheet let go between its heights goes on from there, never back up first', async () => {
    await page.locator('.ph-nav .ph-where').evaluate((el) => el.click());
    await page.waitForSelector('.ph-sheet.is-on');
    await page.locator('.ph-grab').evaluate((el) => el.click());
    await page.waitForSelector('.ph-sheet.is-full');
    const top = await settled(() => page.locator('.ph-sheet').evaluate((el) => el.getBoundingClientRect().top), { what: 'the full sheet' });
    await drag([195, top + 30], [195, top + 230], { steps: 10, end: false });
    const released = await settled(() => page.locator('.ph-sheet').evaluate((el) => el.getBoundingClientRect().top), { what: 'the sheet under the finger' });
    await touch('touchEnd');
    const tops = [];
    for (let i = 0; i < 12; i++) { tops.push(await page.locator('.ph-sheet').evaluate((el) => el.getBoundingClientRect().top)); await page.waitForTimeout(40); }
    assert.ok(tops.every((y) => y >= released - 2), `it never went back up (${Math.round(released)}: ${tops.map(Math.round).join(' ')})`);
    await page.locator('.ph-done').tap();
    await page.waitForFunction(() => !document.querySelector('.ph-sheet.is-on'));
  });

  await t.test('a page taken back by the finger, with its list underneath', async () => {
    await page.locator('.ph-tab[data-tab="more"]').tap();
    await page.locator('.ph-screen .ph-row').filter({ hasText: 'Settings' }).first().tap();
    await page.waitForFunction(() => document.body.dataset.phoneView === 'page');
    await page.waitForTimeout(500);
    await drag([100, 450], [260, 452], { steps: 10, end: false });
    assert.equal(await page.locator('.ph-screen').isVisible(), true, 'the list is under the page');
    assert.match(await page.locator('.ph-screen').innerText(), /Settings/);
    await touch('touchEnd');
    await page.waitForFunction(() => document.body.dataset.phoneView === 'list');
    await page.waitForTimeout(400);
    assert.equal(await page.locator('.workspace').evaluate((el) => el.style.transform), '', 'nothing left moved');
  });

  await t.test('a switch slid by its thumb', async () => {
    await page.locator('.ph-screen .ph-row').filter({ hasText: 'Settings' }).first().tap();
    await page.waitForFunction(() => document.body.dataset.phoneView === 'page');
    await page.locator('.set-nav-item').filter({ hasText: 'Reading' }).first().tap();
    const sw = page.locator('.switch:visible').first();
    await sw.scrollIntoViewIfNeeded();
    const input = sw.locator('input');
    const was = await input.isChecked();
    const box = await sw.boundingBox();
    const [from, to] = was ? [box.x + box.width - 8, box.x + 4] : [box.x + 8, box.x + box.width + 4];
    await drag([from, box.y + box.height / 2], [to, box.y + box.height / 2], { steps: 6 });
    await page.waitForTimeout(300);
    assert.equal(await input.isChecked(), !was, 'slid to the other side, it is flipped');
    // Slid and brought back, it stays as it was.
    const now = !was;
    const [a, b] = now ? [box.x + box.width - 8, box.x + 10] : [box.x + 8, box.x + box.width - 10];
    const y = box.y + box.height / 2;
    await touch('touchStart', a, y);
    for (const x of [a + (b - a) / 3, a + (2 * (b - a)) / 3, b, a + (2 * (b - a)) / 3, a + (b - a) / 3, a]) { await touch('touchMove', x, y); await page.waitForTimeout(20); }
    await touch('touchEnd');
    await page.waitForTimeout(300);
    assert.equal(await input.isChecked(), now, 'brought back, it is not flipped');
    // Put back as it was found.
    await input.evaluate((el) => el.click());
  });

  await t.test('a choice of a few: the thumb slides to the chosen part, and can be slid', async () => {
    await toMore();
    await page.locator('.ph-screen .ph-row').filter({ hasText: 'Settings' }).first().tap();
    await page.locator('.set-nav-item:visible').filter({ hasText: 'Appearance' }).first().tap();
    // The theme's track, as drawn now (choosing a theme draws the section again).
    await page.waitForFunction(() => [...document.querySelectorAll('.set-row .rp-seg')].find((el) => el.offsetWidth && /Dark/.test(el.textContent))?.querySelector('.ph-thumb'));
    const read = async () => { await page.waitForFunction(() => [...document.querySelectorAll('.set-row .rp-seg')].find((el) => el.offsetWidth && /Dark/.test(el.textContent))?.querySelector('.ph-thumb')); return page.evaluate(() => {
      const el = [...document.querySelectorAll('.set-row .rp-seg')].find((el) => el.offsetWidth && /Dark/.test(el.textContent));
      const parts = [...el.querySelectorAll('button')];
      const thumb = el.querySelector('.ph-thumb').getBoundingClientRect();
      const mid = thumb.left + thumb.width / 2;
      return {
        chosen: parts.findIndex((b) => b.getAttribute('aria-pressed') === 'true'),
        over: parts.findIndex((b) => { const r = b.getBoundingClientRect(); return mid >= r.left && mid < r.right; }),
        boxes: parts.map((b) => { const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }),
      };
    }); };
    const first = await read();
    assert.equal(first.over, first.chosen, 'the thumb is over the chosen part');
    // Slid from where it is to the last part.
    await drag(first.boxes[first.chosen], first.boxes[2], { steps: 8 });
    await page.waitForFunction(() => [...document.querySelectorAll('.set-row .rp-seg')].find((el) => el.offsetWidth && /Dark/.test(el.textContent))?.querySelectorAll('button')[2]?.getAttribute('aria-pressed') === 'true');
    await page.waitForTimeout(500);
    const slid = await read();
    assert.equal(slid.over, 2, 'and it settles over the part it was let go on');
    // A press still chooses, and the thumb goes there.
    await page.mouse.click(...slid.boxes[first.chosen]);
    await page.waitForTimeout(500);
    const pressed = await read();
    assert.equal(pressed.chosen, first.chosen);
    assert.equal(pressed.over, first.chosen);
  });

  await t.test('Back from the button slides the page away, and the list is where it was left', async () => {
    await page.setViewportSize({ width: 390, height: 600 });
    await toMore();
    // The row is brought into sight first (the press would), and the list
    // is where it then stands.
    const settings = page.locator('.ph-screen .ph-row').filter({ hasText: 'Settings' }).first();
    // In the middle of the screen, clear of the floating tab bar: a row
    // under the bar is scrolled into the open by the press itself.
    await settings.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300);
    const left = await page.locator('.ph-screen').evaluate((el) => el.scrollTop);
    assert.ok(left > 60, 'the list scrolls');
    await settings.tap();
    await page.waitForFunction(() => document.body.dataset.phoneView === 'page');
    await page.waitForTimeout(600);
    await page.locator('.ph-back').tap();
    await page.waitForTimeout(90);
    const moving = await page.locator('.workspace').evaluate((el) => el.style.transform);
    assert.match(moving, /translateX\(\d/, `the page goes off to the side (${moving})`);
    await page.waitForFunction(() => document.body.dataset.phoneView === 'list');
    await page.waitForTimeout(200);
    const back = await page.locator('.ph-screen').evaluate((el) => el.scrollTop);
    assert.ok(Math.abs(back - left) < 2, `the list where it was (${left} → ${back})`);
  });

  await t.test('a tab pressed again: back, then up to the top, then a shake', async () => {
    await page.locator('.ph-screen .ph-row').filter({ hasText: 'Settings' }).first().tap();
    await page.waitForFunction(() => document.body.dataset.phoneView === 'page');
    await page.waitForTimeout(500);
    const more = page.locator('.ph-tab[data-tab="more"]');
    await more.tap();
    await page.waitForFunction(() => document.body.dataset.phoneView === 'list');
    await page.waitForTimeout(300);
    assert.ok(await page.locator('.ph-screen').evaluate((el) => el.scrollTop) > 60, 'back to the list, where it was');
    await more.tap();
    await page.waitForFunction(() => document.querySelector('.ph-screen').scrollTop < 2);
    await more.tap();
    assert.ok(await more.evaluate((el) => el.getAnimations().length > 0), 'nowhere further: a shake');
    await page.setViewportSize({ width: 390, height: 844 });
  });

  await t.test('the tab bar\'s lens sits under the chosen tab, and is drawn along to choose another', async () => {
    await toMore();
    const seated = () => page.evaluate(() => {
      const lens = document.querySelector('.ph-tab-lens');
      const chosen = document.querySelector('.ph-tab[aria-current="page"]');
      return Math.abs(parseFloat(lens.style.getPropertyValue('--x')) - chosen.offsetLeft) < 1;
    });
    assert.ok(await seated(), 'under More');
    const bar = await page.locator('.ph-tabs').boundingBox();
    const study = await page.locator('.ph-tab[data-tab="study"]').boundingBox();
    const y = bar.y + bar.height / 2;
    const from = bar.x + bar.width - 30;
    const to = study.x + study.width / 2;
    await touch('touchStart', from, y);
    for (let i = 1; i <= 8; i++) { await touch('touchMove', from + ((to - from) * i) / 8, y); await page.waitForTimeout(20); }
    assert.equal(await page.locator('.ph-tabs').evaluate((el) => el.classList.contains('is-lifted')), true, 'lifted while held');
    await touch('touchEnd');
    await page.waitForFunction(() => document.querySelector('.ph-tab[data-tab="study"]').getAttribute('aria-current') === 'page');
    await page.waitForTimeout(600);
    assert.ok(await seated(), 'and settles under Study');
  });

  await t.test('Search: what it searches opens in a sheet, and closes back into the page', async () => {
    await page.locator('.ph-tab[data-tab="search"]').tap();
    await page.locator('.sp-chip').first().click();
    await page.waitForSelector('.ph-sheet.is-on .search-filters');
    // The title is set as the sheet rises; read once it has its words.
    await page.waitForFunction(() => document.querySelector('#ph-sheet-title')?.textContent === 'Search in', null, { timeout: 5000 });
    await page.locator('.ph-done').click();
    await page.waitForFunction(() => !document.querySelector('.ph-sheet.is-on'));
    assert.equal(await page.locator('.search-pane .search-filters').count(), 1, 'the filters are back in the page');
    assert.equal(await page.locator('.search-pane .search-filters').evaluate((el) => el.hidden), true, 'and closed');
    assert.equal(await page.locator('.sf-toggle').getAttribute('aria-expanded'), 'false');
  });
});
