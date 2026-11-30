/**
 * The window's own controls, for a window with no system title bar: the
 * minimise, maximise and close buttons where the system draws none (the
 * target says so: `buttons`), and moving the window by its top band
 * everywhere that band stands in for a title bar (macOS too).
 *
 * The stylesheet marks the band's drag regions with `app-region: drag`, which
 * Chromium honours by itself; a system webview (WebKit, or WebView2 inside
 * an app) does not, so a press on the same regions starts the move here. The regions
 * are the stylesheet's (`DRAG`), and what is cut out of them (`NO_DRAG`) is
 * too: the two lists must say the same thing.
 *
 * A target hands this its `windowControls` capability; one without it (the
 * web, a phone) gets none of it.
 */

import { h } from './dom.js';
import { icon } from './icons.js';
import { L } from './i18n.js';

/** Where a press moves the window: the band's empty stretches (shell.css, `.band-drag`). */
const DRAG = '.band-drag, .caption';
/** What inside those regions is a control of its own (shell.css, `.band-drag button, …`). */
const NO_DRAG = 'button, input, select, textarea, a, [contenteditable], .tab, .no-drag, [role="button"], [role="tab"]';
/** The strip macOS's traffic lights sit in (shell.css, `body[data-platform="darwin"]::before`, 28px). */
const MAC_STRIP = 28;

/**
 * @param {{ buttons: boolean, minimize(): Promise<void>, toggleMaximize(): Promise<void>, close(): Promise<void>,
 *   startDragging(): Promise<void>, isMaximized(): Promise<boolean>, onResized(fn: () => void): Promise<() => void> }} controls
 * @returns {HTMLElement|null} the buttons to place at the end of the band, or null where the system draws them
 */
export function createCaption(controls) {
  const report = (err) => console.error('window:', err);

  document.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    const inStrip = document.body.dataset.platform === 'darwin' && event.clientY < MAC_STRIP
      && (target === document.body || target === document.documentElement || target?.id === 'app');
    const inBand = target?.closest(DRAG) && !target.closest(NO_DRAG);
    if (!inStrip && !inBand) return;
    event.preventDefault();
    if (event.detail === 2) controls.toggleMaximize().catch(report);
    else controls.startDragging().catch(report);
  });

  if (!controls.buttons) return null;

  const max = h('button', { class: 'cap-btn', type: 'button', onclick: () => controls.toggleMaximize().catch(report) });
  const paintMax = (maximised) => {
    const label = maximised ? L('cmd.restore') : L('cmd.maximise');
    max.replaceChildren(icon(maximised ? 'restore' : 'maxsq'));
    max.title = label;
    max.setAttribute('aria-label', label);
  };
  const sync = () => controls.isMaximized().then(paintMax, report);
  paintMax(false);
  sync();
  controls.onResized(sync).catch(report);

  return h('div', { class: 'caption', role: 'group', 'aria-label': L('cmd.window') },
    h('button', {
      class: 'cap-btn', type: 'button', title: L('cmd.minimise'), 'aria-label': L('cmd.minimise'),
      onclick: () => controls.minimize().catch(report),
    }, icon('min')),
    max,
    h('button', {
      class: 'cap-btn cap-close', type: 'button', title: L('cmd.close'), 'aria-label': L('cmd.close'),
      onclick: () => controls.close().catch(report),
    }, icon('x')));
}
