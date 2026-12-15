/**
 * A small menu, anchored to the control that opened it.
 *
 * Not the command palette: that is for finding something by name among
 * everything the build offers. This is for choosing between a handful of
 * things that are already on screen — the panes a strip cannot show, the tabs
 * a strip cannot show — where a full-screen list would be a hammer.
 *
 * One menu exists for the whole shell; opening another closes the first.
 */

import { fill, h } from './dom.js';
import { icon } from './icons.js';

const element = h('div', { class: 'popover menu', role: 'menu', hidden: true });
let anchor = null;
/** Whether the anchor says it has the menu open (a control does; a verse pressed with the right button does not). */
let expands = false;
let wired = false;

function wire() {
  if (wired) return;
  wired = true;
  document.body.append(element);
  document.addEventListener('pointerdown', (e) => {
    if (element.hidden || element.contains(e.target) || anchor?.contains(e.target)) return;
    close();
  });
  document.addEventListener('keydown', (e) => {
    if (element.hidden) return;
    if (e.key === 'Escape') { close(); return; }
    // Up and down move between the rows that can be chosen, round the ends.
    const step = { ArrowDown: 1, ArrowUp: -1, Home: 'first', End: 'last' }[e.key];
    if (step === undefined) return;
    const rows = [...element.querySelectorAll('.menu-item:not([disabled])')];
    if (!rows.length) return;
    e.preventDefault();
    const at = rows.indexOf(document.activeElement);
    const to = step === 'first' ? 0 : step === 'last' ? rows.length - 1
      : at < 0 ? (step > 0 ? 0 : rows.length - 1) : (at + step + rows.length) % rows.length;
    rows[to].focus();
  });
  window.addEventListener('resize', () => close());
  window.addEventListener('wheel', () => close(), { passive: true });
}

export function close() {
  element.hidden = true;
  if (expands) anchor?.setAttribute('aria-expanded', 'false');
  anchor = null;
  expands = false;
}

/**
 * @param {HTMLElement} from the control the menu belongs to
 * @param {({ id?: string, title: string, icon?: string, active?: boolean,
 *           sub?: string, quiet?: boolean, tall?: boolean, run: () => void }
 *         | { kind: 'head', title: string, sub?: string }
 *         | { kind: 'label', title: string }
 *         | { kind: 'sep' })[]} items
 *        `tall` puts `sub` under the name as a sentence, for a choice that
 *        needs saying what it does.
 *        `quiet` marks an item that is also reachable without this menu — the
 *        pane whose tab is on show — so the list can say which ones the menu
 *        is actually needed for without hiding the rest.
 *        `head` names what the menu is about (a button's command, and its
 *        keys); `label` heads a group of rows; `sep` divides one group from
 *        the next. None of the three is a row that can be chosen.
 *        `node` puts an element of the caller's in the menu as it is (the
 *        highlight colours); `keys` is the shortcut that does the same.
 * @param {{ side?: 'below' | 'beside', at?: { x: number, y: number }, focus?: boolean, label?: string }} [options]
 *        `beside`: to the side of the control rather than under it, for a
 *        control in a column (the rail). `at`: at a point of the window, as
 *        a menu opened by the mouse's right button is; the control is then
 *        what was pressed, and is not marked as expanded. `focus`: the
 *        first row takes the focus, for a menu opened from the keyboard.
 */
export function openMenu(from, items, options = {}) {
  wire();
  if (anchor === from && !element.hidden && !options.at) { close(); return; }
  if (expands) anchor?.setAttribute('aria-expanded', 'false');
  anchor = from;
  expands = !options.at;
  if (expands) from.setAttribute('aria-expanded', 'true');
  if (options.label) element.setAttribute('aria-label', options.label); else element.removeAttribute('aria-label');
  element.classList.toggle('is-at', Boolean(options.at));
  fill(element, items.map((item) => item.kind === 'sep' ? h('div', { class: 'menu-sep', role: 'separator' })
    : item.kind === 'head' ? h('div', { class: 'menu-head', role: 'presentation' }, h('span', { class: 'menu-head-name' }, item.title), item.sub ? h('kbd', { class: 'menu-head-sub' }, item.sub) : null)
    : item.kind === 'label' ? h('div', { class: 'menu-label', role: 'presentation' }, item.title)
    : item.kind === 'node' ? h('div', { class: 'menu-node', role: 'presentation' }, item.node)
    : h('button', {
    class: `menu-item${item.active ? ' is-active' : ''}${item.quiet ? ' is-quiet' : ''}${item.tall ? ' is-tall' : ''}`, role: 'menuitem',
    ...(item.id ? { dataset: { id: item.id } } : {}),
    ...(item.active !== undefined && item.pressed ? { 'aria-pressed': String(Boolean(item.active)) } : {}),
    onclick: () => { close(); item.run(); },
  },
    item.icon ? icon(item.icon) : null,
    h('span', { class: 'menu-name' }, item.title),
    item.sub ? h('span', { class: 'menu-sub' }, item.sub) : null,
    item.keys ? h('kbd', { class: 'menu-keys' }, item.keys) : null)));
  element.hidden = false;
  if (options.at) at(options.at); else if (options.side === 'beside') beside(); else place();
  if (options.focus) element.querySelector('.menu-item:not([disabled]), .menu-node button:not([disabled])')?.focus();
}

/** Whether the menu is up. */
export function isOpen() {
  return !element.hidden;
}

/** At a point, its corner there; turned back from an edge it would cross. */
function at({ x, y }) {
  const { offsetWidth: width, offsetHeight: height } = element;
  const rtl = document.dir === 'rtl';
  let left = rtl ? x - width : x;
  if (left + width > window.innerWidth - 8) left = x - width;
  if (left < 8) left = Math.min(x, window.innerWidth - width - 8);
  let top = y;
  if (top + height > window.innerHeight - 8) top = Math.max(8, y - height);
  element.style.left = `${Math.max(8, left)}px`;
  element.style.top = `${Math.max(8, top)}px`;
}

/** Beside the control, its top level with the control's, moved up when there is no room below. */
function beside() {
  const rect = anchor.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = element;
  const rtl = document.dir === 'rtl';
  const left = rtl ? Math.max(rect.left - width - 6, 8) : Math.min(rect.right + 6, window.innerWidth - width - 8);
  const top = Math.max(8, Math.min(rect.top - 5, window.innerHeight - height - 8));
  element.style.left = `${left}px`;
  element.style.top = `${top}px`;
}

/** Under the control, or above it when there is no room below. */
function place() {
  const rect = anchor.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = element;
  const left = Math.min(Math.max(rect.left, 8), window.innerWidth - width - 8);
  const below = rect.bottom + 6;
  const top = below + height > window.innerHeight - 8 ? Math.max(rect.top - height - 6, 8) : below;
  element.style.left = `${left}px`;
  element.style.top = `${top}px`;
}
