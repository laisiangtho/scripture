/**
 * One head on every phone page. Every page the phone's lists offer (Study
 * and More, read from the lists themselves, so a page added later is
 * walked too), Search and Library: Back, where a page has one, stands in
 * the same place at the same size on every one; the large title is in the
 * middle of the screen; and no page draws a Back of its own beside the
 * bar's. Groups is walked in its own test (groups.test.mjs), signed in.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { available, headOf, installFromLibrary, launch, settled } from './harness.mjs';

const ready = await available();
const options = ready.ok ? {} : { skip: `end-to-end: ${ready.why}` };

test('one head on every phone page', options, async (t) => {
  const scheme = process.env.E2E_SCHEME ?? 'light';
  const app = await launch({ viewport: { width: 390, height: 844 }, phone: true, colorScheme: scheme });
  const { page } = app;
  t.after(() => app.close());
  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await installFromLibrary(page, 'kjv1611');
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  const tab = (id) => page.locator(`.ph-tab[data-tab="${id}"]`);

  let first = null;
  const seen = [];
  const check = async (name, { backExpected }) => {
    const head = await headOf(page);
    assert.deepEqual(head.strays, [], `${name}: no Back of its own beside the bar's`);
    if (backExpected) {
      assert.ok(head.back, `${name}: a Back`);
      first ??= { name, box: head.back };
      assert.deepEqual(head.back, first.box, `${name}: Back where ${first.name}'s is`);
    }
    if (head.middle !== null) assert.ok(Math.abs(head.middle - head.width / 2) <= 2, `${name}: the title in the middle (${head.middle} of ${head.width})`);
    seen.push(name);
    if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/head-${scheme}-${String(seen.length).padStart(2, '0')}.png` });
  };

  await t.test('Search and Library: the title in the middle, no Back', async () => {
    for (const id of ['search', 'library']) {
      await tab(id).tap();
      await page.waitForFunction((want) => document.querySelector(`.ph-tab[data-tab="${want}"]`)?.getAttribute('aria-current') === 'page', id);
      const head = await settled(() => headOf(page), { what: `${id}'s head` });
      assert.equal(head.back, null, `${id}: a tab has no Back`);
      await check(id, { backExpected: false });
    }
  });

  await t.test('away from the reading, the head\'s buttons are plain at rest and backed once scrolled under', async () => {
    const backing = () => page.evaluate(() => [...document.querySelectorAll('.ph-nav .ph-glass')]
      .map((el) => getComputedStyle(el).backgroundColor));
    const clear = (colours) => colours.every((c) => c === 'rgba(0, 0, 0, 0)' || c === 'transparent');
    // More: its Settings button at the top, over a list long enough to scroll.
    await tab('more').tap();
    await page.waitForFunction(() => document.body.dataset.phoneView === 'list');
    await page.waitForTimeout(500);
    assert.ok(await page.locator('.ph-nav .ph-trail-btn').first().isVisible(), 'its button is there');
    assert.ok(clear(await backing()), `plain at rest (${await backing()})`);
    await page.locator('.ph-screen').evaluate((el) => { el.scrollTop = 300; el.dispatchEvent(new Event('scroll')); });
    await page.waitForFunction(() => document.body.classList.contains('ph-scrolled'));
    await page.waitForTimeout(350);
    assert.ok(!clear(await backing()), 'a backing once the page runs under them');
    await page.locator('.ph-screen').evaluate((el) => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')); });
    await page.waitForFunction(() => !document.body.classList.contains('ph-scrolled'));
    await page.waitForTimeout(350);
    assert.ok(clear(await backing()), 'plain again at the top');
  });

  await t.test('every page from Study and More: Back in one place, the title in the middle', async () => {
    for (const list of ['study', 'more']) {
      await tab(list).tap();
      await page.waitForFunction(() => document.body.dataset.phoneView === 'list');
      // The pages the list offers, by name (not the history of places read).
      const names = await page.locator('.ph-screen .ph-list .ph-row:has(.ph-row-ic) .ph-row-t').evaluateAll((els) => els.map((el) => el.firstChild?.textContent?.trim() ?? ''));
      assert.ok(names.length >= 4, `${list} lists its pages: ${names.join(', ')}`);
      for (const name of names) {
        if (!name) continue;
        await tab(list).tap();
        await page.waitForFunction(() => document.body.dataset.phoneView === 'list');
        await page.locator('.ph-screen .ph-row', { hasText: name }).first().tap();
        await page.waitForTimeout(450);
        const view = await page.evaluate(() => document.body.dataset.phoneView);
        // A row that opens a sheet over the reading, or the reading itself, has no page head.
        if (view !== 'page') {
          await page.keyboard.press('Escape');
          continue;
        }
        await check(`${list} › ${name}`, { backExpected: true });
        // And the page's own Back takes it back to the list.
        await page.locator('.ph-nav .ph-back').tap();
        await page.waitForFunction(() => document.body.dataset.phoneView !== 'page', null, { timeout: 4000 }).catch(() => {});
      }
    }
    assert.ok(seen.length >= 10, `walked ${seen.length} pages: ${seen.join(', ')}`);
  });
});
