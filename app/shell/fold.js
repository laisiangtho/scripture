/**
 * A screen that folds, and a page whose width changes under the reader.
 *
 * Two things live here.
 *
 * `keepVerse` holds the verse at the top of each reading where it is when
 * the page's width changes. A scroll position is a number of pixels, and the
 * text is set again at the new width: a phone opened to its wider screen
 * mid-chapter was six verses further on. The verse is what is kept.
 *
 * `createFold` learns where the fold is and how the device is held
 * (app/core/fold.js says what that means) and lays the app out for it:
 *
 *   book      two readings side by side meet at the fold, and nothing is
 *             drawn under it.
 *   tabletop  the app is the upper half; the lower half is a desk: the
 *             passage, the chapters either side, reading aloud, the text's
 *             size.
 *
 * Where the fold is comes from one of two places. A browser that has the
 * Viewport Segments and Device Posture APIs is read directly. An app's own
 * web view that has neither is told by its native side, which sends
 *
 *   window.dispatchEvent(new CustomEvent('laisiangtho:fold', { detail: {
 *     segments: [{ x, y, width, height }, { x, y, width, height }] | null,
 *     posture: 'continuous' | 'folded',
 *   } }))
 *
 * in CSS pixels of the viewport, again whenever either changes, and with
 * `segments: null` when the screen is one piece. What was last sent stands
 * until the next; a report from the native side is taken over the browser's.
 */
import { HALF_MIN, foldOf, reportOfRegions, sameFold } from '../core/fold.js';
import { READING } from '../core/settings.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { L } from './i18n.js';

/** The event an app's native side reports a fold with. */
export const FOLD_EVENT = 'laisiangtho:fold';
/** The event the iOS app reports the screen's reserved regions with (plugins/web-sheet): a fold is among them. */
export const REGIONS_EVENT = 'laisiangtho:regions';

/**
 * Keep the top verse of every reading in place across a change of width.
 * @param {HTMLElement} panes  the element the readings (`.leaf-scroll`) are in
 */
export function keepVerse(panes) {
  /**
   * One for each reading, in order: the verse at its top, how far down that
   * verse starts, how wide the reading was when it was noted, and the
   * address then: a place noted in one chapter is not one in the next.
   * @type {({ id: string | null, offset: number, width: number, hash: string })[]}
   */
  let held = [];
  let width = window.innerWidth;
  let settling = 0;
  let noting = false;

  const leaves = () => /** @type {HTMLElement[]} */ ([...panes.querySelectorAll('.leaf-scroll')]);
  // Where the text starts in a reading: under whatever bar lies over its top.
  const start = (/** @type {HTMLElement} */ leaf) => leaf.getBoundingClientRect().top + (parseFloat(getComputedStyle(leaf).paddingTop) || 0);

  /** At the next frame, or soon after if none comes. @param {() => void} fn */
  const frame = (fn) => {
    let done = false;
    const once = () => { if (!done) { done = true; fn(); } };
    requestAnimationFrame(once);
    setTimeout(once, 50);
  };

  /** What a reading shows at its top now. @param {HTMLElement} leaf */
  function placeOf(leaf) {
    const at = { id: /** @type {string | null} */ (null), offset: 0, width: leaf.clientWidth, hash: location.hash };
    // At the top of a chapter there is nothing to keep: its heading is the place.
    if (leaf.scrollTop < 4) return at;
    const from = start(leaf);
    // The first verse with any of it under the top. Verses run down the page
    // in their order, so it is found by halving: this is asked as the page
    // scrolls, and a long psalm is not measured verse by verse each time.
    const verses = leaf.querySelectorAll('.verse[id]');
    let low = 0;
    let high = verses.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (verses[mid].getBoundingClientRect().bottom > from + 1) high = mid; else low = mid + 1;
    }
    if (low === verses.length) return at;
    return { ...at, id: verses[low].id, offset: verses[low].getBoundingClientRect().top - from };
  }

  /**
   * A reading as wide as it was when last noted is where its reader put it.
   * One of another width has had its text set again since: what was noted is
   * still the place, and is kept until the reading has been put back at it.
   */
  function note() {
    noting = false;
    if (settling) return;
    const now = leaves();
    if (now.some((leaf, i) => held[i] && held[i].width !== leaf.clientWidth)) { settle(); return; }
    held = now.map(placeOf);
  }

  function restore() {
    let moved = false;
    leaves().forEach((leaf, i) => {
      const place = held[i];
      if (!place?.id || place.hash !== location.hash) return;
      const verse = leaf.querySelector(`.verse[id="${CSS.escape(place.id)}"]`);
      if (!verse) return;
      // A verse that began above the top still does, by no more than it is tall.
      const offset = Math.max(place.offset, -verse.getBoundingClientRect().height + 8);
      const by = verse.getBoundingClientRect().top - start(leaf) - offset;
      if (Math.abs(by) > 1) { leaf.scrollTop += by; moved = true; }
    });
    return moved;
  }

  /**
   * Put every reading back at its verse. The layout may be drawn again over
   * the next frames (a phone's becomes a tablet's, and not in the frame the
   * window changed): put back until it has stayed put for a moment. A reader
   * who touches the page meanwhile has it at once.
   */
  function settle() {
    const run = ++settling;
    let quiet = 0;
    let frames = 0;
    const step = () => {
      if (run !== settling) return;
      quiet = restore() ? 0 : quiet + 1;
      frames += 1;
      if (quiet < 12 && frames < 90) { frame(step); return; }
      settling = 0;
      held = leaves().map(placeOf);
    };
    step();
  }

  /** The reader's own hand on the page ends the putting back. */
  const release = () => {
    if (!settling) return;
    settling = 0;
    held = leaves().map(placeOf);
  };
  for (const type of ['pointerdown', 'wheel', 'touchstart', 'keydown']) window.addEventListener(type, release, { capture: true, passive: true });
  let after = 0;
  const moved = () => {
    clearTimeout(after);
    after = setTimeout(() => { if (!settling) note(); }, 150);
  };
  for (const type of ['wheel', 'touchmove', 'touchend', 'keyup']) panes.addEventListener(type, moved, { capture: true, passive: true });

  // Noted at once and again when the scrolling pauses, on a timer: a frame
  // may be a long time coming (a page not in front is given few), and the
  // window can change before it does. The same after the reader's hand has
  // moved the page: a browser sends `scroll` with its next drawing, which can
  // be the one the window changes in, and `resize` is sent first.
  let last = 0;
  panes.addEventListener('scroll', () => {
    if (settling) return;
    const now = Date.now();
    if (now - last > 80) { last = now; note(); }
    if (noting) return;
    noting = true;
    setTimeout(note, 90);
  }, { capture: true, passive: true });

  window.addEventListener('resize', () => {
    if (window.innerWidth === width) return;
    width = window.innerWidth;
    settle();
  });
  // The readings' own room changes without the window's: a sidebar, a fold.
  let roomWas = panes.clientWidth;
  new ResizeObserver(() => {
    if (panes.clientWidth === roomWas) return;
    roomWas = panes.clientWidth;
    settle();
  }).observe(panes);

  held = leaves().map(placeOf);
  return { settle };
}

/**
 * The fold of this device, applied to the page.
 * @param {{ state: { get(): any, set(v: object): void, subscribe(fn: () => void): void }, registry: { commands(): any[] } }} ctx
 * @param {{ panes: HTMLElement, label: () => string, settle: () => void }} parts  `settle` puts the readings back at their verse (keepVerse)
 */
export function createFold(ctx, { panes, label, settle }) {
  const { body } = document;
  /** @type {import('../core/fold.js').Fold} */
  let fold = { kind: 'none' };
  /** What the native side last reported, if it ever has. */
  let told = /** @type {{ segments: unknown, posture: string } | null} */ (null);

  const command = (/** @type {string} */ id) => ctx.registry.commands().find((c) => c.id === id);
  const size = (/** @type {number} */ by) => {
    const now = ctx.state.get().readingSize ?? READING.size.default;
    ctx.state.set({ readingSize: Math.min(Math.max(now + by, READING.size.min), READING.size.max) });
  };

  // The desk: the lower half of a device standing half open.
  const title = h('div', { class: 'fdk-title' });
  const listen = h('button', { class: 'fdk-btn fdk-listen', onclick: () => command('speech.toggle')?.run() });
  const button = (/** @type {string} */ cls, /** @type {string} */ name, /** @type {Node | string} */ glyph, /** @type {() => void} */ run) =>
    h('button', { class: `fdk-btn ${cls}`, title: name, 'aria-label': name, onclick: run }, glyph);
  const desk = h('div', { class: 'fold-desk', hidden: true, role: 'toolbar', 'aria-label': L('fold.desk') },
    title,
    h('div', { class: 'fdk-row' },
      button('fdk-prev', L('cmd.prev'), icon('arrow-left'), () => command('passage.prev-chapter')?.run()),
      listen,
      button('fdk-next', L('cmd.next'), icon('arrow-right'), () => command('passage.next-chapter')?.run())),
    h('div', { class: 'fdk-row fdk-sizes' },
      button('fdk-smaller', L('fold.smaller'), h('span', { class: 'fdk-a is-small', 'aria-hidden': 'true' }, 'A'), () => size(-1)),
      button('fdk-larger', L('fold.larger'), h('span', { class: 'fdk-a', 'aria-hidden': 'true' }, 'A'), () => size(1))));
  body.append(desk);

  function repaint() {
    if (desk.hidden) return;
    title.textContent = label();
    const speech = command('speech.toggle');
    const now = speech?.state?.() ?? null;
    listen.hidden = !speech;
    listen.replaceChildren(icon(now?.icon ?? 'audio'));
    const name = now?.title ?? L('cmd.read');
    listen.title = name;
    listen.setAttribute('aria-label', name);
    listen.classList.toggle('is-on', Boolean(now?.on));
  }

  /** Where the fold falls inside the row of readings, for the pane that ends at it. */
  function fit() {
    if (fold.kind !== 'book') { body.style.removeProperty('--fold-pane'); delete body.dataset.foldPane; side(false); return; }
    const box = panes.getBoundingClientRect();
    const first = fold.at - box.left;
    // A fold outside the readings, or too near an edge of them, divides nothing there.
    const fits = first > 160 && box.right - (fold.at + fold.gap) > 160;
    if (fits) { body.style.setProperty('--fold-pane', `${first}px`); body.dataset.foldPane = 'on'; }
    else { body.style.removeProperty('--fold-pane'); delete body.dataset.foldPane; }
    side(fits);
  }

  /**
   * An open sidebar that leaves the readings no room to meet at the fold takes
   * the whole first page instead: the list on one page, the reading on the other.
   */
  function side(/** @type {boolean} */ fits) {
    const left = /** @type {HTMLElement | null} */ (document.querySelector('.sidebar.left'));
    const open = left && !left.hidden && left.getClientRects().length > 0 && getComputedStyle(left).position !== 'fixed';
    const start = open ? left.getBoundingClientRect().left : 0;
    const room = fold.kind === 'book' && !fits && open && fold.at - start > 160 && window.innerWidth - (fold.at + fold.gap) > HALF_MIN;
    if (room) { body.style.setProperty('--fold-side', `${fold.at - start}px`); body.dataset.foldSide = 'on'; }
    else { body.style.removeProperty('--fold-side'); delete body.dataset.foldSide; }
  }

  /**
   * What the system keeps in the top corner at the end of the screen (an open
   * iPhone Duo's clock and battery) reaches below the safe area's top: the row
   * of tabs ends before it.
   */
  function corner(/** @type {any} */ detail) {
    const bar = document.querySelector('.tabbar')?.getBoundingClientRect();
    const width = Number(detail?.width) || 0;
    let keep = 0;
    for (const region of Array.isArray(detail?.occlusions) ? detail.occlusions : []) {
      if (!region?.active || !bar || bar.height === 0) continue;
      const atEnd = region.x + region.width >= width - 1 && region.x > width / 2;
      if (atEnd && region.y < bar.bottom && region.y + region.height > bar.top) keep = Math.max(keep, width - region.x);
    }
    if (keep > 0 && body.dataset.phone !== 'on') { body.style.setProperty('--keep-end', `${keep}px`); body.dataset.keepEnd = 'on'; }
    else { body.style.removeProperty('--keep-end'); delete body.dataset.keepEnd; }
  }

  function apply() {
    if (fold.kind === 'none') delete body.dataset.fold; else body.dataset.fold = fold.kind;
    for (const name of ['--fold-at', '--fold-gap']) body.style.removeProperty(name);
    if (fold.kind !== 'none') {
      body.style.setProperty('--fold-at', `${fold.at}px`);
      body.style.setProperty('--fold-gap', `${fold.gap}px`);
    }
    desk.hidden = fold.kind !== 'tabletop';
    fit();
    repaint();
    // The readings are a different size now: anything placed by the window's
    // is told, and each reading is put back at its verse.
    window.dispatchEvent(new Event('resize'));
    settle();
  }

  function read() {
    const report = told ?? {
      segments: /** @type {any} */ (window.visualViewport)?.segments?.map((/** @type {DOMRect} */ r) => ({ x: r.x, y: r.y, width: r.width, height: r.height })) ?? null,
      posture: /** @type {any} */ (navigator).devicePosture?.type ?? 'continuous',
    };
    // A phone's own layout has bars fixed to the foot of the screen: it is not
    // divided into a page and a desk.
    const found = foldOf(report);
    const next = found.kind === 'tabletop' && body.dataset.phone === 'on' ? /** @type {import('../core/fold.js').Fold} */ ({ kind: 'none' }) : found;
    if (sameFold(next, fold)) return;
    fold = next;
    apply();
  }

  window.addEventListener(FOLD_EVENT, (event) => {
    const detail = /** @type {CustomEvent} */ (event).detail;
    if (!detail || typeof detail !== 'object') throw new Error(`${FOLD_EVENT}: detail is { segments, posture }`);
    told = { segments: detail.segments ?? null, posture: detail.posture === 'folded' ? 'folded' : 'continuous' };
    read();
  });
  // The phone's layout is chosen on the same event: read again once it has been.
  window.addEventListener(REGIONS_EVENT, (event) => {
    const { detail } = /** @type {CustomEvent} */ (event);
    told = reportOfRegions(detail);
    read();
    fit();
    corner(detail);
  });
  window.addEventListener('resize', () => { read(); fit(); requestAnimationFrame(read); });
  window.visualViewport?.addEventListener('resize', read);
  /** @type {any} */ (navigator).devicePosture?.addEventListener('change', read);
  new ResizeObserver(fit).observe(panes);
  ctx.state.subscribe(repaint);
  read();

  return { repaint, get kind() { return fold.kind; } };
}
