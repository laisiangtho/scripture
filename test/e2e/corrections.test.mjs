/**
 * Corrections in the browser, against the site's own Worker code over an
 * in-memory database (test/d1.js): a member suggests one from a verse's
 * menu; an owner sees the change marked in the Workspace and accepts it with
 * a note; the member reads the answer in Account.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import worker from '../../worker/index.js';
import { memberFor } from '../../worker/routes/auth.js';
import { startSession } from '../../worker/lib/session.js';
import { d1 } from '../d1.js';
import { available, installFromLibrary, launch, toReading } from './harness.mjs';

const SHOTS = process.env.E2E_SHOTS ?? null;
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

async function site(page) {
  const env = { APP: d1(), ASSETS: { fetch: async () => new Response('page') }, ENV_NAME: 'beta' };
  const ids = {
    owner: await memberFor(env, 'google', { id: 'g-owner', name: 'Khen', email: 'owner@example.com', avatar: null }, null),
    cing: await memberFor(env, 'google', { id: 'g-cing', name: 'Cing Niang', email: 'cing@example.com', avatar: null }, null),
  };
  env.APP.raw.exec(`UPDATE users SET role = 'owner' WHERE id = ${ids.owner}`);
  env.APP.raw.exec(`INSERT INTO settings (key, value) VALUES ('corrections.open', '"on"')`);
  const cookies = { owner: (await startSession(env, ids.owner)).split(';')[0], cing: (await startSession(env, ids.cing)).split(';')[0] };
  const who = { now: 'cing' };
  await page.context().route(/\/api\//, async (route) => {
    const request = route.request();
    const headers = { ...request.headers(), cookie: cookies[who.now] };
    const body = ['GET', 'HEAD'].includes(request.method()) ? undefined : request.postData() ?? undefined;
    const answer = await worker.fetch(new Request(request.url(), { method: request.method(), headers, body }), env);
    await route.fulfill({ status: answer.status, headers: Object.fromEntries(answer.headers), body: Buffer.from(await answer.arrayBuffer()) });
  });
  return { env, ids, who };
}

test('a correction: suggested from a verse, accepted in the Workspace, the answer read in Account', { skip: !(await available()) }, async () => {
  const app = await launch();
  const { page } = app;
  const s = await site(page);
  try {
    await app.open();
    await page.waitForSelector('.wl', { timeout: 20000 });
    await page.locator('.wl .btn.primary').click();
    await installFromLibrary(page, 'kjv1611');
    await toReading(page);
    await page.waitForSelector('.leaf[data-pane="0"] .vblock[data-verse="1"]');
    await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));

    const original = (await page.locator('.leaf[data-pane="0"] .vblock[data-verse="1"] .vtext').first().innerText()).trim();
    await page.locator('.leaf[data-pane="0"] .vblock[data-verse="1"] .verse .vtext').first().click({ button: 'right' });
    await page.locator('.popover.menu .menu-item[data-id="corrections.suggest"]').click();
    const box = page.locator('.fd textarea');
    await box.waitFor();
    assert.equal((await box.inputValue()).trim(), original, 'the verse as it reads now, to change');
    await page.locator('.fd select').selectOption('punctuation');
    await box.fill(`${original} (corrected)`);
    await page.locator('.fd-row[data-field="note"] input').fill('The 1611 print, page 1');
    await shot(page, 'corrections-suggest');
    await page.locator('.fd .btn.primary', { hasText: 'Send' }).click();
    await page.locator('.toast', { hasText: 'Thank you' }).waitFor();
    const row = s.env.APP.raw.prepare('SELECT translation, book, chapter, verse, kind, note, status FROM corrections').get();
    assert.deepEqual({ ...row }, { translation: 'kjv1611', book: 1, chapter: 1, verse: 1, kind: 'punctuation', note: 'The 1611 print, page 1', status: 'new' });

    // The owner: the change marked, accepted with a note.
    s.who.now = 'owner';
    await page.evaluate(() => localStorage.setItem('laisiangtho:workspace:section', 'corrections'));
    await page.goto(app.origin);
    await page.locator('.rib[data-command="workspace"]').click();
    const card = page.locator('.wk-correction', { hasText: 'Cing Niang' });
    await card.waitFor();
    assert.match(await card.locator('ins').innerText(), /corrected/);
    await shot(page, 'corrections-workspace');
    await card.locator('.btn.primary', { hasText: 'Accept' }).click();
    await page.locator('.fd-row input').fill('Thank you: checked against the print.');
    await page.locator('.fd .btn.primary').click();
    await page.locator('.wk-corrections .wk-empty').waitFor();
    await page.locator('.wk-select').selectOption('kjv1611');
    await page.locator('.wk-text-btn:not([disabled])', { hasText: 'Export accepted' }).waitFor();

    // The member reads the answer.
    s.who.now = 'cing';
    await page.goto(`${app.origin}/?doc=account`);
    await page.evaluate(() => document.querySelector('.rib-account')?.click());
    const theirs = page.locator('.acct-correction', { hasText: 'corrected' });
    await theirs.waitFor();
    assert.match(await theirs.innerText(), /Accepted/);
    assert.match(await theirs.innerText(), /checked against the print/);
  } finally {
    await app.close();
  }
});
