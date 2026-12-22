#!/usr/bin/env node
/**
 * The stores' pictures, taken of the app itself: the web build (dist/web),
 * served here and shown in Chromium as a phone and a tablet show it, with
 * real translations from the catalog (raw.githubusercontent.com, so the
 * machine needs the network). Each screen is then set on a page of the
 * store's size, under a caption from store/captions.json.
 *
 *   npm run build
 *   node scripts/store-shots.mjs                 every set
 *   node scripts/store-shots.mjs --only ios-phone   one set: ios-phone, ios-tablet, ios-duo-outer, ios-duo-inner, mac, play-phone, play-tablet-7, play-tablet-10, play-feature
 *   node scripts/store-shots.mjs --raw           the screens only (dist/store-raw)
 *   node scripts/store-shots.mjs --raw --scenes listen,read   those screens only
 *
 * Writes, for each set below, store/<store>/<language>/<set folder>/NN-<scene>.png,
 * and Play's feature graphic and icon; scripts/play-listing.mjs and
 * scripts/app-store.mjs send them. The reading font is set to Charter, one of
 * the app's own (the system serif of a phone is not on a computer), and the
 * captions use Inter, the app's interface font: both installed where this runs.
 */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromiumPath, installFromLibrary, serve } from '../test/e2e/harness.mjs';

const { chromium } = await import('playwright-core');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RAW = join(ROOT, 'dist/store-raw');
const option = (/** @type {string} */ name) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
};
const ONLY = option('--only');
const RAW_ONLY = process.argv.includes('--raw');
const ONLY_SCENES = option('--scenes')?.split(',').filter(Boolean) ?? null;

/** The translations each screen may show: Tedim (Zolai), the King James Version, Judson's Burmese. */
const TRANSLATIONS = ['tedim1932', '1', 'judson1835'];

/** The two screens the pictures are taken on, in CSS pixels and their scale. */
const FORMS = {
  // `insets` are the device's safe areas: the app draws to the screen's edges,
  // under the status bar, as it does on the device, and keeps clear of them itself.
  // Tall enough that the screen runs off the foot of every page, tilted or not.
  phone: { layout: 'phone', viewport: { width: 390, height: 920 }, deviceScaleFactor: 3, insets: { top: 62, bottom: 34 } },
  // An 11" iPad's screen: the 13" one's 1032 points make the text too small in the frame.
  // Taller than the iPad, for the narrow pages of the Play Store's tablets.
  tablet: { layout: 'tablet', viewport: { width: 834, height: 1300 }, deviceScaleFactor: 2.5, insets: { top: 24, bottom: 20 } },
  // An iPhone Duo, closed and open: the stores' pictures of it are 1398 and
  // 2007 pixels wide at three to a point. Closed it is a phone; open it is
  // wider than a phone's layout goes (PHONE_WIDTH), so the app is a tablet's.
  // Apple has not said what its safe areas are: a phone's are stood in.
  duoOuter: { layout: 'phone', viewport: { width: 466, height: 780 }, deviceScaleFactor: 3, insets: { top: 62, bottom: 34 } },
  duoInner: { layout: 'tablet', viewport: { width: 669, height: 951 }, deviceScaleFactor: 3, insets: { top: 62, bottom: 34 } },
  // A Mac's window, at two pixels to a point: the desktop's layout, with a
  // mouse, told it is on a Mac so the band starts after the window's three
  // buttons (drawn on the page, as the system would draw them).
  mac: { layout: 'desktop', viewport: { width: 1200, height: 750 }, deviceScaleFactor: 2, insets: { top: 0, bottom: 0 } },
};

/**
 * The sets the stores take: the page's size, which screen it shows.
 * Play: phones and tablets at 9:16; the App Store: the 6.9" iPhone and 13" iPad.
 * Each in its own system's frame (`os`): Play's pictures show no iPhone.
 */
const SETS = [
  { id: 'ios-phone', dir: 'app-store/en-US/iphone-6.9', width: 1320, height: 2868, form: 'phone', os: 'ios' },
  { id: 'ios-tablet', dir: 'app-store/en-US/ipad-13', width: 2064, height: 2752, form: 'tablet', os: 'ios' },
  { id: 'ios-duo-outer', dir: 'app-store/en-US/iphone-duo-outer', width: 1398, height: 2034, form: 'duoOuter', os: 'ios' },
  { id: 'ios-duo-inner', dir: 'app-store/en-US/iphone-duo-inner', width: 2007, height: 2853, form: 'duoInner', os: 'ios' },
  { id: 'mac', dir: 'app-store/en-US/mac/screens', width: 2880, height: 1800, form: 'mac', os: 'mac' },
  { id: 'play-phone', dir: 'play/en-US/phoneScreenshots', width: 1080, height: 1920, form: 'phone', os: 'android' },
  { id: 'play-tablet-7', dir: 'play/en-US/sevenInchScreenshots', width: 1200, height: 1920, form: 'tablet', os: 'android' },
  { id: 'play-tablet-10', dir: 'play/en-US/tenInchScreenshots', width: 1600, height: 2560, form: 'tablet', os: 'android' },
];

/** A press made through the page, so a bar drawn over it cannot take it. */
const press = (/** @type {import('playwright-core').Page} */ page, /** @type {string} */ selector) =>
  page.evaluate((s) => /** @type {HTMLElement | null} */ (document.querySelector(s))?.click(), selector);
/** A button by what it says. */
const pressText = (/** @type {import('playwright-core').Page} */ page, /** @type {string} */ selector, /** @type {string} */ text) =>
  page.evaluate(([s, t]) => /** @type {HTMLElement | undefined} */ ([...document.querySelectorAll(s)].find((b) => b.textContent?.includes(t)))?.click(), [selector, text]);

/** To a chapter, the reading in front. @param {import('playwright-core').Page} page @param {string} form */
async function chapter(page, form, hash) {
  if (form === 'phone') await press(page, '.ph-tab[data-tab="read"]');
  else await press(page, '.tabstrip .tab[data-kind="chapter"]');
  await page.waitForTimeout(500);
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForTimeout(1500);
}

/** The primary translation changed, as a reader changes it. @param {import('playwright-core').Page} page @param {string} form @param {string} name */
async function translation(page, form, name) {
  if (form === 'phone') {
    await press(page, '.ph-tr');
    await page.waitForTimeout(800);
    await pressText(page, '.ph-sheet.is-on .ph-row', name);
  } else {
    // The status bar's translation opens a list to type in.
    await pressText(page, 'button.sb', 'Tedim');
    await page.waitForTimeout(800);
    await page.keyboard.type(name);
    await page.waitForTimeout(400);
    await page.keyboard.press('Enter');
  }
  await page.waitForTimeout(1500);
}

/**
 * The scenes, in the order the stores show them; each starts from the same
 * device (a new one), so none depends on another.
 * @type {{ name: string, dark?: boolean, voice?: boolean, act: (page: import('playwright-core').Page, form: string) => Promise<void> }[]}
 */
const SCENES = [
  {
    name: 'read',
    act: async (page, form) => {
      await chapter(page, form, '#/43/3');
    },
  },
  {
    name: 'alongside',
    act: async (page, form) => {
      await chapter(page, form, '#/43/3');
      if (form === 'phone') await press(page, '.ph-ps-name');
      else await press(page, 'button[aria-label="Open parallel pane"]');
      await page.waitForTimeout(1500);
    },
  },
  {
    name: 'myanmar',
    act: async (page, form) => {
      await chapter(page, form, '#/19/23');
      await translation(page, form, form === 'phone' ? 'ယုဒသန်' : 'judson');
    },
  },
  {
    // On a phone a finger held on the bar of books, its bubble naming the book.
    name: 'search',
    act: async (page, form) => {
      if (form === 'phone') {
        await press(page, '.ph-tab[data-tab="search"]');
        await page.waitForTimeout(600);
      } else {
        await chapter(page, form, '#/43/3');
        // Its own key (search.open, Mod+F): the pane's tab is not there while the side is shut.
        await page.keyboard.press('Control+f');
        await page.waitForTimeout(800);
      }
      const box = page.locator('input[aria-label="Search scripture"]:visible').first();
      await box.fill('Pasian in leitung');
      await box.press('Enter');
      await page.waitForTimeout(3000);
      if (form !== 'phone') return;
      const bar = await page.locator('.sp-bar').boundingBox();
      if (!bar) throw new Error('no bar of books');
      const y = bar.y + bar.height / 2;
      await page.mouse.move(bar.x + bar.width * 0.30, y);
      await page.mouse.down();
      await page.mouse.move(bar.x + bar.width * 0.38, y, { steps: 5 });
      await page.waitForTimeout(500);
    },
  },
  {
    // The translations, each as a small book; the ones on the device marked.
    name: 'library',
    act: async (page, form) => {
      if (form === 'phone') await press(page, '.ph-tab[data-tab="library"]');
      else await pressText(page, '.tabstrip .tab', 'Library');
      await page.waitForTimeout(800);
      await press(page, '.lib-tab[data-page="more"]');
      await page.waitForTimeout(500);
      await press(page, '.lib-src[data-source="catalog"]');
      await page.waitForTimeout(1200);
      // Zolai's own translations, the readers the app was first made for:
      // the language found from the field, then its translations shown.
      const filter = page.locator('input[aria-label="Translation or language"]:visible, input[aria-label="Filter translations…"]:visible').first();
      await filter.fill('Zolai');
      await page.waitForTimeout(1000);
      await press(page, '.lib-langs-show');
      await page.waitForTimeout(1200);
      await page.evaluate(() => document.querySelectorAll('.pane-body, .leaf-scroll').forEach((el) => { el.scrollTop = 0; }));
      await page.waitForTimeout(400);
    },
  },
  {
    // Read aloud, the third verse being read: the voice is a stand-in that
    // reads two verses and holds on the third (see `voice` below), since a
    // computer here has no voices of its own.
    name: 'listen',
    voice: true,
    act: async (page, form) => {
      await chapter(page, form, '#/43/3');
      await translation(page, form, form === 'phone' ? 'King James' : 'King James');
      if (form === 'phone') {
        await press(page, '.ph-menu');
        await page.waitForTimeout(700);
        await pressText(page, '.ph-sheet.is-on .ph-row', 'Read aloud');
      } else {
        await page.evaluate(() => /** @type {HTMLElement | null} */ (document.querySelector('[data-command="speech.toggle"], button[aria-label="Read aloud"]'))?.click());
      }
      await page.waitForTimeout(2500);
    },
  },
  {
    name: 'dark',
    dark: true,
    act: async (page, form) => {
      await chapter(page, form, '#/43/1');
    },
  },
];

/**
 * The pages the stores show, in order: each a screen (a scene above), on the
 * cloth colour of one of the Library's book marks, under its caption. The
 * cover shows no scene of its own but John 3:16 in nine scripts over the
 * reading. Read aloud has the player of the lock screen beside it, drawn
 * (a computer here has none).
 * @type {{ name: string, screen: string, hue: string, tilt?: number, dark?: boolean, cover?: boolean, callout?: 'player' }[]}
 */
const FRAMES = [
  { name: 'cover', screen: 'read', hue: '#3d4f8a', cover: true },
  { name: 'listen', screen: 'listen', hue: '#6b3f73', tilt: -3, callout: 'player' },
  { name: 'alongside', screen: 'alongside', hue: '#2f6b66', tilt: 2 },
  { name: 'myanmar', screen: 'myanmar', hue: '#7a2e3a', tilt: -2 },
  { name: 'search', screen: 'search', hue: '#3e6a3f' },
  { name: 'library', screen: 'library', hue: '#85652a', tilt: 2 },
  { name: 'dark', screen: 'dark', hue: '#4a5563', dark: true },
];

const server = await serve();
const browser = await chromium.launch({ executablePath: chromiumPath() || undefined, args: ['--no-sandbox'] });

/**
 * A device of a form, new for each scene so none depends on another: the
 * site's server stood in for (no account, nothing asked), the catalog's
 * files kept on disk after the first fetch, the app opened and the
 * translations got.
 * @param {keyof typeof FORMS} form @param {boolean} dark
 */
async function device(form, dark, voice = false) {
  const { insets, layout, ...screen } = FORMS[form];
  const hand = layout !== 'desktop';
  const ctx = await browser.newContext({ ...screen, isMobile: hand, hasTouch: hand, colorScheme: dark ? 'dark' : 'light', serviceWorkers: 'block' });
  if (voice) {
    // One English voice that reads two verses and holds on the third.
    await ctx.addInitScript(() => {
      const voice = { name: 'Samantha', lang: 'en-US', voiceURI: 'store-shot', localService: true, default: true };
      let spoken = 0;
      const engine = {
        speaking: false, pending: false, paused: false, onvoiceschanged: null,
        getVoices: () => [voice],
        speak(/** @type {SpeechSynthesisUtterance} */ u) {
          spoken += 1;
          engine.speaking = true;
          setTimeout(() => u.onstart?.(new Event('start')), 10);
          if (spoken < 3) setTimeout(() => u.onend?.(new Event('end')), 300);
        },
        cancel() { engine.speaking = false; },
        pause() {}, resume() {},
        addEventListener() {}, removeEventListener() {},
      };
      Object.defineProperty(window, 'speechSynthesis', { value: engine, configurable: true });
    });
  }
  await ctx.route(/\/api\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    // Signed in, with reading groups open, as the app is used now: the tab
    // bar has Groups in it. Nothing waits in a group.
    const member = { id: 1, name: 'Reader', email: 'reader@example.com', avatar: null, role: 'member', providers: ['apple'], groups: { use: true, start: true, unread: 0, invites: 0 } };
    const body = path === '/api/site' ? { signin: ['google', 'github', 'apple'], contact: true, groups: 'everyone' }
      : path === '/api/me' ? { member }
      : path.startsWith('/api/groups') ? { groups: [], mine: [], open: [] }
      : { ok: true };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await ctx.route('https://raw.githubusercontent.com/**', async (route) => {
    const url = route.request().url();
    const file = join(RAW, 'cache', createHash('sha256').update(url).digest('hex'));
    const headers = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    if (existsSync(file)) return route.fulfill({ status: 200, headers, body: await readFile(file) });
    const res = await route.fetch();
    const body = await res.body();
    if (res.ok()) {
      await mkdir(join(RAW, 'cache'), { recursive: true });
      await writeFile(file, body);
    }
    return route.fulfill({ status: res.status(), headers, body });
  });
  const page = await ctx.newPage();
  await (await ctx.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets });
  await page.goto(server.origin);
  await page.waitForSelector('.wl .btn.primary', { timeout: 30000 });
  await page.locator('.wl .btn.primary').click();
  for (const id of TRANSLATIONS) await installFromLibrary(page, id, { timeout: 180000 });
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  // As the desktop target tells the page on a Mac (chrome.js, `frame: 'inset'`).
  if (layout === 'desktop') await page.evaluate(() => { document.body.dataset.platform = 'darwin'; });
  return { ctx, page };
}

const wantedSets = SETS.filter((s) => !ONLY || s.id === ONLY);
for (const frame of FRAMES) if (!SCENES.some((scene) => scene.name === frame.screen)) throw new Error(`frame ${frame.name}: no scene ${frame.screen}`);
const forms = [...new Set(wantedSets.map((s) => s.form))];
let failed = 0;
for (const form of /** @type {(keyof typeof FORMS)[]} */ (forms)) {
  for (const scene of SCENES) {
    if (ONLY_SCENES && !ONLY_SCENES.includes(scene.name)) continue;
    const { ctx, page } = await device(form, Boolean(scene.dark), Boolean(scene.voice));
    const errors = /** @type {string[]} */ ([]);
    page.on('pageerror', (e) => { if (!/^ResizeObserver loop/.test(e.message)) errors.push(e.message); });
    await page.waitForTimeout(800);
    await page.evaluate(() => document.documentElement.style.setProperty('--font-text', '"Bitstream Charter", Charter, Georgia, serif'));
    // The welcome and the library, tabs of the first run, closed on a tablet.
    const { layout } = FORMS[form];
    if (layout !== 'phone') {
      for (const name of scene.name === 'library' ? ['Welcome'] : ['Welcome', 'Library']) {
        await page.evaluate((n) => /** @type {HTMLElement | undefined} */ ([...document.querySelectorAll('.tabstrip .tab')].find((t) => t.textContent?.includes(n))?.querySelector('.t-close'))?.click(), name);
      }
    }
    await scene.act(page, layout).catch((/** @type {Error} */ e) => errors.push(`the steps: ${e.message.split('\n')[0]}`));
    // The phone's first-run tip over the verses is put away, as a reader would.
    await press(page, '.ph-hint-ok');
    await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
    await page.waitForTimeout(300);
    await mkdir(join(RAW, form), { recursive: true });
    await page.screenshot({ path: join(RAW, form, `${scene.name}.png`) });
    if (errors.length) {
      failed++;
      console.error(`${form} ${scene.name}: ${errors.join('; ')}`);
    }
    console.log(`dist/store-raw/${form}/${scene.name}.png`);
    await ctx.close();
  }
}

if (!RAW_ONLY) {
  const captions = JSON.parse(await readFile(join(ROOT, 'store/captions.json'), 'utf8'));
  const cover = await coverVerses();
  const page = await browser.newPage();
  for (const set of wantedSets) {
    const out = join(ROOT, 'store', set.dir);
    await rm(out, { recursive: true, force: true });
    await mkdir(out, { recursive: true });
    for (const [i, frame] of FRAMES.entries()) {
      // A form may have words of its own (a tablet has no bar of books).
      // A desktop without words of its own takes a tablet's.
      const { layout } = FORMS[/** @type {keyof typeof FORMS} */ (set.form)];
      const caption = captions[frame.name]?.[layout] ?? (layout === 'desktop' ? captions[frame.name]?.tablet : undefined) ?? captions[frame.name];
      if (!caption) throw new Error(`store/captions.json has no caption for ${frame.name}`);
      const shot = join(RAW, set.form, `${frame.screen}.png`);
      await writeFile(join(RAW, 'page.html'), framed(set, frame, caption, shot, { cover }));
      await page.setViewportSize({ width: set.width, height: set.height });
      await page.goto(`file://${join(RAW, 'page.html')}`);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() => [...document.images].every((img) => img.complete));
      await page.waitForTimeout(300);
      const file = join(out, `${String(i + 1).padStart(2, '0')}-${frame.name}.png`);
      await page.screenshot({ path: file });
      console.log(file.replace(ROOT, ''));
    }
  }
  if (!ONLY || ONLY === 'play-feature') {
    await writeFile(join(RAW, 'page.html'), feature(join(RAW, 'phone', 'read.png'), cover));
    await page.setViewportSize({ width: 1024, height: 500 });
    await page.goto(`file://${join(RAW, 'page.html')}`);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => [...document.images].every((img) => img.complete));
    await page.waitForTimeout(300);
    await mkdir(join(ROOT, 'store/play/en-US/featureGraphic'), { recursive: true });
    await page.screenshot({ path: join(ROOT, 'store/play/en-US/featureGraphic/feature.png') });
    await mkdir(join(ROOT, 'store/play/en-US/icon'), { recursive: true });
    await cp(join(ROOT, 'public/icons/icon-512.png'), join(ROOT, 'store/play/en-US/icon/icon.png'));
    console.log('/store/play/en-US/featureGraphic/feature.png, /store/play/en-US/icon/icon.png');
  }
}

await browser.close();
await server.stop();
if (failed) process.exit(1);

/** Text for HTML. @param {string} s */
function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
}

/**
 * The cover's verse, John 3:16, in nine translations of the catalog whose
 * text is free to show, in scripts whose fonts are small (Korean and
 * Japanese were 184 MB of fonts for two lines): read from the catalog as the app reads it (the
 * cache the scenes keep).
 * @returns {Promise<{ name: string, text: string, rtl: boolean }[]>}
 */
async function coverVerses() {
  const wanted = [['tedim1932', false], ['judson1835', false], ['2220', true], ['1', false], ['339', false], ['1683', false], ['13', true], ['luther1912', false], ['175', false]];
  const config = await readFile(join(ROOT, 'app/config.js'), 'utf8');
  const template = /translationUrl:\s*'([^']+)'/.exec(config)?.[1];
  if (!template) throw new Error('app/config.js: no translationUrl');
  const verses = [];
  for (const [id, rtl] of wanted) {
    const url = template.replace('{identify}', String(id));
    const file = join(RAW, 'cache', createHash('sha256').update(url).digest('hex'));
    if (!existsSync(file)) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: ${res.status}`);
      await mkdir(join(RAW, 'cache'), { recursive: true });
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
    }
    const bible = JSON.parse(await readFile(file, 'utf8'));
    const text = bible.book?.['43']?.chapter?.['3']?.verse?.['16']?.text;
    if (!text) throw new Error(`${id}: no John 3:16`);
    verses.push({ name: bible.info.language.text, text: text.replace(/^[\s\u200f“"]+/, ''), rtl: Boolean(rtl) });
  }
  return verses;
}

/** A colour mixed toward white (t > 0) or black (t < 0). @param {string} hex @param {number} t */
function shade(hex, t) {
  const n = parseInt(hex.slice(1), 16);
  const to = t > 0 ? 255 : 0;
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (to - v) * Math.abs(t)));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** A caption's words, with *these* in gold. @param {string} s */
function gilt(s) {
  return esc(s).replace(/\*([^*]+)\*/g, '<span class="gold">$1</span>');
}

/**
 * A store page.
 * @param {{ width: number, height: number, form: string, os: string }} set
 * @param {typeof FRAMES[number]} frame
 * @param {{ title: string, line: string }} caption
 * @param {string} shot  the screen's PNG, a path
 * @param {{ cover: { name: string, text: string, rtl: boolean }[] }} extra
 */
function framed(set, frame, caption, shot, { cover }) {
  if (set.os === 'mac') return framedMac(set, frame, caption, shot, cover);
  const { width: W, height: H } = set;
  const form = FORMS[/** @type {keyof typeof FORMS} */ (set.form)];
  // The frame drawn is a phone's for a narrow screen, whatever layout the app takes on it.
  const phone = form.viewport.width < 600;
  // Type in proportion to the page; a little larger on a tablet's wide one.
  const u = Math.min(W / 1320, H / 2868) * (phone ? 1 : 1.2);
  const px = (/** @type {number} */ n) => `${(n * u).toFixed(1)}px`;
  const dark = Boolean(frame.dark);
  const ground = dark
    ? `radial-gradient(120% 80% at 50% 0%, ${shade(frame.hue, -0.25)} 0%, ${shade(frame.hue, -0.6)} 50%, ${shade(frame.hue, -0.78)} 100%)`
    : `radial-gradient(120% 80% at 50% 0%, ${shade(frame.hue, 0.18)} 0%, ${shade(frame.hue, -0.12)} 48%, ${shade(frame.hue, -0.42)} 100%)`;

  // The device: a phone with its island, or a tablet. The clock and the
  // battery lie over the screen, which the app has drawn to the top edge.
  const dw = frame.cover ? W * (phone ? 0.65 : 0.78) : W * (phone ? 0.74 : 0.84);
  const pad = dw * (phone ? 0.0225 : 0.016);
  const android = set.os === 'android';
  const radius = dw * (phone ? (android ? 0.11 : 0.153) : 0.05);
  const top = frame.cover ? H * 0.69 : H * 0.245;
  const tilt = (frame.tilt ?? 0) * (phone ? 1 : 0.4);
  const screenW = dw - pad * 2;
  const scale = screenW / form.viewport.width;
  const bar = form.insets.top * scale;
  // A phone's island, or its camera: where it is and how big, from the
  // device's edge. The clock and the battery are level with its middle.
  const hole = android ? { top: dw * 0.055, height: dw * 0.045 } : { top: dw * 0.047, height: dw * 0.073 };
  const level = hole.top + hole.height / 2 - pad;
  // The screen runs off the foot of the page, at any tilt, or the frame's black shows under it.
  const reach = top + pad + form.viewport.height * scale - Math.tan(Math.abs(tilt) * Math.PI / 180) * dw;
  if (reach < H) throw new Error(`${set.id} ${frame.name}: the screen ends ${Math.ceil(H - reach)}px above the foot of the page; FORMS.${set.form} needs a taller viewport`);
  const ink = dark ? '#f2f2f5' : '#111';
  const status = android
    ? `<div class="sb"><span>12:30</span><svg viewBox="0 0 120 34"><g fill="${ink}"><path d="M14 30 1 13a19 19 0 0 1 26 0z"/><path d="M58 31V3L30 31z"/><rect x="74" y="1" width="18" height="32" rx="3"/><rect x="79" y="-2" width="8" height="5" rx="1"/></g></svg></div>`
    : `<div class="sb"><span>9:41</span><svg viewBox="0 0 120 34"><g fill="${ink}"><rect x="0" y="22" width="9" height="12" rx="2"/><rect x="13" y="15" width="9" height="19" rx="2"/><rect x="26" y="8" width="9" height="26" rx="2"/><rect x="39" y="1" width="9" height="33" rx="2"/><rect x="64" y="5" width="48" height="26" rx="8" fill="none" stroke="${ink}" stroke-width="3"/><rect x="69" y="10" width="36" height="16" rx="4"/></g></svg></div>`;
  const device = `<div class="dev"><div class="scr">${status}<img src="file://${shot}" alt=""></div></div>`;

  const fonts = ['noto-serif-hebrew', 'noto-naskh-arabic', 'noto-serif-devanagari', 'noto-serif-thai', 'noto-serif-myanmar', 'noto-serif-tamil']
    .map((f) => `<link rel="stylesheet" href="file://${join(ROOT, 'node_modules/@fontsource', f, '400.css')}">`).join('');

  let body = '';
  if (frame.cover) {
    const lines = cover.map((v, i) => `<div class="ln" style="--i:${i}" dir="${v.rtl ? 'rtl' : 'ltr'}">${esc(v.text)}</div>`).join('');
    body = `<div class="top"><img src="file://${join(ROOT, 'public/icons/icon-512.png')}" alt=""><div class="name">Lai Siangtho</div><h1 class="serif">${gilt(caption.title)}</h1><h2>${gilt(caption.line)}</h2></div>
<div class="wall">${lines}</div>${device}`;
  } else {
    body = `<div class="cap"><h1>${gilt(caption.title)}</h1><p>${gilt(caption.line)}</p></div>${device}`;
  }

  if (frame.callout === 'player') {
    const glyph = (/** @type {string} */ d, /** @type {number} */ n) => `<svg viewBox="0 0 24 24" width="${(n * u).toFixed(0)}" height="${(n * u).toFixed(0)}"><path fill="currentColor" d="${d}"/></svg>`;
    body += `<div class="np"><div class="lk">On the lock screen</div><div class="row"><div class="art"><b>3</b><i></i></div><div><div class="t1">John 3</div><div class="t2">King James Version · Lai Siangtho</div></div></div>
<div class="pb"><span></span></div><div class="times"><span>Verse 3</span><span>36 verses</span></div>
<div class="ctl">${glyph('M6 6h2v12H6zM9.5 12 18 6v12z', 54)}${glyph('M7 5h3.5v14H7zM13.5 5H17v14h-3.5z', 74)}${glyph('M16 6h2v12h-2zM6 6l8.5 6L6 18z', 54)}</div></div>`;
  }

  return `<!doctype html><html><head><meta charset="utf-8">${fonts}<style>
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden}
body{position:relative;background:${ground};font-family:"Inter Display","Inter",sans-serif;color:#f6efe2}
body::before{content:"";position:absolute;inset:0;pointer-events:none;opacity:.22;mix-blend-mode:overlay;
 background:repeating-linear-gradient(0deg,rgba(255,255,255,.10) 0 1px,transparent 1px ${px(4)}),repeating-linear-gradient(90deg,rgba(0,0,0,.14) 0 1px,transparent 1px ${px(5)})}
.gold{color:#e8c36a}
.serif{font-family:"Bitstream Charter",Charter,serif}
.cap{position:absolute;left:${px(90)};right:${px(90)};top:${H * 0.06}px;height:${H * 0.17}px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center}
.cap h1{margin:0;font-weight:700;font-size:${px(124)};line-height:1.03;letter-spacing:-.025em;text-wrap:balance;max-width:${px(1200)}}
.cap p{margin:${px(30)} 0 0;max-width:${px(1050)};font-weight:500;font-size:${px(48)};line-height:1.3;color:rgba(246,239,226,.78);text-wrap:balance}
.dev{position:absolute;left:${(W - dw) / 2}px;top:${top}px;width:${dw}px;height:${H}px;padding:${pad}px;box-sizing:border-box;border-radius:${radius}px;background:#0d0d10;
 transform:rotate(${tilt}deg);transform-origin:50% 0;box-shadow:0 0 0 ${px(3)} #34343b,0 0 0 ${px(5)} #0b0b0d,0 ${px(60)} ${px(120)} rgba(0,0,0,.45),0 ${px(20)} ${px(40)} rgba(0,0,0,.3)}
${phone && !android ? `.dev::after{content:"";position:absolute;left:50%;top:${hole.top}px;width:${dw * 0.255}px;height:${hole.height}px;margin-left:${-dw * 0.1275}px;border-radius:99px;background:#000}` : ''}
${phone && android ? `.dev::after{content:"";position:absolute;left:50%;top:${hole.top}px;width:${hole.height}px;height:${hole.height}px;margin-left:${-dw * 0.0225}px;border-radius:50%;background:#000;box-shadow:0 0 0 ${dw * 0.004}px #1c1c22}` : ''}
.scr{position:relative;width:100%;height:100%;border-radius:${radius - pad}px;overflow:hidden;background:#000}
.sb{position:absolute;left:0;right:0;top:0;z-index:1;height:${phone ? level * 2 : bar}px;display:flex;align-items:center;justify-content:space-between;padding:0 ${phone ? dw * 0.088 : dw * 0.035}px;box-sizing:border-box;font:${android ? 500 : 600} ${phone ? dw * (android ? 0.04 : 0.047) : dw * 0.018}px "Inter",sans-serif;color:${ink}}
.sb svg{height:${phone ? dw * 0.035 : dw * 0.014}px}
.scr img{display:block;width:100%;height:auto}
.top{position:absolute;left:0;right:0;top:${H * 0.052}px;display:flex;flex-direction:column;align-items:center;text-align:center}
.top img{width:${px(170)};height:${px(170)};border-radius:${px(40)};box-shadow:0 ${px(18)} ${px(40)} rgba(0,0,0,.35)}
.name{margin-top:${px(40)};font-size:${px(40)};font-weight:600;letter-spacing:.34em;text-transform:uppercase;color:#e8c36a}
.top h1{margin:${px(34)} 0 0;font-weight:700;font-size:${px(150)};line-height:1;letter-spacing:-.01em}
.top h2{margin:${px(26)} 0 0;font-family:"Bitstream Charter",Charter,serif;font-weight:400;font-size:${px(86)};line-height:1.1}
.wall{position:absolute;left:${-W * 0.15}px;right:${-W * 0.15}px;top:${H * 0.36}px;transform:rotate(-7deg);display:flex;flex-direction:column;gap:${px(34)};
 -webkit-mask-image:linear-gradient(90deg,transparent 4%,#000 22%,#000 78%,transparent 96%)}
.ln{white-space:nowrap;font-size:${px(64)};line-height:1.5;opacity:calc(.92 - var(--i) * .075);margin-inline-start:calc(var(--i) * ${px(-90)});
 font-family:"Bitstream Charter","Noto Serif Hebrew","Noto Naskh Arabic","Noto Serif Devanagari","Noto Serif Thai","Noto Serif Myanmar","Noto Serif Tamil",serif}
.np{position:absolute;left:${W * 0.053}px;width:${Math.min(W * 0.894, 1180 * u * 1.15)}px;top:${H * 0.725}px;padding:${px(44)} ${px(48)} ${px(40)};box-sizing:border-box;border-radius:${px(64)};
 background:rgba(28,18,32,.74);backdrop-filter:blur(${px(30)});box-shadow:0 0 0 ${px(2)} rgba(255,255,255,.10),0 ${px(50)} ${px(100)} rgba(0,0,0,.5)}
.np .row{display:flex;align-items:center;gap:${px(36)}}
.lk{margin:${px(-6)} 0 ${px(30)};font-size:${px(28)};font-weight:600;letter-spacing:.2em;text-transform:uppercase;color:#e8c36a}
.art{flex:none;width:${px(150)};height:${px(150)};border-radius:${px(26)};background:${frame.hue};box-shadow:inset 0 0 0 ${px(2)} rgba(255,255,255,.12);display:flex;align-items:center;justify-content:center;position:relative;overflow:hidden}
.art::before{content:"";position:absolute;left:${px(18)};top:0;bottom:0;width:${px(8)};background:rgba(0,0,0,.25)}
.art b{font-family:"Bitstream Charter",serif;font-size:${px(96)};font-weight:700}
.art i{position:absolute;right:${px(20)};top:0;width:${px(22)};height:${px(46)};background:#e8c36a;clip-path:polygon(0 0,100% 0,100% 100%,50% 78%,0 100%)}
.t1{font-size:${px(52)};font-weight:700}
.t2{margin-top:${px(6)};font-size:${px(36)};font-weight:500;color:rgba(246,239,226,.65)}
.pb{margin:${px(44)} 0 ${px(10)};height:${px(12)};border-radius:99px;background:rgba(255,255,255,.18);overflow:hidden}
.pb span{display:block;width:12%;height:100%;background:#f6efe2;border-radius:99px}
.times{display:flex;justify-content:space-between;font-size:${px(28)};color:rgba(246,239,226,.55)}
.ctl{display:flex;justify-content:center;align-items:center;gap:${px(150)};margin-top:${px(22)}}
</style></head><body>${body}</body></html>`;
}

/**
 * A Mac App Store page, 16:10: the caption over the app's window, which runs
 * off the foot of the page; the cover has its words beside the window. The
 * window is drawn at the size it was taken, with the system's three buttons
 * where lib.rs places them (13 points in, their middle 21 down).
 * @param {{ width: number, height: number, form: string, id: string }} set
 * @param {typeof FRAMES[number]} frame
 * @param {{ title: string, line: string }} caption
 * @param {string} shot
 * @param {{ name: string, text: string, rtl: boolean }[]} cover
 */
function framedMac(set, frame, caption, shot, cover) {
  const { width: W, height: H } = set;
  const form = FORMS[/** @type {keyof typeof FORMS} */ (set.form)];
  const k = W / 2880;
  const px = (/** @type {number} */ n) => `${(n * k).toFixed(1)}px`;
  const dark = Boolean(frame.dark);
  const ground = dark
    ? `radial-gradient(120% 90% at 50% 0%, ${shade(frame.hue, -0.25)} 0%, ${shade(frame.hue, -0.6)} 50%, ${shade(frame.hue, -0.78)} 100%)`
    : `radial-gradient(120% 90% at 50% 0%, ${shade(frame.hue, 0.18)} 0%, ${shade(frame.hue, -0.12)} 48%, ${shade(frame.hue, -0.42)} 100%)`;
  const scale = form.deviceScaleFactor * k;
  const ww = form.viewport.width * scale;
  const wh = form.viewport.height * scale;
  const left = frame.cover ? W * 0.43 : (W - ww) / 2;
  const top = frame.cover ? H * 0.2 : H * 0.235;
  if (top + wh < H) throw new Error(`${set.id} ${frame.name}: the window ends ${Math.ceil(H - top - wh)}px above the foot of the page`);
  const lights = ['#ff5f57', '#febc2e', '#28c840'].map((c, i) => `<i style="left:${(13 + i * 20) * scale}px;background:${c}"></i>`).join('');
  const win = `<div class="win"><img src="file://${shot}" alt="">${lights}</div>`;
  const fonts = ['noto-serif-hebrew', 'noto-naskh-arabic', 'noto-serif-devanagari', 'noto-serif-thai', 'noto-serif-myanmar', 'noto-serif-tamil']
    .map((f) => `<link rel="stylesheet" href="file://${join(ROOT, 'node_modules/@fontsource', f, '400.css')}">`).join('');
  const body = frame.cover
    ? `<div class="wall">${cover.map((v, i) => `<div class="ln" style="--i:${i}" dir="${v.rtl ? 'rtl' : 'ltr'}">${esc(v.text)}</div>`).join('')}</div>
<div class="side"><img src="file://${join(ROOT, 'public/icons/icon-512.png')}" alt=""><div class="name">Lai Siangtho</div><h1 class="serif">${gilt(caption.title)}</h1><h2>${gilt(caption.line)}</h2><p>for the Mac</p></div>${win}`
    : `<div class="cap"><h1>${gilt(caption.title)}</h1><p>${gilt(caption.line)}</p></div>${win}`;
  return `<!doctype html><html><head><meta charset="utf-8">${fonts}<style>
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden}
body{position:relative;background:${ground};font-family:"Inter Display","Inter",sans-serif;color:#f6efe2}
body::before{content:"";position:absolute;inset:0;pointer-events:none;opacity:.22;mix-blend-mode:overlay;
 background:repeating-linear-gradient(0deg,rgba(255,255,255,.10) 0 1px,transparent 1px ${px(5)}),repeating-linear-gradient(90deg,rgba(0,0,0,.14) 0 1px,transparent 1px ${px(6)})}
.gold{color:#e8c36a}
.serif{font-family:"Bitstream Charter",Charter,serif}
.cap{position:absolute;left:0;right:0;top:0;height:${top}px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center}
.cap h1{margin:0;font-weight:700;font-size:${px(136)};line-height:1.03;letter-spacing:-.025em}
.cap p{margin:${px(26)} 0 0;font-weight:500;font-size:${px(56)};line-height:1.3;color:rgba(246,239,226,.78)}
.win{position:absolute;left:${left}px;top:${top}px;width:${ww}px;height:${wh}px;border-radius:${12 * scale}px;overflow:hidden;background:#000;
 box-shadow:0 0 0 ${px(2)} rgba(255,255,255,.14),0 0 0 ${px(3)} rgba(0,0,0,.5),0 ${px(70)} ${px(150)} rgba(0,0,0,.5),0 ${px(24)} ${px(50)} rgba(0,0,0,.32)}
.win img{display:block;width:100%;height:auto}
.win i{position:absolute;top:${(21 - 7) * scale}px;width:${14 * scale}px;height:${14 * scale}px;border-radius:50%;box-shadow:inset 0 0 0 ${0.5 * scale}px rgba(0,0,0,.18)}
.side{position:absolute;left:${px(170)};top:0;bottom:0;width:${W * 0.43 - 230 * k}px;display:flex;flex-direction:column;justify-content:center;align-items:flex-start}
.side img{width:${px(210)};height:${px(210)};border-radius:${px(48)};box-shadow:0 ${px(18)} ${px(40)} rgba(0,0,0,.35)}
.name{margin-top:${px(54)};font-size:${px(42)};font-weight:600;letter-spacing:.34em;text-transform:uppercase;color:#e8c36a}
.side h1{margin:${px(30)} 0 0;font-weight:700;font-size:${px(176)};line-height:1;letter-spacing:-.01em}
.side h2{margin:${px(24)} 0 0;font-family:"Bitstream Charter",Charter,serif;font-weight:400;font-size:${px(104)};line-height:1.1}
.side p{margin:${px(40)} 0 0;font-size:${px(50)};font-weight:500;color:rgba(246,239,226,.72)}
.wall{position:absolute;left:${-W * 0.1}px;right:${-W * 0.1}px;top:${H * 0.06}px;transform:rotate(-7deg);display:flex;flex-direction:column;gap:${px(40)};opacity:.16}
.ln{white-space:nowrap;font-size:${px(76)};line-height:1.5;margin-inline-start:calc(var(--i) * ${px(-110)});
 font-family:"Bitstream Charter","Noto Serif Hebrew","Noto Naskh Arabic","Noto Serif Devanagari","Noto Serif Thai","Noto Serif Myanmar","Noto Serif Tamil",serif}
</style></head><body>${body}</body></html>`;
}

/**
 * Play's feature graphic, 1024×500, in the cover's colours: the icon and the
 * name on the left over John 3:16 in its scripts, faint; the reading on the
 * right, in a phone cut by the foot of the picture.
 * @param {string} shot  the phone's reading, a path
 * @param {{ text: string, rtl: boolean }[]} verses
 */
function feature(shot, verses) {
  const fonts = ['noto-serif-hebrew', 'noto-naskh-arabic', 'noto-serif-devanagari', 'noto-serif-thai', 'noto-serif-myanmar', 'noto-serif-tamil']
    .map((f) => `<link rel="stylesheet" href="file://${join(ROOT, 'node_modules/@fontsource', f, '400.css')}">`).join('');
  const lines = verses.map((v, i) => `<div class="ln" style="--i:${i}" dir="${v.rtl ? 'rtl' : 'ltr'}">${esc(v.text)}</div>`).join('');
  const hue = FRAMES[0].hue;
  return `<!doctype html><html><head><meta charset="utf-8">${fonts}<style>
html,body{margin:0;width:1024px;height:500px;overflow:hidden}
body{position:relative;background:radial-gradient(90% 130% at 25% 0%, ${shade(hue, 0.18)} 0%, ${shade(hue, -0.12)} 50%, ${shade(hue, -0.42)} 100%);font-family:"Inter Display","Inter",sans-serif;color:#f6efe2}
.wall{position:absolute;left:-80px;right:-80px;top:20px;transform:rotate(-7deg);display:flex;flex-direction:column;gap:10px;opacity:.15;
 -webkit-mask-image:linear-gradient(90deg,transparent 0%,#000 15%,#000 60%,transparent 80%)}
.ln{white-space:nowrap;font-size:30px;line-height:1.5;margin-inline-start:calc(var(--i) * -40px);
 font-family:"Bitstream Charter","Noto Serif Hebrew","Noto Naskh Arabic","Noto Serif Devanagari","Noto Serif Thai","Noto Serif Myanmar","Noto Serif Tamil",serif}
.l{position:absolute;left:70px;top:0;bottom:0;width:520px;display:flex;flex-direction:column;justify-content:center}
.l img{width:92px;height:92px;border-radius:22px;box-shadow:0 10px 26px rgba(0,0,0,.35)}
.name{margin-top:22px;font-size:20px;font-weight:600;letter-spacing:.32em;text-transform:uppercase;color:#e8c36a}
h1{margin:12px 0 0;font-family:"Bitstream Charter",Charter,serif;font-size:66px;line-height:1;font-weight:700}
h2{margin:12px 0 0;font-family:"Bitstream Charter",Charter,serif;font-size:36px;font-weight:400}
.gold{color:#e8c36a}
.dev{position:absolute;right:90px;top:60px;width:300px;height:640px;padding:7px;box-sizing:border-box;border-radius:34px;background:#0d0d10;transform:rotate(4deg);transform-origin:50% 0;
 box-shadow:0 0 0 1.5px #34343b,0 24px 50px rgba(0,0,0,.45)}
.dev::after{content:"";position:absolute;left:50%;top:16px;width:14px;height:14px;margin-left:-7px;border-radius:50%;background:#000}
.scr{width:100%;height:100%;border-radius:27px;overflow:hidden;background:#000}
.scr img{display:block;width:100%;height:auto}
</style></head><body><div class="wall">${lines}</div>
<div class="l"><img src="file://${join(ROOT, 'public/icons/icon-512.png')}" alt=""><div class="name">Lai Siangtho</div><h1>The Holy Bible</h1><h2>in <span class="gold">29 languages</span></h2></div>
<div class="dev"><div class="scr"><img src="file://${shot}" alt=""></div></div></body></html>`;
}
