// A Mac's window: no title bar of the system's and no strip in its place. The
// traffic lights stand over the band's first corner, and the band starts
// after them. The page is told it is on a Mac the way the desktop target
// tells it (chrome.js, `frame: 'inset'`); the lights themselves are the
// system's and are not here, so their place is what is measured.
import test from 'node:test';
import assert from 'node:assert/strict';
import { available, installFromLibrary, launch } from './harness.mjs';

/** The lights' place: 13 points in, three buttons, to 78 across and the band's height down. */
const LIGHTS = 78;

async function mac(t, width) {
  const app = await launch({ viewport: { width, height: 700 }, colorScheme: 'light' });
  t.after(() => app.close());
  const { page } = app;
  await app.open();
  await page.waitForSelector('.wl', { timeout: 20000 });
  await page.locator('.wl .btn.primary').click();
  await installFromLibrary(page, 'kjv1611');
  await page.evaluate(() => {
    document.querySelectorAll('.toast').forEach((el) => el.remove());
    document.body.dataset.platform = 'darwin';
  });
  return page;
}

/** Every control whose box reaches into the lights' corner. */
const underLights = (page) => page.evaluate((lights) => {
  const band = document.querySelector('.tabbar').getBoundingClientRect().bottom;
  return [...document.querySelectorAll('button, input, a, [role="tab"], .tab')]
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left < lights && r.top < band && r.bottom > 0; })
    .map((el) => el.outerHTML.slice(0, 80));
}, LIGHTS);

test('a Mac: the band starts after the traffic lights', { skip: !(await available()) }, async (t) => {
  await t.test('a wide window, the sidebar open and shut', async (t) => {
    const page = await mac(t, 1280);
    const top = () => page.evaluate(() => {
      const box = (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r ? { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) } : null; };
      return { app: box('#app'), menu: box('.rib-menu'), bar: box('.tabbar'), left: document.body.dataset.left };
    });
    let now = await top();
    assert.equal(now.app.top, 0, 'no strip above the band');
    assert.equal(now.bar.top, 0, 'the tabs are the top of the window');
    assert.equal(now.left, 'open');
    assert.ok(now.menu.left >= 78, `the app's menu comes after the lights: ${now.menu.left}`);
    assert.ok(now.menu.top >= 0 && now.menu.bottom <= now.bar.bottom, 'and stands in the band');
    assert.deepEqual(await underLights(page), [], 'nothing to press under the lights');

    await page.keyboard.press('Control+b');
    await page.waitForFunction(() => document.body.dataset.left === 'shut');
    now = await top();
    assert.deepEqual(await underLights(page), [], 'nor with the sidebar shut');
    const first = await page.evaluate(() => Math.min(...[...document.querySelectorAll('.tabbar button, .tabbar .tab')].filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.getBoundingClientRect().left)));
    assert.ok(first >= now.menu.right, `the band's first button comes after the menu: ${first}`);

    // The corner is a handle: the ribbon's head, not a control.
    const corner = await page.evaluate(() => { const el = document.elementFromPoint(40, 6); return Boolean(el?.closest('.band-drag')) && !el.closest('button'); });
    assert.equal(corner, true, 'the corner under the lights moves the window');
  });

  await t.test('a narrow window, its sidebars drawers', async (t) => {
    const page = await mac(t, 800);
    assert.deepEqual(await underLights(page), [], 'nothing to press under the lights');
  });
});
