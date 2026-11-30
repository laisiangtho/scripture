/**
 * Smoke test of the Tauri app on Linux: the real shell, the real webview
 * (WebKitGTK), driven over WebDriver through tauri-driver.
 *
 *   npx tauri build --debug --no-bundle     # the app, with the page inside
 *   cargo install tauri-driver --locked     # once; WebKitWebDriver comes with
 *                                           # the system (webkit2gtk-driver)
 *   node test/e2e/tauri.mjs [path/to/app]   # needs a display (Xvfb in CI)
 *
 * What only the app can show: the shell's start-up script, the commands and
 * what they refuse, what the page is not allowed to call, that the window
 * stays on the app, the app-drawn window buttons, and which engine features
 * the system's webview really has. The app's own behaviour is the browser
 * suites' (test/e2e/*.test.mjs), in Chromium and WebKit.
 *
 * WebDriver is spoken over plain HTTP (fetch); nothing to install from npm.
 * Writes a screenshot to $SHOT when it is set.
 */

import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { VERSION } from '../../app/version.js';

const ROOT = resolve(import.meta.dirname, '../..');
const APP = resolve(process.argv[2] ?? `${ROOT}/targets/tauri/src-tauri/target/debug/lai-siangtho`);
const PORT = 4444;
const BASE = `http://127.0.0.1:${PORT}`;

const driver = spawn('tauri-driver', ['--port', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
const output = [];
driver.stdout.on('data', (d) => output.push(String(d)));
driver.stderr.on('data', (d) => output.push(String(d)));
const exited = new Promise((_, reject) => driver.on('exit', (code) => reject(new Error(`tauri-driver exited (${code}): ${output.join('').slice(-800)}`))));

let session = null;
let failed = null;
try {
  await Promise.race([ready(), exited]);
  session = (await call('POST', '/session', {
    capabilities: { alwaysMatch: { 'tauri:options': { application: APP } } },
  })).sessionId;

  await until('the shell rendered', () => run(() => Boolean(document.querySelector('#app .body-row'))));
  await until('it has something to show', () => run(() => Boolean(document.querySelector('.wl, .library-item, .verse'))));

  const native = await run(() => window.__LAI_NATIVE__);
  check('the shell\'s start-up script ran first', native?.os === 'linux' && native?.frame === 'buttons', JSON.stringify(native));

  const info = await runAsync((done) => window.__TAURI__.core.invoke('app_info').then(done, (e) => done({ error: String(e) })));
  check('it reports the build\'s own version', info?.version === VERSION, `${info?.version} · ${info?.runtime}`);

  // The window's buttons are the app's own here, and the band leaves room.
  const caption = await run(() => ({
    buttons: document.querySelectorAll('.caption .cap-btn').length,
    shell: document.body.dataset.shell,
    labels: [...document.querySelectorAll('.caption .cap-btn')].map((b) => b.getAttribute('aria-label')),
  }));
  check('the window buttons are drawn by the app', caption.buttons === 3 && caption.shell === 'on', caption.labels.join(', '));

  // What the commands refuse.
  const refuse = async (cmd, args) => runAsync((c, a, done) => window.__TAURI__.core.invoke(c, a)
    .then(() => done('allowed'), (e) => done(String(e))), cmd, args);
  check('a download must be https', /not https/.test(await refuse('fetch_bytes', { url: 'http://example.org/x.zip' })));
  check('a link must be https', /not https/.test(await refuse('open_external', { url: 'file:///etc/passwd' })));
  // The plugins are used from Rust, after the shell's own checks; the page
  // may not call them itself.
  check('the page cannot call the dialog plugin itself', /not allowed|denied/i.test(await refuse('plugin:dialog|open', { options: {} })));
  check('the page cannot call the fs plugin itself', /not allowed|denied|not found/i.test(await refuse('plugin:fs|read_text_file', { path: '/etc/hostname' })));

  // What the system's webview has, of what the app uses.
  const engine = await runAsync(async (done) => {
    const out = {};
    out.decompress = typeof DecompressionStream === 'function';
    out.compress = typeof CompressionStream === 'function';
    out.adopted = 'adoptedStyleSheets' in Document.prototype;
    out.segmenter = typeof Intl.Segmenter === 'function';
    out.has = CSS.supports('selector(:has(a))');
    out.container = CSS.supports('container-type: inline-size');
    out.colorMix = CSS.supports('color: color-mix(in srgb, red, blue)');
    out.speech = 'speechSynthesis' in window;
    try {
      const raw = new Uint8Array([0xcb, 0x48, 0xcd, 0xc9, 0xc9, 0x07, 0x00]); // "hello", deflate-raw
      const text = await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
      out.inflate = text === 'hello';
    } catch (err) { out.inflate = String(err); }
    try {
      const db = await new Promise((ok, no) => { const q = indexedDB.open('lai-siangtho'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
      out.indexedDB = [...db.objectStoreNames].length > 0;
      db.close();
    } catch (err) { out.indexedDB = String(err); }
    done(out);
  });
  for (const [what, ok] of Object.entries(engine)) {
    if (what === 'speech') continue;
    check(`the webview has ${what}`, ok === true, String(ok));
  }
  console.log(`  read aloud: ${engine.speech ? 'the webview speaks' : 'no speechSynthesis in this webview (the command says so)'}`);

  // The window shows the app and nothing else.
  const home = await call('GET', `/session/${session}/url`).then((r) => r.value);
  for (const away of ['file:///etc/hostname', 'tauri://other/index.html', 'data:text/html,<p>elsewhere']) {
    await run((url) => { window.location.href = url; }, away).catch(() => {});
    await sleep(700);
    const now = await call('GET', `/session/${session}/url`).then((r) => r.value);
    const alive = await run(() => Boolean(document.querySelector('#app .body-row'))).catch(() => false);
    check(`it does not leave the app for ${away.split(/[:/,]/)[0]}:`, now === home && alive, now);
  }

  if (process.env.SHOT) {
    const { value } = await call('GET', `/session/${session}/screenshot`);
    writeFileSync(process.env.SHOT, Buffer.from(value, 'base64'));
  }
  console.log(`  ${info.name} ${info.version} · ${info.runtime} · ${info.platform}`);
} catch (err) {
  failed = err;
} finally {
  if (session) await call('DELETE', `/session/${session}`).catch(() => {});
  driver.kill('SIGTERM');
}

if (failed) {
  console.error(`\nFAILED: ${failed.message}`);
  process.exit(1);
}

function check(what, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}${detail ? ` — ${detail}` : ''}`);
  if (!ok) throw new Error(what);
}

async function call(method, path, body) {
  // A page that never finishes loading would hold a call open for minutes;
  // one that takes this long has failed.
  const response = await fetch(`${BASE}${path}`, {
    signal: AbortSignal.timeout(path === '/session' ? 60000 : 20000),
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok || json.value?.error) throw new Error(`${method} ${path}: ${json.value?.message ?? response.status}`);
  return path === '/session' ? json.value : json;
}

/** Run `fn(...args)` in the page; its return value comes back. */
async function run(fn, ...args) {
  const { value } = await call('POST', `/session/${session}/execute/sync`, { script: `return (${fn})(...arguments);`, args });
  return value;
}

/** Run `fn(...args, done)` in the page; what it passes to done comes back. */
async function runAsync(fn, ...args) {
  const { value } = await call('POST', `/session/${session}/execute/async`, {
    script: `const done = arguments[arguments.length - 1]; (${fn})(...Array.from(arguments).slice(0, -1), done);`,
    args,
  });
  return value;
}

async function until(what, probe, timeout = 30000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await probe().catch(() => false)) { check(what, true); return; }
    if (Date.now() > deadline) { check(what, false, 'timed out'); return; }
    await sleep(300);
  }
}

async function ready() {
  const deadline = Date.now() + 20000;
  for (;;) {
    try {
      await fetch(`${BASE}/status`);
      return;
    } catch {
      if (Date.now() > deadline) throw new Error('tauri-driver did not start');
      await sleep(300);
    }
  }
}
