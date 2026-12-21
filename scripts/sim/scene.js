/**
 * Run inside the app in Apple's simulator (the shell puts it in the page
 * before the page's own scripts when it is launched with LAI_SCENE; see
 * lib.rs and scripts/sim/shots.sh). Walks the app to one screen, as a reader
 * would by pressing, and leaves it there for a picture.
 *
 * `window.__LAI_SCENE__` names the scene; shots.sh sets it in a line before
 * this file. A step that fails is written across the screen, so the picture
 * says what went wrong: there is no other way to hear from the page.
 */
(() => {
  const scene = window.__LAI_SCENE__;
  if (!scene) return;
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const find = (selector) => document.querySelector(selector);
  async function until(what, read, ms = 60000) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
      const got = read();
      if (got) return got;
    }
    throw new Error(`${what}: never came`);
  }
  /** A press as a finger makes it: some of the app's controls (its tabs) act on the pointer going down, not on a click. */
  const tap = (el) => {
    const at = el.getBoundingClientRect();
    const where = { bubbles: true, cancelable: true, composed: true, clientX: at.left + at.width / 2, clientY: at.top + at.height / 2, button: 0 };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...where, pointerId: 1, pointerType: 'touch', isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mousedown', where));
    el.dispatchEvent(new PointerEvent('pointerup', { ...where, pointerId: 1, pointerType: 'touch', isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mouseup', where));
    el.click();
  };
  const press = async (selector) => tap(await until(selector, () => find(selector), 20000));
  const pressText = async (selector, text) =>
    tap(await until(`${selector} "${text}"`, () => [...document.querySelectorAll(selector)].find((el) => el.textContent.includes(text)), 20000));
  /** The cards a new reader is shown, put away: they are not what a picture is of. */
  const clear = () => {
    find('.tour-skip')?.click();
    find('.ph-hint-ok')?.click();
    document.querySelectorAll('.toast').forEach((el) => el.remove());
  };
  const phone = () => document.body.dataset.phone === 'on';
  // What the native side reports of reserved regions, kept for the probe.
  window.addEventListener('laisiangtho:regions', (event) => { window.__LAI_REGIONS__ = event.detail; });
  const say = (text, colour) => {
    const note = document.createElement('div');
    note.textContent = text;
    note.style.cssText = `position:fixed;left:0;right:0;top:40%;z-index:99999;padding:16px;font:16px/1.4 -apple-system;color:#fff;background:${colour};white-space:pre-wrap;word-break:break-word`;
    document.body.append(note);
    return note;
  };

  /** The app drawn, its first-run card answered. */
  async function ready() {
    await until('the app', () => find('.ph-tabs, .tabstrip'), 60000);
    await sleep(1500);
    find('.wl .btn.primary')?.click();
    await sleep(800);
    clear();
    await sleep(400);
  }
  async function library() {
    if (phone()) await press('.ph-tab[data-tab="library"]');
    else if (!find('.lib-tab')) await pressText('.tabstrip .tab', 'Library');
    await until('the Library', () => find('.lib-tab[aria-selected="true"]'));
    await sleep(400);
  }
  async function install(identify) {
    await library();
    const row = () => find(`.library-item[data-identify="${identify}"]`);
    if (!row()) {
      await press('.lib-tab[data-page="more"]');
      await press('.lib-src[data-source="catalog"]');
      await until(`${identify} in the catalog`, row, 90000);
    }
    if (find(`[data-identify="${identify}"] .badge-ok`)) return;
    document.querySelectorAll('.toast').forEach((el) => el.remove());
    await press(`[data-identify="${identify}"] button[data-place="install:${identify}"]`);
    await until(`${identify} installed`, () => find(`[data-identify="${identify}"] .badge-ok`), 180000);
  }
  async function chapter(hash) {
    if (phone()) await press('.ph-tab[data-tab="read"]');
    else await press('.tabstrip .tab[data-kind="chapter"]');
    await sleep(500);
    location.hash = hash;
    await until('the chapter', () => [...document.querySelectorAll('.panes .verse')].filter((v) => v.getClientRects().length).length > 5, 30000);
    await sleep(1200);
    clear();
    await sleep(600);
    clear();
  }

  const SCENES = {
    /** Nothing pressed: the app as it starts. */
    start: async () => {},
    /**
     * What the device tells a page of its screen, written on it: the
     * viewport, the safe areas, and what the app's native side has reported
     * of reserved regions (a camera, a fold). For reading off a picture.
     */
    probe: async () => {
      const ruler = document.createElement('div');
      ruler.style.cssText = 'position:fixed;visibility:hidden;top:env(safe-area-inset-top,0px);right:env(safe-area-inset-right,0px);bottom:env(safe-area-inset-bottom,0px);left:env(safe-area-inset-left,0px)';
      document.body.append(ruler);
      const box = getComputedStyle(ruler);
      const lines = [
        `viewport ${innerWidth}x${innerHeight} · screen ${screen.width}x${screen.height} · dpr ${devicePixelRatio}`,
        `safe area: top ${box.top} right ${box.right} bottom ${box.bottom} left ${box.left}`,
        `phone ${document.body.dataset.phone ?? 'no'} · fold ${document.body.dataset.fold ?? 'none'} · dark ${matchMedia('(prefers-color-scheme: dark)').matches}`,
        `segments ${JSON.stringify(visualViewport.segments ?? null)} · posture ${navigator.devicePosture?.type ?? 'none'}`,
        `regions ${JSON.stringify(window.__LAI_REGIONS__ ?? 'not reported')}`,
      ];
      ruler.remove();
      say(lines.join('\n'), '#1f2937').style.top = '45%';
    },
    /** The translations the other scenes read, got once for a device. */
    setup: async () => {
      await install('tedim1932');
      await install('judson1835');
      await chapter('#/43/3');
    },
    read: () => chapter('#/43/3'),
    alongside: async () => {
      await chapter('#/43/3');
      if (phone()) await press('.ph-ps-name');
      else await press('button[aria-label="Open parallel pane"]');
      await sleep(1500);
    },
    library: async () => {
      await library();
      await press('.lib-tab[data-page="more"]');
      await sleep(500);
      await press('.lib-src[data-source="catalog"]');
      await sleep(1500);
      document.querySelectorAll('.pane-body, .leaf-scroll').forEach((el) => { el.scrollTop = 0; });
    },
  };

  window.addEventListener('DOMContentLoaded', async () => {
    try {
      const run = SCENES[scene];
      if (!run) throw new Error(`no scene "${scene}"`);
      await ready();
      await run();
      clear();
      document.documentElement.dataset.scene = 'done';
      // Setup is not pictured for the stores: it says it is done, for the log's picture.
      if (scene === 'setup') say('setup: done', '#1a7f37');
    } catch (err) {
      document.documentElement.dataset.scene = 'failed';
      say(`${scene}: ${err.message}`, '#b42318');
    }
  });
})();
