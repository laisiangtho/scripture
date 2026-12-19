/**
 * Search, as a phone has it.
 *
 * The pane is one page in four states, kept on `data-phase`:
 *
 *   home     nothing asked: what was saved, what was asked lately, what can be asked
 *   focus    the field taken, nothing typed: where to look, and the recent ones to remove
 *   typing   something typed: a passage to go to, words that finish it, the first verses
 *   results  asked: what it searches as chips, how many and where, the verses by book
 *
 * The desktop pane is untouched: everything here is built beside it and shown
 * only on a phone (phone.css), and the scan, the scope and the record of what
 * is searched stay the pane's own (index.js), reached through `host`.
 *
 * What was asked lately and what was saved stay on this device: they are kept
 * in the browser's own storage, not in the records that may one day be synced.
 * Where that storage is refused (a private window), they last for the session.
 */

import { fill, h } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { L } from '../../shell/i18n.js';
import { createLookup, parsePassageQuery, passageOf } from '../../core/lookup.js';
import { strongsQuery } from '../../core/search.js';

const RECENT = 'lai.search.recent';
const SAVED = 'lai.search.saved';
const RECENT_MAX = 12;
const SUGGEST_MS = 180;
/** Rows read for suggestions: enough to say which words follow, and the first few verses. */
const SUGGEST_ROWS = 60;

/** A list kept on this device, or for the session where storage is refused. */
function kept(key) {
  let held = null;
  const read = () => {
    if (held) return held;
    try {
      const value = JSON.parse(localStorage.getItem(key) ?? '[]');
      held = Array.isArray(value) ? value.filter((e) => e && typeof e.q === 'string' && e.q.trim()) : [];
    } catch {
      held = [];
    }
    return held;
  };
  return {
    get: read,
    set(list) {
      held = list;
      try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* kept for this session only */ }
    },
  };
}

/** A testament by its own word, in the language of the app (the canon names it in English). */
const testamentName = (t, short = false) => (t.id === 1 ? L(short ? 'srch.otShort' : 'srch.ot') : t.id === 2 ? L(short ? 'srch.ntShort' : 'srch.nt') : t.name);

const sameList = (a, b) => (a ?? []).length === (b ?? []).length && (a ?? []).every((x) => (b ?? []).includes(x));
/** One search is another when it asks the same thing of the same books the same way. */
const sameSearch = (a, b) => a.q.trim().toLowerCase() === b.q.trim().toLowerCase()
  && (a.mode ?? 'terms') === (b.mode ?? 'terms') && Boolean(a.matchCase) === Boolean(b.matchCase)
  && sameList(a.books, b.books) && sameList(a.translations, b.translations);

/**
 * @param {object} host what the pane lends: its elements, its state, its scan
 */
export function phoneSearch(host) {
  const { pane, input, field, top, shell, store, category, search, state } = host;
  const recent = kept(RECENT);
  const saved = kept(SAVED);
  const on = () => shell.phone?.on === true;
  const ws = shell.workspace;
  // The bar of books stays in sight just under the field, which stays too:
  // how tall the field's row is, kept for the stylesheet (--sp-top-h).
  new ResizeObserver(() => pane.style.setProperty('--sp-top-h', `${top.offsetHeight}px`)).observe(top);

  // ---- a press that leaves the keyboard up -------------------------------------
  // The field keeps the focus while these are pressed: a mouse's press is held
  // back at mousedown; a finger's tap is taken at touchend, held back there
  // (so no click of the browser's own comes after it to take the focus) and
  // turned into the click itself. Holding back the pointerdown instead, as
  // this once did, cost the click altogether in WebKit (the press did
  // nothing). A finger that moved was scrolling, not pressing.
  const downAt = new WeakMap();
  const stay = {
    onmousedown: (e) => e.preventDefault(),
    ontouchstart: (e) => { const t = e.touches[0]; if (t) downAt.set(e.currentTarget, [t.clientX, t.clientY]); },
    ontouchend: (e) => {
      const from = downAt.get(e.currentTarget);
      downAt.delete(e.currentTarget);
      const t = e.changedTouches[0];
      if (!from || !t || Math.hypot(t.clientX - from[0], t.clientY - from[1]) > 10) return;
      if (e.cancelable) e.preventDefault();
      e.currentTarget.click();
    },
  };

  // ---- the field's own parts: clear, Cancel, save --------------------------

  const clear = h('button', {
    class: 'sp-clear', type: 'button', 'aria-label': L('srch.clearField'), title: L('srch.clearField'),
    ...stay,
    onclick: () => { input.value = ''; input.focus(); phase(); },
  }, h('span', {}, icon('x')));
  field.insertBefore(clear, input.nextSibling);

  /** The query as it stood when the field was taken: Cancel puts it back. */
  let before = '';
  let cancelling = false;
  let leaving = null;
  const cancel = h('button', {
    class: 'sp-cancel', type: 'button',
    ...stay,
    onclick: () => {
      // Whatever the field's leaving was about to decide, this decides it.
      clearTimeout(leaving);
      cancelling = true;
      input.value = before;
      input.blur();
      cancelling = false;
      phase();
    },
  }, L('cmd.cancel'));

  const star = h('button', {
    class: 'sp-star', type: 'button', 'aria-pressed': 'false',
    onclick: () => toggleSaved(),
  }, icon('star'));
  top.append(cancel, star);

  // ---- what is searched, as chips ------------------------------------------

  const chips = h('div', { class: 'sp-chips' });

  function whereLabel() {
    const { books } = host.get();
    if (!books) return L('find.wholeBible');
    for (const t of category.testaments) {
      const ids = category.books.filter((b) => b.testament === t.id).map((b) => b.id);
      if (sameList(ids, books)) return testamentName(t);
    }
    if (books.length === 1) return ws.bookName(books[0]);
    return L('find.booksChosen', { n: books.length });
  }

  async function paintChips() {
    const { installed, active } = await host.scope();
    const { mode, matchCase } = host.get();
    const short = (id) => installed.find((t) => t.identify === id)?.info.shortname ?? id;
    const tr = active.length ? `${short(active[0])}${active.length > 1 ? ` +${active.length - 1}` : ''}` : '–';
    const asked = pane.dataset.phase === 'results';
    const chip = (label, onclick, extra = {}) => h('button', { class: 'sp-chip', type: 'button', onclick, ...extra }, label);
    fill(chips,
      chip([h('span', {}, tr), icon('chev')], () => host.openScope(), { 'aria-haspopup': 'dialog', title: L('srch.searchIn') }),
      chip([h('span', {}, whereLabel()), icon('chev')], () => host.openScope(), { 'aria-haspopup': 'dialog', title: L('srch.searchIn') }),
      asked && mode !== 'regex' ? chip(L('val.wholeWord'), () => host.set({ mode: mode === 'word' ? 'terms' : 'word' }), { 'aria-pressed': String(mode === 'word') }) : null,
      asked && mode === 'regex' ? chip(L('val.regex'), () => host.set({ mode: 'terms' }), { 'aria-pressed': 'true' }) : null,
      asked ? chip('Aa', () => host.set({ matchCase: !matchCase }), { 'aria-pressed': String(matchCase), 'aria-label': L('find.matchCase'), title: L('find.matchCase') }) : null);
  }

  // ---- the four states ------------------------------------------------------

  const home = h('div', { class: 'sp-home' });
  const focusPart = h('div', { class: 'sp-focus' });
  const suggestPart = h('div', { class: 'sp-suggest' });
  const summary = h('div', { class: 'sp-sum' });
  const index = h('nav', { class: 'sp-index', 'aria-label': L('find.books') });
  const list = h('div', { class: 'sp-list' });
  const results = h('div', { class: 'sp-results' }, h('div', { class: 'sp-side' }, summary, index), list);

  /** Which state the page is in, from the field and from what was last asked. */
  function phase() {
    const focused = document.activeElement === input || taking;
    const typed = input.value.trim();
    const next = focused ? (typed ? 'typing' : 'focus') : host.ran() ? 'results' : 'home';
    const was = pane.dataset.phase;
    pane.dataset.phase = next;
    clear.hidden = !input.value;
    if (next !== was) {
      if (next === 'home') paintHome();
      if (next === 'focus') paintFocus();
      if (next === 'results' || next === 'home') paintChips();
    }
    if (next === 'typing') scheduleSuggest();
    paintStar();
  }

  /**
   * The page made ready for the field before the field is taken: at its top,
   * in its focused shape (the tabs aside, the field where it will stay).
   *
   * The order matters on iOS. The system places the caret as the field is
   * focused and then moves it with the content of the box that scrolls; the
   * field itself is held in place (sticky), so a scroll after the focus left
   * the caret below the field, by as far as the page had been scrolled.
   * Ready first, focused after, the caret is placed where it stays.
   */
  const scroller = () => pane.closest('.pane-body, .leaf-scroll');
  let taking = false;
  function ready() {
    if (!on() || document.activeElement === input) return;
    before = host.ran();
    cancelling = false;
    taking = true;
    const box = scroller();
    if (box && box.scrollTop) box.scrollTop = 0;
    phase();
    void pane.offsetHeight; // laid out now, before the focus
  }
  // A press on the field: made ready as the finger lifts, then focused by
  // hand (a focus the browser makes itself comes before the page is ready).
  field.addEventListener('touchend', (event) => {
    if (!on() || document.activeElement === input || event.target.closest('.sp-clear, button')) return;
    if (event.cancelable) event.preventDefault();
    ready();
    input.focus();
    // Focused by hand, the caret goes where a search field's does: after
    // what is in it, ready to add to it.
    const n = input.value.length;
    input.setSelectionRange(n, n);
  });
  field.addEventListener('mousedown', () => ready());

  input.addEventListener('focus', () => {
    if (!on()) return;
    // Focused some other way (a key, a screen reader, the code): made ready now.
    if (!taking) ready();
    taking = false;
    phase();
    // The caret is placed by the system as the field is taken, before the
    // page has settled: the field moving up, the keyboard arriving, iOS
    // scrolling the view to show the field (on its side, always). Each time
    // the visible part of the page moves while the field is held, the page
    // is put back at the top and the caret placed again: by laying its text
    // out again, as a key pressed would (setting the selection alone left it
    // where it was). The iOS shell holds the view at the top as well.
    seatCaret();
    requestAnimationFrame(() => requestAnimationFrame(seatCaret));
    viewport?.addEventListener('resize', settle);
    viewport?.addEventListener('scroll', settle);
    // The box under the field scrolled while it is held (the list moved by
    // the finger): the caret is placed again once the list is at rest, never
    // while it moves. A focused field's caret set during a scroll makes iOS
    // (and Android) bring the caret back into view, which undoes the scroll
    // as it happens: the list would not move under the finger at all.
    scroller()?.addEventListener('scroll', settleAtRest, { passive: true });
  });
  const viewport = window.visualViewport;
  let settling = 0;
  function seatCaret() {
    if (document.activeElement !== input) return;
    if (window.scrollY || document.documentElement.scrollTop || document.body.scrollTop) window.scrollTo(0, 0);
    // Moved away and back, so the system hears of a change and draws it anew.
    const value = input.value;
    const at = input.selectionEnd ?? value.length;
    input.value = `${value}\u200b`;
    input.setSelectionRange(value.length + 1, value.length + 1);
    input.value = value;
    input.setSelectionRange(at, at);
  }
  function settle() {
    cancelAnimationFrame(settling);
    settling = requestAnimationFrame(seatCaret);
  }
  let resting = 0;
  function settleAtRest() {
    clearTimeout(resting);
    resting = setTimeout(settle, 220);
  }
  input.addEventListener('blur', () => {
    taking = false;
    viewport?.removeEventListener('resize', settle);
    viewport?.removeEventListener('scroll', settle);
    scroller()?.removeEventListener('scroll', settleAtRest);
    clearTimeout(resting);
  });
  input.addEventListener('blur', () => {
    if (!on()) return;
    // Let a press on a suggestion land first: it decides where the page goes.
    clearTimeout(leaving);
    leaving = setTimeout(() => {
      if (document.activeElement === input || cancelling) return;
      const typed = input.value.trim();
      if (!cancelling && typed && typed !== host.ran()) { submit(); return; }
      if (!cancelling && !typed && host.ran()) host.clearResults();
      cancelling = false;
      phase();
    }, 160);
  });
  input.addEventListener('input', () => { if (on()) phase(); });

  /** Asked: what the field says, kept as a recent one, the keyboard put away. */
  function submit(text = input.value) {
    const q = text.trim();
    input.value = q;
    if (!q) return;
    remember(q);
    cancelling = true;
    input.blur();
    host.run().finally(() => { cancelling = false; phase(); });
    phase();
  }
  input.addEventListener('keydown', (event) => {
    if (!on() || event.key !== 'Enter') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    submit();
  }, true);

  // ---- recent and saved -----------------------------------------------------

  function entry(q) {
    const { mode, matchCase, translations, books } = host.get();
    return { q, mode, matchCase, translations, books, at: Date.now() };
  }
  function remember(q) {
    const one = entry(q);
    recent.set([one, ...recent.get().filter((e) => e.q.trim().toLowerCase() !== q.toLowerCase())].slice(0, RECENT_MAX));
  }
  function forget(one) {
    recent.set(recent.get().filter((e) => e !== one));
    repaint();
  }
  const isSaved = () => {
    const q = host.ran();
    return Boolean(q) && saved.get().some((e) => sameSearch(e, entry(q)));
  };
  function paintStar() {
    const yes = isSaved();
    star.setAttribute('aria-pressed', String(yes));
    fill(star, icon(yes ? 'star-fill' : 'star'));
    star.setAttribute('aria-label', yes ? L('srch.unsave') : L('srch.save'));
    star.title = star.getAttribute('aria-label');
  }
  function toggleSaved() {
    const q = host.ran();
    if (!q) return;
    const one = { ...entry(q), n: host.counts()?.verses ?? null };
    const was = saved.get();
    const held = was.find((e) => sameSearch(e, one));
    saved.set(held ? was.filter((e) => e !== held) : [one, ...was]);
    paintStar();
    shell.notify(held ? L('srch.unsavedNote') : L('srch.savedNote'), 'ok', {
      about: 'search-saved',
      action: { label: L('cmd.undo'), run: () => { saved.set(was); paintStar(); repaint(); } },
    });
  }
  function unsave(one) {
    const was = saved.get();
    saved.set(was.filter((e) => e !== one));
    repaint();
    paintStar();
    shell.notify(L('srch.unsavedNote'), 'ok', {
      about: 'search-saved',
      action: { label: L('cmd.undo'), run: () => { saved.set(was); repaint(); paintStar(); } },
    });
  }

  /** A search kept, asked again as it was kept: its words, its books, its way of matching. */
  async function ask(one) {
    await host.set({ mode: one.mode ?? 'terms', matchCase: Boolean(one.matchCase), translations: one.translations ?? [], books: one.books ?? null }, { quiet: true });
    submit(one.q);
  }

  function repaint() {
    if (pane.dataset.phase === 'home') paintHome();
    if (pane.dataset.phase === 'focus') paintFocus();
  }

  // ---- home -------------------------------------------------------------------

  let editing = false;
  function scopeLine(one) {
    const where = !one.books ? L('find.wholeBible')
      : (() => { const t = category.testaments.find((x) => sameList(category.books.filter((b) => b.testament === x.id).map((b) => b.id), one.books)); return t ? testamentName(t) : null; })()
        ?? (one.books.length === 1 ? ws.bookName(one.books[0]) : L('find.booksChosen', { n: one.books.length }));
    const how = one.mode === 'word' ? L('val.wholeWord') : one.mode === 'regex' ? L('val.regex') : null;
    const n = Number.isInteger(one.n) ? L('find.verses', { n: one.n }) : null;
    return [strongsQuery(one.q) ? L('srch.strongs') : null, where, how, n].filter(Boolean).join(' · ');
  }

  /** A saved one: pressed, it is asked again; slid to the left, it can be removed. */
  function savedRow(one) {
    const mark = strongsQuery(one.q)
      ? h('span', { class: 'sp-mark is-code' }, one.q.trim()[0].toUpperCase())
      : h('span', { class: 'sp-mark' }, icon('star-fill'));
    const face = h('button', { class: 'sp-row-face', type: 'button', onclick: () => { if (!slid && !editing) ask(one); } },
      mark,
      h('span', { class: 'sp-row-t' }, h('span', { class: 'sp-row-q', dir: 'auto' }, one.q), h('span', { class: 'sp-row-s' }, scopeLine(one))),
      icon('chev'));
    const remove = h('button', { class: 'sp-row-del', type: 'button', onclick: () => unsave(one) }, icon('trash'), L('srch.remove'));
    const row = h('div', { class: 'sp-row is-saved' }, remove, face);
    let slid = false;
    swipe(row, face, (open) => { slid = open; });
    return row;
  }

  function paintHome() {
    const keep = saved.get();
    const lately = recent.get();
    const john = 43;
    fill(home,
      keep.length ? h('section', { class: 'sp-sec' },
        h('div', { class: 'sp-sec-h' },
          h('h2', {}, L('srch.savedH')),
          h('button', {
            class: 'sp-link', type: 'button',
            onclick: (e) => { editing = !editing; home.classList.toggle('is-editing', editing); e.currentTarget.textContent = editing ? L('cmd.done') : L('cmd.edit'); },
          }, editing ? L('cmd.done') : L('cmd.edit'))),
        h('div', { class: 'sp-card' }, keep.map(savedRow)),
        h('p', { class: 'sp-note' }, L('srch.deviceOnly'))) : null,
      lately.length ? h('section', { class: 'sp-sec' },
        h('div', { class: 'sp-sec-h' },
          h('h2', {}, L('srch.recentH')),
          h('button', { class: 'sp-link', type: 'button', onclick: () => { recent.set([]); paintHome(); } }, L('cmd.clear'))),
        h('div', { class: 'sp-pills' }, lately.map((one) => h('button', { class: 'sp-pill', type: 'button', dir: 'auto', onclick: () => ask(one) }, icon('clock'), one.q)))) : null,
      h('section', { class: 'sp-sec' },
        h('h2', {}, L('srch.tryH')),
        h('div', { class: 'sp-tries' },
          tryCard(`${ws.bookName(john)} 3:16`, L('srch.tryPassage'), () => { input.focus(); input.value = `${ws.bookName(john)} 3:16`; phase(); }),
          tryCard('H430', L('srch.tryStrongs'), () => submit('H430')))));
    home.classList.toggle('is-editing', editing && keep.length > 0);
  }
  const tryCard = (q, sub, onclick) => h('button', { class: 'sp-try', type: 'button', onclick },
    h('span', { class: 'sp-try-q', dir: 'auto' }, q), h('span', { class: 'sp-try-s' }, sub));

  // ---- focus: where to look, and what was asked lately ------------------------

  function paintFocus() {
    const { books } = host.get();
    const here = state.get().book;
    const testament = (t) => category.books.filter((b) => b.testament === t.id).map((b) => b.id);
    const seg = (label, value) => h('button', {
      type: 'button', 'aria-pressed': String(value === null ? books === null : sameList(value, books)),
      ...stay,
      onclick: () => { host.set({ books: value }, { quiet: true }).then(() => paintFocus()); },
    }, label);
    const lately = recent.get();
    const keep = saved.get();
    fill(focusPart,
      h('div', { class: 'rp-seg sp-where', role: 'group', 'aria-label': L('srch.where') },
        seg(L('find.wholeBible'), null),
        ...category.testaments.map((t) => seg(testamentName(t, true), testament(t))),
        seg(ws.bookName(here), [here])),
      lately.length ? h('section', { class: 'sp-sec' },
        h('div', { class: 'sp-sec-h is-small' },
          h('h2', {}, L('srch.recentH')),
          h('button', { class: 'sp-link', type: 'button', ...stay, onclick: () => { recent.set([]); paintFocus(); } }, L('cmd.clear'))),
        h('div', { class: 'sp-card' }, lately.map((one) => h('div', { class: 'sp-line' },
          icon('clock'),
          h('button', { class: 'sp-line-q', type: 'button', dir: 'auto', ...stay, onclick: () => ask(one) }, one.q),
          h('button', {
            class: 'sp-line-x', type: 'button', 'aria-label': `${L('srch.remove')} — ${one.q}`,
            ...stay, onclick: () => forget(one),
          }, icon('x')))))) : null,
      keep.length ? h('section', { class: 'sp-sec' },
        h('div', { class: 'sp-sec-h is-small' }, h('h2', {}, L('srch.savedH'))),
        h('div', { class: 'sp-pills' }, keep.map((one) => h('button', {
          class: 'sp-pill is-saved', type: 'button', dir: 'auto', ...stay, onclick: () => ask(one),
        }, icon('star-fill'), one.q)))) : null);
  }

  // ---- typing: suggestions --------------------------------------------------

  let suggestTimer = null;
  let suggestRun = 0;
  function scheduleSuggest() {
    clearTimeout(suggestTimer);
    suggestTimer = setTimeout(() => { suggest().catch(() => { /* a suggestion is not worth a message */ }); }, SUGGEST_MS);
  }

  const lookup = () => createLookup({
    category, resolver: ws.resolver(), bookName: (id) => ws.bookName(id), digits: ws.digits(),
  });

  /** What was typed, read as a passage: the places it could name, nearest first. */
  function passages(text) {
    const looked = lookup();
    const query = parsePassageQuery(text, looked);
    if (!query) return [];
    return query.books.slice(0, 3).map((book) => passageOf(query, book, looked));
  }
  const refOf = (p) => `${ws.bookName(p.book)} ${ws.number(p.chapter)}${p.verse ? `:${ws.number(p.verse)}${p.to ? `–${ws.number(p.to)}` : ''}` : ''}`;
  const goTo = (p) => {
    remember(input.value.trim());
    cancelling = true;
    input.blur();
    if (p.verse) shell.openVerse(p.book, p.chapter, p.verse); else ws.openChapter(p.book, p.chapter);
  };


  async function suggest() {
    const typed = input.value.trim();
    if (pane.dataset.phase !== 'typing' || !typed) return;
    const mine = ++suggestRun;
    const parts = [];

    // A passage first: it is somewhere to go, not something to look for.
    const places = passages(typed);
    if (places.length) {
      const [first, ...others] = places;
      const translation = state.get().translation;
      const verses = translation ? await store.getChapter(translation, first.book, first.chapter).catch(() => null) : null;
      if (mine !== suggestRun) return;
      const text = first.verse && verses?.[first.verse]?.text;
      parts.push(h('h2', { class: 'sp-sub' }, L('srch.goTo')),
        h('button', { class: 'sp-goto', type: 'button', ...stay, onclick: () => goTo(first) },
          h('span', { class: 'sp-goto-h' },
            h('span', { class: 'sp-goto-mark' }, icon('book-open')),
            h('span', { class: 'sp-goto-t' }, h('span', { class: 'sp-goto-ref' }, refOf(first)), h('span', { class: 'sp-goto-tr' }, ws.primaryName())),
            icon('chev')),
          text ? h('span', { class: 'sp-goto-text', lang: ws.lang() }, text) : null),
        h('div', { class: 'sp-card sp-places' },
          first.verse ? placeRow({ ...first, verse: null, to: null }, L('srch.wholeChapter')) : null,
          ...others.map((p) => placeRow(p))));
    }

    // A Strong's number is a search of its own kind.
    const code = strongsQuery(typed);
    if (code) {
      parts.push(h('div', { class: 'sp-card' },
        h('button', { class: 'sp-line sp-line-go', type: 'button', ...stay, onclick: () => submit(typed) },
          h('span', { class: 'sp-mark is-code' }, typed[0].toUpperCase()),
          h('span', { class: 'sp-line-q' }, typed.toUpperCase(), h('span', { class: 'sp-dim' }, ` · ${L('srch.strongs')}`)),
          icon('chev'))));
    }

    // Then the words: what follows them most often, and the first verses.
    const { active } = await host.scope();
    if (mine !== suggestRun) return;
    let rows = [];
    let total = null;
    // "gen 1:3" is a place, not words to look for.
    const placeOnly = places.length > 0 && /\d/.test(typed);
    if (active.length && !host.running() && !placeOnly && (code || typed.length >= 2)) {
      try {
        const done = await search.run({
          query: typed, translations: active, books: host.get().books, limit: SUGGEST_ROWS,
          options: { mode: host.get().mode, matchCase: host.get().matchCase },
          onBatch: (batch) => { rows.push(...batch); },
        });
        if (done.cancelled || mine !== suggestRun) return;
        total = done.verses;
        rows = rows.slice(0, SUGGEST_ROWS);
      } catch {
        rows = [];
      }
    }
    if (mine !== suggestRun) return;

    const following = code || host.get().mode === 'regex' || typed.includes('"') ? [] : completions(typed, rows, total);
    if (following.length) {
      parts.push(h('div', { class: 'sp-card sp-words' }, following.map((c) => h('button', {
        class: 'sp-line sp-line-go', type: 'button', ...stay, onclick: () => submit(c.q),
      }, icon('search'),
      h('span', { class: 'sp-line-q', dir: 'auto' }, typed, h('b', {}, c.rest)),
      c.n ? h('span', { class: 'sp-dim' }, L('find.verses', { n: c.n })) : null,
      h('span', { class: 'sp-fill', 'aria-hidden': 'true' }, icon('arrow-up-left'))))));
    }
    if (rows.length) {
      parts.push(
        h('div', { class: 'sp-sub-row' },
          h('h2', { class: 'sp-sub' }, L('srch.verses')),
          h('span', { class: 'sp-dim' }, total ? L('find.verses', { n: total }) : '')),
        h('div', { class: 'sp-card sp-peek' }, rows.slice(0, 3).map((row) => h('button', {
          class: 'sp-peek-v', type: 'button', ...stay,
          onclick: () => { remember(typed); cancelling = true; input.blur(); shell.openVerse(row.book, row.chapter, row.verse); },
        },
        h('span', { class: 'sp-peek-ref' }, ws.refLabel(row.book, row.chapter, row.verse)),
        h('span', { class: 'sp-peek-t', lang: ws.lang() }, clip(row.before, 48), h('mark', {}, row.hit), row.after)))),
        h('button', { class: 'sp-all', type: 'button', ...stay, onclick: () => submit(typed) }, L('srch.seeAll'), icon('chev')));
    }
    fill(suggestPart, ...parts);
  }

  const placeRow = (p, sub = null) => h('button', { class: 'sp-line sp-line-go', type: 'button', ...stay, onclick: () => goTo(p) },
    icon('book-open'), h('span', { class: 'sp-line-q' }, refOf(p), sub ? h('span', { class: 'sp-dim' }, ` · ${sub}`) : null));

  /** The start of a verse cut to its last words before the match. */
  function clip(text, most) {
    if (text.length <= most) return text;
    const cut = text.slice(-most);
    const space = cut.indexOf(' ');
    return `…${space > 0 && space < 16 ? cut.slice(space) : cut}`;
  }

  /**
   * The word that most often comes next, from the verses read: "love one"
   * → "love one another". Counted only over what was read, so the number is
   * said only when every verse was read.
   */
  function completions(typed, rows, total) {
    const lower = typed.toLowerCase();
    const next = new Map();
    for (const row of rows) {
      // Where the words stand together, as typed, in the verse.
      const text = `${row.before}${row.hit}${row.after}`;
      const at = text.toLowerCase().indexOf(lower);
      if (at < 0) continue;
      const word = /^[\s,;:.!?]*([\p{L}\p{M}'’-]+)/u.exec(text.slice(at + lower.length))?.[1];
      if (!word) continue;
      const key = word.toLowerCase();
      next.set(key, { word: key, n: (next.get(key)?.n ?? 0) + 1 });
    }
    const all = total !== null && total <= rows.length;
    return [...next.values()]
      .filter((c) => c.n >= 2)
      .sort((a, b) => b.n - a.n)
      .slice(0, 2)
      // Asked as a phrase: the words together, in that order.
      .map((c) => ({ q: `"${typed} ${c.word}"`, rest: ` ${c.word}`, n: all ? c.n : null }));
  }

  // ---- results ------------------------------------------------------------

  /**
   * The verses by book: each book a heading and its verses as one card. A
   * book with more verses than were read waits shut until it is opened,
   * which reads it on its own (the pane's `fillBook`).
   */
  function paintResults({ found, shape, counts, running, many, isOpen }) {
    const order = shape.size ? [...shape.keys()].sort((a, b) => a - b) : [...found.keys()].sort((a, b) => a - b);
    const verses = counts?.verses ?? 0;
    const bookCount = counts?.books ?? order.length;
    fill(summary,
      verses ? h('p', { class: 'sp-sum-t' },
        h('b', {}, L('find.verses', { n: verses })), ' ', h('span', {}, L('find.inBooks', { n: bookCount })),
        running ? h('span', { class: 'sp-dim' }, ` · ${L('msg.searching')}`) : null) : null,
      verses && order.length > 1 ? scrubber(order.map((id) => ({ id, n: shape.get(id)?.verses ?? found.get(id)?.size ?? 1 }))) : null);
    fill(index, order.map((id) => h('button', {
      class: 'sp-index-b', type: 'button', dataset: { book: String(id) },
      onclick: () => { host.openBook(id); requestAnimationFrame(() => list.querySelector(`[data-book="${id}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })); },
    }, h('span', { lang: ws.lang() }, ws.bookName(id)), h('span', { class: 'sp-dim' }, ws.number(shape.get(id)?.verses ?? 0)))));

    fill(list, order.map((id) => {
      const chapters = found.get(id) ?? new Map();
      const n = shape.get(id)?.verses ?? [...chapters.values()].reduce((sum, rows) => sum + rows.length, 0);
      const open = isOpen(id);
      const rows = [...chapters.entries()].sort((a, b) => a[0] - b[0]).flatMap(([, list]) => list);
      return h('section', { class: `sp-book${open ? ' is-open' : ''}`, dataset: { book: String(id) } },
        h('button', { class: 'sp-book-h', type: 'button', 'aria-expanded': String(open), onclick: () => host.toggleBook(id) },
          h('h2', { lang: ws.lang() }, ws.bookName(id)),
          h('span', { class: 'sp-dim' }, L('find.verses', { n })),
          icon('chev')),
        open ? h('div', { class: 'sp-card' }, rows.length
          ? rows.map((row) => h('button', {
            class: 'sp-v', type: 'button', title: ws.englishRef(row.book, row.chapter, row.verse),
            onclick: () => shell.openVerse(row.book, row.chapter, row.verse),
          },
          h('span', { class: 'sp-v-ref' }, `${ws.number(row.chapter)}:${ws.number(row.verse)}${row.merge ? `–${ws.number(row.merge)}` : ''}`),
          h('span', { class: 'sp-v-t', lang: ws.lang() }, many ? h('span', { class: 'sp-v-tr' }, row.identify) : null, row.before, h('mark', {}, row.hit), row.after)))
          : h('p', { class: 'sp-loading' }, L('msg.searching'))) : null);
    }));
  }

  // ---- the bar of books, a way through them ---------------------------------

  /**
   * Where the verses are, book by book, each as wide as its share; and a way
   * through them, as the letters down the side of a phone's contacts are.
   * A finger pressed on it and moved along takes the list to the book under
   * it, a bubble over the finger naming the book and its verses; letting go
   * leaves the list there. A pointer that hovers names the book, and a press
   * goes to it; the arrow keys go from book to book.
   * @param {{ id: number, n: number }[]} books
   */
  function scrubber(books) {
    const bar = h('div', {
      class: 'sp-bar', role: 'slider', tabindex: '0', 'data-noswipe': '',
      'aria-label': L('find.jumpBook'), 'aria-valuemin': '0', 'aria-valuemax': String(books.length - 1), 'aria-valuenow': '0',
      'aria-valuetext': ws.bookName(books[0].id),
    }, books.map(({ id, n }, i) => h('span', { class: i % 2 ? 'is-b' : 'is-a', dataset: { book: String(id) }, style: { flexGrow: String(n) } })));
    // A bubble left by the bar this one takes the place of (drawn again with a
    // finger still on it, its pointerup never came).
    for (const old of document.querySelectorAll('body > .sp-bubble')) old.remove();
    const bubble = h('div', { class: 'sp-bubble', hidden: true, 'aria-hidden': 'true' });
    /** The part lit (-1: none), and the book last gone to, which the keys step from. */
    let at = -1;
    let cur = 0;
    let held = false;
    let fading = 0;
    const rtl = () => getComputedStyle(bar).direction === 'rtl';

    // The part under x, or the nearest to it: by where each is, not by their
    // order, which runs the other way in a right-to-left page.
    const indexAt = (x) => {
      let best = 0;
      let gap = Infinity;
      for (const [i, part] of [...bar.children].entries()) {
        const r = part.getBoundingClientRect();
        const d = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
        if (d < gap) { gap = d; best = i; }
      }
      return best;
    };
    const name = (i) => {
      if (!bar.isConnected) { bubble.remove(); return; }
      const { id, n } = books[i];
      fill(bubble, h('b', { lang: ws.lang() }, ws.bookName(id)), h('span', {}, L('find.verses', { n })));
      const part = bar.children[i].getBoundingClientRect();
      const box = bar.getBoundingClientRect();
      // Over everything, the field's row too: it is the body's, not the bar's.
      if (!bubble.isConnected) document.body.append(bubble);
      bubble.hidden = false;
      clearTimeout(fading);
      bubble.classList.remove('is-gone');
      const width = bubble.offsetWidth;
      const middle = part.left + part.width / 2;
      bubble.style.left = `${Math.round(Math.max(8, Math.min(window.innerWidth - width - 8, middle - width / 2)))}px`;
      bubble.style.top = `${Math.round(box.top - bubble.offsetHeight - 10)}px`;
    };
    const go = (i, { jump = true } = {}) => {
      if (i === at) return;
      at = i;
      if (jump) cur = i;
      for (const [k, part] of [...bar.children].entries()) part.classList.toggle('is-on', k === i);
      bar.setAttribute('aria-valuenow', String(i));
      bar.setAttribute('aria-valuetext', ws.bookName(books[i].id));
      if (!jump) return;
      // At once, not smoothly: the list follows the finger. The book's
      // heading is put just under the bar, which stays where it is.
      // Twice: the bar itself rises to where it is held as the list first moves.
      const book = list.querySelector(`[data-book="${books[i].id}"]`);
      const box = scroller();
      for (let pass = 0; book && box && pass < 2; pass += 1) box.scrollTop += book.getBoundingClientRect().top - bar.getBoundingClientRect().bottom - 12;
      if (held) navigator.vibrate?.(6);
    };
    const letGo = () => {
      held = false;
      for (const part of bar.children) part.classList.remove('is-on');
      at = -1;
      bubble.classList.add('is-gone');
      fading = setTimeout(() => { bubble.hidden = true; bubble.remove(); }, 260);
    };

    bar.addEventListener('pointerdown', (event) => {
      if (event.button > 0) return;
      event.preventDefault();
      held = true;
      bar.setPointerCapture(event.pointerId);
      const i = indexAt(event.clientX);
      go(i);
      name(i);
    });
    bar.addEventListener('pointermove', (event) => {
      const i = indexAt(event.clientX);
      if (held) go(i);
      else if (event.pointerType === 'mouse') go(i, { jump: false });
      else return;
      name(i);
    });
    bar.addEventListener('pointerup', letGo);
    bar.addEventListener('pointercancel', letGo);
    bar.addEventListener('pointerleave', () => { if (!held) letGo(); });
    bar.addEventListener('keydown', (event) => {
      // Left and right follow the page's direction; from the book last gone to.
      const side = rtl() ? -1 : 1;
      const step = { ArrowRight: side, ArrowDown: 1, ArrowLeft: -side, ArrowUp: -1 }[event.key];
      const to = event.key === 'Home' ? 0 : event.key === 'End' ? books.length - 1 : step ? Math.max(0, Math.min(books.length - 1, cur + step)) : null;
      if (to === null) return;
      event.preventDefault();
      go(to);
      name(to);
    });
    bar.addEventListener('blur', letGo);
    return bar;
  }

  // ---- a row slid to the left shows Remove ----------------------------------

  function swipe(row, face, onOpen) {
    const WIDE = 92;
    let start = null;
    let open = false;
    const set = (x, animate) => {
      face.style.transition = animate ? 'transform .28s cubic-bezier(.2, .8, .2, 1)' : 'none';
      face.style.transform = x ? `translateX(${x}px)` : '';
    };
    const rtl = () => getComputedStyle(row).direction === 'rtl';
    face.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY, from: open ? -WIDE : 0, decided: null };
    }, { passive: true });
    face.addEventListener('touchmove', (e) => {
      if (!start) return;
      const t = e.touches[0];
      const dx = (t.clientX - start.x) * (rtl() ? -1 : 1);
      const dy = t.clientY - start.y;
      if (start.decided === null && Math.hypot(dx, dy) > 8) start.decided = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (start.decided !== 'x') return;
      e.preventDefault();
      const x = Math.min(0, Math.max(-WIDE * 1.4, start.from + dx));
      set(x * (rtl() ? -1 : 1), false);
    }, { passive: false });
    face.addEventListener('touchend', (e) => {
      if (!start || start.decided !== 'x') { start = null; return; }
      const t = e.changedTouches[0];
      const dx = (t.clientX - start.x) * (rtl() ? -1 : 1);
      open = start.from + dx < -WIDE / 2;
      set(open ? -WIDE * (rtl() ? -1 : 1) : 0, true);
      start = null;
      onOpen(open);
      // A row left open closes when another is pressed.
      if (open) setTimeout(() => document.addEventListener('pointerdown', (ev) => {
        if (row.contains(ev.target)) return;
        open = false; set(0, true); onOpen(false);
      }, { once: true, capture: true }), 0);
    });
  }

  pane.append(chips, home, focusPart, suggestPart, results);
  pane.dataset.phase = 'home';
  clear.hidden = true;
  paintHome();
  paintChips();
  // The translation being read is what is searched when none is chosen.
  const offState = state.subscribe(() => { if (on()) paintChips(); });

  return {
    on,
    phase,
    paintChips,
    paintResults,
    paintStar,
    /** The query's results are gone (the field emptied): the page goes home. */
    cleared: () => { list.replaceChildren(); index.replaceChildren(); summary.replaceChildren(); },
    destroy: () => { clearTimeout(suggestTimer); offState(); },
  };
}
