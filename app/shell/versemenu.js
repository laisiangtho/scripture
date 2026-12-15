/**
 * The verses' own menu, and what a selection in the reading is.
 *
 * On a desktop, the right button on a verse opens a menu of what can be done
 * with it: first with the words selected, if any (copy them, copy them with
 * their reference, search for them, look up a word, quote them in a note),
 * then with the verse or run of verses they are in (the highlight colours and
 * every action a feature registered: the same list as the verse number's bar
 * and the phone's verse sheet).
 *
 * The browser keeps its own menu everywhere else (links, headings, fields,
 * margins), with Shift held, across two translations, and when the reader
 * turned this one off (Settings › Reading). The menu key and Shift+F10 open
 * it from the keyboard for the words selected or the verse number in focus.
 *
 * The phone has no menu of this kind: a long press selects words there, and
 * shell/phone.js shows the same selection actions in its own bars, from
 * `readSelection` and `selectionActions` here.
 */

import { h } from './dom.js';
import { L } from './i18n.js';
import { close as closeMenu, openMenu } from './menu.js';
import { colourRow } from './versebar.js';
import { used } from '../services/used.js';

/** A quote shown at the head of a menu or a bar is cut to this many characters. */
const QUOTE_SHOWN = 48;
/** A search for the words selected takes this many characters of them at most. */
const SEARCH_MOST = 200;
/** One word, as far as looking it up is concerned: no space in it, and not long. */
const ONE_WORD = /^[^\s]{1,40}$/u;

/** Where a node is, as an element. */
const elementOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement ?? null);

/** Which translation a point of the reading is in: a line read under the verse has its own. */
function sourceOf(el) {
  const under = el.closest('.verse-under');
  if (under) return { identify: under.dataset.translation, short: under.dataset.short ?? '' };
  const leaf = el.closest('.leaf');
  return { identify: leaf?.dataset.translation ?? null, short: el.closest('.note')?.dataset.short ?? '' };
}

/**
 * The words selected in the reading, as a passage: the verses the selection
 * touches, the translation they are from, and the words themselves.
 * Null when nothing is selected, or what is selected is not verse text.
 * `crosses` is set when the words run across two translations: there is no
 * one text to copy then, only the verses.
 *
 * @param {Selection|null} [selection]
 * @returns {null | { text: string, quote: string, one: boolean, crosses: boolean,
 *   passage: { book: number, chapter: number, verse: number, to: number|null },
 *   translation: string|null, short: string, word: HTMLElement|null, range: Range }}
 */
export function readSelection(selection = window.getSelection()) {
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const start = elementOf(range.startContainer);
  const end = elementOf(range.endContainer);
  const note = start?.closest('.leaf .note');
  if (!note || !end || end.closest('.leaf .note') !== note) return null;
  const blocks = [...note.querySelectorAll('.vblock')].filter((block) => range.intersectsNode(block));
  if (!blocks.length) return null;
  const text = selection.toString().replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const from = sourceOf(start);
  const to = sourceOf(end);
  const first = Number(blocks[0].dataset.verse);
  const last = Number(blocks.at(-1).dataset.span ?? blocks.at(-1).dataset.verse);
  const one = ONE_WORD.test(text);
  // A word that carries a Strong's number, when that word is all that is selected.
  const tagged = one ? start.closest('.strongs, .ilw') : null;
  return {
    text,
    quote: text.length > QUOTE_SHOWN ? `${text.slice(0, QUOTE_SHOWN - 1).trimEnd()}…` : text,
    one,
    crosses: from.identify !== to.identify,
    passage: { book: Number(note.dataset.book), chapter: Number(note.dataset.chapter), verse: first, to: last > first ? last : null },
    translation: from.identify,
    short: from.short,
    word: tagged && tagged === end.closest('.strongs, .ilw') ? tagged : null,
    range,
  };
}

/**
 * What can be done with words selected, as rows: copy, copy with their
 * reference, look the word up (one word carrying a Strong's number), search
 * for them, quote them in a note. The desktop menu and the phone's sheet
 * list the same rows.
 * @param {object} ctx
 * @param {NonNullable<ReturnType<typeof readSelection>>} picked
 * @returns {{ id: string, title: string, icon: string, keys?: string, run: () => unknown }[]}
 */
export function selectionActions(ctx, picked) {
  const { shell, state, registry } = ctx;
  const copy = async (text, said) => {
    try {
      await navigator.clipboard.writeText(text);
      shell.notify(said);
    } catch (err) {
      shell.notify(err.message, 'error');
    }
  };
  const { book, chapter, verse, to } = picked.passage;
  const ref = shell.workspace.refLabel(book, chapter, verse, to);
  const cited = picked.short ? `${ref} (${picked.short})` : ref;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform ?? '');
  const rows = [
    { id: 'sel.copy', title: L('vm.copy'), icon: 'copy', keys: mac ? '⌘C' : 'Ctrl C', run: () => copy(picked.text, L('msg.copied', { what: picked.quote })) },
    { id: 'sel.copyRef', title: L('vm.copyRef'), icon: 'quote', run: () => copy(`${picked.text}\n— ${cited}`, L('msg.copied', { what: cited })) },
  ];
  if (picked.word) {
    const code = picked.word.dataset.code ?? picked.word.dataset.codes?.split(' ')[0];
    const codes = (picked.word.dataset.codes ?? code ?? '').split(' ').filter(Boolean);
    if (code) {
      rows.push({
        id: 'sel.lookUp', title: L('vm.lookUp', { word: picked.text }), icon: 'strongs',
        run: () => shell.openStrongs(code, picked.word, { identify: picked.translation, book, chapter, verse, codes }),
      });
    }
  }
  const find = registry.verbs?.().find((v) => v.id === 'search.verb');
  if (find) {
    rows.push({
      id: 'sel.search', title: picked.one ? L('vm.searchFor', { word: picked.text }) : L('vm.search'), icon: 'search',
      run: () => find.run(picked.text.slice(0, SEARCH_MOST)),
    });
  }
  if (registry.verseActions().some((a) => a.id === 'notes.add')) {
    rows.push({
      id: 'sel.note', title: L('vm.noteQuote'), icon: 'note',
      run: () => {
        shell.selectPane('right', 'notes');
        state.set({ noteFor: verse, noteTo: to, noteQuote: `“${picked.text}”` });
      },
    });
  }
  return rows;
}

/**
 * A verse action as a row: its name for this passage, and whether it is on
 * (bookmarked, has a note), which the row says by being pressed.
 * @param {object} action @param {object} here
 */
export function actionRow(action, here) {
  const title = typeof action.title === 'function' ? action.title(here) : action.title;
  const on = action.isOn ? Boolean(action.isOn(here)) : undefined;
  return {
    id: action.id, title,
    icon: typeof action.icon === 'function' ? action.icon(here) : action.icon,
    active: on, pressed: on !== undefined,
    run: () => action.run(here),
  };
}

/**
 * The right button's menu on the reading. Wired once, on the document.
 * @param {object} ctx
 */
export function createVerseMenu(ctx) {
  const { state, registry, shell } = ctx;

  /** The browser's own menu stays on these, even inside a verse. */
  const KEEP = 'a, button:not(.vnum), input, textarea, select, [contenteditable], .xrefs, .story-head, .verse-title, .ch-head, .ilin';

  const wanted = () => state.get().verseMenu !== false && !document.body.dataset.phone && state.get().mode !== 'source';

  /** The verse a point of the reading is in, as a passage. */
  function verseAt(el) {
    const block = el.closest('.vblock');
    const note = el.closest('.leaf .note');
    if (!block || !note) return null;
    return { book: Number(note.dataset.book), chapter: Number(note.dataset.chapter), verse: Number(block.dataset.verse), to: null };
  }

  function open(anchor, here, picked, where) {
    const items = [];
    if (picked && !picked.crosses) {
      items.push({ kind: 'head', title: `“${picked.quote}”` }, ...selectionActions(ctx, picked), { kind: 'sep' });
    }
    const ref = shell.workspace.refLabel(here.book, here.chapter, here.verse, here.to);
    items.push({ kind: 'head', title: ref });
    if (ctx.annotations) items.push({ kind: 'node', node: colourRow(ctx, here, closeMenu) });
    items.push(...registry.verseActions().map((action) => actionRow(action, here)));
    openMenu(anchor, items, { at: where.at, focus: where.focus, label: ref });
    used('feature', 'menu');
  }

  document.addEventListener('contextmenu', (event) => {
    if (event.shiftKey || !wanted()) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest(KEEP)) return;
    if (!target.closest('.leaf .note .vblock :is(.verse, .verse-under)')) return;
    const here = verseAt(target);
    if (!here) return;
    // Words selected count when the verse pressed is among those they touch;
    // a press elsewhere is about that verse, whatever is selected.
    const picked = readSelection();
    const block = target.closest('.vblock');
    const covers = picked && picked.range.intersectsNode(block);
    event.preventDefault();
    open(target, covers ? picked.passage : here, covers ? picked : null, { at: { x: event.clientX, y: event.clientY } });
  });

  // The menu key, or Shift+F10: for the words selected, or the verse whose number has the focus.
  document.addEventListener('keydown', (event) => {
    if (!(event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) || !wanted()) return;
    const picked = readSelection();
    if (picked) {
      event.preventDefault();
      const rect = picked.range.getBoundingClientRect();
      open(elementOf(picked.range.startContainer), picked.passage, picked.crosses ? null : picked, { at: { x: rect.left, y: rect.bottom + 4 }, focus: true });
      return;
    }
    const number = document.activeElement?.closest?.('.leaf .note .vnum');
    const here = number ? verseAt(number) : null;
    if (!here) return;
    event.preventDefault();
    const rect = number.getBoundingClientRect();
    open(number, here, null, { at: { x: rect.left, y: rect.bottom + 4 }, focus: true });
  });

  return { open: (anchor, here, where = {}) => open(anchor, here, null, where) };
}

/** A quote for a bar: the words, cut short, in quotation marks. */
export const quoted = (picked) => h('span', { class: 'quote', dir: 'auto' }, `“${picked.quote}”`);
