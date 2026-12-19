/**
 * Library › Translations on a phone: the languages as a sheet of their own,
 * with its own field, that rises over the page and goes down again.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { available, launch } from './harness.mjs';

const ready = await available();
const options = ready.ok ? {} : { skip: `end-to-end: ${ready.why}` };

test('Library languages, as a phone has them', options, async (t) => {
  const app = await launch({ viewport: { width: 390, height: 844 }, phone: true });
  const { page } = app;
  t.after(() => app.close());
  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await page.waitForSelector('.library-item');
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  const sheet = page.locator('.lib-langs');

  await t.test('the one bar: short names, one height', async () => {
    assert.deepEqual(await page.locator('.lib-tab > span:not(.lib-tab-n)').allInnerTexts(), ['Installed', 'Translations', 'Study']);
    assert.match(await page.locator('.lib-src[data-source="url"]').innerText(), /^Link$/);
    assert.match(await page.locator('.lib-src[data-source="file"]').innerText(), /^File$/);
  });

  await t.test('the field opens a sheet with a field of its own, which has the keyboard', async () => {
    await page.locator('.lib-find input').tap();
    await sheet.waitFor();
    await page.waitForTimeout(450);
    assert.ok(await page.locator('.lib-langs-dim').isVisible(), 'the page dimmed under it');
    assert.equal(await page.evaluate(() => document.activeElement?.closest('.lib-langs') !== null), true, 'the sheet’s own field is focused');
    const box = await sheet.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; });
    assert.ok(box.top < 40 && box.left === 0 && box.right === 390 && box.bottom === 844, `a sheet, edge to edge (${JSON.stringify(box)})`);
  });

  await t.test('typing narrows it; a language picked closes it and stays as a chip', async () => {
    await page.keyboard.type('heb');
    await page.waitForFunction(() => document.querySelectorAll('.lib-langs .lib-lang').length === 1);
    assert.equal(await page.locator('.lib-find input').inputValue(), 'heb', 'the page’s field follows');
    await page.locator('.lib-langs .lib-lang[data-key="he"]').tap();
    await sheet.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.lib-find .lib-lang-chip').innerText(), 'Hebrew');
    assert.deepEqual(await page.locator('.library-group').evaluateAll((els) => els.map((el) => el.dataset.lang)), ['he']);
  });

  await t.test('Done and the dimmed page both close it', async () => {
    await page.locator('.lib-find input').tap();
    await sheet.waitFor();
    await page.locator('.lib-langs-cancel').tap();
    await sheet.waitFor({ state: 'hidden' });
    await page.locator('.lib-find input').tap();
    await sheet.waitFor();
    await page.waitForTimeout(400);
    await page.mouse.click(195, 8);
    await sheet.waitFor({ state: 'hidden' });
  });

  await t.test('a row\'s button, shown as one short word, is named with what it gets', async () => {
    const names = await page.locator('.library-actions .btn[data-short]').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
    assert.ok(names.length > 0, 'there are rows to get');
    for (const name of names) assert.match(name ?? '', /.+: .+/, `named (${name})`);
    assert.equal(new Set(names).size, names.length, 'each its own');
  });

  await t.test('nothing went wrong on the way', () => assert.deepEqual(app.problems, []));
});
