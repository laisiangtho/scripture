/**
 * Workspace: tabs, reading panes (leaves), detached windows and what keeps
 * them in step.
 *
 * A tab is a chapter or a registered doc (Library, Settings). Each chapter tab
 * carries its own passage; the active one mirrors into the shared state, which
 * is what the tree, the status bar and the panes read. A chapter tab renders
 * one leaf per parallel translation, and leaves share the passage, so row
 * alignment and synchronised scrolling work off verse spans rather than pixel
 * offsets — a translation that merges 17–18 still lines up.
 */

import { alignChapter } from '../core/align.js';
import { SOURCE_FORMATS } from '../core/settings.js';
import { taggedWords } from '../core/lemmas.js';
import { mapVerse } from '../core/versification.js';
import { glossOf, lookup } from '../core/lexicon.js';
import { createResolver } from '../core/reference.js';
import { fromMarkdown, toMarkdown } from '../core/source.js';
import { localizeNumber } from '../core/translation.js';
import { h } from './dom.js';
import { wirePaneDrag, wireTabDrag } from './dragdrop.js';
import { createFloats } from './floats.js';
import { wireFades } from './fade.js';
import { bookCodes } from '../core/formats/books.js';
import { write, writerById } from '../core/formats/write.js';
import { saveText } from '../services/transfer.js';
import { icon } from './icons.js';
import { L } from './i18n.js';
import { openMenu } from './menu.js';
import { fitStrip, watchStrip } from './overflow.js';
import { chapterNote, LAYOUTS } from './reading.js';

const MAX_PANES = 4;
/** A tab showing a sidebar pane: `pane:search`. */
const PANE_TAB = 'pane:';
/** Where the reader's text-direction corrections are kept, one per translation. */
const DIR_KEY = 'direction';

export function createWorkspace(ctx, chrome) {
  const { category, registry, state, store } = ctx;
  const tabs = [];
  let activeId = null;
  let seq = 1;
  let disposeDoc = null;
  /** Which document is mounted in the workspace right now, if any. */
  let mountedDoc = null;
  /**
   * Which run of `renderPanes` is the current one.
   *
   * It awaits the store several times, and it runs on every state change — so
   * two changes in a row put two runs in flight, and the older one, finishing
   * last, replaced the newer one's work with what the state said when it
   * started. Setting a value and then opening a document is exactly that
   * shape: the document tab appeared, active and empty, because the run for
   * the previous tab landed after the run that mounted it and put the old leaf
   * back. Pressing the button a second time worked, which is what a race looks
   * like from the outside.
   */
  let renderRun = 0;
  /**
   * Where each tab was scrolled to, so coming back to it lands where it was
   * left.
   *
   * Every tab change rebuilds the workspace — a chapter's leaves are built
   * fresh and a document is unmounted and mounted again — and a new element
   * starts at the top. So the reader's place was being thrown away on the way
   * out and never had anything to come back to.
   *
   * The key carries the passage, not only the tab: stepping to the next
   * chapter in the same tab is a different thing to be looking at and belongs
   * at its beginning. One entry per pane, because a parallel column scrolls on
   * its own.
   */
  const places = new Map();
  /** Which tab the leaves now in the document belong to. */
  let shownFor = null;

  const placeKey = (tab) => (tab
    ? (tab.kind === 'chapter' ? `${tab.id}:${tab.book}:${tab.chapter}` : tab.id)
    : null);

  /** Take note of where the reader is, before the leaves holding it are replaced. */
  function rememberPlace() {
    if (!shownFor) return;
    const tops = [...chrome.panes.querySelectorAll('.leaf-scroll')].map((el) => el.scrollTop);
    if (tops.some((top) => top > 0)) places.set(shownFor, tops);
    else places.delete(shownFor);
  }

  /**
   * Put the reader back where they were. The content of a document arrives
   * after its mount — the report reads the store before it draws — so this
   * tries again for a few frames rather than once into a box that is still
   * empty, and stops as soon as it has landed.
   */
  function restorePlace(key) {
    const wanted = places.get(key);
    if (!wanted) return;
    let tries = 0;
    const apply = () => {
      const leaves = [...chrome.panes.querySelectorAll('.leaf-scroll')];
      let missed = false;
      leaves.forEach((el, i) => {
        const top = wanted[i] ?? 0;
        if (!top) return;
        if (Math.abs(el.scrollTop - top) > 1) el.scrollTop = top;
        if (Math.abs(el.scrollTop - top) > 1) missed = true;
      });
      tries += 1;
      if (missed && tries < 8) requestAnimationFrame(apply);
    };
    apply();
  }
  let pendingReveal = null;
  let revealTimer = null;
  const openTranslations = new Map(); // identify -> { meta, resolver }
  let primaryMeta = null;             // meta of pane 0, for localised book names
  let primaryResolver = null;         // its reference resolver, for wikilinks in notes

  const floats = createFloats(ctx, { render: () => render(), dockTarget: () => chrome.tabStrip });

  wireTabDrag(chrome.tabStrip, {
    // One splice on release; the strip is never rebuilt mid-drag.
    commit: (from, to) => {
      if (from === to) return;
      const [tab] = tabs.splice(from, 1);
      tabs.splice(to, 0, tab);
      activate(tab.id);
      persistTabs();
    },
    detach: (id) => detach(id),
    activate: (id) => {
      // Pressing the tab that is already active, where it is the only one on
      // screen, is how the reader reaches the rest.
      if (id === activeId && chrome.isDrawerLayout?.()) { openTabSwitcher(); return; }
      // Already in front: nothing to draw. Drawing the strip again put the
      // second press of a double-click on a new element, and Safari's engine
      // then sends no dblclick, so detaching worked only now and then there.
      if (id === activeId) return;
      activate(id);
    },
    hint: floats.hint,
  });
  wirePaneDrag(chrome.panes, { move: movePane });

  /**
   * The translation as it will be read: its stored form, with the reader's own
   * correction to the text direction applied if they made one. A file that
   * declares the wrong direction is not rare, and a reader can see it at a
   * glance while nothing but another download would otherwise change it.
   */
  async function openTranslation(identify) {
    const stored = await store.getMeta(identify);
    const override = ctx.records.get(DIR_KEY, {})?.[identify] ?? null;
    const meta = override && override !== stored.info.language.textdirection
      ? { ...stored, info: { ...stored.info, language: { ...stored.info.language, textdirection: override } } }
      : stored;
    const key = `${identify}@${meta.version}@${meta.installedAt}@${override ?? ''}`;
    const cached = openTranslations.get(identify);
    if (cached?.key === key) return cached;
    const entry = { key, meta, resolver: createResolver({ category, books: meta.books, aliases: await ctx.aliases(identify) }) };
    openTranslations.set(identify, entry);
    return entry;
  }

  /** Set, or clear with null, the reader's correction for one translation. */
  async function setDirection(identify, direction) {
    const held = { ...(ctx.records.get(DIR_KEY, {}) ?? {}) };
    if (direction) held[identify] = direction; else delete held[identify];
    await ctx.records.save(DIR_KEY, held);
    openTranslations.delete(identify);
    await render();
  }

  const directionOf = (identify) => ctx.records.get(DIR_KEY, {})?.[identify] ?? null;

  // --- tabs ---------------------------------------------------------------

  /**
   * What a tab that is not a chapter shows: a registered document, or a
   * sidebar pane moved into the workspace (`pane:<id>`), which the chrome
   * lends for as long as the tab is open. Null for a kind this build no
   * longer has.
   */
  function docFor(kind) {
    if (!kind || kind === 'chapter') return null;
    if (kind.startsWith(PANE_TAB)) {
      const id = kind.slice(PANE_TAB.length);
      const pane = registry.panes().find((p) => p.id === id);
      if (!pane) return null;
      return { id: kind, title: pane.title, icon: pane.icon, pane: true, mount: (body) => chrome.paneTabs.host(id, body) };
    }
    return registry.getDoc(kind) ?? null;
  }

  /** Show a sidebar pane in a tab of its own, or bring its tab to the front. */
  function openPaneTab(id) {
    if (!registry.panes().some((p) => p.id === id)) throw new Error(`workspace: no pane "${id}" is registered`);
    const kind = `${PANE_TAB}${id}`;
    const existing = tabs.find((t) => t.kind === kind);
    activeId = existing ? existing.id : newTab(kind).id;
    chrome.closeDrawers();
    persistTabs();
    return render();
  }

  chrome.paneTabs.connect({
    open: (id) => openPaneTab(id),
    close: (id) => { const tab = tabs.find((t) => t.kind === `${PANE_TAB}${id}`); if (tab) closeTab(tab.id); },
    isOpen: (id) => tabs.some((t) => t.kind === `${PANE_TAB}${id}`),
  });

  function newTab(kind, book, chapter) {
    const tab = { id: `t${seq++}`, kind, book, chapter };
    tabs.push(tab);
    return tab;
  }

  function activeTab() {
    return tabs.find((t) => t.id === activeId) ?? null;
  }

  function activate(id) {
    activeId = id;
    const tab = activeTab();
    // Which tab is in front is recorded before anything else, because moving to
    // a tab on another passage hands the rest of the work to the state change —
    // and that path used to return without ever writing the tab down.
    persistTabs();
    if (tab?.kind === 'chapter') {
      const { book, chapter } = state.get();
      if (tab.book !== book || tab.chapter !== chapter) { state.set({ book: tab.book, chapter: tab.chapter }); return; }
    }
    render();
  }

  function openChapter(book, chapter, { newTab: wantsNew = false } = {}) {
    const current = activeTab();
    if (wantsNew || current?.kind !== 'chapter') {
      activeId = newTab('chapter', book, chapter).id;
      persistTabs();
    }
    const here = state.get();
    if (here.book !== book || here.chapter !== chapter) { state.set({ book, chapter }); return Promise.resolve(); }
    return render();
  }

  function openDoc(id) {
    if (!registry.getDoc(id)) throw new Error(`workspace: no doc "${id}" is registered`);
    const existing = tabs.find((t) => t.kind === id);
    activeId = existing ? existing.id : newTab(id).id;
    persistTabs();
    return render();
  }

  function closeTab(id) {
    const i = tabs.findIndex((t) => t.id === id);
    if (i === -1) return;
    const [closed] = tabs.splice(i, 1);
    // A pane's tab closing is the pane going home to its sidebar.
    if (closed.kind.startsWith(PANE_TAB)) chrome.paneTabs.release(closed.kind.slice(PANE_TAB.length));
    if (activeId === id) activeId = tabs[Math.min(i, tabs.length - 1)]?.id ?? null;
    persistTabs();
    return activate(activeId ?? '');
  }

  /** Pull a tab out of the strip into a detached window. */
  function detach(id) {
    const i = tabs.findIndex((t) => t.id === id);
    if (i === -1) return;
    // A pane is one mounted thing, lent to its tab; a detached window would
    // need a second. It stays in the strip, and says so.
    if (tabs[i].kind.startsWith(PANE_TAB)) { chrome.notify(L('msg.paneNoDetach')); return; }
    const [tab] = tabs.splice(i, 1);
    if (activeId === id) activeId = tabs[Math.min(i, tabs.length - 1)]?.id ?? null;
    floats.open(tab);
    persistTabs();
  }

  /** Put a detached tab back in the strip. */
  function adopt(tab) {
    tabs.push(tab);
    activeId = tab.id;
    persistTabs();
    render();
  }

  /** The active chapter tab follows the shared passage. */
  function syncActiveTab() {
    const tab = activeTab();
    if (tab?.kind !== 'chapter') return;
    const { book, chapter } = state.get();
    if (tab.book === book && tab.chapter === chapter) return;
    tab.book = book;
    tab.chapter = chapter;
    persistTabs();
  }

  function persistTabs() {
    const snapshot = tabs.map((t) => (t.kind === 'chapter' ? { kind: 'chapter', book: t.book, chapter: t.chapter } : { kind: t.kind }));
    const index = Math.max(tabs.findIndex((t) => t.id === activeId), 0);
    const stored = state.get();
    const same = stored.tabs.length === snapshot.length
      && stored.activeTab === index
      && stored.tabs.every((t, i) => t.kind === snapshot[i].kind && t.book === snapshot[i].book && t.chapter === snapshot[i].chapter);
    if (!same) state.set({ tabs: snapshot, activeTab: index });
  }

  /**
   * Reopen tabs: the ones passed in (a chrome rebuild) or the ones from the
   * last session. Falls back to the last passage.
   */
  function restore(fromTabs, fromIndex) {
    const stored = state.get();
    // A reader who does not want last session's tabs back still wants the
    // passage they left off at, so the fallback below opens it. A chrome
    // rebuild passes its own list and is never the start of a session.
    const saved = fromTabs ?? (stored.restoreTabs === false ? [] : stored.tabs);
    const index = fromIndex ?? stored.activeTab;
    const { book, chapter } = stored;
    for (const entry of saved) {
      if (entry.kind === 'chapter') newTab('chapter', entry.book, entry.chapter);
      else if (docFor(entry.kind)) newTab(entry.kind);
    }
    if (!tabs.length) newTab('chapter', book, chapter);
    activeId = (tabs[index] ?? tabs[0]).id;
    const tab = activeTab();
    if (tab.kind === 'chapter' && (tab.book !== book || tab.chapter !== chapter)) state.set({ book: tab.book, chapter: tab.chapter });
  }

  // --- panes --------------------------------------------------------------

  async function addPane() {
    if (activeTab()?.kind !== 'chapter') { chrome.notify(L('msg.paneNeedsChapter')); return; }
    const installed = (await store.list()).map((t) => t.identify);
    const open = panesOf(state.get());
    if (open.length >= MAX_PANES) { chrome.notify(L('msg.limitPanes', { n: MAX_PANES })); return; }
    const free = installed.filter((id) => !open.includes(id));
    if (!free.length) { chrome.notify(L('msg.allOpen')); return; }
    state.set({ parallel: [...open.slice(1), free[0]] });
  }

  function closePane(index) {
    const open = panesOf(state.get());
    if (index === 0 || index >= open.length) return;
    state.set({ parallel: open.slice(1).filter((_, i) => i !== index - 1) });
  }

  function setPaneTranslation(index, identify) {
    const open = panesOf(state.get());
    if (index === 0) { state.set({ translation: identify }); return; }
    const rest = open.slice(1);
    rest[index - 1] = identify;
    state.set({ parallel: rest });
  }

  /** Reorder the panes; pane 0 is the primary translation. */
  function movePane(from, to) {
    const open = panesOf(state.get());
    if (from === to || from >= open.length || to >= open.length) return;
    const next = [...open];
    next.splice(to, 0, ...next.splice(from, 1));
    state.set({ translation: next[0], parallel: next.slice(1) });
  }

  function panesOf({ translation, parallel }) {
    return [translation, ...(parallel ?? [])].filter(Boolean);
  }

  function step(delta) {
    let { book, chapter } = state.get();
    chapter += delta;
    if (chapter < 1) {
      if (!category.hasBook(book - 1)) return;
      book -= 1;
      chapter = category.book(book).chapters;
    } else if (chapter > category.book(book).chapters) {
      if (!category.hasBook(book + 1)) return;
      book += 1;
      chapter = 1;
    }
    state.set({ book, chapter });
  }

  // --- rendering ----------------------------------------------------------

  /** Strips already being watched for a change of width. */
  const watchedStrips = new WeakSet();

  function renderTabs() {
    // More tabs than room is ordinary — a narrow window has room for one — so
    // the ones that do not fit are hidden whole and listed behind a button,
    // the same bargain a sidebar's pane strip makes. In the narrow layout this
    // button is how the reader reaches the other tabs at all.
    const more = h('button', {
      class: 'tab-more no-drag', hidden: true, 'aria-haspopup': 'menu',
      title: L('cmd.moreTabs'), 'aria-label': L('cmd.moreTabs'),
      onclick: (e) => openTabMenu(e.currentTarget),
    }, icon('more'));

    chrome.tabStrip.replaceChildren(...tabs.map((tab) => {
      const doc = docFor(tab.kind);
      const title = doc ? doc.title : `${bookLabel(tab.book)} ${localNumber(tab.chapter)}`;
      return h('div', {
        // Activation comes from the tab drag: a press that never travels is a
        // click, so a drag never costs the reader an activation.
        class: `tab${tab.id === activeId ? ' is-active' : ''}`, role: 'tab', dataset: { tab: tab.id, kind: tab.kind },
        // The label may be in a script the reader cannot read; the canon's own
        // name is always here for them.
        title: doc ? doc.title : englishRef(tab.book, tab.chapter),
        'aria-label': doc ? doc.title : englishRef(tab.book, tab.chapter),
      },
        icon(doc ? doc.icon : 'book-open'),
        h('span', { class: 't-name', lang: doc ? '' : primaryLang() }, title),
        h('button', {
          class: 't-close', title: L('cmd.closeTab'), 'aria-label': L('cmd.closeTab'),
          onclick: (e) => { e.stopPropagation(); closeTab(tab.id); },
        }, icon('x')),
        );
    }),
    more,
    h('button', {
      class: 'tab-new no-drag', title: L('cmd.newTab'), 'aria-label': L('cmd.newTab'), onclick: () => newChapterTab(),
    }, icon('plus')));
    fitTabs();
    watchStrip(chrome.tabStrip, fitTabs, watchedStrips);
  }

  function fitTabs() {
    const strip = chrome.tabStrip;
    fitStrip(strip, {
      items: [...strip.querySelectorAll('.tab')],
      more: strip.querySelector('.tab-more'),
      fixed: [strip.querySelector('.tab-new')].filter(Boolean),
    });
  }

  /**
   * Every open tab as a list, marking the ones already on the strip: a menu
   * whose contents change with the width of the window is a menu nobody can
   * learn.
   */
  function openTabMenu(anchor) {
    const shown = new Set([...chrome.tabStrip.querySelectorAll('.tab:not([hidden])')].map((el) => el.dataset.tab));
    openMenu(anchor, [
      ...tabs.map((tab) => {
        const doc = docFor(tab.kind);
        return {
          id: tab.id,
          icon: doc ? doc.icon : 'book-open',
          title: doc ? doc.title : `${bookLabel(tab.book)} ${localNumber(tab.chapter)}`,
          active: tab.id === activeId,
          quiet: shown.has(tab.id),
          run: () => activate(tab.id),
        };
      }),
      { id: 'new', icon: 'plus', title: L('cmd.newTab'), run: () => newChapterTab() },
    ]);
  }

  /** Every open tab as a list, plus a way to open or close one. */
  function openTabSwitcher() {
    const items = tabs.map((tab) => {
      const doc = docFor(tab.kind);
      return {
        id: tab.id,
        icon: doc ? doc.icon : 'book-open',
        title: doc ? doc.title : `${bookLabel(tab.book)} ${localNumber(tab.chapter)}`,
        sub: [doc ? '' : englishRef(tab.book, tab.chapter), tab.id === activeId ? L('lbl.openNow') : '']
          .filter(Boolean).join(' · '),
      };
    });
    items.push({ act: 'new', icon: 'plus', title: L('cmd.newTab') });
    if (tabs.length > 1) items.push({ act: 'close', icon: 'x', title: L('cmd.closeTab') });
    ctx.shell.pick({
      placeholder: L('ph.tabs'),
      items,
      onPick: (item) => {
        if (item.act === 'new') { newChapterTab(); return; }
        if (item.act === 'close') { if (activeId) closeTab(activeId); return; }
        activate(item.id);
      },
    });
  }

  /** A second tab on the passage in view, then the switcher to send it somewhere. */
  function newChapterTab() {
    const { book, chapter } = state.get();
    activeId = newTab('chapter', book, chapter).id;
    renderTabs();
    persistTabs();
    render();
    ctx.shell.openSwitcher(book);
  }

  /**
   * Names come from three places, in this order: the translation in front of
   * the reader, the language pack for its language, and the canon — which is
   * always English, and is therefore also what every control offers as its
   * accessible name (see `englishBook`).
   */
  const pack = () => ctx.langPacks.forMeta(primaryMeta);

  function bookLabel(book) {
    return primaryMeta?.books[book]?.name ?? pack()?.books[book]?.name ?? category.book(book).name;
  }

  /**
   * A passage as the reading names it: the book in the translation's own
   * language, the numbers in its own digits. "Genesis 1", "Genesis 1:3",
   * "Genesis 1:3–5". The one place a reference is put together for the
   * reader, so a bookmark, a card and a note all call a verse the same thing.
   *
   * @param {number} book
   * @param {number} chapter
   * @param {number|null} [verse]
   * @param {number|null} [to]  the last verse of a span
   */
  function refLabel(book, chapter, verse = null, to = null) {
    const base = `${bookLabel(book)} ${localNumber(chapter)}`;
    if (verse === null || verse === undefined) return base;
    return to && to !== verse ? `${base}:${localNumber(verse)}–${localNumber(to)}` : `${base}:${localNumber(verse)}`;
  }

  /** The canon's own name, for a reader who cannot read the script. */
  const englishBook = (book) => category.book(book).name;
  const englishTestament = (id) => category.testaments.find((t) => t.id === id)?.name ?? '';

  /** A passage as the canon names it: what a tooltip says under a localised label. */
  function englishRef(book, chapter, verse) {
    const base = chapter === undefined ? englishBook(book) : `${englishBook(book)} ${chapter}`;
    return verse === undefined ? base : `${base}:${verse}`;
  }

  /** A number in the primary translation's own digits. */
  function localNumber(value) {
    const digit = primaryMeta?.digit?.length ? primaryMeta.digit : pack()?.digit;
    return localizeNumber(value, digit);
  }

  /** The tag for whatever script the primary translation is written in. */
  function primaryLang() {
    return primaryMeta?.info.language.code ?? '';
  }

  /** Which way that script runs, for anything quoting it outside the page. */
  function primaryDirection() {
    return primaryMeta?.info.language.textdirection ?? 'ltr';
  }

  /** The testament as the translation names it, then as its language does. */
  function testamentLabel(id) {
    return primaryMeta?.testament?.[id]?.info?.name
      ?? pack()?.testaments[id]?.name
      ?? englishTestament(id);
  }

  async function ensurePrimaryMeta() {
    const { translation } = state.get();
    if (primaryMeta?.identify === translation || !translation) return;
    const installed = await store.list();
    if (!installed.some((t) => t.identify === translation)) return;
    const primary = await openTranslation(translation);
    primaryMeta = primary.meta;
    primaryResolver = primary.resolver;
    renderTabs();
    ctx.shell.refreshNames?.();
    state.set({ names: (state.get().names ?? 0) + 1 });
    loadPack();
  }

  /**
   * Ask for the language pack behind the translation now in front of the
   * reader. It arrives late or not at all; when it does, every name in the app
   * is repainted from the same counter the translation itself uses.
   */
  function loadPack() {
    const meta = primaryMeta;
    if (!meta) return;
    const before = pack();
    ctx.langPacks.ensureFor(meta).then((next) => {
      if (!next || next === before || primaryMeta !== meta) return;
      renderTabs();
      ctx.shell.refreshNames?.();
      state.set({ names: (state.get().names ?? 0) + 1 });
    }, () => { /* a missing pack is normal: the canon names the books */ });
  }

  /**
   * The crumb bar reads translation ▸ testament ▸ book ▸ chapter, and every
   * crumb whose label is in the translation's language carries the canon's
   * English name as its accessible name — a reader who cannot read the script
   * can still tell what a click will open.
   */
  function crumbs(pane, book, chapter) {
    const canon = category.book(book);
    const sep = () => h('span', { class: 'crumb-sep' }, '/');
    const testament = testamentLabel(canon.testament);
    const bookName = bookLabel(book);

    return h('div', { class: 'crumbs' },
      h('button', {
        class: 'crumb crumb-tr', dataset: { crumb: 'translation' },
        title: `${pane.meta.info.name} — ${L('cmd.translation')}`,
        'aria-label': `${L('cmd.translation')}: ${pane.meta.info.name}`,
        onclick: () => ctx.shell.openTranslationPicker(pane.index),
      }, pane.meta.info.shortname),
      sep(),
      h('button', {
        class: 'crumb', dataset: { crumb: 'testament' }, 'aria-expanded': 'false', 'aria-haspopup': 'dialog',
        title: englishTestament(canon.testament), 'aria-label': englishTestament(canon.testament),
        onclick: (e) => ctx.shell.openCrumb(e.currentTarget, 'books', { book, chapter }),
      }, h('span', { lang: primaryLang() }, testament)),
      sep(),
      h('button', {
        class: 'crumb', dataset: { crumb: 'book' }, 'aria-expanded': 'false', 'aria-haspopup': 'dialog',
        title: englishBook(book), 'aria-label': englishBook(book),
        onclick: (e) => ctx.shell.openCrumb(e.currentTarget, 'books', { book, chapter }),
      }, h('span', { class: 'cb-full', lang: primaryLang() }, bookName), h('span', { class: 'cb-short' }, canon.shortname)),
      sep(),
      h('button', {
        class: 'crumb is-current', 'aria-expanded': 'false', 'aria-haspopup': 'dialog',
        title: englishRef(book, chapter), 'aria-label': englishRef(book, chapter),
        onclick: (e) => ctx.shell.openCrumb(e.currentTarget, 'chapters', { book, chapter }),
      }, localNumber(chapter)));
  }

  /**
   * Make the state name only installed translations, and name one whenever
   * any is installed. True when it had to change something: the change runs
   * the render again, and this run stops.
   *
   * A translation named by the state but no longer installed is repaired
   * here, not rendered around. Filtering at paint time made the screen right
   * and left the state wrong, and everything that is not the render reads the
   * state: `closePane`, `setPaneTranslation` and `movePane` index into the
   * unfiltered list, so closing the second column closed the first; and every
   * feature that asks for `state.translation` — the outline, the card studio,
   * reading aloud, the exports, the word count in the status bar — asked the
   * store for a translation that had been deleted and got an exception per
   * repaint.
   */
  function settleTranslations(installed) {
    if (!installed.length) return false;
    const open = panesOf(state.get());
    const order = open.filter((id) => installed.some((t) => t.identify === id));
    if (!order.length) {
      // The first translation there is to read: the books come out with it,
      // once, since this is the moment they have somewhere to go. A reader
      // who shuts the sidebar afterwards has shut it.
      const first = state.get().translation === null;
      state.set({ translation: installed[0].identify, parallel: [], ...(first ? { leftSidebar: true } : {}) });
      return true;
    }
    if (order.length !== open.length) { state.set({ translation: order[0], parallel: order.slice(1) }); return true; }
    return false;
  }

  async function renderPanes() {
    const run = ++renderRun;
    /** True while this is still the run whose answer is wanted. */
    const current = () => run === renderRun;
    const tab = activeTab();
    const key = placeKey(tab);
    // Always, not only when the tab changes: every state change runs this and
    // rebuilds the leaves, so a note saved while reading threw the place away
    // too. Remembering first and restoring after covers both.
    rememberPlace();

    // Before anything is drawn, and whatever the tab is: the state must name
    // translations that are installed. Done only for a chapter tab, the first
    // install left `translation` null for as long as the reader stayed on the
    // Library — and the card studio, the outline, search and the exports all
    // said no translation was available while one plainly was.
    const installed = await store.list();
    if (!current()) return;
    if (settleTranslations(installed)) return;

    /**
     * A document already on screen is left alone.
     *
     * Every state change runs this — a theme cycled, a chapter stepped, a
     * translation installed — and the document tabs were being torn down and
     * mounted again each time. That is how the Library came to scroll back to
     * the top whenever a button on it was pressed: not the list repainting,
     * but the whole page being built again from nothing, which is also what it
     * looked like. Documents repaint themselves through their own listeners,
     * so nothing is lost by leaving them standing.
     */
    if (tab && tab.kind !== 'chapter' && mountedDoc === tab.kind && chrome.panes.querySelector(`.leaf[data-doc="${tab.kind}"]`)) {
      shownFor = key;
      await ensurePrimaryMeta();
      return;
    }
    if (!current()) return;

    if (typeof disposeDoc === 'function') { disposeDoc(); disposeDoc = null; }
    mountedDoc = null;

    if (!tab) {
      chrome.panes.replaceChildren(emptyLeaf(L('empty.workspace'), L('empty.workspaceAct'),
        () => openChapter(state.get().book, state.get().chapter, { newTab: true })));
      return;
    }

    if (tab.kind !== 'chapter') {
      const doc = docFor(tab.kind);
      // A pane scrolls inside itself, as it does in a sidebar; a document is
      // handed the leaf's one scrolling box.
      const body = h('div', { class: doc.pane ? 'leaf-pane' : 'leaf-scroll scroll' });
      chrome.panes.replaceChildren(h('div', { class: 'leaf', dataset: { doc: doc.id } }, body));
      // A document that throws on mount leaves the tab open and says why, so
      // the reader can close it and carry on reading.
      shownFor = key;
      try {
        disposeDoc = doc.mount(body) ?? null;
        mountedDoc = doc.id;
        restorePlace(key);
      } catch (err) {
        disposeDoc = null;
        body.replaceChildren(h('div', { class: 'pane-broken' },
          h('p', {}, L('msg.paneBroken', { name: doc.title })), h('pre', {}, err.message)));
      }
      // Book names come from the primary translation; load it even when no
      // chapter is on screen, or the tree and the switcher show canon names.
      await ensurePrimaryMeta();
      return;
    }

    if (!installed.length) {
      chrome.panes.replaceChildren(emptyLeaf(L('msg.noTranslations'), L('msg.openLibrary'), () => openDoc('library')));
      return;
    }

    const order = panesOf(state.get());

    const { book, chapter } = state.get();
    const loaded = await Promise.all(order.map(async (identify, index) => {
      const { meta, resolver } = await openTranslation(identify);
      return { identify, index, meta, resolver, verses: await store.getChapter(identify, book, chapter, { markup: true }) };
    }));
    if (!current()) return;
    [loaded[0].interlinear, loaded[0].studyRefs] = await Promise.all([
      // A line that cannot be drawn is said, not left out in silence.
      interlinearFor(loaded[0], book, chapter).catch((err) => { chrome.notify(err.message, 'error'); return null; }),
      studyRefsFor(loaded[0], book, chapter).catch((err) => { chrome.notify(err.message, 'error'); return null; }),
    ]);
    if (!current()) return;

    // The translation carries its own book names, and it loads after the first
    // paint. When the primary one changes, everything that shows a book name —
    // tabs, tree, status bar, and any pane that labels a passage — is stale, so
    // bump a counter the whole app is already subscribed to.
    const primaryBefore = primaryMeta?.identify ?? null;
    primaryMeta = loaded[0].meta;
    primaryResolver = loaded[0].resolver;
    if (primaryMeta.identify !== primaryBefore) {
      renderTabs();
      ctx.shell.refreshNames?.();
      state.set({ names: (state.get().names ?? 0) + 1 });
      loadPack();
    }

    // A phone held upright has one column: translations read alongside go
    // under each verse of the first, in the one pane, not in panes of their
    // own, unless the reader asks for rows of their own (besideUpright): the
    // first on top and each other in a row under it, which can be made
    // taller or shorter and closed. On its side it has the width for them
    // side by side, as a desk has.
    // Where the first has no such book there is nothing to go under, and the
    // others keep panes of their own.
    const sideways = typeof matchMedia === 'function' && matchMedia('(orientation: landscape)').matches;
    const stacked = document.body.dataset.phone === 'on' && !sideways && !state.get().besideUpright && loaded.length > 1 && state.get().mode !== 'source' && Boolean(loaded[0].verses);
    if (stacked) loaded[0].under = loaded.slice(1);
    const drawn = stacked ? [loaded[0]] : loaded;
    const leaves = drawn.map((pane) => buildLeaf(pane, loaded, { book, chapter }));
    const inRows = document.body.dataset.phone === 'on' && !sideways && drawn.length > 1;
    const children = [];
    leaves.forEach((leaf, i) => {
      if (i > 0) children.push(inRows ? rowBar(drawn[i]) : h('div', { class: 'leaf-divider' }));
      children.push(leaf);
    });
    chrome.panes.classList.toggle('is-rows', inRows);
    chrome.panes.style.setProperty('--beside-share', String(state.get().besideShare));
    chrome.panes.style.setProperty('--beside-count', String(Math.max(1, drawn.length - 1)));
    chrome.panes.replaceChildren(...children);

    // Side by side, a verse stands level with itself in the next column; in
    // rows there is no next column to be level with.
    if (!inRows) alignRows(drawn, leaves);
    wireSync(leaves);
    wireFades(chrome.panes);
    shownFor = key;
    // A verse asked for wins over the place the tab was left at: the reader
    // has just said where they want to be.
    if (pendingReveal !== null) reveal(pendingReveal);
    else restorePlace(key);
  }

  /**
   * Detached windows render the same leaf (or the same doc), with their own
   * passage. A doc mounted in a float is a second, independent mount.
   */
  async function renderFloats() {
    for (const float of floats.list()) {
      const { tab } = float;
      const doc = docFor(tab.kind);
      floats.setName(float.id, doc ? doc.title : `${bookLabel(tab.book)} ${tab.chapter}`);

      if (doc) {
        if (float.mountedDoc === doc.id) continue; // already mounted; it repaints itself
        float.dispose?.();
        const body = h('div', { class: 'leaf-scroll scroll' });
        float.body.replaceChildren(h('div', { class: 'leaf', dataset: { doc: doc.id } }, body));
        try {
          float.dispose = doc.mount(body) ?? null;
        } catch (err) {
          float.dispose = null;
          body.replaceChildren(h('div', { class: 'pane-broken' },
            h('p', {}, L('msg.paneBroken', { name: doc.title })), h('pre', {}, err.message)));
        }
        float.mountedDoc = doc.id;
        continue;
      }

      const identify = state.get().translation;
      if (!identify) continue;
      const { meta, resolver } = await openTranslation(identify);
      const verses = await store.getChapter(identify, tab.book, tab.chapter, { markup: true });
      const pane = { identify, index: 0, meta, resolver, verses };
      float.body.replaceChildren(buildLeaf(pane, [pane], { book: tab.book, chapter: tab.chapter }, { float: float.id }));
    }
  }

  /** The original's chapters, as tagged words, kept for the chapters read lately. */
  const originalChapters = new Map();

  /**
   * What the interlinear line needs for a chapter: the original on this
   * device for its testament, its words verse by verse, which way it is
   * written, and a gloss for each number. Null when the line is off or there
   * is no original to show.
   */
  async function interlinearFor(pane, book, chapter) {
    if (!state.get().interlinear || !ctx.lemmas) return null;
    const testament = book <= 39 ? 'H' : 'G';
    const source = await ctx.lemmas.original(testament);
    if (!source) return null;
    // One original chapter's tagged words, kept for the chapters read lately.
    const wordsOf = async (c) => {
      const key = `${source.identify}:${source.installedAt ?? ''}:${book}:${c}`;
      if (!originalChapters.has(key)) {
        const raw = await store.getChapter(source.identify, book, c, { markup: true });
        const out = {};
        for (const [n, verse] of Object.entries(raw ?? {})) out[n] = taggedWords(verse.text);
        if (originalChapters.size > 24) originalChapters.delete(originalChapters.keys().next().value);
        originalChapters.set(key, out);
      }
      return originalChapters.get(key);
    };
    // Each verse of the translation, as the original numbers it: Malachi 4
    // in an English Bible is Hebrew 3:19–24, a psalm's verse 1 its verse 3.
    const [from, to] = await Promise.all([ctx.lemmas.numbering(pane.identify), ctx.lemmas.numbering(source.identify)]);
    const verses = {};
    for (const key of Object.keys(pane.verses ?? {})) {
      const words = [];
      for (const ref of mapVerse({ book, chapter, verse: Number(key) }, from, to)) {
        words.push(...((await wordsOf(ref.chapter))[ref.verse] ?? []));
      }
      if (words.length) verses[key] = words;
    }
    return {
      identify: source.identify,
      verses,
      dir: directionOf(source.identify) ?? source.info?.language?.textdirection ?? (testament === 'H' ? 'rtl' : 'ltr'),
      // A language tag, as the reading surface uses (`language.code`), not the
      // language's name: "Hebrew" in `lang` picks no voice and no font.
      lang: languageTag(source.info?.language?.code) ?? (testament === 'H' ? 'hbo' : 'grc'),
      gloss: (code) => glossOf(lookup(ctx.lexicons?.held ?? {}, code).entry),
    };
  }

  /**
   * The cross-references the reader imported, for each verse of a chapter as
   * the translation numbers it. The sets number as English Bibles do
   * (OpenBible.info follows the KJV), so a Hebrew-numbered text is read
   * through the verse map both ways: where its verse is in the set, and where
   * each verse the set names is in the text.
   */
  async function studyRefsFor(pane, book, chapter) {
    if (!ctx.study || state.get().xrefs === false) return null;
    if (!(await ctx.study.list()).some((set) => set.type === 'crossrefs')) return null;
    // The text's numbering matters in any chapter: a link out of Acts into
    // Joel has to land on the verse as this text numbers it.
    const numbering = ctx.lemmas ? await ctx.lemmas.numbering(pane.identify) : 'english';
    const out = {};
    for (const key of Object.keys(pane.verses ?? {})) {
      const found = [];
      for (const at of mapVerse({ book, chapter, verse: Number(key) }, numbering, 'english')) {
        found.push(...((await ctx.study.crossrefs(at.book, at.chapter))[at.verse] ?? []));
      }
      if (!found.length) continue;
      out[key] = numbering === 'english' ? found : found.map((link) => {
        const [b, c, v, c2, v2] = link.ref;
        if (!v || b > 39) return link;
        const first = mapVerse({ book: b, chapter: c, verse: v }, 'english', numbering)[0];
        const last = mapVerse({ book: b, chapter: c2, verse: v2 }, 'english', numbering).at(-1);
        return { ...link, ref: [b, first.chapter, first.verse, last.chapter, last.verse] };
      });
    }
    return Object.keys(out).length ? out : null;
  }

  /** How much of the height the rows under the first may take, and where a drag lets go of them. */
  const ROWS = Object.freeze({ min: 0.2, max: 0.74, close: 0.13, dimFrom: 0.5, flick: 0.55 });

  /**
   * What stands over a translation read in a row of its own on a phone held
   * upright: the edge between the rows, with a grip to drag, and two controls
   * floating at the top of the row, as the first translation has over it:
   * its name, which changes it, and a button that closes it.
   *
   * Dragged up, the row grows to the most the screen gives it, and the first
   * translation dims as the row takes over; dragged down past the least, the
   * row fades and letting go closes it. The height is kept (besideShare).
   */
  function rowBar(pane) {
    const { info } = pane.meta;
    const short = info.shortname ?? info.name;
    const grip = h('button', {
      class: 'leaf-rowbar-grip', type: 'button', role: 'separator', 'aria-orientation': 'horizontal',
      'aria-label': `${info.name} — ${L('mob.rowResize')}`,
      'aria-valuemin': String(Math.round(ROWS.min * 100)), 'aria-valuemax': String(Math.round(ROWS.max * 100)),
    });
    const bar = h('div', { class: 'leaf-rowbar' },
      grip,
      h('button', {
        class: 'leaf-rowbar-name ph-glass', type: 'button', 'aria-haspopup': 'dialog', title: `${info.name} — ${L('cmd.translation')}`,
        'aria-label': `${info.name} — ${L('cmd.translation')}`, lang: info.language?.name ?? null,
        onclick: () => ctx.shell.openTranslationPicker(pane.index),
      }, h('span', {}, short), icon('chev')),
      h('button', {
        class: 'leaf-rowbar-x ph-glass', type: 'button', 'aria-label': `${L('cmd.closeParallel')}: ${info.name}`, title: L('cmd.closeParallel'),
        onclick: () => { ctx.shell.phone?.showBar(); closePane(pane.index); },
      }, icon('x')));
    const panes = chrome.panes;
    let share = state.get().besideShare;
    /** The rows as they are while a finger is on the edge: past the limits too. */
    const show = (value) => {
      panes.style.setProperty('--beside-share', String(Math.max(0.04, value)));
      // The first translation dims as the rows take the screen from it.
      panes.style.setProperty('--beside-dim', String(Math.max(0, Math.min(1, (value - ROWS.dimFrom) / (ROWS.max - ROWS.dimFrom)))));
      // Under the least, the rows fade: letting go here closes them.
      panes.style.setProperty('--beside-fade', String(Math.max(0, Math.min(1, (ROWS.min - value) / (ROWS.min - ROWS.close)))));
      grip.setAttribute('aria-valuenow', String(Math.round(Math.min(ROWS.max, Math.max(ROWS.min, value)) * 100)));
    };
    const keep = (value) => {
      share = Math.min(ROWS.max, Math.max(ROWS.min, value));
      show(share);
      state.set({ besideShare: share });
    };
    show(share);
    grip.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      grip.setPointerCapture(event.pointerId);
      panes.classList.add('is-row-drag');
      const box = panes.getBoundingClientRect();
      // The edge pressed stands over this share of the rows under the first.
      const bars = [...panes.querySelectorAll('.leaf-rowbar')];
      const below = (bars.length - bars.indexOf(bar)) / bars.length;
      let at = share;
      // How fast the finger is going (px a millisecond, down counted up),
      // to tell a flick from a slow drag when it lifts.
      let lastY = event.clientY; let lastT = event.timeStamp; let speed = 0;
      const move = (e) => {
        const dt = e.timeStamp - lastT;
        if (dt > 0) speed = 0.6 * ((e.clientY - lastY) / dt) + 0.4 * speed;
        lastY = e.clientY; lastT = e.timeStamp;
        at = ((box.bottom - e.clientY) / box.height) / below;
        show(Math.min(ROWS.max + 0.03, at));
      };
      const end = (e) => {
        panes.classList.remove('is-row-drag');
        // A finger that stopped before lifting is not a flick.
        const flick = e.timeStamp - lastT > 80 ? 0 : speed;
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', end);
        grip.removeEventListener('pointercancel', end);
        // The rows have changed under the reader's finger: the bars come
        // back, so what was done can be undone from them.
        ctx.shell.phone?.showBar();
        // A flick down closes the row and a flick up takes it to its most,
        // whatever the distance; otherwise where it was let go decides.
        if (at <= ROWS.close || (flick > ROWS.flick && at < share)) { closePane(pane.index); return; }
        keep(flick < -ROWS.flick ? ROWS.max : at);
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', end);
      grip.addEventListener('pointercancel', end);
    });
    grip.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      keep(share + (event.key === 'ArrowUp' ? 0.06 : -0.06));
    });
    return bar;
  }

  function buildLeaf(pane, all, { book, chapter }, { float = null } = {}) {
    const { mode, layout, strongsMode, headings, xrefs } = state.get();
    // The numbers themselves are drawn in one mode only; how a tagged word
    // looks in the others is the stylesheet's (body[data-words]).
    const strongs = strongsMode === 'numbers';
    const annotations = ctx.annotations.chapterIndex(book, chapter);
    const compare = pane.index > 0;

    const body = mode === 'source' && !compare
      ? sourceView(pane, { book, chapter })
      : chapterNote({
        ctx, meta: pane.meta, resolver: pane.resolver, verses: pane.verses, book, chapter,
        compare, layout, annotations, strongs, headings, xrefs,
        interlinear: compare ? null : (pane.interlinear ?? null),
        studyRefs: compare ? null : (pane.studyRefs ?? null),
        primaryVerses: compare ? all[0].verses : null,
        under: compare ? null : (pane.under ?? null),
        // A cross-reference names a verse, and used to arrive at the top of
        // the chapter with nothing marked — the one link in the app that did
        // not show the reader what it had brought them to.
        onRef: (ref, options = {}) => (ref.verse
          ? openVerse(ref.book, ref.chapter, ref.verse, options)
          : openChapter(ref.book, ref.chapter, options)),
        onPeek: (ref, anchor) => ctx.shell.openPeek(anchor, ref),
        onVerse: (verse, anchor, options) => ctx.shell.openVerseBar(anchor, { book, chapter, verse }, options),
        onStrongs: (code, anchor, at) => ctx.shell.openStrongs(code, anchor, { identify: pane.identify, book, chapter, verse: at?.verse ?? null, codes: at?.codes ?? [code] }),
        onRepair: (identify) => ctx.shell.repairTranslation(identify),
      });

    const dataset = { pane: pane.index, translation: pane.identify, role: compare ? 'compare' : 'primary' };
    if (float) dataset.float = float;
    return h('div', { class: 'leaf', dataset },
      h('div', { class: 'leaf-head' },
        compare
          ? h('div', { class: 'crumbs' }, h('button', {
            class: 'crumb crumb-tr', title: `${pane.meta.info.name} — ${L('cmd.translation')}`,
            onclick: () => ctx.shell.openTranslationPicker(pane.index),
          }, pane.meta.info.shortname))
          : crumbs(pane, book, chapter),
        // In source mode the format, the copy and the save sit here rather than
        // in a band of their own over the text: the text is the point, and a
        // toolbar is a strip of workspace spent on three controls.
        mode === 'source' && !compare ? h('button', {
          class: 'tr-btn src-btn', 'aria-haspopup': 'menu',
          title: L('src.pick'), 'aria-label': L('src.pick'),
          onclick: (e) => openSourceMenu(e.currentTarget, book, chapter, pane),
        }, icon('code'), h('span', { class: 'src-btn-n' }, L(`src.fmt.${state.get().sourceFormat ?? 'markdown'}`))) : null,
        h('button', {
          class: 'tr-btn', title: L('cmd.translationInfo'), 'aria-label': L('cmd.translationInfo'),
          onclick: (e) => ctx.shell.openTranslationInfo(e.currentTarget, pane.meta),
        }, icon('info')),
        !float && compare ? h('button', {
          class: 'leaf-close', title: L('cmd.closeParallel'), 'aria-label': L('cmd.closeParallel'),
          onclick: () => closePane(pane.index),
        }, icon('x')) : null),
      h('div', { class: 'leaf-scroll scroll' }, body));
  }

  /** Source mode: the chapter as Markdown; only the notes may be edited. */
  /**
   * The chapter as a file.
   *
   * It used to be Markdown and only Markdown, in a textarea with no way to copy
   * what was in it. It is now whichever format the reader asks for — which is
   * the same set of writers the library exports with, so this doubles as the
   * demonstration of what this app does when it reads somebody else's file: the
   * same chapter, as USFM, as OSIS, as the app's own JSON, side by side with the
   * reading.
   *
   * **Markdown is the only editable one**, and that is deliberate rather than
   * unfinished. The round trip works because `## Notes` is a boundary the
   * reader's own material sits below; USFM and OSIS have no such line, and a
   * textarea that silently discards what is typed into it is worse than one
   * that says it is a view.
   */
  function sourceView(pane, { book, chapter }) {
    const format = state.get().sourceFormat ?? 'markdown';
    const notes = ctx.annotations.forChapter(book, chapter).notes;
    const editable = format === 'markdown';

    const original = editable
      ? toMarkdown({ meta: pane.meta, verses: pane.verses, book, chapter, bookName: bookLabel(book), notes })
      : writeChapter(format, pane, book, chapter);

    const area = h('textarea', {
      class: 'source scroll', spellcheck: 'false', dir: 'auto',
      readonly: editable ? undefined : '',
      'aria-label': L('src.area', { format: L(`src.fmt.${format}`) }),
    });
    area.value = original;
    if (!editable) return area;

    area.addEventListener('blur', async () => {
      if (area.value === original) return;
      try {
        const { notes: edited } = fromMarkdown(area.value, original);
        await ctx.annotations.replaceChapterNotes(book, chapter, edited);
        chrome.notify(L('msg.sourceSaved'));
      } catch (err) {
        chrome.notify(err.message, 'error');
        area.value = original;
      }
    });
    return area;
  }

  /**
   * Which format to look at this chapter in, and the two things anybody looking
   * at a file wants to do with it.
   *
   * Both used to be in a toolbar over the text. One button in the crumb bar
   * says which format is showing *and* opens everything else, which is a strip
   * of workspace given back.
   */
  function openSourceMenu(anchor, book, chapter, pane) {
    const now = state.get().sourceFormat ?? 'markdown';
    const area = () => anchor.closest('.leaf')?.querySelector('textarea.source');
    const stem = `${String(book).padStart(2, '0')}-${bookCodes(book).usfm || book}-${pane.meta.identify}-${chapter}`;
    openMenu(anchor, [
      ...SOURCE_FORMATS.map((id) => ({
        id,
        title: L(`src.fmt.${id}`),
        sub: id === 'markdown' ? L('src.editableShort') : L('src.readonlyShort'),
        icon: id === now ? 'check' : 'code',
        active: id === now,
        run: () => state.set({ sourceFormat: id }),
      })),
      {
        id: 'copy',
        title: L('src.copy'),
        icon: 'copy',
        run: async () => {
          const node = area();
          if (!node) return;
          try {
            await navigator.clipboard.writeText(node.value);
            chrome.notify(L('msg.copied', { what: L(`src.fmt.${now}`) }));
          } catch {
            chrome.notify(L('src.noClipboard'), 'error');
          }
        },
      },
      {
        id: 'save',
        title: L('src.save'),
        icon: 'download',
        run: () => {
          const node = area();
          if (node) saveText(`${stem}.${extensionOf(now)}`, node.value);
        },
      },
    ]);
  }

  const extensionOf = (format) => (writerById(format)?.ext ?? 'txt');

  /** One chapter, through the same writers the library exports with. */
  function writeChapter(format, pane, book, chapter) {
    try {
      const files = write(format, {
        meta: pane.meta,
        chapters: [{ book, chapter, verses: pane.verses ?? {} }],
        bookName: () => bookLabel(book),
      });
      return files.map((file) => file.text).join('\n');
    } catch (err) {
      return `${err.message}\n`;
    }
  }

  function emptyLeaf(message, action, run) {
    return h('div', { class: 'leaf' }, h('div', { class: 'leaf-scroll scroll' },
      h('div', { class: 'state' },
        icon('book-open'),
        h('p', {}, message),
        h('button', { class: 'btn primary', onclick: run }, action))));
  }

  /**
   * Give every verse group the same height in each pane, so the columns stay
   * level however the translations merge verses.
   */
  function alignRows(loaded, leaves) {
    if (leaves.length < 2 || !state.get().alignRows || state.get().mode === 'source') return;
    const rows = alignChapter(loaded.map((p) => ({ id: p.identify, verses: p.verses })));
    const measure = () => {
      for (const leaf of leaves) {
        for (const el of leaf.querySelectorAll('.vblock')) el.style.minHeight = '';
        const chapter = leaf.querySelector('.chapter');
        if (chapter) chapter.style.paddingTop = '';
      }
      // The heads differ in height (a parallel pane names the translation, not
      // the chapter), so the first verse of each column is levelled first.
      const firsts = leaves.map((leaf) => leaf.querySelector('.vblock'));
      if (firsts.every(Boolean)) {
        const tops = firsts.map((b) => b.getBoundingClientRect().top - b.closest('.leaf-scroll').getBoundingClientRect().top);
        const lowest = Math.max(...tops);
        leaves.forEach((leaf, i) => {
          const chapter = leaf.querySelector('.chapter');
          if (chapter && tops[i] < lowest) chapter.style.paddingTop = `${lowest - tops[i]}px`;
        });
      }
      for (const row of rows) {
        const blocks = loaded.map((p, i) => row.cells[p.identify].map((key) => leaves[i].querySelector(`.vblock[data-verse="${key}"]`)).filter(Boolean));
        const heights = blocks.map((group) => group.reduce((sum, el) => sum + el.getBoundingClientRect().height, 0));
        const tallest = Math.max(...heights);
        blocks.forEach((group, i) => {
          const last = group.at(-1);
          if (last && heights[i] < tallest) last.style.minHeight = `${last.getBoundingClientRect().height + (tallest - heights[i])}px`;
        });
      }
    };
    requestAnimationFrame(measure);
  }

  /** Scrolling one pane moves the others to the same verse, not the same pixel. */
  function wireSync(leaves) {
    if (leaves.length < 2) return;
    const scrolls = leaves.map((leaf) => leaf.querySelector('.leaf-scroll'));
    let leader = null;
    for (const [i, scroller] of scrolls.entries()) {
      scroller.addEventListener('scroll', () => {
        if (!state.get().syncScroll || (leader !== null && leader !== i)) return;
        leader = i;
        const top = topVerse(scroller);
        for (const [j, other] of scrolls.entries()) {
          if (j === i || !top) continue;
          const twin = other.querySelector(`.vblock[data-verse="${top.verse}"]`) ?? coveringVerse(other, top.verse);
          // Measured from each scroller's own top: side by side they share
          // one, in rows on a phone each has its own.
          if (twin) other.scrollTop += (twin.getBoundingClientRect().top - other.getBoundingClientRect().top) - (top.offset - scroller.getBoundingClientRect().top);
        }
        clearTimeout(scroller.dataset.timer);
        scroller.dataset.timer = setTimeout(() => { leader = null; }, 120);
      }, { passive: true });
    }
  }

  function topVerse(scroller) {
    const edge = scroller.getBoundingClientRect().top + 8;
    for (const el of scroller.querySelectorAll('.vblock')) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom >= edge) return { verse: Number(el.dataset.verse), offset: rect.top };
    }
    return null;
  }

  function coveringVerse(scroller, verse) {
    if (!scroller) return null;
    for (const el of scroller.querySelectorAll('.vblock')) {
      if (Number(el.dataset.verse) <= verse && Number(el.dataset.span) >= verse) return el;
    }
    return null;
  }

  function render() {
    syncActiveTab();
    renderTabs();
    // Detached windows are painted whatever the docked tab shows.
    return renderPanes()
      .then(renderFloats)
      .catch((err) => chrome.notify(err.message, 'error'));
  }

  /** Scroll a verse into view in the primary pane and flash it. */
  function reveal(verse) {
    const leaf = chrome.panes.querySelector('.leaf[data-pane="0"]');
    const block = leaf?.querySelector(`.vblock[data-verse="${verse}"]`) ?? coveringVerse(leaf?.querySelector('.leaf-scroll'), verse);
    if (!block) return;
    block.scrollIntoView({ block: 'center' });
    const line = block.querySelector('.verse');
    line?.classList.add('is-hit');
    setTimeout(() => line?.classList.remove('is-hit'), 1600);
  }

  /**
   * Open a passage and flash the verse once the chapter is on screen.
   *
   * `{ newTab }` is forwarded rather than dropped: a reference followed into a
   * new tab is still a reference to a verse, and arriving at the top of the
   * chapter instead would be the wrong place by a page.
   */
  function openVerse(book, chapter, verse, { newTab: wantsNew = false } = {}) {
    pendingReveal = verse;
    clearTimeout(revealTimer);
    revealTimer = setTimeout(() => { pendingReveal = null; }, 800);
    const current = state.get();
    if (!wantsNew && current.book === book && current.chapter === chapter && activeTab()?.kind === 'chapter') return render();
    return openChapter(book, chapter, { newTab: wantsNew });
  }

  return {
    openChapter, openDoc, openPaneTab, closeTab, addPane, closePane, setPaneTranslation, movePane, step, render, openVerse, reveal,
    newChapterTab, openTabSwitcher,
    detach, adopt, restore, activate,
    floats,
    panes: () => panesOf(state.get()),
    bookName: bookLabel,
    testamentName: testamentLabel,
    englishBook,
    englishTestament,
    englishRef,
    refLabel,
    lang: primaryLang,
    primaryDirection,
    number: localNumber,
    setDirection,
    directionOf,
    /**
     * Does the translation in front of the reader carry this book? Before one
     * is loaded the answer is yes for everything: the canon is what is on
     * screen, and dimming the whole list while a file loads would be a lie.
     */
    hasBook: (book) => !primaryMeta || Boolean(primaryMeta.books[book]),
    primaryName: () => primaryMeta?.info.shortname ?? state.get().translation ?? '–',
    /** Reference resolver of the primary translation, for wikilinks in notes. */
    resolver: () => primaryResolver,
    /** The primary translation's own numerals, when it carries a table. */
    digits: () => (primaryMeta?.digit?.length ? primaryMeta.digit : pack()?.digit ?? null),
    layouts: LAYOUTS,
    get activeTab() { return activeTab(); },
    get tabs() { return tabs.map((t) => ({ ...t })); },
  };
}

/** `code` if it has the shape of a BCP 47 language tag (`hbo`, `grc`, `en-GB`), else null. */
function languageTag(code) {
  return typeof code === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(code) ? code : null;
}
