/**
 * The phone shell: the same workspace, features and registry as the desktop,
 * presented the way a phone is used.
 *
 *   tab bar    five places, as a floating capsule: Read, Search, Library,
 *              Study, More. It follows the reading's scroll one to one and
 *              settles when the finger lifts.
 *   controls   over the reading, as separate pieces of glass: the
 *              translation, the passage, the text settings and the
 *              chapter's menu. They thin out while text passes under them.
 *   sheets     everything that is chosen or done arrives from the bottom:
 *              the book and chapter picker, the translations, a verse's
 *              actions, the chapter's menu. Set in from the edges; pulled
 *              down to put away.
 *   lists      Study and More are lists of what the build has — panes and
 *              documents from the registry — each opening full screen with
 *              a way back.
 *
 * Nothing here is a second implementation of a feature. A pane is opened in
 * a workspace tab (as "panes as tabs" does), a document the way it always
 * is, a verse's actions are the registry's. The workspace keeps its tabs;
 * the phone shows one at a time and has no tab strip, so History stands in
 * for the tabs a desktop reader would leave open.
 *
 * Active at phone width (PHONE_WIDTH) and on a phone held sideways
 * (PHONE_HEIGHT); `body[data-phone]` is what the
 * stylesheet goes by. A window made wider gets the desktop shell back.
 */

import { COLOURS } from '../core/annotations.js';
import { READING } from '../core/settings.js';
import { avatar } from './avatar.js';
import { providerLinks } from './signin.js';
import { fill, h } from './dom.js';
import { icon } from './icons.js';
import { L } from './i18n.js';
import { actionRow, readSelection, selectionActions } from './versemenu.js';
import { used } from '../services/used.js';

export const PHONE_WIDTH = 600;
/** A touch screen no taller than this is a phone on its side. */
export const PHONE_HEIGHT = 500;
/**
 * A screen worked by touch, wider than a phone's layout goes by itself and no
 * wider than the tablet layout's narrow form: an open folding phone, a small
 * tablet. Its reader may keep the phone's layout there (`widePhone`).
 */
export const WIDE_PHONE = `(min-width: ${PHONE_WIDTH + 1}px) and (max-width: 760px) and (pointer: coarse)`;
const HISTORY_KEY = 'history';
const HISTORY_CAP = 30;
/** How far the tab bar travels to be out of sight. */
const TRAVEL = 96;

/** What the Study tab lists, in this order, of what the build has. */
// The Notes pane is the chapter's notes; the list of all of them is the
// document of the same name, which is the one a list should lead to.
const STUDY_PANES = ['marks', 'tags', 'plan', 'links', 'outline', 'project', 'study', 'reference'];
const STUDY_DOCS = ['notes-manager', 'memory', 'projects'];
/**
 * Study and More in groups of a kind, each a card with a line under it
 * saying what the group is for, as a phone's own settings are. Anything
 * not named here (a feature added later) lands in the last group of its
 * list, so nothing is lost for want of a place.
 */
const STUDY_GROUPS = [
  { id: 'keep', items: ['marks', 'notes-manager', 'tags', 'memory'] },
  { id: 'follow', items: ['plan', 'outline'] },
  { id: 'deeper', items: ['study', 'reference', 'links'] },
  { id: 'make', items: ['project', 'projects'] },
];
const MORE_GROUPS = [
  { id: 'see', items: ['graph', 'board', 'cards'] },
  { id: 'text', items: ['report', 'formats', 'voices'] },
  { id: 'learn', items: ['guide', 'help', 'welcome'] },
  { id: 'app', items: ['settings', 'contact', 'about'] },
];
/** What More leaves out: its own tabs, and pages that are about a keyboard. */
const NOT_IN_MORE = new Set(['library', 'shortcuts', 'account', 'workspace', 'groups', 'notifications', ...STUDY_DOCS]);
/** Panes that come up over the reading as a sheet, when asked for by name. */
const SHEET_PANES = new Set(['study', 'reference', 'guide', 'notes', 'links', 'outline']);

export function createPhone(ctx, { chrome, workspace, readingPanel, verseBar }) {
  const { registry, state, records } = ctx;
  const body = document.body;
  // iOS on its side has no status bar (the app hides it), whatever the safe
  // area the web view still reports for the top: phone.css takes none there.
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) body.dataset.os = 'ios';
  // A phone held sideways is wider than PHONE_WIDTH and still a phone: short,
  // and worked by touch.
  const query = window.matchMedia(`(max-width: ${PHONE_WIDTH}px), (max-height: ${PHONE_HEIGHT}px) and (pointer: coarse)`);
  // A wider screen worked by touch is a phone's too where its reader has said so (Settings).
  const wide = window.matchMedia(WIDE_PHONE);
  const on = () => query.matches || (wide.matches && Boolean(ctx.state.get().widePhone));

  /** 'study' | 'more' while one of the two lists is in front. */
  let list = null;
  /** Workspace tab id → the list it was opened from, for the way back. */
  const origin = new Map();

  // --- elements ---------------------------------------------------------------

  const nav = h('header', { class: 'ph-nav' });
  /** The read-aloud player in the top bar, while there is one (nowPlaying). */
  let playing = null;
  // The verse tip (below, offerHint): declared here because the first paint,
  // which may put it away, runs before the end of this function.
  const HINT_CHAPTERS = 3;
  let hint = null;
  /** The verse the tip points at: its number is marked again if the reading is drawn again. */
  let hintVerse = null;
  const hintShownOn = new Set();
  const rootTitle = h('h1', { class: 'ph-root-title' });
  // Navigation between places, not a tab widget: a landmark of plain buttons,
  // the one in front marked as the current page.
  const tabs = h('nav', { class: 'ph-tabs ph-glass', 'aria-label': L('mob.nav') });
  /**
   * The chosen tab's lens: a drop of glass that slides, with a little
   * spring, to the tab chosen. Held and moved, it lifts and follows the
   * finger across the bar, and is let go on the tab it is over.
   */
  const lens = h('span', { class: 'ph-tab-lens', 'aria-hidden': 'true' });
  function seatLens(x = null) {
    const chosen = tabs.querySelector('.ph-tab[aria-current="page"]');
    if (!chosen) { lens.hidden = true; return; }
    lens.hidden = false;
    const width = chosen.offsetWidth;
    const left = x === null ? chosen.offsetLeft
      : Math.max(tabs.clientLeft + 2, Math.min(tabs.clientWidth - width - 2, x - width / 2));
    lens.style.setProperty('--x', `${left}px`);
    lens.style.setProperty('--y', `${chosen.offsetTop}px`);
    lens.style.setProperty('--w', `${width}px`);
    lens.style.setProperty('--h', `${chosen.offsetHeight}px`);
  }
  new ResizeObserver(() => { if (!tabs.classList.contains('is-lifted')) seatLens(); }).observe(tabs);
  {
    let held = null;
    const under = (x) => [...tabs.querySelectorAll('.ph-tab')].find((b) => { const r = b.getBoundingClientRect(); return x >= r.left && x < r.right; });
    tabs.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) { held = null; return; }
      const t = e.touches[0];
      held = { x: t.clientX, y: t.clientY, moving: false };
    }, { passive: true });
    tabs.addEventListener('touchmove', (e) => {
      if (!held) return;
      const t = e.touches[0];
      if (!held.moving) {
        if (Math.abs(t.clientX - held.x) < 8 || Math.abs(t.clientY - held.y) > Math.abs(t.clientX - held.x)) return;
        held.moving = true;
        tabs.classList.add('is-lifted');
      }
      e.preventDefault();
      const box = tabs.getBoundingClientRect();
      seatLens(t.clientX - box.left);
      const over = under(t.clientX);
      for (const b of tabs.querySelectorAll('.ph-tab')) b.classList.toggle('is-under', b === over);
    }, { passive: false });
    const drop = (e) => {
      if (!held?.moving) { held = null; return; }
      const over = under(e.changedTouches[0].clientX);
      held = null;
      tabs.classList.remove('is-lifted');
      for (const b of tabs.querySelectorAll('.ph-tab')) b.classList.remove('is-under');
      // The click the browser may still send for this touch is not a second choice.
      const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
      tabs.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => tabs.removeEventListener('click', swallow, true), 400);
      if (over && over.dataset.tab !== view()) go(over.dataset.tab); else seatLens();
    };
    tabs.addEventListener('touchend', drop);
    tabs.addEventListener('touchcancel', () => { held = null; tabs.classList.remove('is-lifted'); seatLens(); });
  }
  const screen = h('section', { class: 'ph-screen', hidden: true });
  const scrim = h('div', { class: 'ph-scrim', onclick: () => closeSheet() });
  const sheetTitle = h('h2', { id: 'ph-sheet-title' });
  const sheetSub = h('p', { class: 'ph-sheet-sub', hidden: true });
  const sheetBody = h('div', { class: 'ph-sheet-b' });
  // Scrolled, the sheet's head shows its edge and the content fades under it.
  // (A pane held in the sheet scrolls in a box of its own: caught on the way.)
  sheetBody.addEventListener('scroll', (event) => sheet.classList.toggle('is-scrolled', (event.target.scrollTop ?? 0) > 1), { capture: true, passive: true });
  // The handle is also a button: a sheet that has two heights can be raised
  // and lowered without a drag.
  const grab = h('button', { class: 'ph-grab', 'aria-label': L('mob.expand'), onclick: () => toggleDetent() });
  // The head is three places on one line: what may be done first at the
  // start, the name (and what it is about, under it) in the middle, and at
  // the end Done, then any other action. Each action is the same quiet pill
  // (a word) or circle (an icon), centred on the name's line, so a sheet
  // that gains an action later keeps its shape.
  const sheetLead = h('div', { class: 'ph-sheet-acts is-lead' });
  const sheetDone = h('button', { class: 'ph-done ph-hact', type: 'button', onclick: () => closeSheet() }, L('mob.done'));
  const sheetTrail = h('div', { class: 'ph-sheet-acts is-trail' }, sheetDone);
  const sheetHead = h('div', { class: 'ph-sheet-h' },
    sheetLead, h('div', { class: 'ph-sheet-name' }, sheetTitle, sheetSub), sheetTrail);
  // A sheet's own controls under its head (the Books sheet's testaments and
  // kinds): part of the head, never under it, and what the sheet holds
  // starts below them.
  const sheetTool = h('div', { class: 'ph-sheet-tool', hidden: true });
  const sheetTop = h('div', { class: 'ph-sheet-top' }, null);
  /**
   * The list's room at its top: down to the foot of the head, measured from
   * where the list starts rather than taken as the head's height, since the
   * head need not start where the list does (WebKit sets it lower).
   */
  const clearHead = () => {
    if (sheetTool.hidden) { sheetBody.style.paddingTop = ''; return; }
    // To the foot of its lowest part: in WebKit the head's own box stopped
    // short of its controls (90px of 152), which hung out of it.
    const foot = Math.max(...[sheetTop, sheetHead, sheetTool].map((el) => el.getBoundingClientRect().bottom));
    const room = foot - sheetBody.getBoundingClientRect().top;
    sheetBody.style.paddingTop = `${Math.ceil(Math.max(room, sheetTop.offsetHeight)) + 6}px`;
  };
  // Each part watched, not only the whole: WebKit took the head's height
  // before its controls were laid out (90px of 150) and told nothing after.
  const headWatch = new ResizeObserver(clearHead);
  for (const part of [sheetTop, sheetHead, sheetTool]) headWatch.observe(part);
  /**
   * An action in the sheet's head: a word, or an icon with its name for a
   * screen reader.
   * @param {{ label: string, icon?: string, run: () => void, primary?: boolean }} act
   */
  const headAction = (act) => h('button', {
    type: 'button', class: `ph-hact${act.icon ? ' is-icon' : ''}${act.primary ? ' is-primary' : ''}`,
    ...(act.icon ? { 'aria-label': act.label, title: act.label } : {}),
    onclick: () => act.run(),
  }, act.icon ? icon(act.icon) : act.label);
  // The head floats over what the sheet holds, which scrolls on under it.
  const sheet = h('section', { class: 'ph-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ph-sheet-title', tabindex: '-1' },
    sheetTop, sheetBody);
  sheetTop.append(grab, sheetHead, sheetTool);
  sheet.inert = true;
  // Once it has slid in, everything in its head has its size.
  sheet.addEventListener('transitionend', (event) => { if (event.target === sheet) clearHead(); });
  // The second translation's sheet (the reading, upright): its heading, which
  // waits as a strip over the tab bar, and stands on the row's top edge once
  // the row is brought up. See "the second translation's sheet" below.
  const dockPrev = h('button', { class: 'ph-ps-b is-prev', type: 'button', 'aria-label': L('cmd.prev'), title: L('cmd.prev') }, icon('chev'));
  const dockNext = h('button', { class: 'ph-ps-b is-next', type: 'button', 'aria-label': L('cmd.next'), title: L('cmd.next') }, icon('chev'));
  const dockName = h('button', { class: 'ph-ps-name', type: 'button', 'aria-haspopup': 'dialog' });
  // Scrolling together, at hand where the two are read: on and off in one press.
  const dockSync = h('button', { class: 'ph-ps-b is-sync', type: 'button', 'aria-label': L('cmd.sync'), title: L('cmd.sync') });
  /** Scrolling together: the desktop's own mark for it, filled while on. */
  const paintSync = (button) => {
    const linked = Boolean(state.get().syncScroll);
    button.setAttribute('aria-pressed', String(linked));
    button.replaceChildren(icon('sync-scroll'));
  };
  const runSync = () => registry.commands().find((c) => c.id === 'reading.sync')?.run();
  // Two shortcuts on the strip: the two translations swapped, and the second
  // read under each verse of the first instead of in a sheet of its own.
  const dockSwap = h('button', { class: 'ph-ps-b is-swap', type: 'button', 'aria-label': L('mob.swap'), title: L('mob.swap') }, icon('swap'));
  const dockUnder = h('button', { class: 'ph-ps-b is-under', type: 'button', 'aria-label': L('mob.alongsideUnder'), title: L('mob.alongsideUnder') }, icon('lay-list'));
  const dock = h('div', { class: 'ph-ps', role: 'toolbar', 'aria-label': L('mob.dock') },
    h('span', { class: 'ph-ps-grip', 'aria-hidden': 'true' }), dockPrev, dockSwap, dockName, dockUnder, dockSync, dockNext);
  // On its side, where the reader is, faint at the top edge once the bar has gone.
  const place = h('div', { class: 'ph-place', 'aria-hidden': 'true' });
  body.append(nav, rootTitle, place, dock, tabs, screen, scrim, sheet);

  // The side of the screen the system keeps, held upright: an iPhone Duo
  // closed has its camera, clock and battery in a column down the right, and
  // says so as a safe area on that side (84 points), with none at the top.
  // The whole layout stands beside the column (phone.css, "the system's
  // column"); on its side a phone's side insets are the bars' own to mind.
  const sideRuler = h('div', { class: 'ph-side-ruler', 'aria-hidden': 'true' });
  body.append(sideRuler);
  function sideInset() {
    const right = parseFloat(getComputedStyle(sideRuler).right) || 0;
    if (on() && right > 0 && window.innerHeight >= window.innerWidth) body.dataset.insetRight = 'on';
    else delete body.dataset.insetRight;
  }
  window.addEventListener('resize', sideInset);
  window.addEventListener('orientationchange', sideInset);
  // The system may say what it keeps after the page has started, and without
  // the window changing: the ruler is as wide as what is left, so it is watched.
  new ResizeObserver(sideInset).observe(sideRuler);
  window.addEventListener('laisiangtho:regions', sideInset);

  const glass = (...children) => h('div', { class: 'ph-glass ph-group' }, ...children);
  const navButton = (label, content, onclick, extra = '') => h('button', {
    class: `ph-btn ${extra}`.trim(), 'aria-label': label, title: label, onclick,
  }, content);
  const row = ({ glyph, title, sub = '', value = '', lang = null, onclick, chevron = true, check = false }) => h('button', { class: 'ph-row', onclick },
    glyph ? h('span', { class: 'ph-row-ic' }, icon(glyph)) : null,
    h('span', { class: 'ph-row-t', lang }, title, sub ? h('small', {}, sub) : null),
    value ? h('span', { class: 'ph-row-v' }, value) : null,
    check ? h('span', { class: 'ph-row-check' }, icon('check')) : chevron ? h('span', { class: 'ph-row-chev' }, icon('chev')) : null);
  const group = (title, rows) => (rows.length ? [title ? h('div', { class: 'ph-group-h' }, title) : null, h('div', { class: 'ph-list' }, rows)] : []);
  /** A group as a card: its name over it, what it is for under it. */
  const section = (title, rows, foot) => (rows.length ? [h('section', { class: 'ph-sec' },
    title ? h('h2', { class: 'ph-group-h' }, title) : null,
    h('div', { class: 'ph-list' }, rows),
    foot ? h('p', { class: 'ph-group-f' }, foot) : null)] : []);
  /** Rows by id into their groups; those no group names go into the last. */
  function sorted(groups, rows, prefix) {
    const left = new Map(rows);
    const out = groups.map((g) => ({ g, rows: g.items.filter((id) => left.has(id)).map((id) => { const el = left.get(id); left.delete(id); return el; }) }));
    out[out.length - 1].rows.push(...left.values());
    return out.flatMap(({ g, rows: list }) => section(L(`${prefix}.${g.id}`), list, L(`${prefix}.${g.id}Note`)));
  }

  // --- where the reader is ------------------------------------------------------

  const TABS = [
    { id: 'read', glyph: 'read', name: () => L('mob.read') },
    { id: 'search', glyph: 'tab-search', name: () => L('mob.search') },
    { id: 'library', glyph: 'tab-library', name: () => L('doc.library') },
    { id: 'study', glyph: 'note', name: () => L('mob.study') },
    { id: 'groups', glyph: 'gather', name: () => L('doc.groups') },
    { id: 'more', glyph: 'more', name: () => L('mob.more') },
  ];
  /**
   * Reading groups open to the member take the fourth place in the bar, and
   * Study moves to the top of More; otherwise Study keeps its place.
   */
  const groupsTab = () => {
    const groups = ctx.account?.member?.groups;
    return Boolean(registry.getDoc('groups') && (groups?.use || groups?.start));
  };
  const tabsShown = () => TABS.filter((t) => (t.id !== 'search' || hasPane('search'))
    && (t.id !== 'groups' || groupsTab()) && (t.id !== 'study' || !groupsTab()));
  const hasPane = (id) => registry.panes().some((pane) => pane.id === id);

  /** Which tab is in front, from what the workspace is showing. */
  function view() {
    if (list) return list;
    const tab = workspace.activeTab;
    if (!tab || tab.kind === 'chapter') return 'read';
    if (tab.kind === 'pane:search') return 'search';
    if (tab.kind === 'library') return 'library';
    if (tab.kind === 'groups' && groupsTab()) return 'groups';
    return origin.get(tab.id) ?? 'more';
  }

  /**
   * Tabs opened from Study or More are closed when the reader goes somewhere
   * else: a phone has no tab strip to close them from, and one left behind
   * would be where its pane opened from then on.
   */
  function closeListed() {
    for (const id of [...origin.keys()]) {
      origin.delete(id);
      if (workspace.tabs.some((tab) => tab.id === id)) workspace.closeTab(id);
    }
  }

  async function go(id) {
    if (backing) await backing;
    closeSheet();
    closeListed();
    if (id === 'study' || id === 'more') { list = id; paint(); return; }
    list = null;
    if (id === 'read') {
      const chapter = [...workspace.tabs].reverse().find((tab) => tab.kind === 'chapter');
      if (chapter) workspace.activate(chapter.id);
      else await workspace.openChapter(state.get().book, state.get().chapter);
    } else if (id === 'search' && hasPane('search')) await workspace.openPaneTab('search');
    else if (id === 'library') await workspace.openDoc('library');
    else if (id === 'groups') await workspace.openDoc('groups');
    paint();
  }

  /**
   * A tab pressed again, one step at a time, as a phone's own tabs go: back
   * from a page to the list it was opened from; at the list, up to its top;
   * at the top already, a shake to say there is nowhere further.
   */
  function tapTab(id, button) {
    if (id !== view()) { go(id); return; }
    if (sheetOpen()) closeSheet();
    if (body.dataset.phoneView === 'page') { tapBack(); return; }
    const scroller = list ? screen : chrome.panes.querySelector(SCROLLERS);
    if (scroller && scroller.scrollTop > 2) {
      scroller.scrollTo({ top: 0, behavior: still.matches ? 'auto' : 'smooth' });
      showBar();
      return;
    }
    if (!still.matches) {
      button.animate([{ transform: 'none' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(3px)' }, { transform: 'none' }],
        { duration: 380, easing: 'ease-in-out' });
    }
  }

  /**
   * Back from the button over the page: the page goes off to the trailing
   * side with what it goes back to coming in from behind, as when it is
   * taken back by the finger.
   */
  // ---- a place that draws its own parts (Groups) -----------------------------
  //
  // Groups shows one part at a time (its list, a group, the group's info),
  // and says for each what the bar holds (`head` in the API below): the
  // title, a line under it, Back (or none) and the buttons at the end. The
  // bar and the large title are the same as every page's, so Back stands
  // where every Back stands, and a swipe from the edge takes the part back.
  /** @type {null | { key: string, title: string, count?: string, sub?: string, small?: boolean, back?: (() => void) | null, trail?: { icon: string, label: string, run: (b: HTMLElement) => void, badge?: number }[] }} */
  let ownHead = null;
  /**
   * The buttons at the end of a tab's bar and a list's, so every place has
   * its title and its tools in the same row: what the place is used for
   * most, a press away. Each is a command the build has (registry), left out
   * when it has not.
   */
  const TOP_BUTTONS = {
    search: () => [{ icon: 'book-open', label: L('mob.books'), run: () => openPicker() }],
    library: () => [command('library.import', 'plus'), command('library.check', 'refresh')],
    // Opened from the list as its row would open it, so Back comes back to More.
    more: () => (registry.getDoc('settings') ? [{ icon: 'settings', label: registry.getDoc('settings').title, run: () => openFrom('more', () => workspace.openDoc('settings')) }] : []),
  };
  function command(id, glyph) {
    const found = registry.commands().find((c) => c.id === id);
    return found ? { icon: glyph ?? found.icon, label: found.title, run: () => found.run() } : null;
  }
  const topButtons = (place) => (TOP_BUTTONS[place]?.() ?? []).filter(Boolean);
  const trailSet = (buttons) => h('span', { class: 'ph-trail-set' }, ...buttons.map((t) => {
    const b = navButton(t.label, [icon(t.icon), t.badge ? h('span', { class: 'ph-badge' }, t.badge > 99 ? '99+' : String(t.badge)) : null], () => t.run(b), 'ph-trail-btn');
    return glass(b);
  }));

  function paintOwnNav() {
    const head = ownHead;
    fill(nav,
      head.back ? glass(navButton(L('mob.back'), icon('chev-back'), tapBack, 'ph-back')) : h('span', { class: 'ph-slot' }),
      h('div', { class: `ph-title${head.sub ? ' has-sub' : ''}`, role: 'heading', 'aria-level': '1' },
        h('span', { class: 'ph-title-t' }, head.title), head.sub ? h('small', {}, head.sub) : null),
      head.trail?.length ? trailSet(head.trail) : h('span', { class: 'ph-slot ph-trail' }));
  }
  function paintOwnTitle() {
    const head = ownHead;
    if (!head || head.small) { fill(rootTitle); return; }
    fill(rootTitle, head.title, head.count ? h('span', { class: 'ph-count' }, head.count) : null, head.sub ? h('small', {}, head.sub) : null);
    rootTitle.classList.toggle('has-sub', Boolean(head.sub));
  }

  function tapBack() {
    if (turning) return;
    if (still.matches || !(body.dataset.phoneView === 'page' || (view() === 'groups' && ownHead?.back))) { back(); return; }
    underFor();
    backing = takeBack(rtlShell() ? -0.001 : 0.001, true).finally(() => { backing = null; });
  }
  /** A Back on its way: anywhere else asked for meanwhile waits for it to land. */
  let backing = null;

  /** Open something from a list, remembering the list for the way back. */
  /** Where each list was scrolled to when a page was opened from it: Back comes back there. */
  const listTops = new Map();
  async function openFrom(from, open) {
    listTops.set(from, screen.scrollTop);
    moving = 'push';
    list = null;
    await open();
    const tab = workspace.activeTab;
    if (tab && tab.kind !== 'chapter') origin.set(tab.id, from);
    paint();
  }

  /** A page with places of its own inside it (Settings' sections) takes Back first. */
  let backHook = null;
  /** Whether Back would stay within the page (a section of Settings): nothing to show under it. */
  let backWithin = null;

  /** Set by a page taken back by the finger: it has already moved, and Back adds no slide. */
  let hush = false;
  function back() {
    const quiet = hush;
    hush = false;
    // A place that draws its own parts (Groups) goes back within itself.
    if (view() === 'groups' && ownHead?.back) { ownHead.back(); return; }
    if (backHook?.()) return;
    moving = quiet ? null : 'pop';
    const tab = workspace.activeTab;
    const from = tab ? origin.get(tab.id) : null;
    if (tab && from) { origin.delete(tab.id); workspace.closeTab(tab.id); }
    list = from ?? 'more';
    paint();
  }

  /** What lies over the page and closes on Escape: menus, popovers, dialogs. */
  const OVERLAYS = '.scrim:not([hidden]), .popover:not([hidden]), .navpop:not([hidden])';

  /**
   * The system's own Back (Android's button and gesture), one step at a time
   * the way a phone app goes back: whatever is open over the page first, then
   * the page itself, then the reading. On the reading with nothing open there
   * is nothing behind, and the answer is false: the app is left.
   *
   * An overlay is closed the way a keyboard closes it, with Escape sent to
   * whatever has the focus, so each keeps its own idea of what closing means
   * (a dialog answers no; a form is abandoned).
   */
  function systemBack() {
    if (sheetOpen()) { closeSheet(); return true; }
    if (document.querySelector(OVERLAYS)) {
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return true;
    }
    if (!on()) return false;
    const now = view();
    if (now === 'read') return false;
    if (now === 'search' || now === 'library') { go('read'); return true; }
    // Groups: a step back within it (the info, then the conversation, then
    // the list); from its list, the reading, as from Search and Library.
    if (now === 'groups') {
      if (ownHead?.back) back(); else go('read');
      return true;
    }
    back();
    return true;
  }

  // --- painting -------------------------------------------------------------------

  /** What was in front at the last paint: the view, the tab, the list. */
  let front = '';
  /** 'push' going into a page from a list, 'pop' coming back: the next paint slides it. */
  let moving = null;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  /**
   * A page goes in from the trailing edge over the list, and the list comes
   * back from a little way behind the leading edge: the movement of a
   * system's own navigation stack.
   */
  function slide(to, direction) {
    if (still.matches || !to?.animate) return;
    const rtl = document.dir === 'rtl' || document.documentElement.dir === 'rtl';
    const from = direction === 'push' ? (rtl ? '-100%' : '100%') : (rtl ? '30%' : '-30%');
    to.animate(direction === 'push'
      ? [{ transform: `translateX(${from})`, boxShadow: '-12px 0 30px rgba(10, 8, 20, .14)' }, { transform: 'none', boxShadow: '-12px 0 30px rgba(10, 8, 20, 0)' }]
      : [{ transform: `translateX(${from})`, opacity: 0.7 }, { transform: 'none', opacity: 1 }],
    { duration: direction === 'push' ? 460 : 400, easing: 'cubic-bezier(.32, .72, 0, 1)' });
    // The controls come with the page they belong to: the new page's name and
    // Back slide in a little from its side as they fade in.
    const by = (direction === 'push') !== rtl ? 28 : -28;
    const entering = nav.animate([{ opacity: 0, transform: `translateX(${by}px)` }, { opacity: 1, transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.32, .72, 0, 1)' });
    // Taken off once its time is up, finished or not: in WebKit the bar was
    // left at the animation's start, 28px to the side, Back and all.
    const off = () => { clearTimeout(late); entering.cancel(); };
    const late = setTimeout(off, 420);
    entering.addEventListener('finish', off, { once: true });
  }

  // A canvas page's tools are a capsule of glass (phone.css). On its side the
  // capsule stands at the end of the top row, so the bar keeps a place that
  // wide for it: the name then gives way to it rather than running under it.
  const TOOLS = '.doc-full > :is(.ov-bar, .cd-bar, .pj-bar)';
  let toolsHeld = null;
  const holding = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    body.style.setProperty('--ph-tools-w', `${toolsHeld?.isConnected ? Math.ceil(toolsHeld.getBoundingClientRect().width) : 0}px`);
    // A name with no room for a word of it is left out, not cut to a letter.
    requestAnimationFrame(() => {
      const title = nav.querySelector(':scope > .ph-title');
      nav.classList.toggle('is-crowded', Boolean(toolsHeld && title && title.parentElement.clientWidth && title.clientWidth < 64));
    });
  });
  function holdRoom(bar) {
    if (bar === toolsHeld) return;
    if (toolsHeld) holding?.unobserve(toolsHeld);
    toolsHeld = bar;
    // The bar's own width too: a phone turned changes the room, not the capsule.
    if (bar) { holding?.observe(bar); holding?.observe(nav); } else {
      holding?.unobserve(nav);
      body.style.removeProperty('--ph-tools-w');
      nav.classList.remove('is-crowded');
    }
  }

  // A page that is a canvas: drawn edge to edge, not a column of text that
  // scrolls (the voices are a list, full width, but read like any page).
  const CANVAS = '.doc-full';
  function paint() {
    const phone = on();
    if (phone) body.dataset.phone = 'on'; else delete body.dataset.phone;
    if (!phone) { closeSheet(); return; }
    const now = view();
    const tab = workspace.activeTab;
    const reading = now === 'read';
    // A pane over the reading is about the reading: once a link in it has
    // gone to another passage, or the reading is no longer in front, the
    // sheet would only be in the way of what was asked for.
    if (sheetPane && sheetOpen() && (!reading || passageKey() !== sheetAt)) closeSheet();
    // Groups, a tab of its own, draws its own heads (features/groups): no bar
    // and no large title from here.
    const own = now === 'groups';
    const paged = !list && !reading && now !== 'search' && now !== 'library' && !own;
    body.dataset.phoneView = list ? 'list' : reading ? 'read' : paged ? 'page' : own ? 'groups' : 'root';
    // The verse tip points at a number of the reading: it does not stay over another page.
    if (!reading) dropHint();

    // Built once and updated in place: a control rebuilt under a finger, a
    // focus or a screen reader's cursor is a control taken away.
    // Drawn again only when which tabs there are changes (Groups for Study, once signed in).
    const shownTabs = tabsShown();
    const set = shownTabs.map((t) => t.id).join(' ');
    if (tabs.dataset.set !== set) {
      tabs.dataset.set = set;
      fill(tabs, lens, ...shownTabs.map((t) => h('button', {
        class: 'ph-tab', dataset: { tab: t.id }, 'aria-label': t.name(), title: t.name(), onclick: (event) => tapTab(t.id, event.currentTarget),
      }, icon(t.glyph))));
    }
    for (const button of tabs.querySelectorAll('.ph-tab')) {
      if (button.dataset.tab === now) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    seatLens();
    paintMoreTab();
    paintGroupsTab();

    const doc = paged && tab
      ? (tab.kind.startsWith('pane:') ? registry.panes().find((pane) => pane.id === tab.kind.slice(5)) : registry.getDoc(tab.kind))
      : null;
    const { book, chapter } = state.get();
    // Every place but the reading and Search has a large title at the top
    // of the page, and the same name small in the middle of the bar once
    // the large one has scrolled under it. The bar has a place either side
    // of the name, the same width: Back (or nothing) on the leading side,
    // the page's own buttons (or nothing) on the trailing one, so the name
    // stands in the middle whatever is beside it.
    const named = list ? L(list === 'study' ? 'mob.study' : 'mob.more')
      : doc ? doc.title
        : own ? ownHead?.title ?? ''
          : !reading ? TABS.find((t) => t.id === now)?.name() ?? '' : '';
    // The page's own button, opposite Back, when it has one (registry.doc's `trail`).
    const trail = paged && typeof doc?.trail === 'function' ? doc.trail() : null;
    // A tab's and a list's own buttons at the end of the bar (TOP_BUTTONS).
    const tops = !paged && !reading && !own ? topButtons(list ?? now) : [];
    const drawn = reading && tab ? `read|${playing ? 'np' : ''}|${workspace.primaryName()}|${workspace.bookName(book)}|${workspace.number(chapter)}|${workspace.lang()}|${second() ? 2 : 1}|${state.get().syncScroll ? 'linked' : ''}`
      : own && ownHead ? `own|${ownHead.key}`
        : named ? `${paged ? 'page' : 'top'}|${named}|${trail ? `${trail.icon}:${trail.badge ?? 0}` : ''}|${tops.map((t) => t.icon).join(',')}` : '';
    if (drawn !== nav.dataset.drawn) {
      nav.dataset.drawn = drawn;
      if (reading && tab) paintReadNav();
      else if (own && ownHead) paintOwnNav();
      else if (named) {
        fill(nav,
          paged ? glass(navButton(L('mob.back'), icon('chev-back'), tapBack, 'ph-back')) : h('span', { class: 'ph-slot' }),
          h('div', { class: 'ph-title', role: 'heading', 'aria-level': '1' }, named),
          trail
            ? glass((() => {
              const b = navButton(trail.label, [icon(trail.icon), trail.badge ? h('span', { class: 'ph-badge' }, trail.badge > 99 ? '99+' : String(trail.badge)) : null], () => trail.run(b), 'ph-trail-btn');
              return b;
            })())
            : tops.length ? trailSet(tops) : h('span', { class: 'ph-slot ph-trail' }));
      } else fill(nav);
    }
    // A page that is a canvas (the link graph, the study board, the cards)
    // does not scroll: it has its name in the bar from the start, and no
    // large title over its tools.
    const canvas = paged && Boolean(chrome.panes.querySelector(CANVAS));
    body.classList.toggle('ph-canvas', canvas);
    holdRoom(canvas ? chrome.panes.querySelector(TOOLS) : null);
    // The large title: Search and Library's own, and every page's (a list
    // has its own, in the list).
    if (own) paintOwnTitle();
    else rootTitle.textContent = !list && !reading && !canvas ? (paged ? named : TABS.find((t) => t.id === now)?.name() ?? '') : '';
    body.classList.toggle('ph-fixed-title', own && Boolean(ownHead?.small));

    const listWas = !screen.hidden;
    screen.hidden = !list;
    if (list) {
      paintList();
      // Come back to a list where it was left, not to its top.
      if (!listWas) screen.scrollTop = listTops.get(list) ?? 0;
    }
    const direction = moving;
    moving = null;
    // A page that has just come to the front starts with its controls in
    // place; one being scrolled keeps what the scroll made of them.
    const shown = `${body.dataset.phoneView}|${tab?.id ?? ''}|${list ?? ''}`;
    if (shown !== front) {
      if (direction && front) slide(list ? screen : chrome.panes.closest('.workspace') ?? chrome.panes, direction);
      front = shown;
      setOff(0);
      const at = (list ? screen : chrome.panes.querySelector(SCROLLERS))?.scrollTop ?? 0;
      // The bar moves by how far this page moves from here, not by where
      // the last page was left: what a page reports as it arrives (the
      // workspace putting it back where it was) is where it starts from.
      rebase = performance.now() + 400;
      lastY = at;
      mark(at);
    }
    if (reading && !state.get().verseHintSeen) setTimeout(() => offerHint(), 600);
  }

  function paintReadNav() {
    const { book, chapter } = state.get();
    place.textContent = `${workspace.bookName(book)} ${workspace.number(chapter)} · ${workspace.primaryName()}`;
    fill(nav,
      glass(navButton(L('cmd.translation'), h('span', { class: 'ph-pill' }, workspace.primaryName()), openTranslations, 'ph-tr')),
      // While a chapter is read aloud, its player may stand here instead (features/speech).
      playing ?? h('button', {
        class: 'ph-glass ph-where', 'aria-haspopup': 'dialog', lang: workspace.lang(), onclick: openPicker,
        'aria-label': `${workspace.englishRef(book, chapter)} — ${L('mob.books')}`,
      }, h('span', {}, `${workspace.bookName(book)} ${workspace.number(chapter)}`), icon('chev')),
      glass(
        // On its side there is no sheet to carry it: scrolling together is in the bar (phone.css shows it there only).
        second() ? (() => { const b = navButton(L('cmd.sync'), null, runSync, 'ph-sync'); paintSync(b); return b; })() : null,
        navButton(L('cmd.reading'), 'Aa', (event) => readingPanel.toggle(event.currentTarget), 'ph-aa'),
        navButton(L('mob.chapterMenu'), icon('more'), openChapterMenu, 'ph-menu')));
  }

  function paintList() {
    const from = list;
    const paneRow = (pane) => row({ glyph: pane.icon, title: pane.title, onclick: () => openFrom(from, () => workspace.openPaneTab(pane.id)) });
    const docRow = (doc) => row({ glyph: doc.icon ?? 'files', title: doc.title, onclick: () => openFrom(from, () => workspace.openDoc(doc.id)) });
    if (from === 'study') {
      const panes = STUDY_PANES.map((id) => registry.panes().find((pane) => pane.id === id)).filter(Boolean);
      const docs = STUDY_DOCS.map((id) => registry.getDoc(id)).filter(Boolean);
      fill(screen,
        h('h1', { class: 'ph-big' }, L('mob.study')),
        // In one column upright; on its side, two (phone.css).
        h('div', { class: 'ph-cols' },
          ...sorted(STUDY_GROUPS, [...panes.map((pane) => [pane.id, paneRow(pane)]), ...docs.map((doc) => [doc.id, docRow(doc)])], 'mob.g'),
          ...section(L('mob.history'), historyRows(8), L('mob.g.historyNote'))));
      return;
    }
    const guide = registry.panes().find((pane) => pane.id === 'guide');
    const docs = registry.docs().filter((doc) => !NOT_IN_MORE.has(doc.id));
    const withGroups = groupsTab();
    fill(screen,
      h('h1', { class: 'ph-big' }, L('mob.more')),
      h('div', { class: 'ph-cols' },
        ...(accountOn() && !ctx.account.member ? [accountRow()] : section('', [accountRow(), notificationsRow(), withGroups ? null : groupsRow(), workspaceRow()].filter(Boolean))),
        // Groups in the bar: Study is here, first, as tiles.
        ...(withGroups ? studyTiles() : []),
        ...sorted(MORE_GROUPS, [...(guide ? [['guide', paneRow(guide)]] : []), ...docs.map((doc) => [doc.id, docRow(doc)])], 'mob.m'),
        ...(withGroups ? section(L('mob.history'), historyRows(5), L('mob.g.historyNote')) : [])));
  }

  /**
   * Study's places as tiles, four to a row, in the order of its groups: what
   * the Study tab lists, at the top of More while Groups has its place.
   */
  function studyTiles() {
    const panes = STUDY_PANES.map((id) => registry.panes().find((pane) => pane.id === id)).filter(Boolean);
    const docs = STUDY_DOCS.map((id) => registry.getDoc(id)).filter(Boolean);
    const all = new Map([
      ...panes.map((pane) => [pane.id, { glyph: pane.icon, title: pane.title, open: () => workspace.openPaneTab(pane.id) }]),
      ...docs.map((doc) => [doc.id, { glyph: doc.icon ?? 'files', title: doc.title, open: () => workspace.openDoc(doc.id) }]),
    ]);
    const order = [...STUDY_GROUPS.flatMap((g) => g.items), ...all.keys()].filter((id, i, ids) => all.has(id) && ids.indexOf(id) === i);
    if (!order.length) return [];
    return [h('section', { class: 'ph-sec ph-study' },
      h('h2', { class: 'ph-group-h' }, L('mob.study')),
      h('div', { class: 'ph-tiles' }, order.map((id) => {
        const it = all.get(id);
        return h('button', { type: 'button', class: 'ph-tile', dataset: { place: id }, onclick: () => openFrom('more', it.open) },
          h('span', { class: 'ph-tile-ic' }, icon(it.glyph)), h('span', { class: 'ph-tile-t' }, it.title));
      })))];
  }

  /** The Groups tab: a dot while messages or an invite wait. */
  function paintGroupsTab() {
    const button = tabs.querySelector('.ph-tab[data-tab="groups"]');
    if (!button) return;
    const groups = ctx.account?.member?.groups;
    const waiting = Boolean(groups?.unread || groups?.invites);
    button.classList.toggle('has-dot', waiting);
  }

  // --- the account ------------------------------------------------------------------

  const accountOn = () => Boolean(ctx.account?.available) && Boolean(registry.getDoc('account'));
  // Who is signed in changes the tab bar and the first rows of More; drawn
  // once every other listener has run, so pages a feature adds on the same
  // change (Groups) are there to be listed.
  ctx.account?.onChange(() => queueMicrotask(paint));

  /** The head of More: the sign-in card, or who is signed in. */
  function accountRow() {
    if (!accountOn()) return null;
    const member = ctx.account.member;
    const open = () => openFrom('more', () => workspace.openDoc('account'));
    if (!member) {
      // Signed in from here; the website comes back to the Account page.
      return h('div', { class: 'ph-signin signin-card' },
        h('strong', {}, L('acct.signIn')),
        h('p', {}, L('acct.why')),
        providerLinks(ctx.account, { back: '/?doc=account', L }));
    }
    const r = row({ title: member.name, sub: member.acting ? L('test.actingSub', { name: member.acting.name }) : L(`acct.role.${member.role}`), onclick: open });
    r.classList.toggle('is-acting', Boolean(member.acting));
    r.prepend(h('span', { class: 'ph-row-ic' }, avatar(member, 'ph-avatar')));
    return r;
  }

  /** Under the member, while reading groups are open to them (features/groups). */
  /** Under the member: Notifications, with how many are unread. */
  function notificationsRow() {
    const doc = registry.getDoc('notifications');
    if (!doc || !ctx.account?.member) return null;
    const unread = ctx.account.member.notifications ?? 0;
    return row({
      glyph: doc.icon, title: doc.title,
      value: unread ? h('span', { class: 'wk-badge' }, unread > 99 ? '99+' : String(unread)) : '',
      onclick: () => openFrom('more', () => workspace.openDoc('notifications')),
    });
  }

  function groupsRow() {
    const doc = registry.getDoc('groups');
    const groups = ctx.account?.member?.groups;
    if (!doc || !(groups?.use || groups?.start)) return null;
    const unread = groups.unread ?? 0;
    return row({
      glyph: doc.icon, title: doc.title,
      value: unread ? h('span', { class: 'wk-badge' }, unread > 99 ? '99+' : String(unread)) : '',
      onclick: () => openFrom('more', () => workspace.openDoc('groups')),
    });
  }

  /** Under the member, for admins and owners: the Workspace, with the Inbox's unread count. */
  function workspaceRow() {
    const doc = registry.getDoc('workspace');
    if (!doc || !ctx.account?.member) return null;
    const unread = ctx.account.member.unread ?? 0;
    return row({
      glyph: doc.icon, title: doc.title,
      value: unread ? h('span', { class: 'wk-badge' }, unread > 99 ? '99+' : String(unread)) : '',
      onclick: () => openFrom('more', () => workspace.openDoc('workspace')),
    });
  }

  /** The More tab shows the member once they are signed in. */
  function paintMoreTab() {
    const button = tabs.querySelector('.ph-tab[data-tab="more"]');
    if (!button) return;
    const member = accountOn() ? ctx.account.member : null;
    const drawn = member ? `member|${member.id}|${member.avatar_url ?? ''}|${member.name}|${member.acting ? 'acting' : ''}` : 'more';
    if (button.dataset.drawn === drawn) return;
    button.dataset.drawn = drawn;
    fill(button, member ? avatar(member, 'ph-tab-avatar') : icon('more'));
    button.classList.toggle('is-member', Boolean(member));
    button.classList.toggle('is-acting', Boolean(member?.acting));
  }

  // --- history ----------------------------------------------------------------------

  const history = () => (Array.isArray(records.get(HISTORY_KEY, null)?.list) ? records.get(HISTORY_KEY, null).list : []);
  let lastSeen = '';
  let historyFailed = false;
  function remember() {
    const { book, chapter } = state.get();
    const key = `${book}.${chapter}`;
    if (key === lastSeen || workspace.activeTab?.kind !== 'chapter') return;
    lastSeen = key;
    const next = [{ book, chapter, at: Date.now() }, ...history().filter((item) => item.book !== book || item.chapter !== chapter)].slice(0, HISTORY_CAP);
    // Said once: a store that cannot be written to fails at every chapter.
    records.save(HISTORY_KEY, { list: next }).catch((err) => {
      if (!historyFailed) chrome.notify(err.message, 'error');
      historyFailed = true;
    });
  }
  function historyRows(limit) {
    const { book, chapter } = state.get();
    return history().filter((item) => item.book !== book || item.chapter !== chapter).slice(0, limit).map((item) => row({
      glyph: 'clock', title: `${workspace.bookName(item.book)} ${workspace.number(item.chapter)}`, lang: workspace.lang(),
      onclick: async () => { list = null; closeSheet(); await go('read'); await workspace.openChapter(item.book, item.chapter); paint(); },
    }));
  }

  // --- sheets -------------------------------------------------------------------------

  let detent = 'auto';
  let onClose = null;
  const sheetOpen = () => sheet.classList.contains('is-on');

  /**
   * @param {string} title
   * @param {(Node|null)[]} content
   * @param {{ tall?: boolean, closed?: () => void }} [options] `tall` opens at
   *        half height and can be pulled to the full screen
   */
  /** What is behind a sheet, taken out of reach while one is up. */
  const behind = () => [chrome.element, nav, rootTitle, tabs, screen];
  let opener = null;
  // A button that opens a sheet also puts it away (Aa, ⋯, a translation's
  // name). The press that lands on it while the sheet is up closes the sheet
  // first (the box's own "pressed outside", the scrim), and the page behind is
  // live again by the time the click arrives: without this, that click would
  // open the sheet again at once, a flash. So the click that ends the press
  // that closed the sheet does nothing more, on the button that opened it.
  let pressed = null;
  let sheetFrom = null;
  let closedIn = null;
  window.addEventListener('pointerdown', (event) => {
    pressed = { el: event.target.closest?.('button, [role="button"]') ?? null, at: performance.now(), up: false };
  }, true);
  window.addEventListener('pointerup', () => { if (pressed) pressed.up = true; }, true);
  window.addEventListener('click', (event) => {
    const press = closedIn;
    closedIn = null;
    if (sheetOpen() || !press || press !== pressed || !sheetFrom?.isConnected || !sheetFrom.contains(event.target)) return;
    event.stopPropagation();
    event.preventDefault();
  }, true);

  /** The most a sheet may stand: the screen, less the room at its top. */
  const tallest = () => Math.round(window.innerHeight * 0.94);
  /** Faster than this when the finger lifts, in px a millisecond, is a flick. */
  const FLICK = 0.55;
  /** How far the page behind is dimmed: 0 at a sheet's resting height, 1 at its tallest. */
  const dim = (value) => scrim.style.setProperty('--ph-dim', String(Math.max(0, Math.min(1, value))));

  /** Until when a sheet's height is on its way to "as tall as it holds", to be let go to that then. */
  let heightTimer = null;
  /**
   * A height step, travelled to from the height the sheet has now. "As tall
   * as it holds" cannot be travelled to as such, so its height is measured
   * and travelled to, and let go once there.
   */
  function setDetent(next) {
    const from = sheet.offsetHeight;
    detent = next;
    sheet.classList.toggle('is-full', next === 'full');
    clearTimeout(heightTimer);
    let to;
    if (next === 'full') to = tallest();
    else if (next === 'half') to = Math.round(window.innerHeight * 0.56);
    else { sheet.style.height = ''; to = sheet.offsetHeight; }
    if (from > 0 && sheetOpen()) {
      sheet.style.height = `${from}px`;
      void sheet.offsetHeight;
    }
    sheet.style.height = `${to}px`;
    if (next === 'auto') heightTimer = setTimeout(() => { if (detent === 'auto' && !drag) sheet.style.height = ''; }, 560);
    dim(next === 'full' ? 1 : 0);
    grab.hidden = false;
    grab.disabled = false;
    grab.setAttribute('aria-label', L(next === 'full' ? 'mob.collapse' : 'mob.expand'));
    grab.setAttribute('aria-expanded', String(next === 'full'));
  }
  /** Where a sheet rests when it is not at its tallest: as tall as what it holds, or half the screen. */
  let rest = 'auto';
  /** How tall the sheet stood when it last rested, to come back to from its tallest. */
  let restPx = 0;
  function toggleDetent() {
    if (dragged) return;
    if (detent !== 'full') restPx = sheet.offsetHeight;
    setDetent(detent === 'full' ? rest : 'full');
  }

  /**
   * @param {string} title
   * @param {Node[]} content
   * @param {{ tall?: boolean, closed?: (() => void) | null, sub?: string,
   *           lead?: { label: string, icon?: string, run: () => void }[],
   *           actions?: { label: string, icon?: string, run: () => void, primary?: boolean }[],
   *           tool?: Node | null }} [options]
   *        `sub`: a line under the name; `lead`: actions at the start of the head;
   *        `actions`: more at its end, after Done; `tool`: the sheet's own
   *        controls, held under the head.
   */
  function openSheet(title, content, { tall = false, closed = null, sub = '', lead = [], actions = [], tool = null } = {}) {
    dropHint();
    if (sheetOpen()) onClose?.();
    else {
      opener = document.activeElement;
      // What was pressed to open it, if anything was just now (WebKit does not focus a button pressed).
      sheetFrom = pressed && performance.now() - pressed.at < 1000 ? pressed.el : null;
    }
    onClose = closed;
    sheetTitle.textContent = title;
    sheetSub.textContent = sub;
    sheetSub.hidden = !sub;
    fill(sheetLead, ...lead.map(headAction));
    fill(sheetTrail, sheetDone, ...actions.map(headAction));
    fill(sheetTool, tool);
    sheetTool.hidden = !tool;
    clearHead();
    requestAnimationFrame(clearHead);
    fill(sheetBody, ...content);
    sheetBody.scrollTop = 0;
    sheet.classList.remove('is-scrolled');
    rest = tall ? 'half' : 'auto';
    setDetent(rest);
    sheet.style.transform = '';
    sheet.inert = false;
    for (const el of behind()) el.inert = true;
    sheet.classList.add('is-on');
    scrim.classList.add('is-on');
    // Focus goes into the sheet, so a keyboard and a screen reader are in it
    // too; it goes back to what opened the sheet when it is put away.
    sheet.focus({ preventScroll: true });
    setOff(0);
  }
  function closeSheet() {
    if (!sheetOpen()) return;
    // Closed while a finger is still down: the click that follows is that press's.
    closedIn = pressed && !pressed.up ? pressed : null;
    sheet.classList.remove('is-on');
    scrim.classList.remove('is-on');
    sheet.style.transform = '';
    sheet.inert = true;
    for (const el of behind()) el.inert = false;
    const done = onClose;
    onClose = null;
    done?.();
    const back = opener;
    opener = null;
    if (back?.isConnected && on()) back.focus({ preventScroll: true });
  }
  window.addEventListener('keydown', (event) => { if (event.key === 'Escape' && sheetOpen()) { event.stopPropagation(); closeSheet(); } }, true);
  // A phone turned: the heights were the other screen's. An open sheet takes
  // its step again at the new size; one whose box was put away meanwhile (a
  // popover closed by the turn) is put away with it, not left empty.
  window.addEventListener('resize', () => {
    if (!sheetOpen()) { sheet.style.height = ''; return; }
    requestAnimationFrame(() => {
      if (!sheetOpen() || drag) return;
      const empty = lent ? (lent.hidden || !sheetBody.contains(lent)) : !sheetBody.childElementCount;
      if (empty) { closeSheet(); return; }
      setDetent(detent);
    });
  });

  // ---- the desktop's popovers, as sheets -------------------------------------
  // A box that points at its button (the text settings, a translation's
  // details, a menu, a colour, a word, a passage looked at) is a desktop's
  // shape. On a phone it is lent to the sheet while it is open: it opens and
  // closes as it always has, and the sheet follows it. The verse bar stays
  // what it is, a bar over the verses.
  const POPOVERS = '.popover:not(.vbar), .navpop.peek';
  const TITLED = [['rpanel', 'cmd.reading'], ['trinfo', 'cmd.translationInfo']];
  let lent = null;
  function present(el, { home = null, after = null } = {}) {
    const key = TITLED.find(([name]) => el.classList.contains(name))?.[1];
    lent = el;
    el.classList.add('in-sheet');
    // A box may name itself for the sheet (a Strong's number's box, its number).
    openSheet(el.dataset.sheetTitle || (key ? L(key) : el.getAttribute('aria-label') ?? ''), [el], {
      tall: el.classList.contains('rpanel'),
      closed: () => {
        lent = null;
        el.classList.remove('in-sheet');
        if (home) {
          // A part of a page, lent: put back where it was, and closed by its own control.
          home.insertBefore(el, after?.parentNode === home ? after : null);
          if (!el.hidden) lendBack?.(el);
        } else {
          el.hidden = true;
          document.body.append(el);
        }
      },
    });
  }
  new MutationObserver((records) => {
    if (!on()) return;
    for (const { target } of records) {
      // Only the shell's own, which live on the page's body; a feature's
      // panels (the card studio's) have their own place on a phone.
      if (!(target instanceof HTMLElement) || !target.matches(POPOVERS)) continue;
      if (target.parentElement !== document.body && lent !== target) continue;
      if (!target.hidden && lent !== target) present(target);
      else if (target.hidden && lent === target) closeSheet();
    }
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  // A box that renames itself while lent (another Strong's number chosen in it).
  new MutationObserver(() => { if (lent?.dataset.sheetTitle) sheetTitle.textContent = lent.dataset.sheetTitle; })
    .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-sheet-title'] });

  // Search's filters are a part of its page that opens under its button: on
  // a phone they are lent to the sheet as the boxes are, and its button
  // closes them when the sheet goes.
  let lendBack = null;
  new MutationObserver((records) => {
    if (!on()) return;
    for (const { target } of records) {
      if (!(target instanceof HTMLElement) || !target.matches('.search-filters')) continue;
      if (!target.hidden && lent !== target) {
        const home = target.parentNode;
        const after = target.nextSibling;
        const toggle = home?.querySelector('.sf-toggle');
        lendBack = () => toggle?.click();
        present(target, { home, after });
        sheetTitle.textContent = target.dataset.sheetTitle || (toggle?.querySelector('.sf-scope')?.textContent ?? '');
      } else if (target.hidden && lent === target) closeSheet();
    }
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  // A press in the sheet is not a press outside the box it holds: the box's
  // own "close when pressed outside" would otherwise close it under the
  // finger that came to drag the sheet.
  sheet.addEventListener('pointerdown', (event) => { if (lent) event.stopPropagation(); });

  // ---- a sheet under the finger ---------------------------------------------
  // A sheet is taken hold of anywhere on it, as a system's own are: by its
  // handle, its heading, or what it holds. What it holds scrolls first where
  // there is something to scroll; at the top of it, a pull down takes the
  // sheet, and a pull up takes it too while it can still grow.
  //
  // Down, the sheet moves as it is, and the page behind comes back with it.
  // Up, it grows to its tallest, and the page behind dims. Letting go, one
  // rule decides where it goes (dragEnd): where it would come to rest, from
  // where it is and how fast the finger left it. It travels there from where
  // it was let go, in one movement, in time for the distance.
  let drag = null;
  /** A drag just ended: the click that follows it is not a press. */
  let dragged = false;

  /** How tall the sheet may grow from `base`: the most the screen gives it. */
  const growth = (base) => Math.max(tallest(), base);

  function dragStart(y, at) {
    const height = sheet.offsetHeight;
    const full = detent === 'full';
    // Where it rests when it is not at its tallest: as it stood before it grew.
    if (!full) restPx = height;
    const resting = full ? Math.min(height, restPx || Math.round(window.innerHeight * 0.56)) : height;
    drag = { y, height, full, resting, top: full ? height : growth(height), dy: 0, lastY: y, lastT: at, speed: 0 };
    sheet.classList.add('is-drag');
    scrim.classList.add('is-drag');
  }

  function dragMove(y, at) {
    const d = drag;
    // How fast the finger is going, in px a millisecond, down counted up.
    const dt = at - d.lastT;
    if (dt > 0) d.speed = 0.6 * ((y - d.lastY) / dt) + 0.4 * d.speed;
    d.lastY = y; d.lastT = at;
    d.dy = y - d.y;
    const span = Math.max(1, d.top - d.resting);
    if (d.dy >= 0) {
      // Down from its tallest it shortens to where it rests first, its foot
      // on the bottom edge; only past that does it move down whole. Let go in
      // between, it goes on from there, up or down, and never back first.
      const shorten = d.full ? Math.min(d.dy, Math.max(0, d.height - d.resting)) : 0;
      sheet.style.height = `${d.height - shorten}px`;
      sheet.style.transform = `translateY(${d.dy - shorten}px)`;
      scrim.style.opacity = String(Math.max(0, 1 - d.dy / d.height));
      dim(d.full ? 1 - Math.min(1, d.dy / span) : 0);
      return;
    }
    // Up: taller while there is room, then a little give, as a thing held back.
    const room = d.top - d.height;
    const grow = Math.min(-d.dy, room);
    const over = -d.dy - grow;
    sheet.style.height = `${d.height + grow}px`;
    sheet.style.transform = `translateY(${-Math.min(16, over * 0.12)}px)`;
    scrim.style.opacity = '1';
    dim(d.top > d.resting ? (d.height + grow - d.resting) / span : 0);
  }

  function dragEnd(at) {
    const d = drag;
    drag = null;
    // A finger that stopped before lifting is not a flick.
    const speed = at - d.lastT > 80 ? 0 : d.speed;
    dragged = Math.abs(d.dy) > 6;
    setTimeout(() => { dragged = false; }, 0);
    // Where it would come to rest, carried on a little by its speed.
    const lands = d.dy + speed * 160;
    const flick = Math.abs(speed) > FLICK;
    let to;
    if (d.full) {
      const down = d.height - d.resting; // from its tallest to where it rests
      if (down < 40) to = lands > d.height * 0.3 || (flick && speed > 0 && d.dy > 8) ? 'away' : 'full';
      else if (d.dy > down + d.resting * 0.3) to = 'away';
      else to = lands > down / 2 || (flick && speed > 0 && d.dy > 8) ? 'rest' : 'full';
    } else {
      const room = d.top - d.height;
      if (lands > Math.min(d.height * 0.3, 170) || (flick && speed > 0 && d.dy > 8)) to = 'away';
      else to = room > 24 && (lands < -room / 2 || (flick && speed < 0)) ? 'full' : 'rest';
    }
    // The time for the way left, at the speed it was let go with, within what
    // reads as one movement.
    const way = to === 'away' ? d.height - Math.max(0, d.dy) : to === 'full' ? Math.max(0, d.top - (d.height + Math.max(0, -d.dy))) + Math.max(0, d.dy) : Math.abs(d.dy);
    const ms = Math.round(Math.max(240, Math.min(440, way / Math.max(Math.abs(speed), 1))));
    for (const el of [sheet, scrim]) el.style.transitionDuration = `${ms}ms`;
    sheet.classList.remove('is-drag');
    scrim.classList.remove('is-drag');
    // Read once, so the movement starts from where the sheet is now.
    void sheet.offsetHeight;
    scrim.style.opacity = '';
    if (to === 'away') closeSheet();
    else { sheet.style.transform = ''; setDetent(to === 'full' ? 'full' : rest); }
    setTimeout(() => { if (!drag) for (const el of [sheet, scrim]) el.style.transitionDuration = ''; }, ms + 60);
  }

  // A mouse or a pen takes the sheet by its handle or its heading.
  for (const handle of [grab, sheetHead]) {
    handle.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'touch' || event.target.closest('.ph-hact')) return;
      dragged = false;
      dragStart(event.clientY, event.timeStamp);
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', (event) => { if (drag && event.pointerType !== 'touch') dragMove(event.clientY, event.timeStamp); });
    const end = (event) => { if (drag && event.pointerType !== 'touch') dragEnd(event.timeStamp); };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  // A finger takes it anywhere.
  /** A touch that has not yet said what it is: a tap, a scroll of what the sheet holds, or a drag of the sheet. */
  let touch = null;
  /** What scrolls under `el` inside the sheet, if anything there can. */
  const scrollerUnder = (el) => {
    for (let at = el; at && at !== sheet; at = at.parentElement) {
      if (at.scrollHeight > at.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
    }
    return null;
  };
  sheet.addEventListener('touchstart', (event) => {
    touch = null;
    if (event.touches.length !== 1 || !sheetOpen()) return;
    // A field keeps its own touches: a caret, a slider.
    if (event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    const { clientX, clientY } = event.touches[0];
    touch = { x: clientX, y: clientY, scroller: scrollerUnder(event.target), handle: Boolean(event.target.closest('.ph-grab, .ph-sheet-h')) };
  }, { passive: true });
  sheet.addEventListener('touchmove', (event) => {
    if (!touch) return;
    const { clientX, clientY } = event.touches[0];
    if (!drag) {
      const dx = clientX - touch.x;
      const dy = clientY - touch.y;
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      // Sideways is not the sheet's: a row of chips, a slider.
      if (Math.abs(dx) > Math.abs(dy)) { touch = null; return; }
      // What the sheet holds scrolls first, where it can: down from under its
      // top, and up once the sheet is as tall as it gets.
      const { scroller } = touch;
      const grows = detent !== 'full' && growth(sheet.offsetHeight) > sheet.offsetHeight + 24;
      const holds = !touch.handle && scroller && (dy > 0 ? scroller.scrollTop > 0 : !grows);
      if (holds) { touch = null; return; }
      dragged = false;
      dragStart(clientY, event.timeStamp);
    }
    event.preventDefault();
    dragMove(clientY, event.timeStamp);
  }, { passive: false });
  const touchEnd = (event) => {
    touch = null;
    if (drag) dragEnd(event.timeStamp);
  };
  sheet.addEventListener('touchend', touchEnd);
  sheet.addEventListener('touchcancel', touchEnd);
  // A drag that began on a row ends over it: that is not a press on the row.
  sheet.addEventListener('click', (event) => { if (dragged) { event.stopPropagation(); event.preventDefault(); } }, true);

  /**
   * Every book, the one being read open on its chapters. Above the list, a
   * switch between the testaments and a row of the kinds of book in the one
   * shown (Law, History, Poetry…): each goes straight to its place, and
   * both follow the list as it scrolls. Each book carries its number in the
   * canon, 1 to 66, and its count of chapters.
   */
  function openPicker() {
    const here = state.get();
    let opened = here.book;
    const { testaments, sections, books } = ctx.category;
    const sectionsOf = (tid) => sections.filter((sec) => books.some((b) => b.testament === tid && b.section === sec.id));
    /** "Prophecy: Major Prophets" is Major Prophets in the row of kinds. */
    const short = (name) => name.replace(/^[^:]+:\s*/, '');
    let shown = books.find((b) => b.id === here.book)?.testament ?? testaments[0]?.id;
    let kind = books.find((b) => b.id === here.book)?.section ?? null;

    const seg = h('div', { class: 'ph-bk-seg', role: 'tablist', 'aria-label': L('mob.testaments') });
    const kinds = h('div', { class: 'ph-bk-kinds', role: 'list' });
    // A finger slides the row by itself; a mouse (a desktop's phone view)
    // drags it the same way, and a wheel turned over it moves it sideways.
    {
      let held = null;
      kinds.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'touch' || event.button !== 0) return;
        held = { x: event.clientX, left: kinds.scrollLeft, moved: false, id: event.pointerId };
      });
      kinds.addEventListener('pointermove', (event) => {
        if (!held || event.pointerId !== held.id) return;
        const dx = event.clientX - held.x;
        if (!held.moved && Math.abs(dx) < 5) return;
        if (!held.moved) { held.moved = true; kinds.setPointerCapture(event.pointerId); kinds.classList.add('is-dragging'); }
        kinds.scrollLeft = held.left - dx;
      });
      const drop = (event) => {
        if (!held) return;
        if (held.moved) {
          // The press that ended a drag is not a press on a kind.
          kinds.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); }, { capture: true, once: true });
          setTimeout(() => kinds.classList.remove('is-dragging'), 0);
        }
        if (kinds.hasPointerCapture?.(event.pointerId)) kinds.releasePointerCapture(event.pointerId);
        held = null;
      };
      kinds.addEventListener('pointerup', drop);
      kinds.addEventListener('pointercancel', drop);
      kinds.addEventListener('wheel', (event) => {
        if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
        event.preventDefault();
        kinds.scrollLeft += event.deltaY;
      }, { passive: false });
    }
    const bar = h('div', { class: 'ph-bk-bar' }, seg, kinds);
    const list = h('div', { class: 'ph-bk-list' });

    /**
     * While the list is being taken somewhere, the bar does not follow it:
     * until the scroll has ended (`scrollend`, or a quiet moment where that
     * is not sent), then once, where the list has come to rest.
     */
    let jumping = 0;
    const landed = () => { clearTimeout(jumping); jumping = 0; follow(); };
    const go = (el) => {
      if (!el) return;
      const by = el.getBoundingClientRect().top - bar.getBoundingClientRect().bottom - 14;
      if (Math.abs(by) < 2) return;
      clearTimeout(jumping);
      jumping = setTimeout(landed, 1200);
      sheetBody.scrollBy({ top: by, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    const onScrollEnd = () => { if (jumping) landed(); };
    sheetBody.addEventListener('scrollend', onScrollEnd);
    // The bar's buttons are made once and otherwise only marked: the
    // testaments' thumb slides from one to the other, and nothing is drawn
    // anew while the list moves. The row of kinds holds every kind of both
    // testaments, as the list does; a kind pressed brings its testament along.
    const paintBar = () => {
      if (!seg.childElementCount) {
        fill(seg, testaments.map((t) => h('button', {
          type: 'button', role: 'tab', dataset: { testament: t.id },
          onclick: () => {
            if (shown === t.id) return;
            shown = t.id; kind = sectionsOf(t.id)[0]?.id ?? null; paintBar();
            go(list.querySelector(`.ph-bk-sec[data-testament="${t.id}"]`));
          },
        }, workspace.testamentName(t.id))));
        fill(kinds, ...testaments.flatMap((t, i) => [
          i ? h('span', { class: 'ph-bk-kinds-div', 'aria-hidden': 'true' }) : null,
          ...sectionsOf(t.id).map((sec) => h('button', {
            type: 'button', role: 'listitem', dataset: { section: sec.id, testament: t.id },
            onclick: () => {
              kind = sec.id; shown = t.id; paintBar();
              go(list.querySelector(`.ph-bk-sec[data-section="${sec.id}"]`));
            },
          }, short(sec.name))),
        ]));
      }
      for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-selected', String(Number(b.dataset.testament) === shown));
      for (const b of kinds.querySelectorAll('button')) b.setAttribute('aria-pressed', String(Number(b.dataset.section) === kind && Number(b.dataset.testament) === shown));
      // The kind shown kept in view along its row (by the row alone: the list is not moved).
      const on = kinds.querySelector('[aria-pressed="true"]');
      if (on) {
        const left = on.offsetLeft - kinds.offsetLeft;
        if (left < kinds.scrollLeft + 14 || left + on.offsetWidth > kinds.scrollLeft + kinds.clientWidth - 14) {
          kinds.scrollTo({ left: Math.max(0, left - 14), behavior: 'smooth' });
        }
      }
    };
    const paintBooks = () => {
      const content = [];
      for (const testament of testaments) {
        sectionsOf(testament.id).forEach((sec, i) => {
          content.push(h('div', { class: 'ph-bk-sec', dataset: { section: sec.id, ...(i === 0 ? { testament: testament.id } : {}) } },
            i === 0 ? h('b', {}, workspace.testamentName(testament.id)) : null, h('span', {}, sec.name)));
          content.push(h('div', { class: 'ph-list ph-bk-books' }, books.filter((b) => b.testament === testament.id && b.section === sec.id).map((b) => {
            const has = workspace.hasBook(b.id);
            const open = opened === b.id;
            const reading = b.id === here.book;
            return h('div', { class: `ph-book${open ? ' is-open' : ''}${has ? '' : ' is-absent'}${reading ? ' is-reading' : ''}`, dataset: { book: b.id } },
              h('button', {
                class: 'ph-row', 'aria-expanded': String(open),
                onclick: () => { opened = open ? null : b.id; paintBooks(); list.querySelector('.ph-book.is-open')?.scrollIntoView({ block: 'nearest' }); },
              },
              h('span', { class: 'ph-bk-n', 'aria-hidden': 'true' }, workspace.number(b.id)),
              h('span', { class: 'ph-row-t', lang: workspace.lang() }, workspace.bookName(b.id)),
              h('span', { class: 'ph-row-v' }, workspace.number(b.chapters))),
              open ? h('div', { class: 'ph-chapters' }, Array.from({ length: b.chapters }, (_, i) => h('button', {
                class: reading && i + 1 === here.chapter ? 'is-here' : null,
                'aria-label': workspace.englishRef(b.id, i + 1),
                onclick: () => { closeSheet(); workspace.openChapter(b.id, i + 1); },
              }, workspace.number(i + 1)))) : null);
          })));
        });
      }
      fill(list, ...content);
    };
    // The switch and the kinds follow the list: the section whose heading
    // last passed under the bar is the one shown.
    const follow = () => {
      if (jumping) return;
      const line = bar.getBoundingClientRect().bottom + 24;
      let at = null;
      for (const el of list.querySelectorAll('.ph-bk-sec')) {
        if (el.getBoundingClientRect().top <= line) at = el; else break;
      }
      at ??= list.querySelector('.ph-bk-sec');
      if (!at) return;
      const sec = Number(at.dataset.section);
      const tid = books.find((b) => b.section === sec)?.testament ?? shown;
      if (sec !== kind || tid !== shown) { kind = sec; shown = tid; paintBar(); }
    };
    let ticking = false;
    const onScroll = () => { if (ticking) return; ticking = true; requestAnimationFrame(() => { ticking = false; follow(); }); };
    sheetBody.addEventListener('scroll', onScroll, { passive: true });

    openSheet(L('mob.books'), [list], {
      tall: true,
      sub: `${workspace.bookName(here.book)} ${workspace.number(here.chapter)}`,
      tool: bar,
      closed: () => { sheetBody.removeEventListener('scroll', onScroll); sheetBody.removeEventListener('scrollend', onScrollEnd); clearTimeout(jumping); },
    });
    paintBooks();
    paintBar();
    // The bar has its testaments and kinds only now: the list's room again
    // (WebKit's ResizeObserver does not report the head growing here).
    clearHead();
    // The book being read, just under the bar.
    const row = list.querySelector('.ph-book.is-open');
    if (row) {
      const gap = row.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
      sheetBody.scrollTop += gap - 44;
    }
  }

  /** The second translation chosen from the strip: the installed ones, as a sheet. */
  async function pickSecond() {
    const installed = await ctx.store.list();
    const now = state.get().parallel?.[0];
    const first = state.get().translation;
    openSheet(L('mob.second'), [h('div', { class: 'ph-list' }, installed.filter((t) => t.identify !== first).map((t) => row({
      title: t.info.name, sub: [t.info.shortname, t.info.language?.text, t.info.year].filter(Boolean).join(' · '),
      lang: t.info.language?.name ?? null, check: t.identify === now, chevron: false,
      onclick: () => { closeSheet(); workspace.setPaneTranslation(1, t.identify); },
    })))]);
  }

  async function openTranslations() {
    const installed = await ctx.store.list();
    const current = state.get().translation;
    const beside = workspace.panes().slice(1);
    const named = (id) => installed.find((t) => t.identify === id);
    const command = (id) => registry.commands().find((c) => c.id === id);
    const alongside = command('reading.add-pane');
    openSheet(L('cmd.translation'), [
      h('div', { class: 'ph-list' }, installed.map((t) => row({
        title: t.info.name, sub: [t.info.shortname, t.info.language?.text, t.info.year].filter(Boolean).join(' · '),
        lang: t.info.language?.name ?? null, check: t.identify === current, chevron: false,
        onclick: () => { closeSheet(); workspace.setPaneTranslation(0, t.identify); },
      }))),
      // Translations read alongside: under each verse of the first. A press takes one away.
      ...group(L('mob.alongside'), beside.map((id, i) => h('button', {
        class: 'ph-row', dataset: { beside: id }, 'aria-label': `${L('cmd.closeParallel')}: ${named(id)?.info.name ?? id}`,
        onclick: () => { closeSheet(); showBar(); workspace.closePane(i + 1); },
      },
      h('span', { class: 'ph-row-t', lang: named(id)?.info.language?.name ?? null }, named(id)?.info.name ?? id),
      h('span', { class: 'ph-row-x' }, icon('x'))))),
      // Two ways to read them together upright; on its side a phone has columns.
      ...(beside.length ? group(L('mob.alongsideAs'), [
        row({ glyph: 'lay-list', title: L('mob.alongsideUnder'), chevron: false, check: !state.get().besideUpright, onclick: () => { closeSheet(); showBar(); state.set({ besideUpright: false }); workspace.render(); } }),
        row({ glyph: 'add-pane', title: L('mob.alongsideBeside'), chevron: false, check: Boolean(state.get().besideUpright), onclick: () => { closeSheet(); showBar(); state.set({ besideUpright: true }); workspace.render(); } }),
      ]) : []),
      h('div', { class: 'ph-list' },
        alongside && installed.length > 1 ? row({ glyph: 'add-pane', title: L('mob.addAlongside'), onclick: () => {
          closeSheet(); showBar();
          // One put away upright comes back rather than another being added.
          if (second() && state.get().besideOpen === false) bringUp(); else alongside.run();
        } }) : null,
        row({ glyph: 'library', title: L('lib.getMore'), onclick: () => go('library') })),
    ]);
  }

  /**
   * A study pane over the reading, as a sheet at half height: the word
   * study from a pressed word, the Reference pane, the Guide. The pane is the
   * one the desktop has, lent to the sheet for as long as it is up.
   */
  let sheetPane = null;
  let sheetAt = '';
  const passageKey = () => { const { book, chapter } = state.get(); return `${book}.${chapter}`; };
  function paneSheet(id) {
    if (!on() || view() !== 'read' || !SHEET_PANES.has(id)) return false;
    if (sheetPane === id && sheetOpen()) return true;
    // A tab of the same pane left from a list would keep the pane; it is closed.
    const left = workspace.tabs.find((tab) => tab.kind === `pane:${id}`);
    if (left) { origin.delete(left.id); workspace.closeTab(left.id); }
    const pane = registry.panes().find((p) => p.id === id);
    if (!pane) return false;
    const host = h('div', { class: 'ph-pane-host' });
    openSheet(pane.title, [host], {
      tall: true,
      closed: () => { sheetPane = null; sheet.classList.remove('has-pane'); unhost(); chrome.paneTabs.release(id); },
    });
    sheet.classList.add('has-pane');
    const unhost = chrome.paneTabs.host(id, host);
    sheetPane = id;
    sheetAt = passageKey();
    return true;
  }
  chrome.paneTabs.sheet(paneSheet);

  /** What can be done with the chapter: the commands this build has for it. */
  function openChapterMenu() {
    const { book, chapter } = state.get();
    const wanted = ['speech.toggle', 'reading.copy', 'composer.open', 'reading.add-pane', ...(second() ? ['reading.sync'] : []), 'reading.translationInfo', 'reading.mode'];
    const commands = wanted.map((id) => registry.commands().find((c) => c.id === id)).filter(Boolean);
    openSheet(`${workspace.bookName(book)} ${workspace.number(chapter)}`, [
      h('div', { class: 'ph-list' }, commands.flatMap((c) => {
        let said = null;
        try { said = c.state?.() ?? null; } catch { said = null; }
        const s = said && typeof said === 'object' ? said : { on: Boolean(said) };
        // A command that cannot work on this text (reading aloud with no voice
        // for its language) says why, dimmed, and offers where to look.
        if (s.unready) {
          const fix = s.fix ? registry.commands().find((x) => x.id === s.fix) : null;
          return [
            h('div', { class: 'ph-row is-unready', role: 'note' },
              h('span', { class: 'ph-row-ic' }, icon(c.icon ?? 'cmd')),
              h('span', { class: 'ph-row-t' }, c.title, h('small', {}, s.unready))),
            ...(fix ? [row({ glyph: fix.icon ?? 'cmd', title: fix.title, onclick: () => { closeSheet(); fix.run(); } })] : []),
          ];
        }
        return [row({ glyph: c.icon ?? 'cmd', title: c.title, chevron: false, check: Boolean(s.on), onclick: () => { closeSheet(); c.run(); } })];
      })),
      ...group(L('mob.history'), historyRows(6)),
    ]);
  }

  /** A row of the verse's sheet: an action's mark, its name, pressed when it is on. */
  function actButton(row) {
    return h('button', {
      class: 'ph-act', dataset: { action: row.id },
      'aria-pressed': row.pressed ? String(Boolean(row.active)) : null,
      onclick: async () => { closeSheet(); await row.run(); },
    }, icon(row.icon), h('span', {}, row.title));
  }

  /**
   * A verse's actions, as a sheet: the colours a verse can be marked in, and
   * every action a feature registered, each with its name. Opened from words
   * held (`picked`), what can be done with the words comes first.
   */
  function openVerse(passage, { picked = null } = {}) {
    const here = { ...passage, to: passage.to ?? null };
    hintSeen();
    const { annotations } = ctx;
    const span = here.to ? `${workspace.number(here.verse)}–${workspace.number(here.to)}` : workspace.number(here.verse);
    const tint = (shown) => {
      for (const el of chrome.panes.querySelectorAll('.leaf[data-pane="0"] .verse')) {
        const verse = Number(el.closest('.vblock')?.dataset.verse);
        el.classList.toggle('is-selected', shown && verse >= here.verse && verse <= (here.to ?? here.verse));
      }
    };
    const marked = annotations.isMarked(here.book, here.chapter, here.verse);
    const colourNow = annotations.chapterIndex(here.book, here.chapter).marks.get(here.verse)?.colour ?? null;
    const mark = async (colour) => {
      closeSheet();
      if (colour) await annotations.markWith(here.book, here.chapter, here.verse, colour, here.to);
      else await annotations.unmark(here.book, here.chapter, here.verse, here.to);
    };
    // A colour the reader named (Settings › Highlights) carries its name under it.
    const names = ctx.state.get().markNames ?? {};
    const nameOf = (colour) => names[colour] || L(`mob.colour.${colour}`);
    const swatch = (button, name) => h('div', { class: 'ph-swatch' }, button, h('span', { class: 'ph-dot-name' }, name));
    const words = picked && !picked.crosses ? [
      h('p', { class: 'ph-sel-said', dir: 'auto' }, `“${picked.quote}”`),
      h('div', { class: 'ph-acts is-words' }, selectionActions(ctx, picked).map(actButton)),
    ] : [];
    openSheet(`${workspace.bookName(here.book)} ${workspace.number(here.chapter)}:${span}`, [
      ...words,
      h('div', { class: 'ph-colours', role: 'group', 'aria-label': L('mob.highlight') },
        swatch(h('button', { class: 'ph-dot', 'aria-label': L('mob.noHighlight'), title: L('mob.noHighlight'), disabled: marked ? null : '', onclick: () => mark(null) }, icon('x')), L('mob.none')),
        ...COLOURS.map((colour) => swatch(h('button', {
          class: 'ph-dot', dataset: { colour }, 'aria-label': nameOf(colour), title: nameOf(colour),
          'aria-pressed': String(marked && colourNow === colour), onclick: () => mark(colour),
        }), nameOf(colour)))),
      h('div', { class: 'ph-acts' }, registry.verseActions().map((action) => actButton(actionRow(action, here)))),
    ], { closed: () => tint(false) });
    tint(true);
  }

  // --- the second translation's sheet ----------------------------------------
  //
  // On the reading, upright, the second translation lives in a sheet that is
  // always there. Put away, the sheet is a strip over the tab bar: its name,
  // with the chapter before and after at its edges; the tab bar stands in it.
  // Brought up, the same sheet carries the second translation, and the tab
  // bar has gone down as it came.
  //
  // It is dragged from anywhere on it: its heading, or its text when that is
  // at its top and the finger goes down. Between the strip and its least
  // height the tab bar goes the other way, as far as the sheet has come up;
  // let go there and it goes back to the strip, from where it was. Above its
  // least height it stays where it is let go, up to its most, the first
  // translation dimming as it nears that. A flick up brings it to where it was
  // last left; a flick down puts it away.

  /** Shares of the reading's height: the least and the most the sheet stands at, and where the first starts to dim. */
  const ROWS = Object.freeze({ min: 0.2, max: 0.86, dimFrom: 0.62 });
  /**
   * The most the second translation may have: ROWS.max, and never so much
   * that its heading goes under the controls at the top (their place when
   * shown, 8px clear of it).
   */
  function most() {
    const height = chrome.panes.clientHeight || window.innerHeight;
    const head = dock.offsetHeight - (parseFloat(getComputedStyle(dock).paddingBottom) || 0);
    const room = height - (nav.offsetTop + (nav.offsetHeight || 38) + 8) - head;
    return Math.max(ROWS.min, Math.min(ROWS.max, room / height));
  }
  /** The share under the finger while the sheet is dragged; null when it is not. */
  let live = null;
  const upright = () => !window.matchMedia('(orientation: landscape)').matches;
  const second = () => (state.get().parallel ?? []).length > 0;
  /** The second translation in a row of its own, upright. */
  const rowsOn = () => second() && Boolean(state.get().besideUpright) && upright() && chrome.panes.classList.contains('is-rows');
  const shareNow = () => (rowsOn() && state.get().besideOpen !== false ? Math.min(state.get().besideShare, most()) : 0);

  /** Everything that follows the sheet's height: the row, its heading, the tab bar going the other way. */
  function showRows(share) {
    const height = chrome.panes.clientHeight || window.innerHeight;
    const px = Math.round(height * Math.max(0, share));
    const least = height * ROWS.min;
    chrome.panes.style.setProperty('--beside-share', String(Math.max(0, share)));
    chrome.panes.style.setProperty('--beside-dim', String(Math.max(0, Math.min(1, (share - ROWS.dimFrom) / Math.max(0.01, most() - ROWS.dimFrom)))));
    body.style.setProperty('--ph-row', `${px}px`);
    // 0 put away, 1 from its least height on: how far the tab bar has gone, and how solid the heading is.
    const open = Math.max(0, Math.min(1, px / least));
    body.style.setProperty('--ph-open', String(open));
    body.style.setProperty('--ph-rows-off', String(open * TRAVEL));
    dock.classList.toggle('is-up', open > 0.5);
  }

  /** The installed translations' names, by identify; asked for once and on a miss. */
  const names = new Map();
  function paintName() {
    const s = state.get();
    const named = [s.parallel?.[0], s.besideLast].find((id) => id && id !== s.translation) ?? null;
    if (named && !names.has(named)) {
      ctx.store.list().then((list) => {
        for (const tr of list) names.set(tr.identify, tr.info.name);
        if (names.has(named)) paintName();
      }).catch((err) => console.warn('phone: the translations could not be listed:', err));
    }
    // Short: the strip has room for a word or two beside its buttons.
    const name = named ? names.get(named) ?? '' : L('mob.sideBySide');
    dockName.replaceChildren(h('span', {}, name), icon('chev'));
    dockName.setAttribute('aria-label', named ? `${name} — ${L('mob.second')}` : L('mob.addAlongside'));
  }

  function rowsDrawn() {
    paintName();
    paintSync(dockSync);
    // At either end of the Bible there is no chapter to turn to.
    dockPrev.disabled = !workspace.adjacent(-1);
    dockNext.disabled = !workspace.adjacent(1);
    const two = second() || Boolean(state.get().besideLast);
    dockSwap.disabled = !second();
    dockUnder.disabled = !two;
    dockUnder.setAttribute('aria-pressed', String(second() && !state.get().besideUpright));
    body.dataset.rows = rowsOn() ? 'on' : 'off';
    if (live === null) showRows(shareNow());
  }

  /** Brings the second translation up: the one in the row, the one that was there, or the next one installed. */
  async function bringUp() {
    const s = state.get();
    if (second() && s.besideUpright) { state.set({ besideOpen: true }); return true; }
    const installed = (await ctx.store.list()).map((tr) => tr.identify);
    const was = s.parallel?.[0] ?? s.besideLast;
    const patch = { besideUpright: true, besideOpen: true };
    if (was && was !== s.translation && installed.includes(was)) { state.set({ ...patch, parallel: [was] }); return true; }
    if (installed.filter((id) => id !== s.translation).length === 0) { openTranslations(); return false; }
    state.set(patch);
    await workspace.addPane();
    return true;
  }

  /** Puts it away to the strip: the translation stays, ready to come back. */
  function putAway() {
    live = null;
    state.set({ besideOpen: false, besideLast: state.get().parallel?.[0] ?? state.get().besideLast });
    rowsDrawn();
  }

  dockPrev.addEventListener('click', () => { if (!dragged) workspace.step(-1); });
  dockSync.addEventListener('click', () => { if (!dragged) runSync(); });
  dockSwap.addEventListener('click', () => { if (!dragged && second()) workspace.movePane(1, 0); });
  dockUnder.addEventListener('click', async () => {
    if (dragged) return;
    // Under each verse and back: back is the strip, put away, as it was left.
    if (second() && !state.get().besideUpright) { state.set({ besideUpright: true, besideOpen: false }); workspace.render(); return; }
    if (!second() && !(await bringUp())) return;
    live = null;
    state.set({ besideUpright: false, besideLast: state.get().parallel?.[0] ?? state.get().besideLast });
    workspace.render();
  });
  dockNext.addEventListener('click', () => { if (!dragged) workspace.step(1); });
  dockName.addEventListener('click', () => {
    if (dragged) return;
    // Put away, the name brings it up; up, it changes which translation it is.
    if (shareNow() > 0) pickSecond();
    else bringUp();
  });

  /** A drag of the sheet: where it started, and how fast the finger is going. */
  let rowDrag = null;
  function rowStart(y, at) {
    const from = rowsOn() ? shareNow() : 0;
    rowDrag = { y, from, asked: false, lastY: y, lastT: at, speed: 0 };
    // Taking the sheet brings the bars back: the tab bar is what it gives way
    // to, and follows it from here.
    showBar();
    live = from;
    chrome.panes.classList.add('is-row-drag');
    body.classList.add('ph-row-drag');
  }
  function rowMove(y, at) {
    const d = rowDrag;
    const dt = at - d.lastT;
    if (dt > 0) d.speed = 0.6 * ((y - d.lastY) / dt) + 0.4 * d.speed;
    d.lastY = y; d.lastT = at;
    const height = chrome.panes.clientHeight || window.innerHeight;
    // Past its most it gives a little, as a thing held back.
    let share = d.from - (y - d.y) / height;
    const top = most();
    if (share > top) share = top + (share - top) * 0.15;
    live = Math.max(0, share);
    // Pulled up from put away with nothing in the row yet: the second
    // translation is asked for once, and follows the finger once it is drawn.
    if (!rowsOn() && !d.asked && live > 0.02) { d.asked = true; bringUp(); }
    showRows(rowsOn() ? live : Math.min(live, 0.05));
  }
  function rowEnd(at) {
    const d = rowDrag;
    rowDrag = null;
    const speed = at - d.lastT > 80 ? 0 : d.speed;
    const share = live ?? d.from;
    live = null;
    dragged = Math.abs(d.lastY - d.y) > 6;
    setTimeout(() => { dragged = false; }, 0);
    chrome.panes.classList.remove('is-row-drag');
    body.classList.remove('ph-row-drag');
    // From where it was let go, to where it goes, in one movement.
    if (speed > FLICK || (share < ROWS.min && speed >= -FLICK)) { putAway(); return; }
    const to = speed < -FLICK && share < ROWS.min ? Math.max(ROWS.min, state.get().besideShare) : Math.max(ROWS.min, Math.min(most(), share));
    if (!rowsOn()) { bringUp(); return; }
    state.set({ besideOpen: true, besideShare: to });
    rowsDrawn();
  }

  // A mouse or a pen: the heading. Followed on the window, so the pointer can leave it.
  dock.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') return;
    dragged = false;
    const id = event.pointerId;
    const y0 = event.clientY;
    let on = false;
    const move = (e) => {
      if (e.pointerId !== id) return;
      if (!on) { if (Math.abs(e.clientY - y0) < 8) return; on = true; rowStart(y0, e.timeStamp); }
      rowMove(e.clientY, e.timeStamp);
    };
    const end = (e) => {
      if (e.pointerId !== id) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (on) rowEnd(e.timeStamp);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });

  // A finger: the heading always; the second translation's text when it is at
  // its top and the finger goes down.
  let rowTouch = null;
  const rowTouchStart = (event) => {
    rowTouch = null;
    if (event.touches.length !== 1 || !on()) return;
    const target = event.target;
    const inDock = dock.contains(target);
    const scroller = !inDock ? target.closest?.('.panes.is-rows > .leaf[data-role="compare"] .leaf-scroll') : null;
    if (!inDock && !scroller) return;
    const { clientX, clientY } = event.touches[0];
    rowTouch = { x: clientX, y: clientY, scroller, on: false };
  };
  const rowTouchMove = (event) => {
    const r = rowTouch;
    if (!r) return;
    const { clientX, clientY } = event.touches[0];
    if (!r.on) {
      const dx = clientX - r.x;
      const dy = clientY - r.y;
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (Math.abs(dx) > Math.abs(dy) || (r.scroller && (dy < 0 || r.scroller.scrollTop > 0))) { rowTouch = null; return; }
      r.on = true;
      dragged = false;
      rowStart(clientY, event.timeStamp);
    }
    event.preventDefault();
    rowMove(clientY, event.timeStamp);
  };
  const rowTouchEnd = (event) => {
    const r = rowTouch;
    rowTouch = null;
    if (r?.on) rowEnd(event.timeStamp);
  };
  for (const target of [dock, chrome.panes]) {
    target.addEventListener('touchstart', rowTouchStart, { passive: true });
    target.addEventListener('touchmove', rowTouchMove, { passive: false });
    target.addEventListener('touchend', rowTouchEnd);
    target.addEventListener('touchcancel', rowTouchEnd);
  }
  // The press a drag ends on is not a press on what is under it.
  window.addEventListener('click', (event) => { if (dragged && dock.contains(event.target)) { event.stopPropagation(); event.preventDefault(); } }, true);
  window.addEventListener('resize', () => { if (on()) rowsDrawn(); });

  // --- the reading: the tab bar follows the scroll, a swipe turns the chapter -----------

  let off = 0;
  let lastY = 0;
  /** Until when a scroll is the page being put back, not the reader moving it. */
  let rebase = 0;
  let touching = false;
  let idle = null;
  /**
   * The bars back in place, and kept there while a page drawn again is put
   * back where it was: that scroll is not the reader reading on.
   */
  function showBar() { rebase = performance.now() + 600; setOff(0); }
  function setOff(value, tracking = false) {
    off = Math.max(0, Math.min(TRAVEL, value));
    body.classList.toggle('ph-tracking', tracking);
    body.style.setProperty('--ph-off', String(off));
  }
  /** The finger has lifted and the page is still: all the way in, or all the way out. */
  const settle = () => {
    if (touching) return;
    const was = off;
    setOff(off > TRAVEL / 2 ? TRAVEL : 0);
    if (driver?.isConnected) follow(driver, was, true);
    snapTitle();
  };
  /**
   * A large title is never left half under the bar: let go part way and the
   * page goes on until it is in the bar, or back until it is whole.
   */
  let scrolled = null;
  function snapTitle() {
    const el = scrolled;
    if (!el?.isConnected || view() === 'read' || body.classList.contains('ph-canvas') || body.classList.contains('ph-fixed-title')) return;
    if (!(list ? true : rootTitle.textContent)) return;
    const y = el.scrollTop;
    const gone = NAMED_AT + 14;
    if (y <= 0 || y >= gone) return;
    // A page too short to put its title away keeps it whole.
    const short = el.scrollHeight - el.clientHeight < gone;
    el.scrollTo({ top: short || y < gone / 2 ? 0 : gone, behavior: still.matches ? 'instant' : 'smooth' });
  }
  /**
   * Two translations side by side, each scrolled on its own: the bar is the
   * top of the whole page, so as it goes the other column goes up with it
   * (as far as the room the bar took, and no further), and comes back down
   * with it. Past that, only the column being read moves.
   */
  function follow(scroller, was, smooth = false) {
    if (upright() || state.get().syncScroll || !chrome.panes.contains(scroller)) return;
    const others = [...chrome.panes.querySelectorAll('.panes > .leaf[data-pane] > .leaf-scroll')].filter((el) => el !== scroller);
    if (!others.length) return;
    const room = parseFloat(getComputedStyle(scroller).paddingTop) || 0;
    const by = Math.min(room, off) - Math.min(room, was);
    if (Math.abs(by) < 0.5) return;
    // Settling, it goes the way the bar does: in one movement, not a jump.
    for (const el of others) el.scrollBy({ top: by, behavior: smooth && !still.matches ? 'smooth' : 'instant' });
  }
  // Every page is the whole screen's, not only the reading: whatever scrolls
  // a page (a chapter, a document, Study and More) runs under the controls,
  // and the tab bar gets out of its way going down and comes back going up.
  // A pane shown as a page (Search, the Guide, Bookmarks) scrolls in its body.
  const SCROLLERS = '.leaf-scroll, .leaf-pane > .pane-view > .pane-body, .ph-screen, .grc-rows, .grc-info, .grc-find, .grc-passage, .grc-today';
  const pageScroller = (target) => (target instanceof Element && target.matches(SCROLLERS) ? target : null);
  /** Past the top of a page by more than its own heading: what floats there is on its own. */
  const DEEP = 150;
  /** How far the large title goes before it has gone under the bar, and its name is in the bar. */
  const NAMED_AT = 34;
  const mark = (y) => {
    body.classList.toggle('ph-scrolled', y > 8);
    body.classList.toggle('ph-titled', y > NAMED_AT);
    body.classList.toggle('ph-deep', y > DEEP);
    body.style.setProperty('--ph-y', String(Math.max(0, Math.round(y))));
  };

  /**
   * The page under the reader's finger. Two translations in rows of their
   * own are two pages, and one moves the other to keep in step: only the one
   * being moved by the reader moves the bars, or they would be pulled two
   * ways at once.
   */
  let driver = null;
  /** Where each page was when it last moved, to tell how far it has gone since. */
  const lastYs = new WeakMap();
  const drive = (event) => {
    const el = event.target instanceof Element ? event.target.closest(SCROLLERS) : null;
    if (el && el !== driver) { driver = el; lastY = el.scrollTop; }
  };
  for (const type of ['touchstart', 'wheel', 'pointerdown']) chrome.panes.addEventListener(type, drive, { capture: true, passive: true });

  function onScroll(event) {
    if (!on()) return;
    const scroller = pageScroller(event.target);
    if (!scroller) return;
    if (driver?.isConnected && driver !== scroller && chrome.panes.contains(scroller)) { lastYs.set(scroller, scroller.scrollTop); return; }
    // The second translation in its sheet, upright, is a page of its own over
    // the reading: scrolling it leaves the bars where they are.
    if (scroller.closest('.panes.is-rows > .leaf[data-role="compare"]')) return;
    const y = scroller.scrollTop;
    const max = scroller.scrollHeight - scroller.clientHeight;
    scrolled = scroller;
    // How far the page has moved, for what moves away with it (a large
    // title) and what comes to float once it has (a search field).
    mark(y);
    // A page put back, or moved for the bar: not the reader reading on.
    if (performance.now() < rebase) { lastY = Math.max(0, Math.min(max, y)); return; }
    // Past either end (the rubber band) is not reading on: the bar stays put.
    const was = off;
    if (y >= 0 && y <= max) setOff(y < 12 ? 0 : off + (y - lastY), true);
    follow(scroller, was);
    lastY = Math.max(0, Math.min(max, y));
    clearTimeout(idle);
    idle = setTimeout(settle, 140);
  }
  chrome.panes.addEventListener('scroll', onScroll, { capture: true, passive: true });
  screen.addEventListener('scroll', onScroll, { passive: true });
  for (const type of ['touchstart', 'touchend', 'touchcancel']) {
    chrome.panes.addEventListener(type, () => { touching = type === 'touchstart'; if (!touching) { clearTimeout(idle); idle = setTimeout(settle, 140); } }, { capture: true, passive: true });
    screen.addEventListener(type, () => { touching = type === 'touchstart'; if (!touching) { clearTimeout(idle); idle = setTimeout(settle, 140); } }, { passive: true });
  }

  // ---- segmented choices: a thumb that slides ------------------------------------
  // A choice of a few, all on show (a theme, a sort, the Library's three
  // pages), is one track with the chosen part lifted out of it as a thumb.
  // The thumb is one element of its own that moves to whichever part is
  // chosen, so a change is seen as a slide, not a jump; and it can be taken
  // by the finger and slid along the track, the part it is let go over being
  // chosen as a press would choose it.
  const SEGMENTS = '.rp-seg, .ol-scope, .rf-tabs, .lib-seg, .ph-bk-seg, .gr-seg, .wk-seg, .cw-seg';
  const CHOSEN = ':is([aria-pressed="true"], [aria-selected="true"], .is-on)';
  const partsOf = (track) => [...track.children].filter((el) => el.tagName === 'BUTTON');
  function seat(track, { instant = false } = {}) {
    if (!on() || !track.isConnected || !track.offsetWidth) return;
    let thumb = track.querySelector(':scope > .ph-thumb');
    const chosen = partsOf(track).find((b) => b.matches(CHOSEN));
    if (!chosen) { thumb?.remove(); track.classList.remove('has-thumb'); return; }
    if (!thumb) {
      thumb = h('span', { class: 'ph-thumb', 'aria-hidden': 'true' });
      track.prepend(thumb);
      instant = true;
    }
    track.classList.add('has-thumb');
    thumb.classList.toggle('is-instant', instant);
    thumb.style.width = `${chosen.offsetWidth}px`;
    thumb.style.height = `${chosen.offsetHeight}px`;
    thumb.style.transform = `translate(${chosen.offsetLeft}px, ${chosen.offsetTop}px)`;
  }
  // A track shown later (a section opened, a page drawn again) is seated when it takes up room.
  const sized = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => {
    for (const { target } of entries) if (!sliding) seat(target, { instant: true });
  }) : null;
  const seatAll = (root = document) => root.querySelectorAll?.(SEGMENTS).forEach((track) => { sized?.observe(track); seat(track); });
  // Any change to the page may have shown a track, chosen another part of
  // one or drawn one anew: the few there are are seated again, once a frame.
  let seating = 0;
  new MutationObserver((records) => {
    if (!on() || seating) return;
    // Only what concerns a track is news (the page's classes change as it
    // scrolls, and the thumb's own moves are not news either).
    const news = (r) => {
      const el = r.target instanceof Element ? r.target : null;
      if (!el || el.classList.contains('ph-thumb')) return false;
      if (r.type === 'childList') return [...r.addedNodes].some((n) => n instanceof Element && (n.matches(SEGMENTS) || n.querySelector(SEGMENTS))) || Boolean(el.closest(SEGMENTS));
      if (r.attributeName === 'hidden') return true;
      const track = el.closest(SEGMENTS);
      return Boolean(track) && !(r.attributeName === 'class' && el === track);
    };
    if (!records.some(news)) return;
    seating = requestAnimationFrame(() => { seating = 0; if (!sliding) seatAll(); });
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-pressed', 'aria-selected', 'class', 'hidden'] });
  window.addEventListener('resize', () => requestAnimationFrame(() => seatAll()));

  let sliding = null;
  document.addEventListener('touchstart', (event) => {
    if (!on() || event.touches.length !== 1) return;
    const track = event.target instanceof Element ? event.target.closest(SEGMENTS) : null;
    const thumb = track?.querySelector(':scope > .ph-thumb');
    if (!thumb) return;
    const x = event.touches[0].clientX;
    const rect = thumb.getBoundingClientRect();
    // Taken only from the thumb itself; a press elsewhere on the track is a press.
    if (x < rect.left - 4 || x > rect.right + 4) return;
    sliding = { track, thumb, x, from: thumb.offsetLeft ?? 0, left: new DOMMatrix(getComputedStyle(thumb).transform).m41, moved: false };
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', (event) => {
    if (!sliding) return;
    const dx = event.touches[0].clientX - sliding.x;
    if (!sliding.moved && Math.abs(dx) < 5) return;
    sliding.moved = true;
    const { track, thumb } = sliding;
    const max = track.clientWidth - thumb.offsetWidth - 2;
    const at = Math.max(2, Math.min(max, sliding.left + dx));
    thumb.classList.add('is-held', 'is-instant');
    thumb.style.transform = `translate(${at}px, ${new DOMMatrix(getComputedStyle(thumb).transform).m42}px)`;
    sliding.at = at;
    if (event.cancelable) event.preventDefault();
  }, { passive: false, capture: true });
  const slideEnd = () => {
    if (!sliding) return;
    const { track, thumb, moved, at } = sliding;
    sliding = null;
    thumb.classList.remove('is-held', 'is-instant');
    if (!moved) return;
    const middle = at + thumb.offsetWidth / 2;
    const parts = partsOf(track);
    const over = parts.find((b) => middle >= b.offsetLeft && middle < b.offsetLeft + b.offsetWidth) ?? parts.at(-1);
    // The tap the drag ends in is not a press.
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    track.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => track.removeEventListener('click', swallow, { capture: true }), 400);
    if (over && !over.matches(CHOSEN) && !over.disabled) {
      track.removeEventListener('click', swallow, { capture: true });
      over.click();
    }
    seat(track);
  };
  document.addEventListener('touchend', slideEnd, { capture: true });
  document.addEventListener('touchcancel', slideEnd, { capture: true });

  // ---- switches, taken by the thumb ----------------------------------------------
  // A press flips a switch, as it always has. A drag slides its thumb with
  // the finger, and letting go leaves it on the side it is nearer; if that is
  // not the side it was on, the switch is flipped by a click, so whatever
  // listens to it hears it as a press.
  let held = null;
  document.addEventListener('touchstart', (event) => {
    if (!on()) return;
    const input = event.target instanceof Element ? event.target.closest('.switch')?.querySelector('input') : null;
    if (!input || input.disabled || event.touches.length !== 1) return;
    const track = input.nextElementSibling;
    held = { input, track, x: event.touches[0].clientX, from: input.checked ? 1 : 0, t: input.checked ? 1 : 0, moved: false };
    track.classList.add('is-held');
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', (event) => {
    if (!held) return;
    const dx = event.touches[0].clientX - held.x;
    if (!held.moved && Math.abs(dx) < 4) return;
    held.moved = true;
    held.track.classList.add('is-drag');
    held.t = Math.max(0, Math.min(1, held.from + dx / 20));
    held.track.style.setProperty('--t', String(held.t));
    if (event.cancelable) event.preventDefault();
  }, { passive: false, capture: true });
  const letGo = () => {
    if (!held) return;
    const { input, track, moved, t } = held;
    held = null;
    track.classList.remove('is-held', 'is-drag');
    track.style.removeProperty('--t');
    if (!moved) return;
    // The click a drag ends in is not a press; the side it was left on decides.
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    input.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => input.removeEventListener('click', swallow, { capture: true }), 400);
    if ((t >= 0.5) !== input.checked) {
      input.removeEventListener('click', swallow, { capture: true });
      input.click();
      input.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => input.removeEventListener('click', swallow, { capture: true }), 400);
    }
  };
  document.addEventListener('touchend', letGo, { capture: true });
  document.addEventListener('touchcancel', letGo, { capture: true });

  // A bar that has slid away is still reachable by keyboard and by a screen
  // reader; reaching it brings it back.
  tabs.addEventListener('focusin', () => setOff(0));

  // The on-screen keyboard covers the bottom of the page: a sheet stands on
  // top of it, not under it.
  const vv = window.visualViewport;
  if (vv) {
    // --ph-kb: how much of the foot the keyboard covers; --ph-vv-top: how far
    // the system has scrolled the page up to show what is typed in (iOS),
    // so a page that fills the screen can keep its head in sight.
    // Chromium on Android resizes the page itself (interactive-widget in the
    // viewport tag), and the keyboard then covers nothing of it. WebKit does
    // not: there the page stays the screen's height and only what is visible
    // shrinks, so it is measured here. iOS 26 leaves the page panned after
    // the keyboard has gone (visualViewport.offsetTop not back to 0): with no
    // keyboard, nothing is taken to be panned, and the page is put back.
    const kb = () => {
      const covered = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      const up = covered > 80;
      body.style.setProperty('--ph-kb', `${up ? covered : 0}px`);
      body.style.setProperty('--ph-vv-top', `${up ? Math.max(0, Math.round(vv.offsetTop)) : 0}px`);
      body.classList.toggle('ph-kb-up', up);
      if (!up && window.scrollY) window.scrollTo(0, 0);
    };
    vv.addEventListener('resize', kb);
    vv.addEventListener('scroll', kb);
    kb();
  }

  // ---- the finger sideways: a chapter turned, a page taken back ---------------
  //
  // On the reading, a sideways drag takes the page with it, and the chapter
  // it turns to comes in beside it, drawn from the translation on the device:
  // let go past a third of the width, or with a flick, and the two go on
  // together; short of that they go back. Forward is the way the text runs:
  // to the left in English, to the right in Hebrew. It can start anywhere,
  // the edges too: on a phone a page is turned from its edge.
  //
  // On a page opened from Study or More, a drag towards the trailing edge
  // takes the page back, with the list it came from underneath, as a
  // system's own navigation does.
  let swipe = null;
  let turning = false;
  const ease = 'cubic-bezier(.32, .72, 0, 1)';
  const pageWidth = () => chrome.panes.clientWidth || window.innerWidth;
  const rtlPage = () => (workspace.primaryDirection?.() ?? 'ltr') === 'rtl';
  const rtlShell = () => document.documentElement.dir === 'rtl';
  /** What the finger may take: the reading to turn, or a page to take back. */
  const kind = () => {
    if (!on() || sheetOpen() || turning) return null;
    const now = view();
    if (now === 'read') return 'turn';
    return body.dataset.phoneView === 'page' || (now === 'groups' && ownHead?.back) ? 'back' : null;
  };
  function pageAt(dx) {
    chrome.panes.style.transform = dx ? `translateX(${dx}px)` : '';
  }
  /** Waits for the reading to be drawn again (a new chapter), or gives up. */
  const drawn = () => new Promise((done) => {
    const watch = new MutationObserver(() => { watch.disconnect(); clearTimeout(late); requestAnimationFrame(() => done(true)); });
    const late = setTimeout(() => { watch.disconnect(); done(false); }, 1500);
    watch.observe(chrome.panes, { childList: true });
  });

  // -- the chapter beside the page ---------------------------------------------
  /** The next chapter's page, beside the reading while the finger turns it. */
  let beside = null;
  function besideFor(direction) {
    if (beside?.direction === direction) return beside;
    beside?.el.remove();
    const el = h('div', { class: `${chrome.panes.className} ph-beside`, 'aria-hidden': 'true' });
    el.style.cssText = chrome.panes.style.cssText;
    beside = { direction, el, ready: false, none: false };
    const count = chrome.panes.querySelectorAll(':scope > .leaf').length;
    const mine = beside;
    workspace.preview(direction, count).then((next) => {
      if (beside !== mine) return;
      if (!next) { mine.none = true; return; }
      el.replaceChildren(...next.leaves.flatMap((leaf, i) => (i ? [h('div', { class: 'leaf-divider' }), leaf] : [leaf])));
      mine.ready = true;
      placeBeside(swipe?.at ?? 0);
    }).catch(() => { mine.none = true; });
    const rect = chrome.panes.getBoundingClientRect();
    Object.assign(el.style, { position: 'fixed', top: `${rect.top}px`, left: `${rect.left}px`, width: `${rect.width}px`, height: `${rect.height}px`, transform: 'none' });
    chrome.panes.after(el);
    return beside;
  }
  /** Where the next page stands for a turn of `dx`: just past the reading's edge. */
  function placeBeside(dx) {
    if (!beside) return;
    const width = pageWidth();
    const side = dx < 0 ? width : -width;
    beside.el.style.transform = `translateX(${side + dx}px)`;
    beside.el.style.visibility = beside.ready ? '' : 'hidden';
  }
  function dropBeside() { beside?.el.remove(); beside = null; }

  async function turn(dx, direction, side) {
    turning = true;
    const width = pageWidth();
    const out = dx < 0 ? -width : width;
    const moving = !still.matches;
    const next = side?.ready ? side : null;
    const ms = Math.round(Math.max(180, Math.min(320, (width - Math.abs(dx)) / 1.6)));
    if (moving) {
      await Promise.all([
        chrome.panes.animate([{ transform: `translateX(${dx}px)` }, { transform: `translateX(${out}px)` }], { duration: ms, easing: ease, fill: 'forwards' }).finished,
        next?.el.animate([{ transform: `translateX(${(dx < 0 ? width : -width) + dx}px)` }, { transform: 'translateX(0)' }], { duration: ms, easing: ease, fill: 'forwards' }).finished,
      ].filter(Boolean)).catch(() => {});
    }
    const { book, chapter } = state.get();
    const arrived = drawn();
    workspace.step(direction);
    const went = state.get().book !== book || state.get().chapter !== chapter;
    if (went) await arrived;
    chrome.panes.getAnimations().forEach((a) => a.cancel());
    pageAt(0);
    dropBeside();
    // With nothing beside it (the end of the book, or not yet drawn), the
    // new page comes in from the side, or the page comes back.
    if (moving && !next) {
      await chrome.panes.animate(went
        ? [{ transform: `translateX(${-out * 0.35}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }]
        : [{ transform: `translateX(${out}px)` }, { transform: 'none' }],
      { duration: 320, easing: ease }).finished.catch(() => {});
    }
    if (went) showBar();
    turning = false;
  }

  // -- the page taken back -------------------------------------------------------
  /** The list a page goes back to, drawn underneath it while the finger takes it. */
  let under = null;
  function underFor() {
    if (under) return under;
    // A place of its own parts (Groups) draws the part Back goes to under the one going.
    if (view() === 'groups' && ownHead?.back) {
      const own = ownHead.peek?.() ?? null;
      own?.start();
      under = { from: null, own };
      return under;
    }
    // Back within the page has no list to show underneath: the page alone moves.
    if (backWithin?.()) { under = { from: null }; return under; }
    const tab = workspace.activeTab;
    const from = (tab && origin.get(tab.id)) ?? 'more';
    const was = list;
    list = from;
    paintList();
    list = was;
    screen.hidden = false;
    screen.scrollTop = listTops.get(from) ?? 0;
    body.classList.add('ph-backing');
    under = { from };
    return under;
  }
  /** The page as a whole (its ground too), which moves off the list under it. */
  const wholePage = () => chrome.panes.closest('.workspace') ?? chrome.panes;
  function backAt(dx) {
    const width = pageWidth();
    const p = Math.max(0, Math.min(1, Math.abs(dx) / width));
    if (under?.own) {
      // The part going follows the finger; the one under it comes in from a
      // little behind the edge, brightening, as a list under a page does.
      const { top, below } = under.own;
      top.style.transform = dx ? `translateX(${dx}px)` : '';
      top.style.boxShadow = dx ? `${rtlShell() ? 12 : -12}px 0 30px rgba(10, 8, 20, ${0.16 * (1 - p)})` : '';
      below.style.transform = dx ? `translateX(${(rtlShell() ? 1 : -1) * 30 * (1 - p)}%)` : '';
      below.style.filter = dx ? `brightness(${1 - 0.12 * (1 - p)})` : '';
      nav.style.opacity = dx ? String(1 - p * 1.4) : '';
      // The large title is the part's: it goes with it.
      rootTitle.style.translate = dx ? `${dx}px 0` : '';
      return;
    }
    wholePage().style.transform = dx ? `translateX(${dx}px)` : '';
    wholePage().style.boxShadow = dx ? `${rtlShell() ? 12 : -12}px 0 30px rgba(10, 8, 20, ${0.16 * (1 - p)})` : '';
    screen.style.transform = dx ? `translateX(${(rtlShell() ? 1 : -1) * 30 * (1 - p)}%)` : '';
    screen.style.setProperty('--ph-shade', String(0.12 * (1 - p)));
    nav.style.opacity = dx ? String(1 - p * 1.4) : '';
    nav.style.transform = dx ? `translateX(${dx}px)` : '';
    rootTitle.style.translate = dx ? `${dx}px 0` : '';
  }
  function dropUnder() {
    under?.own?.stop();
    under = null;
    body.classList.remove('ph-backing');
    screen.style.transform = '';
    screen.style.removeProperty('--ph-shade');
    wholePage().style.boxShadow = '';
    wholePage().style.transform = '';
    nav.style.opacity = '';
    nav.style.transform = '';
    rootTitle.style.translate = '';
    if (!list) screen.hidden = true;
  }
  async function takeBack(dx, goes) {
    turning = true;
    const width = pageWidth();
    const to = goes ? (dx < 0 ? -width : width) : 0;
    const ms = Math.round(Math.max(200, Math.min(360, Math.abs(to - dx) / 1.4)));
    if (!still.matches) {
      const start = performance.now();
      await new Promise((done) => {
        const frame = (now) => {
          const t = Math.min(1, (now - start) / ms);
          const k = 1 - (1 - t) ** 3;
          backAt(dx + (to - dx) * k);
          if (t < 1) requestAnimationFrame(frame); else done();
        };
        requestAnimationFrame(frame);
      });
    }
    if (goes) {
      // Gone: the list is in front, as Back leaves it, with no slide of its
      // own; back within the page, what it goes back to comes in behind.
      const inner = !under?.from && !under?.own;
      backAt(0);
      dropUnder();
      hush = true;
      back();
      if (inner && !still.matches) wholePage().animate([{ transform: `translateX(${rtlShell() ? 30 : -30}%)`, opacity: 0.7 }, { transform: 'none', opacity: 1 }], { duration: 360, easing: ease });
    } else {
      backAt(0);
      dropUnder();
    }
    turning = false;
  }

  // ---- two fingers on the reading: the size of the text -------------------
  //
  // Pinched, the text grows or shrinks under the fingers as a picture would,
  // and lets go at the size it was shown at: the same size as the reading
  // panel's slider, in its steps and within its ends, said in a lens of
  // glass while the fingers are down. While pinching, the page is only
  // scaled (laid out again on every move, a long chapter would stutter); let
  // go, it is laid out once at the new size, and the verse that was under the
  // fingers is put back under them.
  const lensSize = h('div', { class: 'ph-zoom', 'aria-hidden': 'true' });
  document.body.append(lensSize);
  let pinch = null;
  const spread = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  const SIZE = READING.size;
  function pinchStart(event) {
    if (body.dataset.phoneView !== 'read' || event.touches.length !== 2 || sheetOpen()) return;
    // A turn or a Back that had started with one finger is let go of.
    if (swipe?.held) {
      if (swipe.scroller) swipe.scroller.style.overflowY = '';
      if (swipe.what === 'back') { backAt(0); dropUnder(); } else { pageAt(0); placeBeside(0); }
    }
    swipe = null;
    const [a, b] = event.touches;
    const cx = (a.clientX + b.clientX) / 2;
    const cy = (a.clientY + b.clientY) / 2;
    const scroller = document.elementFromPoint(cx, cy)?.closest('.leaf-scroll') ?? chrome.panes.querySelector('.leaf-scroll');
    const anchor = document.elementFromPoint(cx, cy)?.closest('.vblock, .verse, [data-verse]') ?? null;
    const box = chrome.panes.getBoundingClientRect();
    pinch = {
      from: spread(a, b), size: Number(state.get().readingSize) || SIZE.default, to: null,
      scroller, anchor, anchorTop: anchor?.getBoundingClientRect().top ?? 0,
    };
    chrome.panes.style.transformOrigin = `${cx - box.left}px ${cy - box.top}px`;
    body.classList.add('ph-pinching');
  }
  function pinchMove(event) {
    if (!pinch || event.touches.length !== 2) return;
    if (event.cancelable) event.preventDefault();
    const [a, b] = event.touches;
    const wanted = pinch.size * (spread(a, b) / pinch.from);
    // To the nearest of the slider's own stops, so the two agree.
    const clamped = Math.max(SIZE.min, Math.min(SIZE.max, wanted));
    const to = SIZE.stops.reduce((best, s) => (Math.abs(s - clamped) < Math.abs(best - clamped) ? s : best), SIZE.stops[0]);
    // Past either end it gives a little, and no more.
    const over = wanted > SIZE.max ? SIZE.max + (wanted - SIZE.max) * 0.15 : wanted < SIZE.min ? SIZE.min - (SIZE.min - wanted) * 0.15 : wanted;
    chrome.panes.style.scale = String(over / pinch.size);
    if (to !== pinch.to) {
      pinch.to = to;
      fill(lensSize, h('span', { class: 'ph-zoom-a' }, 'A'), h('b', {}, `${to}`), h('span', { class: 'ph-zoom-u' }, 'px'), h('span', { class: 'ph-zoom-A' }, 'A'));
      lensSize.classList.add('is-on');
      navigator.vibrate?.(4);
    }
  }
  function pinchEnd(event) {
    if (!pinch || event.touches.length >= 2) return;
    const { to, size, scroller, anchor, anchorTop } = pinch;
    pinch = null;
    lensSize.classList.remove('is-on');
    body.classList.remove('ph-pinching');
    chrome.panes.style.scale = '';
    chrome.panes.style.transformOrigin = '';
    if (!to || to === size) return;
    state.set({ readingSize: to });
    // Laid out again at the new size: the verse under the fingers back under them.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (anchor?.isConnected && scroller) scroller.scrollTop += anchor.getBoundingClientRect().top - anchorTop;
    }));
  }
  chrome.panes.addEventListener('touchstart', pinchStart, { passive: true });
  chrome.panes.addEventListener('touchmove', pinchMove, { passive: false });
  chrome.panes.addEventListener('touchend', pinchEnd);
  chrome.panes.addEventListener('touchcancel', pinchEnd);
  // WebKit's own pinch over the page is not the reading's.
  for (const type of ['gesturestart', 'gesturechange']) {
    document.addEventListener(type, (event) => { if (body.dataset.phoneView === 'read' || pinch) event.preventDefault(); }, { passive: false });
  }

  chrome.panes.addEventListener('touchstart', (event) => {
    touching = true;
    const what = kind();
    if (!what || event.touches.length !== 1) { swipe = null; return; }
    const touch = event.touches[0];
    // A row that scrolls sideways belongs to itself.
    const own = event.target instanceof Element && event.target.closest('.xrefs, .interlinear, table, pre, [data-noswipe], input, textarea, select, [contenteditable], .lib-tabs, .seg, [role="tablist"], .rp-seg, .ol-scope, .rf-tabs, .lib-seg, .ph-bk-seg, .gr-seg, .wk-seg, .cw-seg, .switch, .lib-srcs, .ph-tabs, .ph-nav, .sp-row');
    // A canvas page (the board, the graph, the cards) is dragged about by its
    // own hand: there Back is taken only from the leading edge.
    const edge = rtlShell() ? touch.clientX > window.innerWidth - 28 : touch.clientX < 28;
    const canvasOwn = what === 'back' && body.classList.contains('ph-canvas') && !edge;
    swipe = own || canvasOwn ? null : { what, x: touch.clientX, y: touch.clientY, lastX: touch.clientX, lastT: event.timeStamp, speed: 0, held: false, at: 0, scroller: event.target.closest?.('.leaf-scroll, .pane-body') ?? null };
  }, { passive: true });
  chrome.panes.addEventListener('touchmove', (event) => {
    if (!swipe || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dx = touch.clientX - swipe.x;
    const dy = touch.clientY - swipe.y;
    if (!swipe.held) {
      // Taken only when it is plainly sideways; anything else is a scroll, a
      // selection or a sheet, and the drag is left to it.
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { swipe = null; return; }
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.6 || window.getSelection()?.toString()) return;
      // Back goes one way only: towards the trailing edge.
      if (swipe.what === 'back' && (rtlShell() ? dx > 0 : dx < 0)) { swipe = null; return; }
      swipe.held = true;
      swipe.x = touch.clientX - Math.sign(dx) * 10;
      if (swipe.scroller) swipe.scroller.style.overflowY = 'hidden';
      if (swipe.what === 'back') underFor();
    }
    if (event.cancelable) event.preventDefault();
    let at = touch.clientX - swipe.x;
    const dt = Math.max(1, event.timeStamp - swipe.lastT);
    swipe.speed = swipe.speed * 0.6 + ((touch.clientX - swipe.lastX) / dt) * 0.4;
    swipe.lastX = touch.clientX;
    swipe.lastT = event.timeStamp;
    if (swipe.what === 'back') {
      at = rtlShell() ? Math.min(0, at) : Math.max(0, at);
      swipe.at = at;
      backAt(at);
      return;
    }
    if (at) {
      const forward = rtlPage() ? at > 0 : at < 0;
      const side = besideFor(forward ? 1 : -1);
      // Past either end of the book there is nothing to turn to: it gives.
      if (side.none) at *= 0.3;
    }
    swipe.at = at;
    pageAt(at);
    placeBeside(at);
  }, { passive: false });
  for (const type of ['touchend', 'touchcancel']) {
    chrome.panes.addEventListener(type, () => {
      touching = false;
      clearTimeout(idle);
      idle = setTimeout(settle, 140);
      const start = swipe;
      swipe = null;
      if (!start?.held) return;
      if (start.scroller) start.scroller.style.overflowY = '';
      const dx = start.at;
      const width = pageWidth();
      const fling = Math.abs(start.speed) > FLICK && Math.sign(start.speed) === Math.sign(dx);
      const far = (Math.abs(dx) > width / 3 || fling) && Math.abs(dx) > 24;
      if (start.what === 'back') { takeBack(dx, type === 'touchend' && far); return; }
      const side = beside;
      if (type === 'touchend' && far && !side?.none) {
        const forward = rtlPage() ? dx > 0 : dx < 0;
        turn(dx, forward ? 1 : -1, side);
        return;
      }
      // Not far enough: the two go back.
      pageAt(0);
      if (!still.matches && dx) {
        chrome.panes.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 300, easing: ease });
        const width2 = pageWidth();
        side?.el.animate([{ transform: `translateX(${(dx < 0 ? width2 : -width2) + dx}px)` }, { transform: `translateX(${dx < 0 ? width2 : -width2}px)` }], { duration: 300, easing: ease, fill: 'forwards' })
          .finished.then(dropBeside, dropBeside);
      } else dropBeside();
    }, { passive: true });
  }

  // A press on the text itself, not on anything in it, shows or hides the bar.
  chrome.panes.addEventListener('click', (event) => {
    if (!on() || view() !== 'read' || window.getSelection()?.toString()) return;
    if (event.target.closest('button, a, summary, label, select, [role="button"], [role="link"], [tabindex], .strongs, .ilw, .xrefs, .note-mark, input, textarea, [contenteditable]')) return;
    if (!event.target.closest('.leaf[data-pane="0"] .note')) return;
    const hide = off <= TRAVEL / 2;
    // At the top of a chapter the bar stands over nothing but its own room:
    // hidden, it would leave that room empty, so the text rises into it; and
    // comes back down under the bar when the bar comes back.
    const page = chrome.panes.querySelector('.leaf[data-pane="0"] .leaf-scroll');
    const lift = nav.offsetHeight + 6;
    if (page) {
      const behavior = still.matches ? 'instant' : 'smooth';
      if (hide && page.scrollTop < lift) { rebase = performance.now() + 700; page.scrollTo({ top: lift, behavior }); }
      else if (!hide && page.scrollTop <= lift + 2) { rebase = performance.now() + 700; page.scrollTo({ top: 0, behavior }); }
    }
    setOff(hide ? TRAVEL : 0);
  });

  // --- keeping up ---------------------------------------------------------------------------

  // The workspace repaints its panes whenever what is in front changes; the
  // controls over it follow.
  let queued = false;
  const later = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; remember(); paint(); repoint(); });
  };
  new MutationObserver(later).observe(chrome.panes, { childList: true });
  // A page drawn after it came (its data read first) may turn out a canvas.
  new MutationObserver(() => {
    repoint();
    if (body.dataset.phoneView === 'page' && Boolean(chrome.panes.querySelector(CANVAS)) !== body.classList.contains('ph-canvas')) later();
    // A page drawn again draws its tools again: the new capsule is the one measured.
    else if (body.classList.contains('ph-canvas')) holdRoom(chrome.panes.querySelector(TOOLS));
  }).observe(chrome.panes, { childList: true, subtree: true });
  state.subscribe(later);
  let phoneWas = on();
  const layoutChanged = () => {
    if (on() === phoneWas) return;
    phoneWas = on();
    sideInset();
    list = null; paint(); workspace.render();
    // Its styles are in place now: anything that measures the window is told.
    window.dispatchEvent(new Event('resize'));
  };
  query.addEventListener('change', () => { phoneWas = on(); sideInset(); list = null; paint(); workspace.render(); });
  wide.addEventListener('change', layoutChanged);
  state.subscribe(layoutChanged);
  // Turned: translations read alongside go from under each verse to side
  // by side, or back (workspace.js).
  window.matchMedia('(orientation: landscape)').addEventListener('change', () => { if (on()) { setOff(0); workspace.render(); } });
  sideInset();
  paint();

  // --- words held: the verse in the top bar, its actions in the bottom one ------
  //
  // A long press selects words, as everywhere on a phone, and the phone's
  // own menu (Copy, Look Up, Share) stays by them. While words are selected
  // the two bars change what they hold, in place: the top one names the
  // verse, the translation and the words, with a way to let go of them; the
  // bottom one (the tab bar, or the second translation's strip while its
  // sheet is up) holds the highlight colours, a note and More, which opens
  // the verse's sheet with the words first. Nothing in the reading moves.

  const selRef = h('b', { class: 'ph-sel-ref' });
  const selQuote = h('span', { class: 'ph-sel-quote', dir: 'auto' });
  const selTop = h('div', { class: 'ph-sel-top ph-glass', role: 'status' },
    h('span', { class: 'ph-sel-what' }, selRef, selQuote),
    h('button', {
      class: 'ph-sel-x', type: 'button', 'aria-label': L('mob.selClear'), title: L('mob.selClear'),
      onclick: () => dropWords(),
    }, icon('x')));
  const selDots = h('div', { class: 'ph-sel-dots', role: 'group', 'aria-label': L('mob.highlight') });
  const selNote = h('button', { class: 'ph-sel-b', type: 'button', dataset: { act: 'note' } }, icon('note'), h('span', {}, L('cmd.note')));
  const selMore = h('button', { class: 'ph-sel-b', type: 'button', dataset: { act: 'more' } }, icon('more'), h('span', {}, L('mob.more')));
  const selBar = h('div', { class: 'ph-sel-bar', role: 'toolbar', 'aria-label': L('mob.selActions') },
    selDots, h('span', { class: 'ph-sel-sep', 'aria-hidden': 'true' }), selNote, selMore);
  body.append(selTop, selBar);
  /** The words held, as readSelection has them, while the bars show them. */
  let wordsHeld = null;
  /** A finger on one of the two bars: pressing there may let go of the words before the press lands. */
  let onBars = false;

  function dropWords() {
    window.getSelection()?.removeAllRanges();
    showHeld(null);
  }

  function showHeld(next) {
    if (next && !wordsHeld) used('feature', 'menu');
    wordsHeld = next;
    body.classList.toggle('ph-selecting', Boolean(next));
    if (!next) {
      body.classList.remove('ph-selecting-dock');
      selBar.style.top = '';
      return;
    }
    hintSeen();
    const { book, chapter, verse, to } = next.passage;
    const span = to ? `${workspace.number(verse)}–${workspace.number(to)}` : workspace.number(verse);
    selRef.textContent = `${workspace.bookName(book)} ${workspace.number(chapter)}:${span}${next.short ? ` · ${next.short}` : ''}`;
    selQuote.textContent = next.crosses ? '' : `“${next.quote}”`;
    const here = { book, chapter, verse, to };
    const colourNow = ctx.annotations.chapterIndex(book, chapter).marks.get(verse)?.colour ?? null;
    const names = state.get().markNames ?? {};
    fill(selDots, COLOURS.map((colour) => h('button', {
      class: 'ph-sel-dot', type: 'button', dataset: { colour },
      'aria-label': names[colour] || L(`mob.colour.${colour}`), title: names[colour] || L(`mob.colour.${colour}`),
      'aria-pressed': String(colourNow === colour),
      onclick: async () => {
        dropWords();
        try {
          if (colourNow === colour) await ctx.annotations.unmark(here.book, here.chapter, here.verse, here.to);
          else await ctx.annotations.markWith(here.book, here.chapter, here.verse, colour, here.to);
        } catch (err) { ctx.shell?.notify?.(err.message, 'error'); }
      },
    })));
    selNote.onclick = () => {
      const quote = !next.crosses ? selectionActions(ctx, next).find((row) => row.id === 'sel.note') : null;
      dropWords();
      if (quote) quote.run(); else registry.verseActions().find((a) => a.id === 'notes.add')?.run(here);
    };
    selMore.onclick = () => { dropWords(); openVerse(here, { picked: next }); };
    // With the second translation's sheet up the tab bar has gone; its strip is the bottom bar then.
    const docked = dock.classList.contains('is-up') && getComputedStyle(dock).display !== 'none';
    body.classList.toggle('ph-selecting-dock', docked);
    selBar.style.top = docked ? `${Math.round(dock.getBoundingClientRect().top)}px` : '';
    setOff(0);
  }

  let selFrame = 0;
  document.addEventListener('selectionchange', () => {
    cancelAnimationFrame(selFrame);
    selFrame = requestAnimationFrame(() => {
      if (!on() || view() !== 'read' || sheetOpen()) { if (wordsHeld) showHeld(null); return; }
      const next = readSelection();
      if (!next && onBars) return;
      if (next && !chrome.panes.contains(next.range.commonAncestorContainer)) { if (wordsHeld) showHeld(null); return; }
      if (!next && !wordsHeld) return;
      showHeld(next);
    });
  });
  for (const bar of [selTop, selBar]) {
    bar.addEventListener('pointerdown', () => { onBars = true; });
    const up = () => setTimeout(() => { onBars = false; if (wordsHeld && !readSelection()) showHeld(null); }, 400);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  }

  // --- the verse number, pointed out once -----------------------------------------
  //
  // The verse number is what opens a verse's actions, and nothing says so.
  // The first chapters read on the phone point one out, once: it goes for
  // good with Got it, with the first verse opened or words held, or after
  // the third chapter it was shown on.

  function repoint() {
    if (!hint || hintVerse === null) return;
    const number = chrome.panes.querySelector(`.leaf[data-pane="0"] .vblock[data-verse="${hintVerse}"] .vnum`);
    if (number && !number.classList.contains('is-pointed')) number.classList.add('is-pointed');
  }
  function hintSeen() {
    hint?.remove();
    hint = null;
    for (const el of document.querySelectorAll('.vnum.is-pointed')) el.classList.remove('is-pointed');
    if (!state.get().verseHintSeen) state.set({ verseHintSeen: true });
  }
  function dropHint() {
    hint?.remove();
    hint = null;
    for (const el of document.querySelectorAll('.vnum.is-pointed')) el.classList.remove('is-pointed');
  }
  function offerHint() {
    if (hint || state.get().verseHintSeen || !on() || view() !== 'read' || sheetOpen()) return;
    const navBottom = nav.getBoundingClientRect().bottom;
    const number = [...chrome.panes.querySelectorAll('.leaf[data-pane="0"] .vnum')]
      .find((el) => { const r = el.getBoundingClientRect(); return r.top > navBottom + 8 && r.bottom < window.innerHeight * 0.55; });
    if (!number) return;
    const { book, chapter } = state.get();
    hintShownOn.add(`${book}.${chapter}`);
    if (hintShownOn.size > HINT_CHAPTERS) { hintSeen(); return; }
    const r = number.getBoundingClientRect();
    number.classList.add('is-pointed');
    hintVerse = number.closest('.vblock')?.dataset.verse ?? null;
    hint = h('div', { class: 'ph-hint', role: 'note', style: { top: `${Math.round(r.bottom + 12)}px`, '--arrow': `${Math.round(r.left + r.width / 2 - 16)}px` } },
      h('b', {}, L('mob.hintTitle')),
      h('p', {}, L('mob.hintBody')),
      h('button', { type: 'button', class: 'ph-hint-ok', onclick: () => hintSeen() }, L('mob.hintOk')));
    body.append(hint);
  }
  // Scrolled, the number it pointed at has gone from where it was: it comes back with the next chapter.
  chrome.panes.addEventListener('scroll', () => { if (hint) dropHint(); }, { capture: true, passive: true });

  return {
    /** Whether the phone shell is the one in front. */
    get on() { return on(); },
    /**
     * What stands in the top bar in place of the chapter's name while a
     * chapter is read aloud (features/speech); null gives the name back.
     * @param {HTMLElement|null} el
     */
    nowPlaying(el) {
      if (playing === el) return;
      playing = el;
      nav.dataset.drawn = '';
      paint();
    },
    /** The books and chapters, as the chapter's name in the top bar opens them. */
    openBooks: () => openPicker(),
    paint,
    openVerse,
    openSheet,
    closeSheet,
    /** Bring a tab to the front by name, for the tour and the tests. */
    go,
    systemBack,
    /** The tab bar brought back into view, for whatever is about to point at it. */
    // The bars back in place, and kept there while a page drawn again is put
    // back where it was: that scroll is not the reader reading on.
    showBar,
    /** The rows of translations have been drawn again (shell/workspace.js). */
    rowsDrawn,
    /** The share of the height the rows take while a finger is on the dock; null otherwise. */
    liveShare: () => live,
    openTranslations,
    /**
     * A page with places inside it takes the Back button first.
     * @param {(() => boolean)|null} fn  true when it went back itself
     */
    /** `fn` takes Back first (true when it did); `within` says, before, whether it would. */
    onBack(fn, within = null) { backHook = fn; backWithin = fn ? within : null; },
    /**
     * What the bar holds for a place that draws its own parts (Groups): the
     * title (large at the top of the part, small in the bar once scrolled),
     * a count beside it, a line under it, Back, and the buttons at the end.
     * `small`: the title in the bar from the start (a conversation, which
     * opens at its newest). `scroller`: what scrolls in the part, for the
     * title to follow. Null: nothing of its own.
     */
    head(spec) {
      const key = spec ? JSON.stringify([spec.title, spec.count, spec.sub, spec.small, Boolean(spec.back), (spec.trail ?? []).map((t) => [t.icon, t.label, t.badge ?? 0])]) : '';
      ownHead = spec ? { ...spec, key } : null;
      if (!on()) return;
      paint();
      // A new part starts with its title where its scroll puts it.
      const y = spec?.small ? 0 : spec?.scroller?.scrollTop ?? 0;
      mark(y);
      setOff(0);
    },
    /** The verse bar is the desktop's; on a phone its job is a sheet's. */
    verseBar: { show: (anchor, passage, options) => (on() ? openVerse(passage) : verseBar.show(anchor, passage, options)) },
  };
}
