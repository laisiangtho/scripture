/**
 * The menu for anything that names a passage, on a secondary press (right
 * click, or a long press where the system makes one of it): a cross-reference
 * under a verse, a link in a note, a bookmark, a search result, a chapter in
 * the Books pane, a verse in a study set.
 *
 * Such an element says which passage it names with `data-passage`
 * (`passageAttr`), whoever drew it; the menu is one, here, so every place a
 * passage is named offers the same things in the same order:
 *
 *   Open · Open in a new tab · Read it here · Copy reference · Copy link
 *
 * Shift with the press leaves the browser's own menu, as everywhere else in
 * the app (shell/versemenu.js), and so does a press inside a selection, which
 * is a request to copy what is selected.
 */

import { openMenu } from './menu.js';
import { L } from './i18n.js';

/**
 * The attribute for a passage: "book.chapter.verse.toChapter.toVerse", a
 * verse of 0 being the chapter as a whole.
 * @param {{ book: number, chapter: number, verse?: number|null, endChapter?: number, endVerse?: number|null }} ref
 */
export function passageAttr({ book, chapter, verse = 0, endChapter = chapter, endVerse = verse }) {
  return [book, chapter, verse || 0, endChapter || chapter, endVerse || verse || 0].join('.');
}

/** The passage an element names, or null. */
export function passageOf(element) {
  const parts = String(element?.dataset?.passage ?? '').split('.').map(Number);
  if (parts.length !== 5 || parts.some((n) => !Number.isInteger(n) || n < 0) || !parts[0] || !parts[1]) return null;
  const [book, chapter, verse, endChapter, endVerse] = parts;
  return { book, chapter, verse, endChapter, endVerse };
}

/**
 * Whether a secondary press came from the keyboard (the menu key, or
 * Shift+F10). Browsers report it differently: with no pointer type, at no
 * point, or (Chromium) as a "mouse" at the element's middle with no button
 * (-1), which a real press never has. A long press on a touch screen is not
 * the keyboard, whatever its button says.
 */
export function fromKeyboard(event) {
  if (event.pointerType === 'touch' || event.pointerType === 'pen') return false;
  return event.pointerType === '' || event.button === -1 || (!event.clientX && !event.clientY);
}

/**
 * The menu key and Shift+F10 where the browser does not turn them into a
 * `contextmenu` event of its own (Safari and WebKit): one is sent to the
 * focused element, at no point (so `fromKeyboard`), once the browser has had
 * its chance to send its own. Every menu then opens from the keyboard the way
 * it does from a pointer, with nothing of its own to add.
 */
export function keyboardMenus() {
  // Browsers that do send one send it at the key's press (Chromium) or at
  // its release (Firefox): ours goes a moment after the release, and only
  // if none has been seen since the press.
  let seen = true;
  const asks = (/** @type {KeyboardEvent} */ event) => event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
  document.addEventListener('contextmenu', () => { seen = true; }, true);
  document.addEventListener('keydown', (event) => { if (asks(event) && !event.repeat) seen = false; });
  document.addEventListener('keyup', (event) => {
    if (seen || !(event.key === 'ContextMenu' || event.key === 'F10')) return;
    setTimeout(() => {
      if (seen) return;
      seen = true;
      const target = document.activeElement instanceof Element ? document.activeElement : document.body;
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, button: -1 }));
    }, 60);
  });
}

/** Where to open the menu: at the pointer, or under the focused element when the keyboard asked. */
export function pointOf(event, el) {
  if (!fromKeyboard(event)) return { x: event.clientX, y: event.clientY };
  const r = el.getBoundingClientRect();
  return { x: r.left + 8, y: r.bottom + 4 };
}

/**
 * @param {() => object} shellOf the shell, once it exists (openVerse,
 *        openChapter, openPeek, passageLink, notify, workspace.refLabel)
 */
export function createPassageMenu(shellOf) {
  document.addEventListener('contextmenu', (event) => {
    if (event.shiftKey || event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    const el = target?.closest('[data-passage]');
    if (!el) return;
    const selected = window.getSelection();
    if (selected && !selected.isCollapsed && selected.containsNode(el, true)) return;
    const p = passageOf(el);
    if (!p) return;
    event.preventDefault();
    const shell = shellOf();
    const to = p.endChapter === p.chapter && p.endVerse > p.verse ? p.endVerse : null;
    const ref = shell.workspace.refLabel(p.book, p.chapter, p.verse || null, to);
    const go = (newTab) => (p.verse
      ? shell.openVerse(p.book, p.chapter, p.verse, { newTab })
      : shell.openChapter(p.book, p.chapter, { newTab }));
    const copy = async (text, said) => {
      try {
        await navigator.clipboard.writeText(text);
        shell.notify(said);
      } catch {
        shell.notify(text);
      }
    };
    openMenu(el, [
      { kind: 'head', title: ref },
      { id: 'open', title: L('pm.open'), icon: 'arrow-right', run: () => go(false) },
      { id: 'tab', title: L('pm.openTab'), icon: 'tab-next', keys: 'Ctrl/⌘ ↵', run: () => go(true) },
      shell.openPeek ? {
        id: 'peek', title: L('pm.peek'), icon: 'eye',
        run: () => shell.openPeek(el, { book: p.book, chapter: p.chapter, verse: p.verse, endBook: p.book, endChapter: p.endChapter, endVerse: p.endVerse }),
      } : null,
      { kind: 'sep' },
      { id: 'copy', title: L('cmd.copyRef'), icon: 'copy', run: () => copy(ref, L('msg.copied', { what: ref })) },
      { id: 'link', title: L('cmd.copyLink'), icon: 'link', run: () => copy(shell.passageLink({ book: p.book, chapter: p.chapter, verse: p.verse || null, to }), L('msg.linkCopied')) },
    ].filter(Boolean), { at: pointOf(event, el), focus: fromKeyboard(event), label: ref });
  });
}
