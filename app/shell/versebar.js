/**
 * The verse bar: a small popover under a verse number, holding whatever
 * actions features registered. The shell owns the bar; features own the
 * actions, so a build without bookmarks simply has fewer buttons.
 *
 * A passage may be more than one verse. Pressing a verse number chooses that
 * verse; pressing another with Shift held takes everything between the two,
 * whichever order they were pressed in. What is chosen is tinted while the bar
 * is open, and every action is handed `{ book, chapter, verse, to }` — a note
 * on five verses is one note, not five.
 *
 * Above the actions, the highlight colours (core/annotations.js COLOURS): one
 * press bookmarks the passage in that colour, or changes the colour it has;
 * the first dot takes the bookmark away. A colour the reader named
 * (Settings › Highlights) says its name under the dots.
 */

import { h } from './dom.js';
import { icon } from './icons.js';
import { L } from './i18n.js';
import { COLOURS } from '../core/annotations.js';

/**
 * The highlight colours as a row of dots for a passage, with the name of the
 * one in use, or the one pointed at, under them. Shared by the verse bar and
 * the phone's verse sheet.
 * @param {object} ctx
 * @param {{ book: number, chapter: number, verse: number, to: number|null }} here
 * @param {() => void} done  called once a dot was pressed
 */
export function colourRow(ctx, here, done) {
  const { annotations, state } = ctx;
  const names = state.get().markNames ?? {};
  const nameOf = (colour) => names[colour] || L(`mob.colour.${colour}`);
  const current = annotations.markAt(here.book, here.chapter, here.verse);
  const say = h('div', { class: 'mk-name', 'aria-live': 'polite' });
  const shown = (colour) => { say.textContent = colour ? nameOf(colour) : (current ? L('mob.noHighlight') : ''); };
  const pick = async (colour) => {
    done();
    try {
      if (colour) await annotations.markWith(here.book, here.chapter, here.verse, colour, here.to ?? null);
      else await annotations.unmark(here.book, here.chapter, here.verse, here.to ?? null);
    } catch (err) {
      ctx.shell?.notify?.(err.message, 'error');
    }
  };
  const dots = [
    h('button', {
      type: 'button', class: 'mk-pick is-none', 'aria-label': L('mob.noHighlight'), title: L('mob.noHighlight'),
      disabled: current ? null : '', onclick: () => pick(null),
      onpointerenter: () => shown(null),
    }, icon('x')),
    ...COLOURS.map((colour) => h('button', {
      type: 'button', class: 'mk-pick', dataset: { colour },
      'aria-label': nameOf(colour), title: nameOf(colour),
      'aria-pressed': String(current?.colour === colour),
      onclick: () => pick(colour),
      onpointerenter: () => shown(colour), onfocus: () => shown(colour),
    })),
  ];
  const row = h('div', { class: 'mk-row', role: 'group', 'aria-label': L('mob.highlight') }, dots);
  row.addEventListener('pointerleave', () => shown(current?.colour ?? null));
  shown(current?.colour ?? null);
  return h('div', { class: 'mk-choose' }, row, say);
}

export function createVerseBar(ctx) {
  const label = h('div', { class: 'vbar-ref' });
  const actions = h('div', { class: 'vbar-acts' });
  const colours = h('div', { class: 'vbar-colours' });
  const bar = h('div', { class: 'popover vbar', hidden: true }, label, colours, actions);
  /** @type {{ book:number, chapter:number, verse:number, to:number|null } | null} */
  let open = null;
  let lastAnchor = null;

  document.addEventListener('pointerdown', (e) => {
    if (!bar.hidden && !bar.contains(e.target) && !e.target.closest('.vnum')) close();
  });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  window.addEventListener('resize', close);

  function close() {
    bar.hidden = true;
    open = null;
    lastAnchor = null;
    paintSelection([]);
  }

  /** Tint the verses a passage covers, and nothing else. */
  function paintSelection(verses) {
    const wanted = new Set(verses);
    for (const el of document.querySelectorAll('.verse')) {
      const verse = Number(el.closest('.vblock')?.dataset.verse);
      el.classList.toggle('is-selected', wanted.has(verse));
    }
  }

  function show(anchor, passage, { extend = false } = {}) {
    const same = open && open.book === passage.book && open.chapter === passage.chapter;
    if (extend && same) {
      // The run is from the verse already chosen to this one, in either
      // direction; the anchor stays where the reader started.
      const first = Math.min(open.verse, passage.verse);
      const last = Math.max(open.to ?? open.verse, passage.verse);
      open = { ...passage, verse: first, to: last === first ? null : last };
      anchor = lastAnchor ?? anchor;
    } else if (same && open.verse === passage.verse && open.to === null && !bar.hidden) {
      close();
      return;
    } else {
      open = { ...passage, to: null };
      lastAnchor = anchor;
    }

    const here = open;
    const ref = ctx.shell.workspace.englishRef(here.book, here.chapter);
    const span = here.to ? `${here.verse}–${here.to}` : String(here.verse);
    label.textContent = `${ref}:${span}`;
    label.title = L('lbl.selectHint');

    colours.replaceChildren(ctx.annotations ? colourRow(ctx, here, close) : '');
    actions.replaceChildren(...ctx.registry.verseActions().map((action) => {
      const title = typeof action.title === 'function' ? action.title(here) : action.title;
      return h('button', {
        'aria-pressed': action.isOn ? String(Boolean(action.isOn(here))) : null,
        title, 'aria-label': title,
        onclick: async () => {
          close();
          await action.run(here);
        },
      }, icon(typeof action.icon === 'function' ? action.icon(here) : action.icon));
    }));

    bar.hidden = false;
    paintSelection(rangeOf(here));
    place(anchor);
  }

  function rangeOf({ verse, to }) {
    const out = [];
    for (let v = verse; v <= (to ?? verse); v += 1) out.push(v);
    return out;
  }

  function place(anchor) {
    const rect = anchor.getBoundingClientRect();
    const width = bar.offsetWidth;
    const left = Math.min(Math.max(rect.left - 6, 8), window.innerWidth - width - 8);
    const below = rect.bottom + 6;
    const above = rect.top - bar.offsetHeight - 6;
    const fitsBelow = below + bar.offsetHeight < window.innerHeight - 8;
    bar.style.left = `${left}px`;
    bar.style.top = `${fitsBelow ? below : Math.max(above, 8)}px`;
  }

  return { element: bar, show, close };
}
