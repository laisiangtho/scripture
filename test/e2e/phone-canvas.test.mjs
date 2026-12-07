/**
 * The phone's places to work — the study board, the link graph, the card
 * studio, a project — have the whole screen, and their tools in one capsule:
 * over the tab bar upright, at the end of the top row on its side.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { available, installFromLibrary, launch } from './harness.mjs';

const ready = await available();
const options = ready.ok ? {} : { skip: `end-to-end: ${ready.why}` };

test('the phone: places to work', options, async (t) => {
  const app = await launch({ viewport: { width: 390, height: 844 }, phone: true });
  const { page } = app;
  t.after(() => app.close());
  const box = (selector) => page.locator(selector).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
  });
  const open = async (tab, row) => {
    await page.locator(`.ph-tab[data-tab="${tab}"]`).tap();
    await page.locator('.ph-screen .ph-row').filter({ hasText: row }).first().tap();
    await page.waitForFunction(() => document.body.classList.contains('ph-canvas'));
    await page.waitForTimeout(400);
  };
  const turn = async (width, height) => { await page.setViewportSize({ width, height }); await page.waitForTimeout(500); };

  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await installFromLibrary(page, 'kjv1611');
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));

  await t.test('the board: the whole screen, its tools over the tab bar', async () => {
    await open('more', 'Study board');
    const surface = await box('.board-surface');
    assert.ok(surface.top <= 1 && surface.height >= 840, `the board is the screen (${surface.top}, ${surface.height})`);
    const tools = await box('.doc-full > .ov-bar');
    const tabs = await box('.ph-tabs');
    assert.ok(tools.bottom <= tabs.top - 4, 'over the tab bar');
    assert.ok(Math.abs((tools.left + tools.right) / 2 - 195) < 2, 'in the middle');
    assert.equal(await page.locator('.ov-hint').isVisible(), false, 'no line of instructions');
    // A double tap makes a card and opens it to be written on.
    const canvas = page.locator('canvas.board');
    const at = { x: 150, y: 300 };
    await canvas.tap({ position: at });
    await page.waitForTimeout(80);
    await canvas.tap({ position: at });
    await page.waitForSelector('.board-edit:not([hidden])');
    await page.keyboard.type('Written by hand');
    await page.locator('.board-edit').evaluate((el) => el.blur());
    await page.waitForTimeout(300);
    assert.match(await page.locator('.ov-count').innerText(), /1/);
  });

  await t.test('the graph: its sliders a row of their own, brought out by their button', async () => {
    await open('more', 'Link graph');
    assert.equal(await page.locator('.ov-bar label').first().isVisible(), false);
    const canvas = await box('canvas.graph');
    assert.ok(canvas.height >= 840, 'the graph is drawn the height of the screen');
    await page.locator('.ov-tune').tap();
    assert.equal(await page.locator('.ov-bar label').first().isVisible(), true, 'the sliders are out');
    assert.equal(await page.locator('.ov-tune').getAttribute('aria-pressed'), 'true');
    await page.locator('.ov-tune').tap();
    assert.equal(await page.locator('.ov-bar label').first().isVisible(), false, 'and put away');
  });

  await t.test('the card: a panel docks over the foot, and the card is made smaller above it', async () => {
    await open('more', 'Cards');
    await page.waitForSelector('.cd-frame:not([hidden]) canvas');
    const before = await box('.cd-stage');
    await page.locator('.cd-tool[data-panel]:visible').first().tap();
    await page.waitForSelector('.cd-panel:not([hidden])');
    await page.waitForTimeout(500);
    const panel = await box('.cd-panel');
    const stage = await box('.cd-stage');
    const card = await box('.cd-canvas');
    const tools = await box('.cd-bar');
    assert.ok(panel.bottom <= tools.top, 'the panel stands on the capsule');
    assert.ok(panel.left >= 0 && panel.right <= 390, 'inside the screen');
    assert.ok(stage.bottom <= panel.top + 1 && stage.height < before.height, 'the stage gives way to it');
    assert.ok(card.bottom <= panel.top + 1, 'the card is all above it');
    await page.locator('.cd-tool[aria-expanded="true"]').tap();
    await page.waitForFunction(() => document.querySelector('.cd-panel').hidden);
  });

  await t.test('a project: its name the large title, its tools in the capsule', async () => {
    await open('study', 'Projects');
    if (await page.locator('.pj-blank .btn.primary').count()) await page.locator('.pj-blank .btn.primary').tap();
    await page.waitForSelector('.pj-head .pj-title');
    assert.equal(await page.locator('.pj-head .pj-title').isVisible(), true);
    assert.equal(await page.locator('.pj-bar .pj-name').isVisible(), false, 'not said twice');
    const size = await page.locator('.pj-head .pj-title').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    assert.ok(size >= 28, `a large title (${size}px)`);
  });

  await t.test('on its side: the capsule ends the top row, and the name never runs under it', async () => {
    for (const [width, height] of [[844, 390], [568, 320]]) {
      await turn(width, height);
      const tools = await box('.doc-full > .pj-bar');
      const back = await box('.ph-nav .ph-back');
      assert.ok(Math.abs(tools.top - back.top) < 2 && Math.abs(tools.height - back.height) < 2, `in the row (${width})`);
      const title = page.locator('.ph-nav > .ph-title');
      if (await title.evaluate((el) => getComputedStyle(el).visibility !== 'hidden')) {
        const name = await box('.ph-nav > .ph-title');
        assert.ok(name.right <= tools.left + 1 && name.left >= back.right - 1, `the name between back and the tools (${width})`);
      }
      const stage = await box('.pj-stage');
      assert.ok(stage.top <= 1 && stage.height >= height - 1, 'the page has the height');
    }
    await turn(390, 844);
  });
});
