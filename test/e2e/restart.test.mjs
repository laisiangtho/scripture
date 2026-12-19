/**
 * What survives closing the app and opening it again.
 *
 * The main suite runs in one uninterrupted session, so nothing in it ever saw
 * a second launch. Up to 26.09.29.17 the first launch recorded every pane as
 * "offered" without saving the arrangement it went with, and the second
 * launch then read every pane as switched off: both sidebars opened empty,
 * their buttons disabled. Installing or importing a translation and then
 * reopening the app was the ordinary way to meet it. Each check here reloads.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { available, installFromLibrary, launch, settled } from './harness.mjs';

const ready = await available();
const options = ready.ok ? {} : { skip: `end-to-end: ${ready.why}` };

test('the app across a restart', options, async (t) => {
  const app = await launch();
  const { page } = app;
  t.after(() => app.close());

  const sidebars = () => page.evaluate(() => {
    const side = (name) => ({
      open: document.body.dataset[name] === 'open',
      panes: [...document.querySelectorAll(`.sidebar.${name} .pane-tab`)].map((p) => p.dataset.view),
      toggleDisabled: document.querySelector(`[data-side-toggle="${name}"]`)?.disabled ?? null,
    });
    return { left: side('left'), right: side('right') };
  });
  const stored = () => page.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open('lai-siangtho'); q.onsuccess = () => r(q.result); });
    return new Promise((r) => { const q = db.transaction('settings').objectStore('settings').get('current'); q.onsuccess = () => r(q.result); });
  });
  const restart = async () => {
    await page.reload();
    await page.waitForSelector('#app .body-row');
    await page.waitForTimeout(800);
  };
  const install = (identify) => installFromLibrary(page, identify);

  let firstRun;

  await t.test('the first launch saves the arrangement it lays out', async () => {
    await app.open();
    await page.waitForSelector('.wl', { timeout: 20000 });
    await page.locator('.wl .btn.primary').click();
    await page.waitForSelector('.library-item', { timeout: 20000 });
    firstRun = await sidebars();
    // Laid out, and out of the way: with nothing to read yet there is
    // nothing for a sidebar to hold, and the first screen is the page alone.
    assert.ok(firstRun.left.panes.length > 0 && firstRun.right.panes.length > 0, 'both sidebars are laid out');
    assert.ok(!firstRun.left.open && !firstRun.right.open, 'and neither is open');
    const s = await stored();
    assert.deepEqual(s.sidebarLeft.flatMap((r) => r.views), firstRun.left.panes, 'the left arrangement is stored');
    assert.deepEqual(s.sidebarRight.flatMap((r) => r.views), firstRun.right.panes, 'the right arrangement is stored');
  });

  await t.test('the first translation brings the books out; a restart keeps both sidebars as they were', async () => {
    await install('kjv1611');
    // It comes out once the install has finished being taken in, which in a
    // slower engine is a moment after the Library shows it installed.
    await page.waitForFunction(() => document.body.dataset.left === 'open', null, { timeout: 5000 }).catch(() => {});
    const once = await sidebars();
    assert.ok(once.left.open, 'the Books side opens with something to read');
    assert.ok(!once.right.open, 'the study side waits to be asked for');
    await restart();
    const after = await sidebars();
    assert.deepEqual(after.left.panes, firstRun.left.panes, 'the left sidebar has the same panes');
    assert.deepEqual(after.right.panes, firstRun.right.panes, 'the right sidebar has the same panes');
    assert.ok(after.left.open && !after.right.open, 'and each is as it was left');
  });

  await t.test('a pane put away stays away after a restart', async () => {
    await page.keyboard.press('Control+p');
    await page.locator('.modal-input').fill('Tags pane');
    await page.waitForTimeout(250);
    assert.match(await page.locator('.modal-list .mi-t').first().innerText(), /Hide Tags pane/);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    await restart();
    const after = await sidebars();
    assert.ok(!after.left.panes.includes('tags'), 'the hidden pane is still hidden');
    assert.deepEqual(after.left.panes, firstRun.left.panes.filter((id) => id !== 'tags'), 'and the rest are where they were');
  });

  await t.test('an install left with empty sidebars by an earlier build recovers', async () => {
    // Exactly what 26.09.29.17 and earlier stored after a first launch: every
    // pane recorded as offered, no arrangement.
    await page.evaluate(async () => {
      const db = await new Promise((r) => { const q = indexedDB.open('lai-siangtho'); q.onsuccess = () => r(q.result); });
      const store = () => db.transaction('settings', 'readwrite').objectStore('settings');
      const current = await new Promise((r) => { const q = store().get('current'); q.onsuccess = () => r(q.result); });
      const known = [...current.sidebarLeft, ...current.sidebarRight].flatMap((row) => row.views).concat(['tags']);
      await new Promise((r) => { const q = store().put({ ...current, sidebarLeft: [], sidebarRight: [], sidebarKnown: known }); q.onsuccess = r; });
    });
    await restart();
    const after = await sidebars();
    assert.deepEqual(after.left.panes, firstRun.left.panes, 'the left sidebar is laid out again');
    assert.deepEqual(after.right.panes, firstRun.right.panes, 'the right sidebar is laid out again');
    assert.ok(after.left.open && !after.right.open, 'and each is open or shut as it was');
    await restart();
    assert.deepEqual((await sidebars()).left.panes, firstRun.left.panes, 'and it stays repaired');
  });

  await t.test('a new tab on another chapter leaves the tab before it where it was', async () => {
    await page.locator('.tabstrip .tab[data-kind="chapter"]').first().click();
    await page.waitForTimeout(400);
    const names = () => page.locator('.tabstrip .tab[data-kind="chapter"] .t-name').allTextContents();
    const pick = async (text) => {
      await page.locator('.modal-input').fill(text);
      await page.waitForTimeout(300);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(700);
    };
    const first = (await names())[0];
    await page.locator('.tab-new').click();
    await page.waitForTimeout(300);
    await pick('Genesis 3');
    assert.deepEqual(await names(), [first, 'Genesis 3']);
    // Back to the first: it shows its own chapter, not the new tab's.
    await page.locator('.tabstrip .tab[data-kind="chapter"]').first().click();
    await page.waitForTimeout(600);
    assert.deepEqual(await names(), [first, 'Genesis 3'], 'neither tab took the other\'s chapter');
    assert.equal(await page.evaluate(() => location.hash), `#/1/${first.replace(/\D+/g, '')}`, 'and the reading followed the tab');
    await restart();
    assert.deepEqual(await names(), [first, 'Genesis 3'], 'and both are kept');
  });

  await t.test('the ink layer, switched on, is still on after a restart', async () => {
    await page.keyboard.press('Control+p');
    await page.locator('.modal-input').fill('Ink');
    await page.waitForTimeout(250);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    assert.equal((await stored()).ink, true, 'stored');
    await restart();
    assert.equal((await stored()).ink, true, 'kept');
    await page.waitForSelector('.ink-layer', { timeout: 5000 });
  });

  await t.test('a line of ink stays on the words it was drawn under, when the column moves and after a restart', async () => {
    const layer = page.locator('.ink-layer');
    await layer.waitFor();
    const under = async (n) => page.evaluate((v) => { const r = document.querySelector(`.leaf[data-role="primary"] .vblock[data-verse="${v}"] .verse`).getBoundingClientRect(); return { x: r.left, y: r.bottom, w: r.width }; }, n);
    // A line drawn under the start of verse 3.
    const at = await under(3);
    await page.mouse.move(at.x + 10, at.y - 2);
    await page.mouse.down();
    await page.mouse.move(at.x + 120, at.y - 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    /** How much ink there is in a small box at a point on the page. */
    const inkAt = (x, y) => page.evaluate(([px, py]) => {
      const c = document.querySelector('.ink-layer');
      const r = c.getBoundingClientRect();
      const k = c.width / r.width;
      const data = c.getContext('2d').getImageData(Math.round((px - r.left) * k) - 4, Math.round((py - r.top) * k) - 4, 8, 8).data;
      let n = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n += 1;
      return n;
    }, [x, y]);
    assert.ok(await inkAt(at.x + 60, at.y - 2) > 0, 'drawn where the pointer went');
    const kept = await page.evaluate(async () => new Promise((done) => {
      const open = indexedDB.open('lai-siangtho');
      open.onsuccess = () => {
        const get = open.result.transaction('records').objectStore('records').get('ink');
        get.onsuccess = () => done(get.result);
      };
    }));
    const strokes = Object.values(kept?.value ?? kept ?? {}).flat();
    assert.ok(strokes.some((s) => s.verse === '3'), 'pinned to verse 3');

    // The column moves (the books sidebar opened beside it): the line goes with the verse.
    await page.setViewportSize({ width: 1500, height: 800 });
    await page.keyboard.press('Control+b');
    await page.waitForTimeout(600);
    const moved = await under(3);
    assert.notEqual(Math.round(moved.x), Math.round(at.x), 'the text did move');
    assert.ok(await inkAt(moved.x + 60, moved.y - 2) > 0, 'the line is still under verse 3');
    assert.equal(await inkAt(at.x + 60, at.y - 2) > 0 && Math.abs(moved.x - at.x) > 20, false, 'and not left where the verse was');

    await restart();
    await page.locator('.ink-layer').waitFor();
    const again = await settled(() => under(3), { what: 'verse 3 after a restart' });
    assert.ok(await inkAt(again.x + 60, again.y - 2) > 0, 'and there after a restart');
  });

  await t.test('storage the system closed under the app (a phone back from the background) is opened again, and nothing is lost', async () => {
    const before = (await stored()).theme;
    // The next transaction finds its connection closing, as a phone leaves it.
    await page.evaluate(() => {
      const made = IDBDatabase.prototype.transaction;
      let once = true;
      IDBDatabase.prototype.transaction = function transaction(...args) {
        if (once) { once = false; this.close(); throw new DOMException('Failed to execute transaction on IDBDatabase: The database connection is closing.', 'InvalidStateError'); }
        return made.apply(this, args);
      };
    });
    await page.keyboard.press('Control+p');
    await page.locator('.modal-input').fill('Theme');
    await page.waitForTimeout(250);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
    const after = (await stored()).theme;
    assert.notEqual(after, before, 'the change was saved on a new connection');
    assert.equal(await page.locator('.toast.is-error, .toast[data-kind="error"]').count(), 0, 'and nobody was told it was not');
  });

  await t.test('nothing went wrong on the way', () => {
    assert.deepEqual(app.problems, []);
  });
});
