/**
 * The Workspace: where admins and owners run the site, in one tab. On a
 * desktop it fills the tab as Projects and Cards do: one slim bar (Workspace /
 * the section, which opens the menu of sections; the section's own tools; on
 * the right what concerns the whole section), the section below it to the
 * edges, and a line at the foot with its totals. On a phone the section's
 * name is the title and the menu is the bar's button opposite Back. The
 * Overview is the home, and its numbers open the sections.
 *
 *   Overview  the app's use, from its own daily counts (worker/routes/usage.js)
 *   Inbox     messages from the contact form (worker/routes/messages.js):
 *             read, answer (a member reads the answer in the app), note,
 *             mark, delete; a visitor is answered by email, if they left one
 *   Members   levels and suspension (worker/routes/members.js)
 *   Groups    reading groups: open ones to list in Find a group, pausing one
 *             with a reason, reports passed on (worker/routes/groupsreview.js);
 *             there while reading groups are switched on
 *   Corrections  members' corrections to a translation's text: accepted or
 *             declined with a note the member reads; those accepted exported
 *             for the translation's source (worker/routes/corrections.js)
 *   Settings  the site's switches, owners only (worker/lib/settings.js)
 *   Tools     the command lines for the Run workflow (features/tools/page.js)
 *
 * The Inbox is a list (its search and states at its head, its width the
 * reader's to drag) beside the message open in it where the page is wide,
 * and the list, then the message, where it is narrow. Members is a table.
 *
 * The page and its command exist once an admin or an owner is signed in
 * (services/account.js); a member never sees them listed. The command can
 * be a button of the ribbon, with the Inbox's unread count on it. What each
 * section may do is the site's to allow: the page only asks.
 */
import { avatar } from '../../shell/avatar.js';
import { PROVIDER_NAMES } from '../../shell/signin.js';
import { h, fill } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { openMenu } from '../../shell/menu.js';
import { L, currentLocale, locales, when as dates } from '../../shell/i18n.js';
import { saveText } from '../../services/transfer.js';
import { toolsPane } from '../tools/page.js';
import { groupArt } from '../groups/art.js';
import { diffWords } from '../../core/worddiff.js';

const MAY = new Set(['admin', 'owner']);
const ROLES = ['member', 'admin', 'owner'];
const STATES = ['new', 'read', 'replied', 'done'];
/** The section open last, per device. */
const KEY = 'laisiangtho:workspace:section';
const SECTION_ICON = { overview: 'graph', inbox: 'mail', members: 'people', groups: 'book-open', corrections: 'edit', settings: 'settings', tools: 'wrench' };
/** The Inbox list's width, dragged, per device. */
const LIST_KEY = 'laisiangtho:workspace:list-width';
const LIST_WIDTH = { min: 280, normal: 360, max: 720 };
/** A page of a list: what fits the window twice over, within these bounds. */
const PAGE = { least: 10, most: 100, row: 56 };
const OPTIONS = {
  'signup.open': ['on', 'off'], 'signin.apple': ['on', 'existing', 'off'], 'contact.open': ['on', 'off'],
  'usage.counting': ['on', 'off'], 'usage.live': ['on', 'off'], 'usage.pulse': ['30', '60', '120'],
  'usage.staff': ['skipped', 'counted'], 'usage.city': ['on', 'off'], 'usage.keep': ['forever', '2y', '1y'],
  'groups.enabled': ['off', 'chosen', 'everyone'], 'corrections.open': ['on', 'off'],
};
/**
 * The Overview as each admin arranges it, on each device (per member): which
 * sections and cards show and the cards' order within their section, the
 * period it opens on, how often the Now card asks again, what counts as
 * reading now, and the time zone of its clocks. The counting itself is the
 * site's (Site settings, usage.*).
 */
const VIEW_KEY = 'laisiangtho:workspace:overview';
/** The sections under Now, and their cards as they come until arranged. */
const SECTIONS = Object.freeze({
  readers: ['devicesADay', 'newDevices', 'sittings', 'readingTime', 'devices', 'places', 'regular', 'languages'],
  reading: ['chapters', 'downloaded', 'hours', 'translations', 'books', 'views'],
  health: ['features', 'versions', 'sources', 'errors', 'members'],
});
const SECTION_IDS = ['now', ...Object.keys(SECTIONS)];
const ALL_CARDS = Object.values(SECTIONS).flat();
/** The columns of twelve a card takes where there is room: small 3, medium 4 or 6, large 8. */
const SPAN = {
  devicesADay: 3, newDevices: 3, sittings: 3, readingTime: 3, devices: 8, places: 4, regular: 6, languages: 6,
  chapters: 3, downloaded: 3, hours: 6, translations: 6, books: 6, views: 6,
  features: 4, versions: 4, sources: 4, errors: 6, members: 6,
};
/** Cards two rows tall, beside a pair of small ones and a medium one. */
const TALL = new Set(['hours']);
const VIEW_DEFAULT = Object.freeze({ sections: SECTIONS, hidden: [], period: 7, refresh: 30, window: 3, zone: 'device' });
const REFRESHES = [15, 30, 60, 0];
const WINDOWS = [2, 3, 5];

const remembered = (key = KEY) => { try { return localStorage.getItem(key); } catch { return null; } };
const remember = (id, key = KEY) => { try { localStorage.setItem(key, id); } catch { /* a convenience only */ } };

export default {
  id: 'workspace',
  setup(ctx) {
    const { registry, shell, account, library } = ctx;
    if (!account) return;
    const may = () => MAY.has(account.member?.role);
    let registered = false;
    let page = null;

    const register = () => {
      if (registered || !may()) return;
      registered = true;
      registry.doc({
        id: 'workspace',
        title: L('doc.workspace'),
        icon: 'briefcase',
        mount(el) {
          page = el;
          paint();
          // Signed out, or no longer an admin, since the page was opened;
          // drawn again on coming back (a test account signed in as, and back).
          const off = account.onChange(() => (may() ? (el.querySelector('.wk-only') ? paint() : badge()) : fill(el, h('p', { class: 'acct-note wk-only' }, L('ws.staffOnly')))));
          return () => { off(); shut?.(); stopLive?.(); clearInterval(ticker); page = null; toggle = null; };
        },
        // On a phone the menu's button stands at the top, opposite Back,
        // where the bar has room for it; the page's own one is hidden there.
        trail: () => ({ label: L('ws.menu'), icon: 'lines', badge: account.member?.unread ?? 0, run: (button) => toggle?.(button) }),
      });
      registry.command({
        id: 'workspace', title: L('doc.workspace'), icon: 'briefcase', ribbon: true, opens: 'workspace', run: () => shell.openDoc('workspace'),
        // Each section, straight to it; the Inbox says how many are new.
        menu: () => sections().map((s) => {
          const n = s.count?.() ?? 0;
          return {
            id: s.id, title: s.label, icon: SECTION_ICON[s.id] ?? 'briefcase', sub: n ? L('ws.nNew', { n }) : undefined,
            active: page !== null && s.id === current,
            run: () => { current = s.id; remember(s.id); shell.openDoc('workspace'); paint(); },
          };
        }),
      });
      shell.refreshCommands();
    };
    account.onChange(register);
    register();

    // ------------------------------------------------------------ the page

    /**
     * The sections, in the menu's groups. A section is one line here; the
     * menu, the title and the way back follow from it.
     */
    function sections() {
      const role = account.member?.role;
      return [
        { id: 'overview', group: null, label: L('ws.overview'), draw: drawOverview },
        { id: 'inbox', group: 'people', label: L('ws.inbox'), draw: drawInbox, count: () => account.member?.unread ?? 0 },
        { id: 'members', group: 'people', label: L('acct.members'), draw: drawMembers },
        ...(account.member?.groups?.review ? [{ id: 'groups', group: 'people', label: L('doc.groups'), draw: drawGroups, count: groupsWaiting }] : []),
        ...(account.correctionsOpen || account.member?.corrections ? [{ id: 'corrections', group: 'people', label: L('cor.section'), draw: drawCorrections, count: () => account.member?.corrections ?? 0 }] : []),
        ...(role === 'owner' ? [{ id: 'settings', group: 'site', label: L('acct.siteSettings'), draw: drawSettings }] : []),
        { id: 'tools', group: 'site', label: L('ws.tools'), draw: (el) => fill(el, h('div', { class: 'wk-plain wk-wide' }, toolsPane())) },
      ];
    }
    let current = null;
    /** Opens or closes the menu, under the button that asked (the page's own, or the phone bar's). */
    let toggle = null;
    /** Puts the open menu away, if one is open. */
    let shut = null;
    /** Keeps "Updated 2 min ago" true while the page is open. */
    let ticker = 0;
    /** Stops the Now card's asking (the Overview); set while it is open. */
    let stopLive = null;

    function paint() {
      if (!page || !may()) return;
      const all = sections();
      const open = all.find((s) => s.id === (current ?? remembered())) ?? all[0];
      current = open.id;
      const menuButton = h('button', {
        type: 'button', class: 'wk-menu-btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': L('ws.menu'), title: L('ws.menu'),
      }, icon('lines'), h('span', { class: 'wk-badge wk-menu-badge', hidden: true }));
      // The section's name opens the menu too: the bar's on a desktop, the title on a phone.
      const switcher = h('button', { type: 'button', class: 'wk-switch', 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
        h('span', {}, open.label), h('span', { class: 'wk-badge wk-switch-badge', hidden: true }), icon('chev'));
      const tools = h('div', { class: 'wk-head-tools' });
      const end = h('div', { class: 'wk-head-end' });
      const body = h('div', { class: 'wk-body' });
      const status = h('p', { class: 'wk-status', hidden: true });
      // The menu lives on the page's body while it is open, over everything
      // (the phone's bar and large title included), pointing at its button.
      shut?.();
      stopLive?.();
      clearInterval(ticker);
      const menu = h('div', { class: 'wk-menu', role: 'menu', 'aria-label': L('ws.menu') });
      const head = h('header', { class: 'wk-head' },
        menuButton,
        h('span', { class: 'wk-where' }, icon('briefcase'), L('doc.workspace')),
        h('div', { class: 'wk-titles' },
          open.id === 'overview'
            ? h('span', { class: 'wk-crumb' }, L('doc.workspace'))
            : h('button', { type: 'button', class: 'wk-crumb', onclick: () => go('overview') }, `${L('doc.workspace')} ›`),
          h('h1', {}, switcher)),
        tools,
        end);
      fill(page, h('section', { class: `doc wk-page is-${open.id}` }, head, body, status));

      let opener = menuButton;
      const close = () => {
        if (!menu.isConnected) return;
        menu.remove();
        opener.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', outside, true);
        window.removeEventListener('resize', close);
        document.removeEventListener('scroll', scrolled, true);
        shut = null;
      };
      const outside = (e) => { if (!menu.contains(e.target) && !opener.contains(e.target)) close(); };
      // The page moved under it: the button is no longer where the menu points.
      const scrolled = (e) => { if (!menu.contains(e.target)) close(); };
      toggle = (button) => {
        if (menu.isConnected) { close(); return; }
        opener = button;
        fillMenu(menu, all, open, (id) => { close(); go(id); });
        document.body.append(menu);
        place(menu, button);
        opener.setAttribute('aria-expanded', 'true');
        document.addEventListener('pointerdown', outside, true);
        window.addEventListener('resize', close);
        document.addEventListener('scroll', scrolled, true);
        shut = close;
        menu.querySelector('[aria-current="page"], [role="menuitem"]')?.focus({ preventScroll: true });
      };
      menuButton.addEventListener('click', () => toggle(menuButton));
      switcher.addEventListener('click', () => toggle(switcher));
      menu.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { close(); opener.focus(); return; }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const items = [...menu.querySelectorAll('[role="menuitem"]')];
        const at = items.indexOf(document.activeElement);
        items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      });
      badge();
      open.draw(body, tools, end, status);
    }

    function go(id) {
      current = id;
      remember(id);
      paint();
      page?.closest('.doc-scroll, .pane-body, .tab-body')?.scrollTo?.({ top: 0 });
    }

    /**
     * Under its button, its arrow at the button's middle: from the button's
     * start edge when the button is on the screen's start half, from its end
     * edge otherwise (the phone bar's, at the top right), kept on the screen.
     */
    function place(menu, button) {
      const at = button.getBoundingClientRect();
      const width = menu.offsetWidth;
      const room = document.documentElement.clientWidth;
      const left = Math.round(Math.max(8, Math.min(room - width - 8, at.left + at.width / 2 < room / 2 ? at.left - 6 : at.right + 6 - width)));
      menu.style.top = `${Math.round(at.bottom + 10)}px`;
      menu.style.left = `${left}px`;
      menu.style.setProperty('--wk-arrow', `${Math.round(at.left + at.width / 2 - left)}px`);
    }

    function fillMenu(menu, all, open, pick) {
      const groups = [[null, all.filter((s) => s.group === null)], ['people', all.filter((s) => s.group === 'people')], ['site', all.filter((s) => s.group === 'site')]];
      fill(menu, groups.filter(([, list]) => list.length).flatMap(([group, list]) => [
        group ? h('div', { class: 'wk-menu-group', role: 'presentation' }, L(`ws.group.${group}`)) : null,
        ...list.map((s) => {
          const n = s.count?.() ?? 0;
          return h('button', {
            type: 'button', role: 'menuitem', class: 'wk-menu-item', ...(s === open ? { 'aria-current': 'page' } : {}),
            onclick: () => pick(s.id),
          }, h('span', { class: 'wk-menu-check' }, s === open ? icon('check') : null), h('span', { class: 'wk-menu-label' }, s.label),
          n ? h('span', { class: 'wk-badge' }, n > 99 ? '99+' : String(n)) : null);
        }),
      ]));
    }

    /**
     * The unread count on the menu's button, and on the section's name in the
     * bar (not in the Inbox itself, which shows it), from the site's last answer.
     */
    function badge(unread = account.member?.unread ?? 0) {
      for (const el of page?.querySelectorAll('.wk-menu-badge, .wk-switch-badge') ?? []) {
        el.hidden = !unread || (el.classList.contains('wk-switch-badge') && current === 'inbox');
        el.textContent = unread > 99 ? '99+' : String(unread);
      }
    }

    /**
     * "Updated 2 min ago", and the button that loads it again. Kept true
     * while the page is open.
     * @param {HTMLElement} end @param {() => void} reload
     */
    function updated(end, reload) {
      let at = Date.now();
      const said = h('span', { class: 'wk-updated-at' });
      const say = () => { said.textContent = L('ws.updated', { when: dates.ago(at) }); };
      say();
      clearInterval(ticker);
      ticker = setInterval(say, 30_000);
      end.append(h('span', { class: 'wk-updated' }, said,
        h('button', { type: 'button', class: 'wk-icon-btn', 'aria-label': L('ws.refresh'), title: L('ws.refresh'), onclick: () => reload() }, icon('sync'))));
      return () => { at = Date.now(); say(); };
    }

    /**
     * A switch for one of the site's settings, where it matters most (the
     * Inbox: taking messages; Members: sign-ups). Owners only, as the
     * settings are; the full set stays in Site settings.
     * @param {HTMLElement} end @param {string} key @param {[string, string]} labels  [on, off]
     */
    async function settingSwitch(end, key, labels) {
      if (account.member?.role !== 'owner') return;
      const button = h('button', { type: 'button', role: 'switch', class: 'wk-switch-setting', 'aria-checked': 'false' }, h('i', { 'aria-hidden': 'true' }), h('span'));
      const show = (on) => {
        button.setAttribute('aria-checked', String(on));
        button.lastElementChild.textContent = L(on ? labels[0] : labels[1]);
      };
      let value;
      try { value = (await account.settings()).find((x) => x.key === key)?.value; } catch { return; }
      if (value === undefined) return;
      show(value === 'on');
      button.addEventListener('click', async () => {
        const next = button.getAttribute('aria-checked') === 'true' ? 'off' : 'on';
        try { await account.setSetting(key, next); show(next === 'on'); } catch (err) { shell.notify(err.message, 'error'); }
      });
      end.prepend(button);
    }

    /** The line at the foot: the section's totals. @param {HTMLElement} status @param {string} text */
    function say(status, text) {
      status.hidden = !text;
      status.textContent = text ?? '';
    }

    // ------------------------------------------------------------ the Overview

    const PERIODS = [[1, 'ws.today'], [7, 'ws.days7'], [30, 'ws.days30'], [365, 'ws.year']];
    /** The period in view; the one the Overview opens on until another is picked. */
    let period = null;
    /** Whether the panel that arranges the Overview is open, kept as it is drawn again. */
    let arranging = false;

    /** This member's Overview here, every value checked and every card placed in its section. */
    function view() {
      let kept = {};
      try { kept = JSON.parse(localStorage.getItem(`${VIEW_KEY}:${account.member?.id}`) ?? '{}') ?? {}; } catch { kept = {}; }
      const sections = Object.fromEntries(Object.entries(SECTIONS).map(([key, cards]) => {
        const chosen = Array.isArray(kept.sections?.[key]) ? kept.sections[key].filter((c) => cards.includes(c)) : [];
        return [key, [...new Set([...chosen, ...cards])]];
      }));
      return {
        sections,
        hidden: Array.isArray(kept.hidden) ? kept.hidden.filter((c) => ALL_CARDS.includes(c) || SECTION_IDS.includes(c)) : [],
        period: PERIODS.some(([d]) => d === kept.period) ? kept.period : VIEW_DEFAULT.period,
        refresh: REFRESHES.includes(kept.refresh) ? kept.refresh : VIEW_DEFAULT.refresh,
        window: WINDOWS.includes(kept.window) ? kept.window : VIEW_DEFAULT.window,
        zone: kept.zone === 'device' || kept.zone === 'UTC' || validZone(kept.zone) ? kept.zone : VIEW_DEFAULT.zone,
      };
    }
    function keepView(next) {
      try {
        localStorage.setItem(`${VIEW_KEY}:${account.member?.id}`, JSON.stringify(next));
      } catch (err) {
        shell.notify(L('ws.layoutNotKept', { why: err.message }), 'error');
      }
    }
    const validZone = (zone) => {
      if (typeof zone !== 'string') return false;
      try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; } catch { return false; }
    };
    /** The time zone for Intl: none for this device's own. */
    const zoneOf = (v) => (v.zone === 'device' ? undefined : v.zone);
    /** A zone's offset from UTC now, in whole hours. */
    function offsetHours(zone) {
      const at = new Date();
      if (!zone) return Math.round(-at.getTimezoneOffset() / 60);
      const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at);
      const get = (type) => Number(parts.find((x) => x.type === type)?.value);
      return Math.round((Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute')) - at.getTime()) / 3600000);
    }
    const zoneName = (v) => (v.zone === 'device' ? L('ws.zone.device') : v.zone);
    const PLATFORMS = ['android', 'ios', 'web', 'desktop'];
    /** The versions' colours in the adoption chart: the four most used, then the rest. */
    const VERSION_TONES = ['is-v1', 'is-v2', 'is-v3', 'is-v4', 'is-vrest'];
    const nf = (n) => new Intl.NumberFormat().format(n);
    function drawOverview(el, tools, end, status) {
      const v = view();
      if (period === null) period = v.period;
      const choose = h('div', { class: 'wk-period', role: 'group', 'aria-label': L('ws.period') }, PERIODS.map(([days, key]) => h('button', {
        type: 'button', 'aria-pressed': String(days === period), onclick: () => { period = days; load(); },
      }, L(key))));
      fill(tools, choose);
      fill(end);
      const fresh = updated(end, () => load());
      let last = null;
      const custom = h('section', { class: 'wk-card wk-custom', hidden: !arranging, 'aria-label': L('ws.customize') });
      const customize = h('button', { type: 'button', class: 'wk-text-btn', 'aria-expanded': String(arranging), title: L('ws.customizeHint') }, icon('tune'), L('ws.customize'));
      const arrange = (open) => {
        arranging = open;
        custom.hidden = !open;
        customize.setAttribute('aria-expanded', String(open));
        if (open) customPanel(custom, () => paint());
      };
      customize.addEventListener('click', () => arrange(custom.hidden));
      if (arranging) arrange(true);
      end.append(
        h('button', { type: 'button', class: 'wk-text-btn', title: L('ws.csvHint'), onclick: () => { if (last) saveText(`lai-siangtho-usage-${last.from}-${last.to}.csv`, csvOf(last)); } }, icon('download'), L('ws.csv')),
        customize);
      const now = h('section', { class: 'wk-card wk-now', 'aria-labelledby': 'wk-now-h' });
      const counts = h('div', { class: 'wk-counts' });
      const showNow = !v.hidden.includes('now');
      fill(el, h('div', { class: 'wk-overview' }, custom,
        showNow ? h('div', { class: 'wk-section', 'data-section': 'now' }, h('h2', { class: 'wk-section-h' }, L('ws.sec.now')), now) : null,
        counts));
      if (showNow) startLive(now, v);
      function load() {
        for (const b of choose.children) b.setAttribute('aria-pressed', String(b === choose.children[PERIODS.findIndex(([d]) => d === period)]));
        if (!counts.firstChild) fill(counts, h('p', { class: 'acct-note wk-loading' }, L('acct.loading')));
        account.stats(period).then((s) => {
          last = s;
          fill(counts, ...overview(s, v));
          say(status, rolled(s.rollup));
          fresh();
        }, (err) => fill(counts, h('p', { class: 'acct-note wk-loading' }, err.message)));
      }
      load();
    }

    /** The foot: where the numbers come from, and when the totals were last worked out. */
    function rolled(r) {
      const note = L('ws.countsNote');
      if (!r) return `${note} ${L('ws.rollupNever')}`;
      if (!r.ok) return `${note} ${L('ws.rollupFailed', { when: dates.ago(Date.parse(r.at)), why: r.message })}`;
      return `${note} ${L('ws.rollupAt', { when: dates.ago(Date.parse(r.at)) })}`;
    }

    // ---------------------------------------------------- the Now card

    /**
     * The last 30 minutes, from the pulses (GET /api/live): asked again as
     * often as chosen (every 30 seconds unless changed) while the Overview is
     * open and the app in front. A failure is said in the card, as the site
     * gave it.
     * @param {HTMLElement} card @param {ReturnType<typeof view>} v
     */
    function startLive(card, v) {
      stopLive?.();
      let timer = 0;
      let alive = true;
      const head = h('h3', { id: 'wk-now-h', class: 'wk-card-t wk-now-h' }, h('i', { class: 'wk-now-dot', 'aria-hidden': 'true' }), L('ws.readingNowTitle'));
      const body = h('div', { class: 'wk-now-body' }, h('p', { class: 'acct-note' }, L('acct.loading')));
      const totals = h('button', { type: 'button', class: 'wk-text-btn wk-now-roll', title: L('ws.rollupHint') }, icon('sync'), L('ws.rollupNow'));
      totals.addEventListener('click', async () => {
        totals.disabled = true;
        try {
          const r = await account.rollup();
          shell.notify(L('ws.rollupDone', { n: r.written }));
          if (current === 'overview') paint();
        } catch (err) {
          shell.notify(err.message, 'error');
        } finally {
          totals.disabled = false;
        }
      });
      fill(card, h('div', { class: 'wk-now-top' }, head, totals), body);
      const ask = async () => {
        clearTimeout(timer);
        if (!alive) return;
        if (document.visibilityState === 'visible') {
          try {
            const l = await account.live(v.window);
            if (alive) fill(body, ...liveView(l, v));
          } catch (err) {
            if (alive) fill(body, h('p', { class: 'acct-note wk-now-error' }, err.message));
          }
        }
        if (alive && v.refresh) timer = setTimeout(ask, v.refresh * 1000);
      };
      const back = () => { if (document.visibilityState === 'visible') ask(); };
      document.addEventListener('visibilitychange', back);
      ask();
      stopLive = () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', back); stopLive = null; };
    }

    function liveView(l, v) {
      const most = Math.max(1, ...l.minutes);
      // Each bar's minute, in the chosen time zone: the last is the one now.
      const last = Math.floor(Date.parse(l.at) / 60000) * 60000;
      const clock = (i) => new Date(last - (l.minutes.length - 1 - i) * 60000).toLocaleTimeString(currentLocale(), { hour: '2-digit', minute: '2-digit', timeZone: zoneOf(v) });
      const readout = h('p', { class: 'wk-readout', 'aria-live': 'polite' });
      const minutes = h('div', { class: 'wk-minutes', role: 'img', 'aria-label': L('ws.perMinuteHint') }, l.minutes.map((n, i) => h('i', {
        'data-i': String(i), style: { height: `${Math.max(n ? 6 : 2, Math.round((n / most) * 100))}%` },
      })));
      const read = (i) => {
        fill(readout, h('b', {}, clock(i)), h('span', {}, L('ws.readingN', { n: nf(l.minutes[i]) })));
        minutes.querySelectorAll('i').forEach((bar, at) => bar.classList.toggle('is-on', at === i));
      };
      const at = (e) => e.target.closest?.('[data-i]')?.dataset.i;
      minutes.addEventListener('pointerover', (e) => { const i = at(e); if (i != null) read(Number(i)); });
      minutes.addEventListener('click', (e) => { const i = at(e); if (i != null) read(Number(i)); });
      minutes.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') read(l.minutes.length - 1); });
      read(l.minutes.length - 1);
      const places = l.cities?.length ? l.cities.map((r) => ({ ...r, name: placeName(r.key) })) : l.countries.map((r) => ({ ...r, name: countryName(r.key) }));
      return [
        h('div', { class: 'wk-now-nums' },
          h('div', { title: L('ws.readingNowHint', { n: l.window ?? v.window }) }, h('b', {}, nf(l.now)), h('span', {}, L('ws.readingNow'))),
          h('div', {}, h('b', { class: 'is-soft' }, nf(l.recent)), h('span', {}, L('ws.last30')))),
        h('div', { class: 'wk-now-chart' },
          h('span', { class: 'wk-now-label' }, L('ws.perMinute')),
          readout,
          minutes,
          h('div', { class: 'wk-bar-days' }, h('span', {}, L('ws.minutesAgo', { n: l.minutes.length })), h('span', {}, L('ws.justNow')))),
        h('div', { class: 'wk-now-lists' },
          l.recent ? h('div', { class: 'wk-pairs' }, places.flatMap((r) => [h('span', {}, r.name), h('b', {}, nf(r.n))])) : h('p', { class: 'acct-note' }, L('ws.nobodyNow')),
          l.recent ? h('div', { class: 'wk-legend' }, l.platforms.map((r) => h('span', {}, h('i', { class: `is-${r.key}` }), L(`ws.platform.${r.key}`), h('b', {}, nf(r.n))))) : null,
          l.views.length ? h('p', { class: 'wk-now-views' }, L('ws.inFront'), ' ', l.views.map((r) => `${viewName(r.key)} ${nf(r.n)}`).join(' · ')) : null),
      ];
    }

    // ---------------------------------------------------- names

    /** "Thu 10 Dec": a day of the counts (UTC days, "2026-12-10"). */
    const dayName = (day) => new Date(Date.parse(day)).toLocaleDateString(currentLocale(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

    /** A country by its two letters, in the interface's language; XX is not known. */
    function countryName(code) {
      if (code === 'XX') return L('ws.unknownCountry');
      try { return new Intl.DisplayNames([currentLocale()], { type: 'region' }).of(code) ?? code; } catch { return code; }
    }

    /** A city as the counts key it, NO:Oslo, with its country: "Oslo, Norway". */
    function placeName(key) {
      const at = key.indexOf(':');
      return `${key.slice(at + 1)}, ${countryName(key.slice(0, at))}`;
    }

    /** What was in front: reading, or a document by its title. */
    function viewName(id) {
      if (id === 'reading') return L('ws.view.reading');
      const doc = L(`doc.${id}`);
      return doc === `doc.${id}` ? id : doc;
    }

    /** An interface language by its name: the app's own, else the system's, else the code. */
    function languageName(code) {
      const own = locales().find((l) => l.code === code)?.name;
      if (own) return own;
      if (code === 'ctd') return 'Zolai';
      try { return new Intl.DisplayNames([currentLocale()], { type: 'language' }).of(code) ?? code; } catch { return code; }
    }

    const SOURCE_NAMES = { getbible: 'getBible', ebible: 'eBible.org', other: () => L('ws.src.other') };
    const sourceName = (k) => (typeof SOURCE_NAMES[k] === 'function' ? SOURCE_NAMES[k]() : SOURCE_NAMES[k] ?? k);

    // ---------------------------------------------------- charts

    /**
     * Devices a day, a bar each, a colour each platform. The number stands
     * over each bar while there is room for it (a week); the line under the
     * title reads the day pointed at or tapped, the last day until then;
     * the legend has each platform's devices over the whole period.
     */
    function devicesChart(s, most) {
      const totals = s.daily.map((d) => PLATFORMS.reduce((a, p) => a + d.devices[p], 0));
      const numbered = s.daily.length <= 14;
      const readout = h('p', { class: 'wk-readout', 'aria-live': 'polite' });
      const read = (i) => {
        const d = s.daily[i];
        if (!d) { readout.textContent = ''; return; }
        fill(readout, h('b', {}, dayName(d.day)), h('span', {}, L('ws.devicesN', { n: nf(totals[i]) })),
          ...PLATFORMS.filter((p) => d.devices[p]).map((p) => h('span', { class: 'wk-readout-p' }, h('i', { class: `is-${p}` }), nf(d.devices[p]))));
        bars.querySelectorAll('.wk-bar').forEach((bar, at) => bar.classList.toggle('is-on', at === i));
      };
      const bars = h('div', { class: `wk-bars${numbered ? ' is-numbered' : ''}`, role: 'img', 'aria-label': L('ws.devicesByDay') }, s.daily.map((d, i) => h('div', {
        class: 'wk-bar', 'data-i': String(i), title: `${dayName(d.day)}: ${nf(totals[i])}`,
      }, h('div', { class: 'wk-bar-col', style: { height: `${(totals[i] / most) * 100}%` } },
        numbered ? h('b', { class: 'wk-bar-n' }, nf(totals[i])) : null,
        h('div', { class: 'wk-bar-stack' },
          PLATFORMS.map((p) => (d.devices[p] ? h('i', { class: `is-${p}`, style: { flexGrow: String(d.devices[p]) } }) : null)))))));
      const at = (e) => e.target.closest?.('.wk-bar')?.dataset.i;
      bars.addEventListener('pointerover', (e) => { const i = at(e); if (i != null) read(Number(i)); });
      bars.addEventListener('click', (e) => { const i = at(e); if (i != null) read(Number(i)); });
      bars.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') read(s.daily.length - 1); });
      // The legend's numbers: devices a day on average, as the tile above counts them.
      const days = Math.max(1, s.days);
      const sum = Object.fromEntries(PLATFORMS.map((p) => [p, Math.round(s.daily.reduce((a, d) => a + d.devices[p], 0) / days)]));
      read(s.daily.length - 1);
      return h('section', { class: 'wk-card' },
        h('h3', { class: 'wk-card-t' }, L('ws.devicesByDay')),
        h('p', { class: 'wk-card-sub' }, L('ws.sub.devices')),
        readout,
        bars,
        h('div', { class: `wk-bar-days${s.daily.length <= 7 ? ' is-each' : ''}` }, s.daily.length <= 7 ? s.daily.map((d) => h('span', {}, dates.weekday(Date.parse(d.day)))) : [h('span', {}, dayName(s.daily[0]?.day ?? s.from)), h('span', {}, dayName(s.daily.at(-1)?.day ?? s.to))]),
        h('div', { class: 'wk-legend' }, PLATFORMS.map((p) => h('span', {}, h('i', { class: `is-${p}` }), L(`ws.platform.${p}`), h('b', {}, nf(sum[p])))),
          s.days > 1 ? h('span', { class: 'wk-legend-note' }, L('ws.aDayAverage')) : null));
    }

    /**
     * Sittings by hour of the day, in the chosen time zone: the counts are
     * kept by the hour in UTC and moved by the zone's offset in whole hours.
     */
    function hoursChart(hours, v) {
      const shift = offsetHours(zoneOf(v));
      const local = Array.from({ length: 24 }, (_, h0) => hours[(((h0 - shift) % 24) + 24) % 24]);
      const most = Math.max(1, ...local);
      if (!local.some(Boolean)) return h('p', { class: 'acct-note' }, L('ws.noData'));
      return [
        h('div', { class: 'wk-hours', role: 'img', 'aria-label': L('ws.byHour') }, local.map((n, hr) => h('i', {
          style: { height: `${Math.max(n ? 6 : 2, Math.round((n / most) * 100))}%` }, title: `${String(hr).padStart(2, '0')}:00 · ${nf(n)}`,
        }))),
        h('div', { class: 'wk-bar-days' }, ['00', '06', '12', '18', '23'].map((t) => h('span', {}, `${t}:00`))),
      ];
    }

    /** The versions in use, day by day: the four most used, then the rest together. */
    function adoptionChart(s) {
      if (!s.adoption.length) return null;
      const bars = h('div', { class: 'wk-adoption', role: 'img', 'aria-label': L('ws.adoption') }, s.daily.map((d) => {
        const all = d.versions.reduce((a, n) => a + n, 0);
        return h('div', { class: 'wk-adopt-day', title: `${dayName(d.day)}: ${d.versions.slice(0, s.adoption.length).map((n, i) => `${s.adoption[i]} ${nf(n)}`).join(', ')}` },
          all ? d.versions.map((n, i) => (n ? h('i', { class: VERSION_TONES[i < s.adoption.length ? i : 4], style: { flexGrow: String(n) } }) : null)) : null);
      }));
      return h('div', { class: 'wk-adopt' }, bars,
        h('div', { class: 'wk-legend' }, [...s.adoption.map((v, i) => h('span', {}, h('i', { class: VERSION_TONES[i] }), v)),
          s.daily.some((d) => d.versions.at(-1)) ? h('span', {}, h('i', { class: VERSION_TONES[4] }), L('ws.otherVersions')) : null]));
    }

    // ---------------------------------------------------- the export

    /** The period's numbers as CSV: the days, then each list as metric, key, n. */
    function csvOf(s) {
      const cell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
      const line = (...cells) => cells.map(cell).join(',');
      const out = [line('day', ...PLATFORMS, 'chapters', ...s.adoption.map((v) => `version ${v}`), 'other versions')];
      for (const d of s.daily) out.push(line(d.day, ...PLATFORMS.map((p) => d.devices[p]), d.chapters, ...d.versions));
      out.push('', line('metric', 'key', 'n'));
      const lists = { reading: s.reading, download: s.downloads, version: s.versions, lang: s.languages, country: s.countries, book: s.books, feature: s.features, fetch: s.fetches, errors: s.errors, regular: s.regular, view: s.views };
      for (const [metric, rows] of Object.entries(lists)) for (const r of rows) out.push(line(metric, r.key, r.n));
      s.hours.forEach((n, hr) => out.push(line('hour (UTC)', String(hr).padStart(2, '0'), n)));
      for (const [k, v] of Object.entries(s.totals)) out.push(line('total', k, v));
      return `${out.join('\n')}\n`;
    }

    // ---------------------------------------------------- the page

    /** A small line of the days' values, under a card's number. */
    function spark(values) {
      if (values.length < 2 || !values.some(Boolean)) return null;
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 100 24');
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('class', 'wk-spark');
      const most = Math.max(...values);
      const least = Math.min(...values);
      const line = document.createElementNS(ns, 'polyline');
      line.setAttribute('points', values.map((n, i) => `${((i * 100) / (values.length - 1)).toFixed(1)},${(22 - ((n - least) / ((most - least) || 1)) * 20).toFixed(1)}`).join(' '));
      line.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.append(line);
      return svg;
    }

    /**
     * The Overview under Now: its sections, each a heading and a grid of
     * cards in the order chosen. Every card has the same parts: a title, a
     * line saying what it counts, what it shows, and at times a foot.
     */
    function overview(s, v) {
      const change = (now, was) => {
        if (!was) return null;
        const pct = Math.round(((now - was) / was) * 100);
        return h('span', { class: pct >= 0 ? 'wk-up' : 'wk-down' }, L('ws.change', { pct: `${pct >= 0 ? '+' : ''}${pct}` }));
      };
      const perDay = Math.round(s.totals.devices / s.days);
      // Minutes a device a day, among the devices that report them: older versions of the app do not.
      const minutesEach = s.totals.reporting ? Math.round(s.totals.minutes / s.totals.reporting) : 0;
      const minutesBefore = s.previous.reporting ? Math.round(s.previous.minutes / s.previous.reporting) : 0;
      const most = Math.max(1, ...s.daily.map((d) => PLATFORMS.reduce((a, p) => a + d.devices[p], 0)));
      const devicesOf = (d) => PLATFORMS.reduce((a, p) => a + d.devices[p], 0);
      const name = (id) => library.catalog?.get(id)?.name ?? id;
      const share = (rows) => {
        const all = rows.reduce((a, r) => a + r.n, 0) || 1;
        return rows.map((r) => ({ ...r, pct: Math.round((r.n / all) * 100) }));
      };
      const none = () => h('p', { class: 'acct-note' }, L('ws.noData'));
      /** Bars against the largest, with each one's share. */
      const meters = (rows, label = name, count = false) => {
        if (!rows.some((r) => r.n)) return none();
        const top = Math.max(1, ...rows.map((r) => r.n));
        return h('div', { class: 'wk-meters' }, share(rows).flatMap((r) => [
          h('span', {}, label(r.key)), h('i', { 'aria-hidden': 'true' }, h('span', { style: { width: `${Math.round((r.n / top) * 100)}%` } })), h('b', {}, count ? nf(r.n) : `${r.pct}%`)]));
      };
      const pairs = (rows, label = (k) => k, value = (r) => `${r.pct}%`, tone = () => '') => (rows.length
        ? h('div', { class: 'wk-pairs' }, rows.flatMap((r) => [h('span', {}, label(r.key)), h('b', { class: tone(r) }, value(r))]))
        : none());
      const card = (title, sub, ...body) => h('section', { class: 'wk-card' },
        h('h3', { class: 'wk-card-t' }, title), sub ? h('p', { class: 'wk-card-sub' }, sub) : null, ...body);
      const foot = (text) => (text ? h('p', { class: 'wk-card-foot' }, text) : null);
      const next = (title) => h('h4', { class: 'wk-card-next' }, title);
      /** A number, how it changed on the period before, and the days' line under it. */
      const kpi = (title, value, under, days, hint) => h('section', { class: 'wk-card wk-kpi', title: hint },
        h('h3', { class: 'wk-card-t' }, title), h('b', { class: 'wk-kpi-n' }, value), spark(days), under ? h('span', { class: 'wk-kpi-under' }, under) : null);
      const regularName = (k) => L(`ws.regular.${k}`);
      const fetchName = (k) => { const [src, how] = k.split(':'); return `${sourceName(src)} · ${L(`ws.fetch.${how}`)}`; };
      const problems = s.fetches.filter((r) => !r.key.endsWith(':ok'));
      const busiest = s.hours.some(Boolean) ? (() => {
        const shift = offsetHours(zoneOf(v));
        const at = s.hours.indexOf(Math.max(...s.hours));
        const hr = (((at + shift) % 24) + 24) % 24;
        return L('ws.busiest', { from: `${String(hr).padStart(2, '0')}:00`, to: `${String((hr + 1) % 24).padStart(2, '0')}:00` });
      })() : null;
      const ofMore = (shown, all, what) => (all > shown ? L('ws.topOf', { n: shown, all, what }) : null);

      /** Each card by its name, made only if it is shown. */
      const make = {
        devicesADay: () => kpi(L('ws.devicesADay'), nf(perDay), change(s.totals.devices, s.previous.devices), s.daily.map(devicesOf)),
        newDevices: () => kpi(L('ws.newDevices'), nf(s.totals.newDevices), change(s.totals.newDevices, s.previous.newDevices), s.daily.map((d) => d.newDevices ?? 0), L('ws.newDevicesHint')),
        sittings: () => kpi(L('ws.sittings'), nf(s.totals.sittings), null, s.daily.map((d) => d.sittings ?? 0), L('ws.sittingsHint')),
        readingTime: () => kpi(L('ws.readingTime'), L('ws.minutesN', { n: nf(minutesEach) }), change(minutesEach, minutesBefore) ?? L('ws.readingTimeHint'),
          s.daily.map((d) => (d.reporting ? (d.minutes ?? 0) / d.reporting : 0)), L('ws.readingTimeHint')),
        devices: () => devicesChart(s, most),
        places: () => card(L('ws.where'), L('ws.sub.places'),
          meters(s.countries.slice(0, 4), countryName),
          s.cities?.length ? next(L('ws.cities')) : null,
          s.cities?.length ? meters(s.cities.slice(0, 4), placeName) : null),
        regular: () => card(L('ws.regular'), L('ws.regularNote'), meters(s.regular, regularName)),
        languages: () => card(L('ws.languages'), L('ws.sub.languages'), meters(s.languages.slice(0, 4), languageName)),
        chapters: () => kpi(L('ws.chapters'), nf(s.totals.chapters), change(s.totals.chapters, s.previous.chapters), s.daily.map((d) => d.chapters)),
        downloaded: () => kpi(L('ws.downloads'), nf(s.totals.downloads), s.totals.translations ? L('ws.acrossN', { n: s.totals.translations }) : null, s.daily.map((d) => d.downloads ?? 0)),
        hours: () => card(L('ws.byHour'), L('ws.byHourNote', { zone: zoneName(v) }), ...[hoursChart(s.hours, v)].flat(), foot(busiest)),
        translations: () => card(L('ws.translations'), L('ws.sub.translations'),
          next(L('ws.readMost')), meters(s.reading.slice(0, 4)), next(L('ws.downloadedMost')), meters(s.downloads.slice(0, 4))),
        books: () => card(L('ws.books'), L('ws.sub.books'), meters(s.books.slice(0, 5), (k) => shell.workspace.bookName(Number(k))), foot(ofMore(Math.min(5, s.books.length), s.books.length, L('ws.booksWord')))),
        views: () => card(L('ws.inFrontMost'), L('ws.sub.views'), meters(s.views.slice(0, 5), viewName)),
        features: () => card(L('ws.features'), L('ws.sub.features'), meters(s.features.filter((r) => r.n), (k) => L(`ws.f.${k}`), true)),
        versions: () => card(L('ws.versions'), L('ws.sub.versions'), adoptionChart(s), pairs(share(s.versions.slice(0, 4)))),
        sources: () => card(L('ws.sources'), L('ws.sub.sources'),
          pairs(s.fetches.slice(0, 6), fetchName, (r) => nf(r.n), (r) => (r.key.endsWith(':ok') ? '' : 'wk-down')),
          foot(problems.length ? L('ws.sourcesNote') : null)),
        errors: () => card(L('ws.errorsTitle'), L('ws.sub.errors'), s.errors.length ? pairs(s.errors, (k) => k, (r) => nf(r.n)) : h('p', { class: 'acct-note' }, L('ws.noErrors'))),
        members: () => card(L('acct.members'), L('ws.sub.members'),
          h('div', { class: 'wk-pairs' },
            h('span', {}, L('ws.inAll')), h('b', {}, nf(s.members.all)),
            h('span', {}, L('ws.newIn')), h('b', {}, nf(s.members.fresh)),
            h('span', {}, L('ws.appsLinked')), h('b', {}, nf(s.members.apps)))),
      };
      const sections = Object.keys(SECTIONS).filter((key) => !v.hidden.includes(key)).map((key) => {
        const shown = v.sections[key].filter((id) => !v.hidden.includes(id));
        if (!shown.length) return null;
        return h('div', { class: 'wk-section', 'data-section': key },
          h('h2', { class: 'wk-section-h' }, L(`ws.sec.${key}`)),
          h('div', { class: 'wk-grid' }, shown.map((id) => {
            const el = make[id]();
            el.dataset.card = id;
            el.style.setProperty('--span', String(SPAN[id]));
            if (TALL.has(id)) el.classList.add('is-tall');
            return el;
          })));
      }).filter(Boolean);
      return sections.length ? sections : [h('p', { class: 'acct-note wk-loading' }, L('ws.allHidden'))];
    }

    // ---------------------------------------------------- arranging it

    /** A card's name in the list that arranges them. */
    const cardName = (id) => ({
      devicesADay: L('ws.devicesADay'), newDevices: L('ws.newDevices'), sittings: L('ws.sittings'), readingTime: L('ws.readingTime'),
      devices: L('ws.devicesByDay'), places: L('ws.where'), regular: L('ws.regular'), languages: L('ws.languages'),
      chapters: L('ws.chapters'), downloaded: L('ws.downloads'), hours: L('ws.byHour'), translations: L('ws.translations'),
      books: L('ws.books'), views: L('ws.inFrontMost'), features: L('ws.features'), versions: L('ws.versions'),
      sources: L('ws.sources'), errors: L('ws.errorsTitle'), members: L('acct.members'),
    })[id] ?? id;

    /**
     * The panel that arranges this member's Overview: what it opens on, how
     * often the Now card asks, what counts as reading now, the time zone,
     * and the sections and their cards. Each change is kept at once and the
     * Overview drawn again.
     * @param {HTMLElement} el @param {() => void} redraw
     */
    function customPanel(el, redraw) {
      const v = view();
      const change = (patch) => { keepView({ ...v, ...patch }); redraw(); };
      const select = (label, value, options, onchange) => h('label', { class: 'wk-custom-field' }, h('span', {}, label),
        h('select', { class: 'fd-select', onchange: (e) => onchange(e.currentTarget.value) }, options.map(([val, text]) => h('option', { value: String(val), selected: String(val) === String(value) }, text))));
      let zones = [];
      try { zones = Intl.supportedValuesOf('timeZone'); } catch { zones = []; }
      const move = (key, id, by) => {
        const order = [...v.sections[key]];
        const at = order.indexOf(id);
        const to = at + by;
        if (to < 0 || to >= order.length) return;
        [order[at], order[to]] = [order[to], order[at]];
        change({ sections: { ...v.sections, [key]: order } });
      };
      const toggle = (id, on) => change({ hidden: on ? v.hidden.filter((x) => x !== id) : [...v.hidden, id] });
      const check = (id, label) => h('label', {}, h('input', { type: 'checkbox', checked: !v.hidden.includes(id), onchange: (e) => toggle(id, e.currentTarget.checked) }), h('span', {}, label));
      const cardRow = (key, id, i, all) => h('li', { class: 'wk-custom-card' },
        check(id, cardName(id)),
        h('span', { class: 'wk-custom-move' },
          h('button', { type: 'button', class: 'wk-icon-btn', disabled: i === 0, 'aria-label': L('ws.moveUp', { what: cardName(id) }), title: L('ws.moveUp', { what: cardName(id) }), onclick: () => move(key, id, -1) }, icon('arrow-up')),
          h('button', { type: 'button', class: 'wk-icon-btn', disabled: i === all - 1, 'aria-label': L('ws.moveDown', { what: cardName(id) }), title: L('ws.moveDown', { what: cardName(id) }), onclick: () => move(key, id, 1) }, icon('arrow-down'))));
      fill(el,
        h('div', { class: 'wk-custom-head' }, h('h2', {}, L('ws.customize')), h('p', { class: 'wk-card-sub' }, L('ws.layoutNote'))),
        h('div', { class: 'wk-custom-fields' },
          select(L('ws.opensOn'), v.period, PERIODS.map(([d, key]) => [d, L(key)]), (val) => { period = Number(val); change({ period: Number(val) }); }),
          select(L('ws.refreshEvery'), v.refresh, REFRESHES.map((n) => [n, n ? L('ws.secondsN', { n }) : L('ws.refreshOff')]), (val) => change({ refresh: Number(val) })),
          select(L('ws.nowWindow'), v.window, WINDOWS.map((n) => [n, L('ws.minutesN', { n })]), (val) => change({ window: Number(val) })),
          select(L('ws.zone'), v.zone, [['device', L('ws.zone.device')], ['UTC', 'UTC'], ...zones.filter((z) => z !== 'UTC').map((z) => [z, z])], (val) => change({ zone: val }))),
        h('div', { class: 'wk-custom-sections' },
          h('div', { class: 'wk-custom-section' }, h('h3', { class: 'wk-custom-sub' }, check('now', L('ws.sec.now')))),
          Object.entries(v.sections).map(([key, cards]) => h('div', { class: 'wk-custom-section', 'data-section': key },
            h('h3', { class: 'wk-custom-sub' }, check(key, L(`ws.sec.${key}`))),
            v.hidden.includes(key) ? null : h('ul', { class: 'wk-custom-cards' }, cards.map((id, i) => cardRow(key, id, i, cards.length)))))),
        h('button', { type: 'button', class: 'wk-text-btn', onclick: () => { period = VIEW_DEFAULT.period; keepView({ ...VIEW_DEFAULT }); redraw(); } }, icon('sync'), L('ws.resetLayout')));
    }

    // ------------------------------------------------------------ the Inbox

    function drawInbox(el, tools, end, foot) {
      let status = 'new';
      let selected = null;
      const search = h('input', { type: 'search', placeholder: L('ws.searchInbox'), 'aria-label': L('ws.searchInbox'), oninput: () => schedule() });
      const states = h('div', { class: 'wk-states', role: 'group', 'aria-label': L('ws.state') });
      const list = h('div', { class: 'wk-messages', role: 'list' });
      const more = pager(() => load(true));
      const pane = h('div', { class: 'wk-pane' }, h('p', { class: 'acct-note wk-pane-empty' }, L('ws.pickOne')));
      const edge = resizer();
      const box = h('div', { class: 'wk-inbox' },
        h('div', { class: 'wk-list-col' }, h('div', { class: 'wk-list-head' }, h('label', { class: 'wk-search' }, icon('search'), search), states), h('div', { class: 'wk-list-scroll' }, list, more.el)),
        edge, pane);
      width(box, Number(remembered(LIST_KEY)) || LIST_WIDTH.normal);
      fill(tools);
      fill(el, box);
      fill(end);
      const fresh = updated(end, () => load());
      end.prepend(h('button', { type: 'button', class: 'wk-text-btn', onclick: async () => {
        try {
          const { marked } = await account.readAllMessages();
          shell.notify(L('ws.markedRead', { n: marked }));
          await account.refresh().catch(() => {});
          load();
        } catch (err) { shell.notify(err.message, 'error'); }
      } }, icon('check'), L('ws.markAllRead')));
      settingSwitch(end, 'contact.open', ['ws.takingMessages', 'ws.notTakingMessages']);

      /** The list's width, kept within reason of the page's. @param {HTMLElement} at @param {number} w */
      function width(at, w) {
        const most = Math.max(LIST_WIDTH.min, Math.min(LIST_WIDTH.max, (at.getBoundingClientRect().width || 1200) * 0.6));
        at.style.setProperty('--wk-list-w', `${Math.round(Math.max(LIST_WIDTH.min, Math.min(most, w)))}px`);
      }

      /** The list's width: its edge dragged, or moved with the arrow keys; a double click puts it back. */
      function resizer() {
        const b = h('button', { type: 'button', class: 'wk-resize', 'aria-label': L('ws.resizeList'), title: L('ws.resizeList') });
        b.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          const x0 = e.clientX;
          const w0 = box.querySelector('.wk-list-col').getBoundingClientRect().width;
          box.classList.add('is-resizing');
          const move = (m) => width(box, w0 + (m.clientX - x0) * (document.dir === 'rtl' ? -1 : 1));
          const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            box.classList.remove('is-resizing');
            remember(String(Math.round(box.querySelector('.wk-list-col').getBoundingClientRect().width)), LIST_KEY);
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        });
        b.addEventListener('dblclick', () => { width(box, LIST_WIDTH.normal); remember(String(LIST_WIDTH.normal), LIST_KEY); });
        b.addEventListener('keydown', (e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          const now = box.querySelector('.wk-list-col').getBoundingClientRect().width;
          width(box, now + (e.key === 'ArrowRight' ? 24 : -24));
          remember(String(Math.round(box.querySelector('.wk-list-col').getBoundingClientRect().width)), LIST_KEY);
        });
        return b;
      }
      let timer = null;
      const schedule = () => { clearTimeout(timer); timer = setTimeout(() => load(), 250); };
      let before = null;

      const paintStates = (counts) => fill(states, [...STATES, 'all'].map((s) => h('button', {
        type: 'button', class: 'wk-state', 'aria-pressed': String(s === status),
        onclick: () => { status = s; load(); },
      }, L(`ws.state.${s}`), s !== 'all' && counts ? h('span', { class: 'wk-count' }, String(counts[s] ?? 0)) : null)));

      async function load(older = false) {
        let data;
        try {
          data = await account.inbox({ status, q: search.value.trim(), before: older ? before : '', limit: pageSize(list, '.wk-msg') });
        } catch (err) { if (older) throw err; fill(list, h('p', { class: 'acct-note' }, err.message)); more.set(0, 0, false); return; }
        paintStates(data.counts);
        badge(data.counts.new);
        fresh();
        const all = STATES.reduce((a, k) => a + (data.counts[k] ?? 0), 0);
        say(foot, L('ws.inboxFoot', { n: nf(all), fresh: nf(data.counts.new ?? 0) }));
        const rows = data.messages.map((m) => row(m));
        if (older) list.append(...rows);
        else fill(list, rows.length ? rows : h('p', { class: 'acct-note wk-empty' }, L(status === 'new' ? 'ws.noneNew' : 'ws.none')));
        before = data.messages.at(-1)?.id ?? before;
        more.set(list.querySelectorAll('.wk-msg').length, status === 'all' ? all : (data.counts[status] ?? 0), data.more);
        if (selected && !older) list.querySelector(`[data-id="${selected}"]`)?.setAttribute('aria-current', 'true');
      }

      function row(m) {
        const b = h('button', { type: 'button', role: 'listitem', class: `wk-msg is-${m.status}`, 'data-id': String(m.id), onclick: () => open(m, b) },
          h('span', { class: 'wk-msg-head' },
            h('span', { class: 'wk-from' }, m.member ?? (m.reply_to ? `${L('ws.visitor')} · ${m.reply_to}` : L('ws.visitor'))),
            h('span', { class: 'acct-sub' }, dates.ago(m.created_at * 1000)),
            m.status === 'new' ? h('span', { class: 'wk-dot', 'aria-label': L('ws.state.new') }) : null),
          h('span', { class: 'wk-msg-line' }, h('span', { class: `wk-kind is-${m.kind}` }, L(`contact.kind.${m.kind}`)), h('span', { class: 'wk-msg-text' }, m.body)));
        return b;
      }

      async function open(m, rowEl) {
        selected = m.id;
        for (const r of list.querySelectorAll('[aria-current]')) r.removeAttribute('aria-current');
        rowEl.setAttribute('aria-current', 'true');
        box.classList.add('is-reading');
        // On a phone the page's one Back (the shell's) takes the message away first.
        shell.phone?.onBack(() => {
          if (!box.isConnected || !box.classList.contains('is-reading') || !shell.phone.on) return false;
          back();
          return true;
        }, () => box.isConnected && box.classList.contains('is-reading'));
        fill(pane, detail(m, rowEl));
        pane.scrollIntoView?.({ block: 'nearest' });
        // Opened is read: the count of new ones goes down.
        if (m.status === 'new') {
          try {
            await account.markMessage(m.id, { status: 'read' });
            m.status = 'read';
            rowEl.classList.replace('is-new', 'is-read');
            rowEl.querySelector('.wk-dot')?.remove();
            const pick = pane.querySelector('.wk-state-pick');
            if (pick) pick.value = 'read';
            await account.refresh().catch(() => {});
            badge();
          } catch (err) { shell.notify(err.message, 'error'); }
        }
      }

      function detail(m, rowEl) {
        const facts = [
          m.reply_to ? h('a', { href: `mailto:${m.reply_to}?subject=${encodeURIComponent(L('ws.replySubject'))}` }, icon('mail'), m.reply_to) : null,
          m.page ? h('span', {}, L('ws.fromPage', { page: m.page })) : null,
          h('span', {}, [L(`contact.kind.${m.kind}`), m.lang, m.app, dates.date(m.created_at * 1000)].filter(Boolean).join(' · ')),
          m.handled_by ? h('span', {}, L('ws.handled', { name: m.handled_by, when: dates.ago(m.handled_at * 1000) })) : null,
        ].filter(Boolean);

        const note = h('textarea', { class: 'wk-note', rows: 2, maxlength: 2000, placeholder: L('ws.notePlaceholder') }, m.note ?? '');
        note.addEventListener('change', () => save({ note: note.value.trim() || null }, L('ws.noteSaved')));
        // Only a member has somewhere to read an answer: in the app, under Account.
        const answer = m.member ? h('textarea', { class: 'wk-answer', rows: 4, maxlength: 2000, placeholder: L('ws.answerPlaceholder') }, m.answer ?? '') : null;
        const sendAnswer = answer ? h('button', { type: 'button', class: 'btn small primary', onclick: () => {
          if (!answer.value.trim()) { answer.focus(); return; }
          save({ answer: answer.value }, L('ws.answerSent'));
        } }, L(m.answer ? 'ws.answerUpdate' : 'ws.answerSend')) : null;
        const state = h('select', { class: 'wk-state-pick', 'aria-label': L('ws.state'), onchange: (e) => save({ status: e.currentTarget.value }) },
          STATES.map((s) => h('option', { value: s, selected: s === m.status }, L(`ws.state.${s}`))));
        const remove = h('button', { type: 'button', class: 'btn small danger', onclick: async () => {
          if (!await shell.confirm({ title: L('ws.deleteTitle'), body: L('ws.deleteBody'), confirm: L('acct.remove'), danger: true })) return;
          try {
            await account.deleteMessage(m.id);
            rowEl.remove();
            back();
            await account.refresh().catch(() => {});
            badge();
          } catch (err) { shell.notify(err.message, 'error'); }
        } }, L('acct.remove'));

        async function save(change, said = null) {
          try {
            Object.assign(m, await account.markMessage(m.id, change));
            if (said) shell.notify(said);
            if (change.status || change.answer) load();
          } catch (err) { shell.notify(err.message, 'error'); }
        }

        return h('article', { class: 'wk-read' },
          h('button', { type: 'button', class: 'wk-back', onclick: back }, icon('chev-back'), L('ws.inbox')),
          h('header', { class: 'wk-read-head' },
            h('b', {}, m.member ?? L('ws.visitor')),
            h('div', { class: 'wk-facts acct-sub' }, facts)),
          h('p', { class: 'wk-msg-full' }, m.body),
          answer
            ? h('label', { class: 'wk-field' }, h('span', {}, L('ws.answer'), m.answer_seen ? h('span', { class: 'acct-sub' }, ` · ${L('ws.answerSeen')}`) : null), answer)
            : h('p', { class: 'acct-note' }, L(m.reply_to ? 'ws.visitorByEmail' : 'ws.visitorNoAddress')),
          h('div', { class: 'wk-msg-actions' }, sendAnswer, state, remove),
          h('label', { class: 'wk-field' }, h('span', {}, L('ws.note')), note));
      }

      /** On a narrow page the message covers the list; this brings the list back. */
      function back() {
        box.classList.remove('is-reading');
        shell.phone?.onBack(null);
        selected = null;
        for (const r of list.querySelectorAll('[aria-current]')) r.removeAttribute('aria-current');
        fill(pane, h('p', { class: 'acct-note wk-pane-empty' }, L('ws.pickOne')));
      }

      paintStates(null);
      load();
    }

    // ------------------------------------------------------------ groups

    /** Open groups to look at, and reports passed on. */
    function groupsWaiting() {
      const r = account.member?.groups?.review;
      return r ? r.groups + r.reports : 0;
    }

    /**
     * Reading groups as the site looks after them: reports passed on at the
     * top, then every group, those waiting to be listed first.
     */
    function drawGroups(el, tools, end, foot) {
      const groupsApi = account.groups;
      let filter = 'all';
      const filters = h('div', { class: 'wk-period wk-levels', role: 'group', 'aria-label': L('ws.groupsShow') });
      fill(tools, filters);
      fill(end);
      const fresh = updated(end, () => load());
      const reportsBox = h('section', { class: 'wk-greports', hidden: true });
      const rows = h('tbody');
      fill(el, h('div', { class: 'wk-table-wrap' }, reportsBox,
        h('table', { class: 'wk-table wk-groups' },
          h('thead', {}, h('tr', {}, ['name', 'leader', 'people', 'posts', 'active'].map((k) => h('th', { scope: 'col', class: `wk-col-g${k}` }, L(`ws.gcol.${k}`))),
            h('th', { scope: 'col', class: 'wk-col-act', 'aria-label': L('ws.col.act') }))),
          rows)));
      let all = [];
      const act = async (fn) => {
        try { await fn(); } catch (err) { shell.notify(err.message, 'error'); }
        load();
      };
      function paint() {
        const counts = {
          all: all.length,
          waiting: all.filter((g) => g.waiting).length,
          listed: all.filter((g) => g.listed_at).length,
          paused: all.filter((g) => g.status === 'paused').length,
        };
        fill(filters, ['all', 'waiting', 'listed', 'paused'].map((k) => h('button', {
          type: 'button', 'aria-pressed': String(k === filter), onclick: () => { filter = k; paint(); },
        }, L(`ws.gfilter.${k}`), h('span', { class: 'wk-count' }, nf(counts[k])))));
        const shown = all.filter((g) => filter === 'all' || (filter === 'waiting' ? g.waiting : filter === 'listed' ? g.listed_at : g.status === 'paused'));
        fill(rows, shown.length ? shown.map(groupRow) : h('tr', {}, h('td', { colspan: '6', class: 'acct-note wk-empty' }, L('ws.noGroups'))));
        say(foot, L('ws.groupsFoot', { n: counts.all, listed: nf(counts.listed), waiting: nf(counts.waiting) }));
      }
      function groupRow(g) {
        const tags = [
          g.waiting ? h('span', { class: 'wk-tag is-waiting' }, L('ws.gwaiting')) : null,
          g.listed_at ? h('span', { class: 'wk-tag is-listed' }, L('ws.glisted')) : null,
          g.status === 'paused' ? h('span', { class: 'wk-tag is-suspended', title: g.status_note ?? '' }, L('ws.gpaused')) : null,
          g.reports ? h('span', { class: 'wk-tag is-suspended' }, L('ws.gnReports', { n: g.reports })) : null,
        ];
        const menu = [{ kind: 'head', title: g.name }];
        if (g.visibility !== 'private') {
          menu.push(g.listed_at
            ? { id: 'unlist', title: L('ws.gunlist'), icon: 'eye', run: () => act(() => groupsApi.decide(g.id, { listed: false })) }
            : { id: 'list', title: L('ws.glist'), icon: 'check', run: () => act(() => groupsApi.decide(g.id, { listed: true })) });
          if (g.waiting) menu.push({ id: 'leave', title: L('ws.gleaveUnlisted'), icon: 'x', run: () => act(() => groupsApi.decide(g.id, { listed: false })) });
        }
        menu.push(g.status === 'paused'
          ? { id: 'resume', title: L('ws.gresume'), icon: 'undo', run: () => act(() => groupsApi.decide(g.id, { status: 'active' })) }
          : { id: 'pause', title: `${L('ws.gpause')}…`, icon: 'x', run: async () => {
            const answer = await shell.form({
              title: L('ws.gpauseTitle', { name: g.name }), lede: L('ws.gpauseLede'), confirm: L('ws.gpause'),
              fields: [{ id: 'note', label: L('ws.gpauseWhy'), type: 'text' }],
            });
            if (!answer) return;
            if (!answer.note?.trim()) { shell.notify(L('ws.gpauseWhyFirst'), 'error'); return; }
            act(() => groupsApi.decide(g.id, { status: 'paused', note: answer.note.trim() }));
          } });
        const mark = h('span', { class: 'wk-gmark', 'aria-hidden': 'true' }, groupArt(g.name));
        const line = [L(`ws.gvis.${g.visibility}`), g.status === 'paused' ? g.status_note : g.about].filter(Boolean).join(' · ');
        return h('tr', { class: g.status === 'paused' ? 'is-suspended' : '', dataset: { group: g.id } },
          h('td', { class: 'wk-col-name wk-col-gname' }, h('span', { class: 'wk-who' }, mark,
            h('span', { class: 'wk-who-text' }, h('b', {}, g.name), h('span', { class: 'acct-sub wk-line' }, line)), ...tags)),
          h('td', { class: 'wk-col-gleader' }, g.leader ?? '—'),
          h('td', { class: 'wk-col-gpeople' }, nf(g.people)),
          h('td', { class: 'wk-col-gposts' }, nf(g.posts)),
          h('td', { class: 'wk-col-gactive', title: g.active_at ? dates.dateTime(g.active_at * 1000) : '' }, g.active_at ? dates.ago(g.active_at * 1000) : '—'),
          h('td', { class: 'wk-col-act' }, h('button', {
            class: 'wk-icon-btn wk-more-btn', type: 'button', 'aria-haspopup': 'menu', title: L('ws.groupMore', { name: g.name }), 'aria-label': L('ws.groupMore', { name: g.name }),
            onclick: (e) => openMenu(e.currentTarget, menu),
          }, icon('more'))));
      }
      function paintReports(reports) {
        reportsBox.hidden = !reports.length;
        fill(reportsBox, h('h2', {}, L('ws.passedTitle'), h('span', { class: 'wk-count' }, nf(reports.length))),
          h('div', { class: 'wk-greport-list' }, reports.map((r) => h('article', { class: 'wk-greport' },
            h('header', {}, h('b', {}, r.group_name), ' · ', r.writer ?? L('gr.someone'),
              r.writer_role === 'leader' ? h('span', { class: 'wk-tag is-owner' }, L('gr.role.leader')) : null,
              h('small', {}, dates.ago(r.created_at * 1000))),
            h('p', { class: 'wk-greport-body', dir: 'auto' }, r.body),
            h('p', { class: 'wk-greport-why' }, L('gr.nReports', { n: r.reports }), ': ', r.reasons.join(' · ')),
            h('div', { class: 'wk-greport-acts' },
              h('button', { type: 'button', class: 'btn small', onclick: () => act(() => groupsApi.settlePassed(r.post_id, 'keep')) }, L('gr.keep')),
              h('button', { type: 'button', class: 'btn small danger', onclick: () => act(() => groupsApi.settlePassed(r.post_id, 'remove')) }, L('gr.removePost')))))));
      }
      async function load() {
        let data;
        let passed;
        try {
          [data, passed] = await Promise.all([groupsApi.review(), groupsApi.passedReports()]);
        } catch (err) { fill(rows, h('tr', {}, h('td', { colspan: '6', class: 'acct-note' }, err.message))); return; }
        all = data.groups;
        fresh();
        // The menu's count follows what was just seen.
        if (account.member?.groups) { account.member.groups.review = data.waiting; badge(); }
        paintReports(passed.reports);
        paint();
      }
      load();
    }

    // ------------------------------------------------------------ corrections

    /**
     * Corrections members suggested: the verse as it reads and as they say it
     * should, the change marked; accepted or declined with a note they read.
     * Those accepted are exported, a translation at a time, for its source.
     */
    function drawCorrections(el, tools, end, foot) {
      const api = account.corrections;
      let status = 'new';
      let translation = '';
      let next = null;
      const states = h('div', { class: 'wk-period wk-levels', role: 'group', 'aria-label': L('cor.show') });
      const which = h('select', { class: 'wk-select', 'aria-label': L('cor.translation'), onchange: () => { translation = which.value; load(); } });
      fill(tools, states, which);
      fill(end);
      const fresh = updated(end, () => load());
      const exportButton = h('button', { type: 'button', class: 'wk-text-btn', title: L('cor.exportHint'), disabled: true }, icon('download'), L('cor.export'));
      exportButton.addEventListener('click', async () => {
        if (!translation) return;
        try {
          const out = await api.exportFor(translation);
          saveText(`corrections-${translation}-${new Date().toISOString().slice(0, 10)}.json`, `${JSON.stringify(out, null, 2)}\n`);
          shell.notify(L('cor.exported', { n: out.corrections.length }));
        } catch (err) { shell.notify(err.message, 'error'); }
      });
      end.prepend(exportButton);
      const list = h('div', { class: 'wk-corrections' });
      const more = pager(() => load(true));
      fill(el, h('div', { class: 'wk-plain' }, list, more.el));
      const act = async (c, to) => {
        let note = '';
        if (to !== 'new') {
          const answer = await shell.form({
            title: to === 'accepted' ? L('cor.acceptTitle') : L('cor.declineTitle'), lede: L('cor.noteLede'), confirm: L(`cor.do.${to}`),
            fields: [{ id: 'note', label: L('cor.noteFor', { name: c.by?.name ?? L('gr.someone') }), placeholder: to === 'accepted' ? L('cor.notePhAccept') : L('cor.notePhDecline') }],
          });
          if (!answer) return;
          note = answer.note.trim();
        }
        try { await api.decide(c.id, to, note); } catch (err) { shell.notify(err.message, 'error'); return; }
        load();
      };
      function card(c) {
        const changes = diffWords(c.original, c.suggested).map((run) => (run.kind === 'same' ? run.text : h(run.kind === 'in' ? 'ins' : 'del', {}, run.text)));
        return h('article', { class: `wk-correction is-${c.status}`, dataset: { correction: c.id } },
          h('header', {},
            h('b', {}, shell.workspace.refLabel(c.book, c.chapter, c.verse, null)),
            h('span', { class: 'wk-tag is-kind' }, L(`cor.kind.${c.kind}`)),
            h('span', { class: 'acct-sub' }, c.translation),
            h('span', { class: 'spacer' }),
            h('span', { class: 'acct-sub' }, c.by?.name ?? L('gr.someone'), ' · ', dates.ago(c.created_at * 1000))),
          h('p', { class: 'wk-correction-text', dir: 'auto' }, ...changes),
          c.note ? h('p', { class: 'wk-correction-note' }, icon('book'), c.note) : null,
          c.status !== 'new' ? h('p', { class: 'wk-correction-answer' },
            h('b', {}, L(`cor.status.${c.status}`)), c.reviewer ? ` · ${c.reviewer}` : '', c.review_note ? ` — ${c.review_note}` : '',
            c.exported_at ? h('span', { class: 'wk-tag is-listed' }, L('cor.exportedTag')) : null) : null,
          h('div', { class: 'wk-correction-acts' },
            c.status === 'new'
              ? [h('button', { type: 'button', class: 'btn small', onclick: () => act(c, 'declined') }, L('cor.do.declined')),
                h('button', { type: 'button', class: 'btn small primary', onclick: () => act(c, 'accepted') }, L('cor.do.accepted'))]
              : h('button', { type: 'button', class: 'btn small', onclick: () => act(c, 'new') }, L('cor.reopen'))));
      }
      async function load(older = false) {
        let data;
        try {
          data = await api.list({ status, translation: translation || undefined, before: older ? next : undefined });
        } catch (err) { if (older) throw err; fill(list, h('p', { class: 'acct-note' }, err.message)); return; }
        fresh();
        fill(states, ['new', 'accepted', 'declined'].map((k) => h('button', {
          type: 'button', 'aria-pressed': String(k === status), onclick: () => { status = k; load(); },
        }, L(`cor.status.${k}`), h('span', { class: 'wk-count' }, nf(data.counts[k] ?? 0)))));
        fill(which, h('option', { value: '' }, L('cor.allTranslations')), data.translations.map((t) => h('option', { value: t.id, selected: t.id === translation }, `${t.id} (${nf(t.n)})`)));
        exportButton.disabled = !translation;
        const made = data.corrections.map(card);
        if (older) list.append(...made);
        else fill(list, made.length ? made : h('p', { class: 'acct-note wk-empty' }, L(`cor.none.${status}`)));
        next = data.next;
        more.set(list.querySelectorAll('.wk-correction').length, data.counts[status] ?? 0, next != null);
        if (account.member && !older && !translation) { account.member.corrections = data.counts.new; badge(); }
        say(foot, L('cor.foot', { n: data.counts.new ?? 0, accepted: nf(data.counts.accepted ?? 0), declined: nf(data.counts.declined ?? 0) }));
      }
      load();
    }

    // ------------------------------------------------------------ members

    function drawMembers(el, tools, end, foot) {
      const actor = account.member;
      let level = 'all';
      const search = h('input', { type: 'search', placeholder: L('acct.searchMembers'), 'aria-label': L('acct.searchMembers'), oninput: () => schedule() });
      const levels = h('div', { class: 'wk-period wk-levels', role: 'group', 'aria-label': L('acct.level') });
      fill(tools, levels, h('label', { class: 'wk-search' }, icon('search'), search));
      fill(end);
      const fresh = updated(end, () => load());
      settingSwitch(end, 'signup.open', ['ws.signupsOpen', 'ws.signupsClosed']);
      /** Whether this site makes test people and signs in as them (beta). */
      let testing = false;
      /** Whether the site sends email (worker/lib/email.js). */
      let emails = false;
      let testCount = 0;
      const people = h('button', { type: 'button', class: 'btn small wk-people-btn', 'aria-haspopup': 'menu' }, icon('plus'), L('test.add'));
      people.addEventListener('click', () => openMenu(people, [
        { id: 'invite', title: `${L('invite.make')}…`, sub: L('invite.makeSub'), icon: 'mail', run: () => inviteSomeone() },
        ...(testing ? [
          { id: 'test', title: `${L('test.make')}…`, sub: L('test.makeSub'), icon: 'user', run: () => makeTestPerson() },
          ...(testCount ? [{ kind: 'sep' }, { id: 'remove-tests', title: `${L('test.removeAll')}…`, icon: 'trash', run: () => removeTests() }] : []),
        ] : []),
      ]));
      end.prepend(people);
      const invitesEl = h('div', { class: 'wk-invites', hidden: true });
      const rows = h('tbody');
      const more = pager(() => load(true));
      // Each column sorts the list: pressed again, the other way; newest first until one is pressed.
      /** @type {{ key: string, dir: 'asc' | 'desc' } | null} */
      let sorted = null;
      const FIRST_WAY = { name: 'asc', level: 'asc', signin: 'asc', apps: 'desc', joined: 'desc', seen: 'desc' };
      const SORT_KEY = { name: 'name', level: 'role', signin: 'signin', apps: 'apps', joined: 'joined', seen: 'seen' };
      const heads = {};
      const paintSorts = () => {
        for (const [key, th] of Object.entries(heads)) {
          const on = sorted?.key === key;
          th.setAttribute('aria-sort', on ? (sorted.dir === 'asc' ? 'ascending' : 'descending') : 'none');
          th.classList.toggle('is-sorted', on);
        }
      };
      const head = (key) => {
        const button = h('button', { type: 'button', class: 'wk-sort', title: key === 'apps' ? L('ws.col.appsHint') : L('ws.sortBy', { col: L(`ws.col.${key}`) }) },
          h('span', {}, L(`ws.col.${key}`)), h('span', { class: 'wk-sort-mark', 'aria-hidden': 'true' }, icon('arrow-down')));
        button.addEventListener('click', () => {
          sorted = sorted?.key === key ? { key, dir: sorted.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: FIRST_WAY[key] };
          paintSorts();
          load();
        });
        heads[key] = h('th', { scope: 'col', class: `wk-col-${key}`, 'aria-sort': 'none' }, button);
        return heads[key];
      };
      fill(el, invitesEl, h('div', { class: 'wk-table-wrap' },
        h('table', { class: 'wk-table' },
          h('thead', {}, h('tr', {}, head('name'), head('level'), head('signin'), head('apps'), head('joined'), head('seen'), h('th', { scope: 'col', class: 'wk-col-act', 'aria-label': L('ws.col.act') }))),
          rows),
        more.el));
      let timer = null;
      const schedule = () => { clearTimeout(timer); timer = setTimeout(() => load(), 250); };
      let next = null;
      const query = () => ({
        q: search.value.trim(),
        ...(level === 'suspended' ? { status: 'suspended' } : level === 'test' ? { test: 1 } : level === 'all' ? {} : { role: level, status: 'active' }),
      });
      // Test accounts are counted apart, and their filter is there only when there are some.
      const paintLevels = (counts) => fill(levels, ['all', 'owner', 'admin', 'member', 'suspended', ...(counts?.test || level === 'test' ? ['test'] : [])].map((k) => h('button', {
        type: 'button', 'aria-pressed': String(k === level), onclick: () => { level = k; load(); },
      }, L(`ws.level.${k}`), counts ? h('span', { class: 'wk-count' }, nf(counts[k] ?? 0)) : null)));
      async function load(older = false) {
        let data;
        try {
          const sort = sorted ? { sort: SORT_KEY[sorted.key], dir: sorted.dir } : {};
          const page = older && next != null ? (sorted ? { offset: next } : { before: next }) : {};
          data = await account.members({ ...query(), ...sort, ...page, limit: pageSize(rows, 'tr') });
        } catch (err) { if (older) throw err; fill(rows, h('tr', {}, h('td', { colspan: '7', class: 'acct-note' }, err.message))); more.set(0, 0, false); return; }
        testing = data.testing === true;
        testCount = data.counts?.test ?? 0;
        paintLevels(data.counts);
        if (!older) loadInvites();
        fresh();
        if (data.counts) say(foot, L('ws.membersFoot', { n: nf(data.counts.all), owners: nf(data.counts.owner), admins: nf(data.counts.admin), suspended: nf(data.counts.suspended) }));
        const made = data.members.map((m) => memberRow(m, actor, () => load(), { testing }));
        if (older) rows.append(...made);
        else fill(rows, made.length ? made : h('tr', {}, h('td', { colspan: '7', class: 'acct-note wk-empty' }, L('acct.noMembers'))));
        next = data.next;
        more.set(data.members.length ? rows.children.length : 0, data.counts?.[level] ?? 0, next != null);
      }
      paintLevels(null);
      load();

      /** The invites not yet taken, above the list: copy, send again, take back. */
      async function loadInvites() {
        let data;
        try { data = await account.testing.invites(); } catch { invitesEl.hidden = true; return; }
        emails = data.email === true;
        invitesEl.hidden = !data.invites.length;
        if (!data.invites.length) { fill(invitesEl); return; }
        const origin = window.location.origin;
        fill(invitesEl,
          h('div', { class: 'wk-invites-head' }, icon('mail'), h('b', {}, L('invite.waiting', { n: nf(data.invites.length) }))),
          h('ul', { class: 'wk-invite-list' }, data.invites.map((i) => {
            const link = `${origin}/?invite=${i.code}`;
            const expired = Number(i.expires_at) * 1000 < Date.now();
            const state = expired ? L('invite.expiredShort')
              : i.emailed_at ? L('invite.emailedWhen', { when: dates.ago(i.emailed_at * 1000) })
                : L('invite.madeWhen', { when: dates.ago(i.created_at * 1000) });
            const menu = [
              { kind: 'head', title: i.email },
              { id: 'copy', title: L('invite.copy'), icon: 'copy', run: () => copyLink(link) },
              ...(emails && !expired ? [{ id: 'send', title: L(i.emailed_at ? 'invite.sendAgain' : 'invite.send'), icon: 'mail', run: async () => {
                try { await account.testing.send(i.id); shell.notify(L('invite.sent', { email: i.email })); } catch (err) { shell.notify(err.message, 'error'); }
                loadInvites();
              } }] : []),
              { kind: 'sep' },
              { id: 'revoke', title: `${L('invite.revoke')}…`, icon: 'x', run: async () => {
                if (!await shell.confirm({ title: L('invite.revokeTitle', { email: i.email }), body: L('invite.revokeBody'), confirm: L('invite.revoke'), danger: true })) return;
                try { await account.testing.revoke(i.id); } catch (err) { shell.notify(err.message, 'error'); }
                load();
              } },
            ];
            return h('li', { class: `wk-invite${expired ? ' is-expired' : ''}` },
              h('span', { class: 'wk-invite-text' },
                h('b', {}, i.email),
                h('span', { class: 'acct-sub' }, [L(`acct.role.${i.role}`), i.test ? L('test.tag') : null, state].filter(Boolean).join(' · '))),
              h('button', {
                type: 'button', class: 'wk-icon-btn wk-more-btn', 'aria-haspopup': 'menu', title: L('invite.more'), 'aria-label': L('invite.more'),
                onclick: (e) => openMenu(e.currentTarget, menu),
              }, icon('more')));
          })));
      }

      async function copyLink(link) {
        try { await navigator.clipboard.writeText(link); shell.notify(L('invite.copied')); } catch { shell.notify(link); }
      }

      async function inviteSomeone() {
        const answers = await shell.form({
          title: L('invite.make'),
          lede: L(emails ? 'invite.lede' : 'invite.ledeNoEmail'),
          confirm: L(emails ? 'invite.makeSend' : 'invite.makeLink'),
          fields: [
            { id: 'email', label: L('invite.email'), placeholder: 'name@example.com' },
            ...(actor.role === 'owner' ? [{ id: 'role', label: L('acct.level'), type: 'choice', value: 'member',
              options: ['member', 'admin'].map((r) => ({ id: r, label: L(`acct.role.${r}`) })) }] : []),
            { id: 'kind', label: L('test.kind'), hint: L('test.kindHint'), type: 'choice', value: 'real',
              options: [{ id: 'real', label: L('test.real') }, { id: 'test', label: L('test.tag') }] },
          ],
        });
        if (!answers) return;
        try {
          const made = await account.testing.invite({ email: String(answers.email ?? '').trim(), role: answers.role ?? 'member', test: answers.kind === 'test', send: emails });
          if (made.invite.emailed) shell.notify(L('invite.sent', { email: made.invite.email }));
          else {
            await copyLink(made.invite.link);
            if (made.problem) shell.notify(L('invite.notSent', { why: made.problem }), 'error');
          }
        } catch (err) { shell.notify(err.message, 'error'); return; }
        load();
      }

      async function makeTestPerson() {
        const answers = await shell.form({
          title: L('test.make'),
          lede: L('test.makeLede'),
          confirm: L('test.makeDo'),
          fields: [
            { id: 'name', label: L('test.name'), placeholder: L('test.namePh') },
            ...(actor.role === 'owner' ? [{ id: 'role', label: L('acct.level'), type: 'choice', value: 'member',
              options: ['member', 'admin'].map((r) => ({ id: r, label: L(`acct.role.${r}`) })) }] : []),
          ],
        });
        if (!answers) return;
        try { await account.testing.add(String(answers.name ?? '').trim(), answers.role); } catch (err) { shell.notify(err.message, 'error'); return; }
        level = 'test';
        load();
      }

      async function removeTests() {
        if (!await shell.confirm({ title: L('test.removeAllTitle', { n: nf(testCount) }), body: L('test.removeAllBody'), confirm: L('test.removeAll'), danger: true })) return;
        try {
          const done = await account.testing.removeAll();
          shell.notify(L('test.removed', { n: nf(done.removed) }));
        } catch (err) { shell.notify(err.message, 'error'); }
        if (level === 'test') level = 'all';
        load();
      }
    }

    /**
     * How many rows to ask for: those that fit the window, twice, so a page
     * fills the screen with some to scroll; measured from a row already shown.
     * @param {HTMLElement} list @param {string} rowSel
     */
    function pageSize(list, rowSel) {
      const row = list.querySelector(rowSel)?.getBoundingClientRect().height || PAGE.row;
      return Math.max(PAGE.least, Math.min(PAGE.most, Math.ceil((window.innerHeight / Math.max(24, row)) * 2)));
    }

    /**
     * The end of a list that grows by pages: "Showing 30 of 412" and Load
     * more. The next page comes by itself when the end scrolls into view, and
     * again while it is still in view, so a tall window is filled; the
     * button is there for the keyboard, and for when a page could not come.
     * @param {() => Promise<void>} next
     */
    function pager(next) {
      const shown = h('span', { class: 'wk-shown', 'aria-live': 'polite' });
      const button = h('button', { type: 'button', class: 'btn small' }, L('ws.loadMore'));
      const el = h('div', { class: 'wk-pager', hidden: true }, shown, button);
      let more = false;
      let busy = false;
      let auto = true;
      const watch = new IntersectionObserver((seen) => {
        if (!el.isConnected) { watch.disconnect(); window.removeEventListener('resize', look); return; }
        if (auto && seen.some((e) => e.isIntersecting)) go();
      });
      // Seen afresh: the observer reports where the end is now.
      const look = () => { watch.unobserve(el); watch.observe(el); };
      async function go() {
        if (!more || busy) return;
        busy = true;
        button.disabled = true;
        try { await next(); auto = true; } catch (err) { auto = false; shell.notify(err.message, 'error'); }
        busy = false;
        button.disabled = false;
        if (auto) requestAnimationFrame(look);
      }
      button.addEventListener('click', () => go());
      window.addEventListener('resize', look);
      watch.observe(el);
      return {
        el,
        /** @param {number} n shown @param {number} all @param {boolean} more_ there is more */
        set(n, all, more_) {
          more = more_;
          el.hidden = !n;
          button.hidden = !more;
          shown.textContent = L('ws.showing', { n: nf(n), all: nf(Math.max(n, all)) });
          if (more && !busy) requestAnimationFrame(look);
        },
      };
    }

    function memberRow(m, actor, reload, { testing = false } = {}) {
      const self = m.id === actor.id;
      const act = async (change) => {
        try { await account.changeMember(m.id, change); } catch (err) { shell.notify(err.message, 'error'); }
        reload();
      };
      const controls = [];
      if (!self && actor.role === 'owner') {
        controls.push(h('select', { class: 'acct-role-pick', 'aria-label': L('acct.level'), onchange: (e) => act({ role: e.currentTarget.value }) },
          ROLES.map((r) => h('option', { value: r, selected: r === m.role }, L(`acct.role.${r}`)))));
      }
      const level = controls.shift() ?? h('span', { class: m.role === 'owner' ? 'wk-owner' : '' }, L(`acct.role.${m.role}`));
      // What can be done to a member is behind one button, not a red one on
      // every row: suspending is rare, and a row of them is a row of chances
      // to press the wrong one. It still asks before it acts.
      const rows = [];
      if (m.email) rows.push({ id: 'mail', title: L('ws.mailTo'), sub: m.email, icon: 'mail', run: () => { window.location.href = `mailto:${m.email}`; } });
      for (const deed of testDeeds(m, actor, act, { testing, self })) rows.push(deed);
      if (!self && (actor.role === 'owner' || m.role === 'member')) {
        rows.push(m.status === 'suspended'
          ? { id: 'reinstate', title: L('acct.reinstate'), icon: 'undo', run: () => act({ status: 'active' }) }
          : { id: 'suspend', title: `${L('acct.suspend')}…`, icon: 'x', run: async () => {
            if (!await shell.confirm({ title: L('acct.suspendTitle', { name: m.name }), body: L('acct.suspendBody'), confirm: L('acct.suspend'), danger: true })) return;
            act({ status: 'suspended' });
          } });
      }
      if (rows.length) {
        controls.push(h('button', {
          class: 'wk-icon-btn wk-more-btn', type: 'button', 'aria-haspopup': 'menu', title: L('ws.memberMore', { name: m.name }), 'aria-label': L('ws.memberMore', { name: m.name }),
          onclick: (e) => openMenu(e.currentTarget, [{ kind: 'head', title: m.name }, ...rows]),
        }, icon('more')));
      }
      // When they last used the site or an app (kept to within five minutes by the Worker).
      const seenAgo = m.seen_at ? Date.now() / 1000 - m.seen_at : null;
      const seen = seenAgo === null ? '' : seenAgo < 600 ? L('ws.seenNow') : dates.ago(m.seen_at * 1000);
      const apps = Array.isArray(m.apps) ? m.apps : [];
      const now = seenAgo !== null && seenAgo < 600;
      const signin = m.providers.map((p) => PROVIDER_NAMES[p] ?? p).join(', ');
      const appNames = apps.map((a) => L(`ws.app.${a}`)).join(', ');
      // On a narrow screen a member is one line, as a phone lists people
      // (views.css, .wk-table at 520px): the line under the name says the
      // most telling thing, and the row opens the member.
      const line = [
        self ? L('ws.memberYou') : null,
        m.status === 'suspended' ? null : now ? L('ws.seenNow') : seen ? L('ws.seenWhen', { when: seen }) : m.created_at ? L('ws.joinedWhen', { when: dates.date(m.created_at * 1000) }) : null,
        appNames || null,
      ].filter(Boolean).join(' · ');
      const tag = m.status === 'suspended' ? 'suspended' : m.role === 'member' ? null : m.role;
      const marks = [
        m.test ? h('span', { class: 'wk-flag is-test' }, L('test.tag')) : null,
        m.invited ? h('span', { class: 'wk-flag is-invited', title: L('invite.until', { when: dates.date(m.invited.until * 1000) }) }, L('invite.tag')) : null,
      ];
      const row = h('tr', { class: m.status === 'suspended' ? 'is-suspended' : '', dataset: { member: m.id } },
        h('td', { class: 'wk-col-name' }, h('span', { class: 'wk-who' },
          h('span', { class: `wk-face${now ? ' is-now' : ''}` }, avatar(m, 'acct-avatar small')),
          h('span', { class: 'wk-who-text' },
            h('b', {}, m.name, self ? h('span', { class: 'acct-sub wk-you' }, ` · ${L('acct.you')}`) : null),
            m.email ? h('span', { class: 'acct-sub wk-mail' }, m.email) : null,
            line ? h('span', { class: 'acct-sub wk-line' }, line) : null),
          tag ? h('span', { class: `wk-tag is-${tag}` }, tag === 'suspended' ? L('ws.level.suspended') : L(`acct.role.${tag}`)) : null,
          ...marks,
          h('button', {
            class: 'wk-open', type: 'button', 'aria-label': L('ws.memberOpen', { name: m.name }),
            onclick: () => openMember(m, actor, act, { seen, now, signin, appNames, self, testing }),
          }, icon('chev')))),
        h('td', { class: 'wk-col-level' }, level, m.status === 'suspended' ? h('span', { class: 'wk-suspended' }, L('acct.suspended')) : null),
        h('td', { class: 'wk-col-signin' }, signin),
        h('td', { class: 'wk-col-apps', title: apps.length ? '' : L('ws.noApps') }, appNames || '—'),
        h('td', { class: 'wk-col-joined', title: m.created_at ? dates.dateTime(m.created_at * 1000) : '' }, m.created_at ? dates.date(m.created_at * 1000) : ''),
        h('td', { class: `wk-col-seen${now ? ' is-now' : ''}`, title: m.seen_at ? dates.dateTime(m.seen_at * 1000) : '' }, seen),
        h('td', { class: 'wk-col-act' }, ...controls));
      // The whole line opens the member where it is drawn as one line; a press on a control in it is the control's.
      row.addEventListener('click', (event) => {
        if (event.target.closest('button, select, a, input')) return;
        const open = row.querySelector('.wk-open');
        if (open && getComputedStyle(open).display !== 'none') open.click();
      });
      return row;
    }

    /**
     * A member, opened from the one-line list: the level as three buttons
     * (for an owner, of anyone else), what the table shows in columns, and
     * what can be done. A sheet on a phone; under the member's line
     * elsewhere, where a narrow window draws the list.
     */
    /**
     * What test accounts add to a member's menu: marking test or real (an
     * owner never is one), and, on beta, signing in as a test account.
     * @returns {{ id: string, title: string, sub?: string, icon: string, run: () => void }[]}
     */
    function testDeeds(m, actor, act, { testing, self }) {
      const deeds = [];
      if (testing && m.test && !self && m.status !== 'suspended') {
        deeds.push({ id: 'act', title: L('test.signInAs', { name: m.name }), sub: L('test.signInAsSub'), icon: 'user', run: async () => {
          try {
            await account.testing.signInAs(m.id);
            shell.notify(L('test.nowAs', { name: m.name }));
          } catch (err) { shell.notify(err.message, 'error'); }
        } });
      }
      if (!self && m.role !== 'owner') {
        deeds.push(m.test
          ? { id: 'real', title: L('test.markReal'), icon: 'check', run: () => act({ test: false }) }
          : { id: 'test', title: L('test.markTest'), sub: L('test.markTestSub'), icon: 'wrench', run: () => act({ test: true }) });
      }
      return deeds;
    }

    function openMember(m, actor, act, { seen, now, signin, appNames, self, testing = false }) {
      const phone = shell.phone?.on === true;
      let done = () => {};
      const run = (fn) => () => { done(); fn(); };
      const canLevel = !self && actor.role === 'owner';
      const levels = canLevel
        ? h('div', { class: 'wk-seg', role: 'group', 'aria-label': L('acct.level') }, ['owner', 'admin', 'member'].map((r) => h('button', {
          type: 'button', 'aria-pressed': String(m.role === r),
          onclick: m.role === r ? null : run(() => act({ role: r })),
        }, L(`acct.role.${r}`))))
        : h('p', { class: 'wk-member-level' }, L(`acct.role.${m.role}`));
      const fact = (label, value) => [h('dt', {}, label), h('dd', {}, value || '—')];
      const deeds = [];
      if (m.email) deeds.push(h('button', { type: 'button', class: 'wk-deed', onclick: run(() => { window.location.href = `mailto:${m.email}`; }) }, icon('mail'), L('ws.mailTo')));
      for (const d of testDeeds(m, actor, act, { testing, self })) deeds.push(h('button', { type: 'button', class: 'wk-deed', onclick: run(d.run) }, icon(d.icon), d.title));
      if (!self && (actor.role === 'owner' || m.role === 'member')) {
        deeds.push(m.status === 'suspended'
          ? h('button', { type: 'button', class: 'wk-deed', onclick: run(() => act({ status: 'active' })) }, icon('undo'), L('acct.reinstate'))
          : h('button', { type: 'button', class: 'wk-deed is-danger', onclick: run(async () => {
            if (!await shell.confirm({ title: L('acct.suspendTitle', { name: m.name }), body: L('acct.suspendBody'), confirm: L('acct.suspend'), danger: true })) return;
            act({ status: 'suspended' });
          }) }, icon('x'), `${L('acct.suspend')}…`));
      }
      const content = [
        h('div', { class: 'wk-member-head' },
          h('span', { class: `wk-face${now ? ' is-now' : ''}` }, avatar(m, 'acct-avatar')),
          // On a phone the sheet's title is the name already.
          h('span', { class: 'wk-who-text' }, phone ? null : h('b', {}, m.name), m.email ? h('span', { class: 'acct-sub' }, m.email) : null,
            h('span', { class: 'acct-sub' }, L(`acct.role.${m.role}`), m.test ? ` · ${L('test.tag')}` : '', m.status === 'suspended' ? ` · ${L('acct.suspended')}` : ''))),
        h('div', { class: 'wk-member-label' }, L('acct.level')),
        levels,
        h('dl', { class: 'wk-member-facts' },
          ...fact(L('ws.col.signin'), signin),
          ...fact(L('ws.col.apps'), appNames),
          ...fact(L('ws.col.joined'), m.created_at ? dates.date(m.created_at * 1000) : ''),
          ...fact(L('ws.col.seen'), m.status === 'suspended' ? L('acct.suspended') : now ? L('ws.seenNow') : seen)),
        deeds.length ? h('div', { class: 'wk-deeds' }, deeds) : null,
      ];
      if (phone) {
        shell.phone.openSheet(m.name, content);
        done = () => shell.phone.closeSheet();
        return;
      }
      // Elsewhere: under the member's line, one open at a time; pressed again, it closes.
      const row = document.querySelector(`.wk-table tr[data-member="${CSS.escape(String(m.id))}"]`);
      const next = row?.nextElementSibling;
      document.querySelectorAll('.wk-table tr.wk-member-row').forEach((el) => el.remove());
      if (!row || next?.classList.contains('wk-member-row')) return;
      const panel = h('tr', { class: 'wk-member-row' }, h('td', { colspan: '7' }, h('div', { class: 'wk-member' }, ...content)));
      row.after(panel);
      done = () => panel.remove();
    }

    // ------------------------------------------------------------ settings

    async function drawSettings(el) {
      let settings;
      try { settings = await account.settings(); } catch (err) { fill(el, h('p', { class: 'acct-note' }, err.message)); return; }
      fill(el, h('ul', { class: 'acct-list wk-plain' }, settings.map((s) => h('li', {},
        h('span', { class: 'acct-item' }, h('span', {}, L(`acct.setting.${s.key}`)), h('span', { class: 'acct-sub' }, s.about)),
        h('select', { 'aria-label': s.key, onchange: async (e) => {
          try {
            await account.setSetting(s.key, e.currentTarget.value);
            // What the site offers (groups, the contact form) is read again, so the app follows at once.
            await account.refresh();
          } catch (err) { shell.notify(err.message, 'error'); drawSettings(el); }
        } }, (OPTIONS[s.key] ?? [String(s.value)]).map((v) => h('option', { value: v, selected: v === s.value }, L(`acct.option.${v}`))))))));
    }
  },
};
