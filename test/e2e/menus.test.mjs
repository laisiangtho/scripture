/**
 * Commands and secondary presses: every command in the palette has a name of
 * its own and an icon that means one thing (a feature and its own pane may
 * share one, as may the imports and the exports); a secondary press on
 * anything that names a passage offers the same menu everywhere, and one on a
 * Library row offers what the row's buttons and menu do.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { available, launch } from './harness.mjs';

const ready = await available();
const options = ready.ok ? {} : { skip: `end-to-end: ${ready.why}` };

/** Commands that may share an icon, because they mean one thing. */
const SAME_MEANING = [
  ['library.import', 'settings.import', 'projects.import'],
  ['settings.export', 'passage.export'],
  ['search.open', 'pane.search'],
  ['notes.chapter', 'pane.notes'],
  ['bookmarks.open', 'pane.marks'],
  ['tags.open', 'pane.tags'],
  ['plan.open', 'pane.plan'],
  ['projects.open', 'pane.project'],
];

test('commands and menus', options, async (t) => {
  const app = await launch({ viewport: { width: 1400, height: 900 } });
  const { page } = app;
  t.after(() => app.close());
  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await page.waitForSelector('.library-item');
  await page.locator('[data-place="install:kjv1611"]').click();
  await page.locator('.library-item[data-identify="kjv1611"].state-installed').waitFor({ timeout: 60000 });
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  const menu = page.locator('.popover.menu');
  const items = () => menu.locator('[role="menuitem"] .menu-name').allInnerTexts();

  await t.test('the palette: a name of its own for each command, and an icon that means one thing', async () => {
    await page.keyboard.press('Control+p');
    await page.waitForSelector('.modal .mi');
    const rows = await page.locator('.modal .mi').evaluateAll((els) => els.map((el) => ({
      id: el.dataset.id, title: el.querySelector('.mi-t')?.textContent.trim(), icon: el.querySelector('use')?.getAttribute('href') ?? '',
    })));
    await page.keyboard.press('Escape');
    assert.ok(rows.length > 50, `the palette lists the commands (${rows.length})`);
    const titles = rows.map((r) => r.title);
    assert.deepEqual(titles.filter((x, i) => titles.indexOf(x) !== i), [], 'no two commands share a name');
    assert.deepEqual(rows.filter((r) => !r.icon).map((r) => r.id), [], 'every command has an icon');
    const byIcon = new Map();
    for (const r of rows) byIcon.set(r.icon, [...(byIcon.get(r.icon) ?? []), r.id]);
    const clashes = [...byIcon.entries()].filter(([, ids]) => ids.length > 1
      && !SAME_MEANING.some((family) => ids.every((id) => family.includes(id))));
    assert.deepEqual(clashes, [], 'an icon shared only by commands that mean one thing');
  });

  await t.test('a Library row: what its buttons and menu offer, at the pointer', async () => {
    await page.locator('.library-item[data-identify="kjv1611"]').click({ button: 'right', position: { x: 300, y: 20 } });
    await menu.waitFor();
    const here = await items();
    assert.equal(here[0], 'Read', 'Read first');
    assert.equal(here.at(-1), 'Remove', 'Remove last');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    await page.locator('.library-item[data-identify="ddb1931"]').click({ button: 'right', position: { x: 300, y: 20 } });
    await menu.waitFor();
    assert.deepEqual(await items(), ['Make available offline'], 'one not here: getting it');
    await page.keyboard.press('Escape');
  });

  await t.test('a passage named anywhere: the same menu', async () => {
    await page.keyboard.press('Control+p');
    await page.locator('.modal-input').fill('gen 1');
    await page.waitForTimeout(250);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.leaf .vblock[data-verse="1"]');
    const chip = page.locator('.ch-chip[data-passage^="1.3."]').first();
    if (!(await chip.isVisible())) await page.locator('.tree-item.is-book .tree-row').first().click();
    await chip.click({ button: 'right' });
    await menu.waitFor();
    assert.deepEqual(await items(), ['Open', 'Open in a new tab', 'Read it here', 'Copy reference', 'Copy link']);
    const tabs = await page.locator('.tab').count();
    await menu.locator('[role="menuitem"]', { hasText: 'Open in a new tab' }).click();
    await page.waitForFunction((n) => document.querySelectorAll('.tab').length === n + 1, tabs);
  });

  await t.test('Shift with the press leaves the browser\'s own menu', async () => {
    await page.locator('.ch-chip[data-passage^="1.2."]').first().click({ button: 'right', modifiers: ['Shift'] });
    await page.waitForTimeout(300);
    assert.equal(await menu.isVisible(), false);
  });

  await t.test('from the keyboard: the menu key opens it under the focused element', async () => {
    const chip = page.locator('.ch-chip[data-passage^="1.4."]').first();
    await chip.focus();
    await page.keyboard.press('Shift+F10');
    await menu.waitFor();
    const [m, c] = await Promise.all([menu.boundingBox(), chip.boundingBox()]);
    assert.ok(m.y >= c.y + c.height - 2 && Math.abs(m.x - c.x) < 40, `under the chip, not in a corner (${JSON.stringify({ m, c })})`);
    assert.equal(await page.evaluate(() => document.activeElement?.closest('.popover.menu') !== null), true, 'with the focus in it');
    await page.keyboard.press('Escape');
  });

  await t.test('where the browser sends no menu of its own for the key (Safari), the app opens it', async () => {
    const chip = page.locator('.ch-chip[data-passage^="1.4."]').first();
    await chip.focus();
    // A key the page alone sees: no browser turns a script's keydown into a menu.
    await page.evaluate(() => { for (const type of ['keydown', 'keyup']) document.activeElement.dispatchEvent(new KeyboardEvent(type, { key: 'ContextMenu', bubbles: true })); });
    await menu.waitFor();
    const [m, c] = await Promise.all([menu.boundingBox(), chip.boundingBox()]);
    assert.ok(m.y >= c.y + c.height - 2 && Math.abs(m.x - c.x) < 40, 'under the chip');
    await page.keyboard.press('Escape');
    // And once only where the browser does send its own (Chromium's Shift+F10).
    await chip.focus();
    const opened = await page.evaluate(() => {
      window.__menus = 0;
      document.addEventListener('contextmenu', () => { window.__menus += 1; }, true);
      return true;
    });
    assert.ok(opened);
    await page.keyboard.press('Shift+F10');
    await menu.waitFor();
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => window.__menus), 1, 'one menu event, not the browser\'s and the app\'s');
    await page.keyboard.press('Escape');
  });

  await t.test('nothing went wrong on the way', () => assert.deepEqual(app.problems, []));
});
