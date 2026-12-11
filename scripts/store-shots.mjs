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
 *   node scripts/store-shots.mjs --only ios-phone
 *   node scripts/store-shots.mjs --raw           the screens only (dist/store-raw)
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

/** The translations each screen may show: Tedim (Zolai), the King James Version, Judson's Burmese. */
const TRANSLATIONS = ['tedim1932', '1', 'judson1835'];

/** The two screens the pictures are taken on, in CSS pixels and their scale. */
const FORMS = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 },
  tablet: { viewport: { width: 1032, height: 1376 }, deviceScaleFactor: 2 },
};

/**
 * The sets the stores take: the page's size, which screen it shows.
 * Play: phones and tablets at 9:16; the App Store: the 6.9" iPhone and 13" iPad.
 */
const SETS = [
  { id: 'ios-phone', dir: 'app-store/en-US/iphone-6.9', width: 1320, height: 2868, form: 'phone' },
  { id: 'ios-tablet', dir: 'app-store/en-US/ipad-13', width: 2064, height: 2752, form: 'tablet' },
  { id: 'play-phone', dir: 'play/en-US/phoneScreenshots', width: 1080, height: 1920, form: 'phone' },
  { id: 'play-tablet-7', dir: 'play/en-US/sevenInchScreenshots', width: 1200, height: 1920, form: 'tablet' },
  { id: 'play-tablet-10', dir: 'play/en-US/tenInchScreenshots', width: 1600, height: 2560, form: 'tablet' },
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
 * @type {{ name: string, dark?: boolean, act: (page: import('playwright-core').Page, form: string) => Promise<void> }[]}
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
    name: 'search',
    act: async (page, form) => {
      if (form === 'phone') {
        await press(page, '.ph-tab[data-tab="search"]');
        await page.waitForTimeout(600);
      } else {
        await chapter(page, form, '#/43/3');
        await press(page, '.pane-tab[aria-label="Search"]');
        await page.waitForTimeout(800);
      }
      const box = page.locator('input[aria-label="Search scripture"]:visible').first();
      await box.fill('Pasian in leitung');
      await box.press('Enter');
      await page.waitForTimeout(3000);
    },
  },
  {
    name: 'library',
    act: async (page, form) => {
      if (form === 'phone') await press(page, '.ph-tab[data-tab="library"]');
      else await pressText(page, '.tabstrip .tab', 'Library');
      await page.waitForTimeout(800);
      await press(page, '.lib-tab[data-page="more"]');
      await page.waitForTimeout(500);
      await press(page, '.lib-src[data-source="catalog"]');
      await page.waitForTimeout(1200);
      // Zolai's own translations, the readers the app was first made for.
      const filter = page.locator('input[aria-label="Filter translations…"]:visible').first();
      await filter.fill('Zolai');
      await page.waitForTimeout(1200);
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

const server = await serve();
const browser = await chromium.launch({ executablePath: chromiumPath() || undefined, args: ['--no-sandbox'] });

/**
 * A device of a form, new for each scene so none depends on another: the
 * site's server stood in for (no account, nothing asked), the catalog's
 * files kept on disk after the first fetch, the app opened and the
 * translations got.
 * @param {keyof typeof FORMS} form @param {boolean} dark
 */
async function device(form, dark) {
  const ctx = await browser.newContext({ ...FORMS[form], isMobile: true, hasTouch: true, colorScheme: dark ? 'dark' : 'light', serviceWorkers: 'block' });
  await ctx.route(/\/api\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = path === '/api/site' ? { signin: ['google', 'github', 'apple'], contact: true, consent: false } : path === '/api/me' ? { member: null } : { ok: true };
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
  await page.goto(server.origin);
  await page.waitForSelector('.wl .btn.primary', { timeout: 30000 });
  await page.locator('.wl .btn.primary').click();
  for (const id of TRANSLATIONS) await installFromLibrary(page, id, { timeout: 180000 });
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((el) => el.remove()));
  return { ctx, page };
}

const wantedSets = SETS.filter((s) => !ONLY || s.id === ONLY);
const forms = [...new Set(wantedSets.map((s) => s.form))];
let failed = 0;
for (const form of /** @type {(keyof typeof FORMS)[]} */ (forms)) {
  for (const scene of SCENES) {
    const { ctx, page } = await device(form, Boolean(scene.dark));
    const errors = /** @type {string[]} */ ([]);
    page.on('pageerror', (e) => { if (!/^ResizeObserver loop/.test(e.message)) errors.push(e.message); });
    await page.waitForTimeout(800);
    await page.evaluate(() => document.documentElement.style.setProperty('--font-text', '"Bitstream Charter", Charter, Georgia, serif'));
    // The welcome and the library, tabs of the first run, closed on a tablet.
    if (form === 'tablet') {
      for (const name of scene.name === 'library' ? ['Welcome'] : ['Welcome', 'Library']) {
        await page.evaluate((n) => /** @type {HTMLElement | undefined} */ ([...document.querySelectorAll('.tabstrip .tab')].find((t) => t.textContent?.includes(n))?.querySelector('.t-close'))?.click(), name);
      }
    }
    await scene.act(page, form).catch((/** @type {Error} */ e) => errors.push(`the steps: ${e.message.split('\n')[0]}`));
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
  const page = await browser.newPage();
  for (const set of wantedSets) {
    const out = join(ROOT, 'store', set.dir);
    await rm(out, { recursive: true, force: true });
    await mkdir(out, { recursive: true });
    for (const [i, scene] of SCENES.entries()) {
      const caption = captions[scene.name];
      if (!caption) throw new Error(`store/captions.json has no caption for ${scene.name}`);
      const shot = (await readFile(join(RAW, set.form, `${scene.name}.png`))).toString('base64');
      await page.setViewportSize({ width: set.width, height: set.height });
      await page.setContent(framed(set, caption, shot, Boolean(scene.dark)));
      await page.waitForFunction(() => [...document.images].every((img) => img.complete));
      const file = join(out, `${String(i + 1).padStart(2, '0')}-${scene.name}.png`);
      await page.screenshot({ path: file });
      console.log(file.replace(ROOT, ''));
    }
  }
  if (!ONLY || ONLY === 'play-feature') {
    const read = (await readFile(join(RAW, 'phone', 'read.png'))).toString('base64');
    const icon = (await readFile(join(ROOT, 'public/icons/icon-512.png'))).toString('base64');
    await page.setViewportSize({ width: 1024, height: 500 });
    await page.setContent(feature(icon, read));
    await page.waitForFunction(() => [...document.images].every((img) => img.complete));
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
 * A store page: the caption over the screen, the screen whole, with rounded
 * corners on a quiet ground of the app's own colours.
 * @param {{ width: number, height: number, form: string }} set
 * @param {{ title: string, line: string }} caption
 * @param {string} shot  base64 PNG
 * @param {boolean} dark
 */
function framed(set, caption, shot, dark) {
  const { width: W, height: H } = set;
  const unit = Math.min(W, H * 0.62) / 100;
  const ground = dark ? '#16131d' : '#f3effb';
  const ink = dark ? '#f2eff8' : '#1d1a24';
  const muted = dark ? '#b4adc4' : '#5f5870';
  const top = H * 0.055;
  const captionH = H * (set.form === 'phone' ? 0.19 : 0.17);
  const room = { w: W * 0.88, h: H - top - captionH - H * 0.035 };
  const ratio = FORMS[/** @type {keyof typeof FORMS} */ (set.form)].viewport.width / FORMS[/** @type {keyof typeof FORMS} */ (set.form)].viewport.height;
  const imgH = Math.min(room.h, room.w / ratio);
  const imgW = imgH * ratio;
  const radius = imgW * (set.form === 'phone' ? 0.085 : 0.035);
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:${ground}}
.cap{position:absolute;left:${W * 0.08}px;right:${W * 0.08}px;top:${top}px;height:${captionH}px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:${unit * 1.6}px;font-family:"Inter Display","Inter",sans-serif}
h1{margin:0;font-weight:700;font-size:${unit * 7.4}px;line-height:1.08;letter-spacing:-.02em;color:${ink};text-wrap:balance}
p{margin:0;font-weight:500;font-size:${unit * 3.9}px;line-height:1.3;color:${muted};text-wrap:balance}
img{position:absolute;left:${(W - imgW) / 2}px;top:${top + captionH}px;width:${imgW}px;height:${imgH}px;border-radius:${radius}px;
box-shadow:0 0 0 ${Math.max(2, unit * 0.25)}px ${dark ? 'rgba(255,255,255,.10)' : 'rgba(40,20,80,.08)'},0 ${unit * 3}px ${unit * 9}px ${dark ? 'rgba(0,0,0,.55)' : 'rgba(60,30,120,.16)'}}
</style></head><body><div class="cap"><h1>${esc(caption.title)}</h1><p>${esc(caption.line)}</p></div><img src="data:image/png;base64,${shot}" alt=""></body></html>`;
}

/**
 * Play's feature graphic, 1024×500: the icon and the name on the left, the
 * reading on the right, cut by the foot of the picture.
 * @param {string} icon  base64 PNG
 * @param {string} shot  base64 PNG
 */
function feature(icon, shot) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:1024px;height:500px;overflow:hidden;background:#f3effb;font-family:"Inter Display","Inter",sans-serif}
.l{position:absolute;left:72px;top:0;bottom:0;width:480px;display:flex;flex-direction:column;justify-content:center;gap:14px}
.l img{width:96px;height:96px;border-radius:22px;box-shadow:0 8px 24px rgba(60,30,120,.18)}
h1{margin:10px 0 0;font-size:56px;line-height:1;font-weight:700;letter-spacing:-.025em;color:#1d1a24}
p{margin:0;font-size:22px;line-height:1.35;font-weight:500;color:#5f5870;max-width:440px;text-wrap:balance}
.r{position:absolute;right:86px;top:46px;width:300px;height:649px;border-radius:40px;overflow:hidden;box-shadow:0 0 0 2px rgba(40,20,80,.08),0 18px 48px rgba(60,30,120,.2)}
.r img{width:100%;height:100%;display:block}
</style></head><body><div class="l"><img src="data:image/png;base64,${icon}" alt=""><h1>Lai Siangtho</h1><p>The Bible in your own language: side by side, and offline.</p></div><div class="r"><img src="data:image/png;base64,${shot}" alt=""></div></body></html>`;
}
