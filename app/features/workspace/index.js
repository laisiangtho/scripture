/**
 * The Workspace: where admins and owners run the site, in one tab. The
 * button left of the title opens the menu of its sections; the Overview is
 * the home, and its cards open the sections.
 *
 *   Overview  the app's use, from its own daily counts (worker/routes/usage.js)
 *   Inbox     messages from the contact form (worker/routes/messages.js):
 *             read, answer (a member reads the answer in the app), note,
 *             mark, delete; a visitor is answered by email, if they left one
 *   Members   levels and suspension (worker/routes/members.js)
 *   Settings  the site's switches, owners only (worker/lib/settings.js)
 *   Tools     the command lines for the Run workflow (features/tools/page.js)
 *
 * The Inbox is a list beside the message open in it where the page is wide,
 * and the list, then the message, where it is narrow.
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
import { L, currentLocale, locales, when as dates } from '../../shell/i18n.js';
import { toolsPane } from '../tools/page.js';

const MAY = new Set(['admin', 'owner']);
const ROLES = ['member', 'admin', 'owner'];
const STATES = ['new', 'read', 'replied', 'done'];
/** The section open last, per device. */
const KEY = 'laisiangtho:workspace:section';
const OPTIONS = { 'signup.open': ['on', 'off'], 'signin.apple': ['on', 'existing', 'off'], 'contact.open': ['on', 'off'] };

const remembered = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const remember = (id) => { try { localStorage.setItem(KEY, id); } catch { /* a convenience only */ } };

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
          // Signed out, or no longer an admin, since the page was opened.
          const off = account.onChange(() => (may() ? badge() : fill(el)));
          return () => { off(); shut?.(); page = null; toggle = null; };
        },
        // On a phone the menu's button stands at the top, opposite Back,
        // where the bar has room for it; the page's own one is hidden there.
        trail: () => ({ label: L('ws.menu'), icon: 'lines', badge: account.member?.unread ?? 0, run: (button) => toggle?.(button) }),
      });
      registry.command({ id: 'workspace', title: L('doc.workspace'), icon: 'briefcase', ribbon: true, opens: 'workspace', run: () => shell.openDoc('workspace') });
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
        ...(role === 'owner' ? [{ id: 'settings', group: 'site', label: L('acct.siteSettings'), draw: drawSettings }] : []),
        { id: 'tools', group: 'site', label: L('ws.tools'), draw: (el) => fill(el, toolsPane()) },
      ];
    }
    let current = null;
    /** Opens or closes the menu, under the button that asked (the page's own, or the phone bar's). */
    let toggle = null;
    /** Puts the open menu away, if one is open. */
    let shut = null;

    function paint() {
      if (!page || !may()) return;
      const all = sections();
      const open = all.find((s) => s.id === (current ?? remembered())) ?? all[0];
      current = open.id;
      const menuButton = h('button', {
        type: 'button', class: 'wk-menu-btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': L('ws.menu'), title: L('ws.menu'),
      }, icon('lines'), h('span', { class: 'wk-badge wk-menu-badge', hidden: true }));
      const tools = h('div', { class: 'wk-head-tools' });
      const body = h('div', { class: 'wk-body' });
      // The menu lives on the page's body while it is open, over everything
      // (the phone's bar and large title included), pointing at its button.
      shut?.();
      const menu = h('div', { class: 'wk-menu', role: 'menu', 'aria-label': L('ws.menu') });
      const head = h('header', { class: 'wk-head' },
        menuButton,
        h('div', { class: 'wk-titles' },
          open.id === 'overview'
            ? h('span', { class: 'wk-crumb' }, L('doc.workspace'))
            : h('button', { type: 'button', class: 'wk-crumb', onclick: () => go('overview') }, `${L('doc.workspace')} ›`),
          h('h1', {}, open.label)),
        tools);
      fill(page, h('section', { class: `doc wk-page is-${open.id}` }, head, body));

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
      menu.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { close(); opener.focus(); return; }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const items = [...menu.querySelectorAll('[role="menuitem"]')];
        const at = items.indexOf(document.activeElement);
        items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      });
      badge();
      open.draw(body, tools);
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

    /** The unread count on the menu's button, from the last answer of the site. */
    function badge(unread = account.member?.unread ?? 0) {
      const el = page?.querySelector('.wk-menu-badge');
      if (!el) return;
      el.hidden = !unread;
      el.textContent = unread > 99 ? '99+' : String(unread);
    }

    // ------------------------------------------------------------ the Overview

    const PERIODS = [[1, 'ws.today'], [7, 'ws.days7'], [30, 'ws.days30'], [365, 'ws.year']];
    let period = 7;
    const PLATFORMS = ['android', 'ios', 'web', 'desktop'];
    const nf = (n) => new Intl.NumberFormat().format(n);

    function drawOverview(el, tools) {
      const choose = h('div', { class: 'wk-period', role: 'group', 'aria-label': L('ws.period') }, PERIODS.map(([days, key]) => h('button', {
        type: 'button', 'aria-pressed': String(days === period), onclick: () => { period = days; drawOverview(el, tools); },
      }, L(key))));
      fill(tools, choose);
      fill(el, h('p', { class: 'acct-note' }, L('acct.loading')));
      account.stats(period).then((s) => fill(el, overview(s)), (err) => fill(el, h('p', { class: 'acct-note' }, err.message)));
    }

    /** "Thu 10 Dec": a day of the counts (UTC days, "2026-12-10"). */
    const dayName = (day) => new Date(Date.parse(day)).toLocaleDateString(currentLocale(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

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
        h('h2', {}, L('ws.devicesByDay')),
        readout,
        bars,
        h('div', { class: `wk-bar-days${s.daily.length <= 7 ? ' is-each' : ''}` }, s.daily.length <= 7 ? s.daily.map((d) => h('span', {}, dates.weekday(Date.parse(d.day)))) : [h('span', {}, dayName(s.daily[0]?.day ?? s.from)), h('span', {}, dayName(s.daily.at(-1)?.day ?? s.to))]),
        h('div', { class: 'wk-legend' }, PLATFORMS.map((p) => h('span', {}, h('i', { class: `is-${p}` }), L(`ws.platform.${p}`), h('b', {}, nf(sum[p])))),
          s.days > 1 ? h('span', { class: 'wk-legend-note' }, L('ws.aDayAverage')) : null));
    }

    /** An interface language by its name: the app's own, else the system's, else the code. */
    function languageName(code) {
      const own = locales().find((l) => l.code === code)?.name;
      if (own) return own;
      if (code === 'ctd') return 'Zolai';
      try { return new Intl.DisplayNames([currentLocale()], { type: 'language' }).of(code) ?? code; } catch { return code; }
    }

    function overview(s) {
      const change = (now, was) => {
        if (!was) return null;
        const pct = Math.round(((now - was) / was) * 100);
        return h('span', { class: pct >= 0 ? 'wk-up' : 'wk-down' }, L('ws.change', { pct: `${pct >= 0 ? '+' : ''}${pct}` }));
      };
      const perDay = Math.round(s.totals.devices / s.days);
      const unread = account.member?.unread ?? 0;
      const tile = (label, value, under, extra = {}) => h(extra.onclick ? 'button' : 'div', { class: `wk-tile${extra.cls ? ` ${extra.cls}` : ''}`, type: extra.onclick ? 'button' : undefined, onclick: extra.onclick },
        h('span', { class: 'wk-tile-label' }, label), h('b', {}, value), under ? h('span', { class: 'wk-tile-under' }, under) : null);
      const most = Math.max(1, ...s.daily.map((d) => PLATFORMS.reduce((a, p) => a + d.devices[p], 0)));
      const name = (id) => library.catalog?.get(id)?.name ?? id;
      const top = s.reading[0]?.n ?? 1;
      const share = (rows) => {
        const all = rows.reduce((a, r) => a + r.n, 0) || 1;
        return rows.map((r) => ({ ...r, pct: Math.round((r.n / all) * 100) }));
      };
      const pairs = (rows, label = (k) => k) => h('div', { class: 'wk-pairs' }, rows.length
        ? rows.flatMap((r) => [h('span', {}, label(r.key)), h('b', {}, `${r.pct}%`)])
        : h('span', { class: 'acct-note' }, L('ws.noData')));

      return h('div', { class: 'wk-overview' },
        h('div', { class: 'wk-tiles' },
          tile(L('ws.devicesADay'), nf(perDay), change(s.totals.devices, s.previous.devices)),
          tile(L('ws.chapters'), nf(s.totals.chapters), change(s.totals.chapters, s.previous.chapters)),
          tile(L('ws.downloads'), nf(s.totals.downloads), s.totals.translations ? L('ws.acrossN', { n: s.totals.translations }) : null),
          tile(L('ws.inbox'), unread ? L('ws.nNew', { n: unread }) : L('ws.noneNewShort'), L('ws.openInbox'), { cls: 'wk-tile-inbox', onclick: () => go('inbox') })),
        h('div', { class: 'wk-row2' },
          devicesChart(s, most),
          h('section', { class: 'wk-card' },
            h('h2', {}, L('ws.readMost')),
            s.reading.length
              ? h('div', { class: 'wk-meters' }, share(s.reading.slice(0, 5)).flatMap((r) => [
                h('span', {}, name(r.key)), h('i', { 'aria-hidden': 'true' }, h('span', { style: { width: `${Math.round((r.n / top) * 100)}%` } })), h('b', {}, `${r.pct}%`)]))
              : h('p', { class: 'acct-note' }, L('ws.noData')))),
        h('div', { class: 'wk-row3' },
          h('section', { class: 'wk-card' }, h('h2', {}, L('ws.versions')), pairs(share(s.versions.slice(0, 4)))),
          h('section', { class: 'wk-card' }, h('h2', {}, L('ws.languages')), pairs(share(s.languages.slice(0, 4)), languageName)),
          h('section', { class: 'wk-card' }, h('h2', {}, L('acct.members')),
            h('div', { class: 'wk-pairs' },
              h('span', {}, L('ws.inAll')), h('b', {}, nf(s.members.all)),
              h('span', {}, L('ws.newIn')), h('b', {}, nf(s.members.fresh)),
              h('span', {}, L('ws.appsLinked')), h('b', {}, nf(s.members.apps))))),
        h('p', { class: 'acct-note wk-foot' }, L('ws.countsNote')));
    }

    // ------------------------------------------------------------ the Inbox

    function drawInbox(el, tools) {
      let status = 'new';
      let selected = null;
      const search = h('input', { type: 'search', class: 'acct-search', placeholder: L('ws.searchInbox'), oninput: () => schedule() });
      fill(tools, search);
      const states = h('div', { class: 'wk-states', role: 'group', 'aria-label': L('ws.state') });
      const list = h('div', { class: 'wk-messages', role: 'list' });
      const more = h('button', { type: 'button', class: 'btn small wk-more', hidden: true }, L('ws.older'));
      const pane = h('div', { class: 'wk-pane' }, h('p', { class: 'acct-note wk-pane-empty' }, L('ws.pickOne')));
      const box = h('div', { class: 'wk-inbox' }, h('div', { class: 'wk-list-col' }, list, more), pane);
      fill(el, states, box);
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
          data = await account.inbox({ status, q: search.value.trim(), before: older ? before : '' });
        } catch (err) { fill(list, h('p', { class: 'acct-note' }, err.message)); return; }
        paintStates(data.counts);
        badge(data.counts.new);
        const rows = data.messages.map((m) => row(m));
        if (older) list.append(...rows);
        else fill(list, rows.length ? rows : h('p', { class: 'acct-note wk-empty' }, L(status === 'new' ? 'ws.noneNew' : 'ws.none')));
        before = data.messages.at(-1)?.id ?? before;
        more.hidden = !data.more;
        if (selected && !older) list.querySelector(`[data-id="${selected}"]`)?.setAttribute('aria-current', 'true');
      }
      more.addEventListener('click', () => load(true));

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
        selected = null;
        for (const r of list.querySelectorAll('[aria-current]')) r.removeAttribute('aria-current');
        fill(pane, h('p', { class: 'acct-note wk-pane-empty' }, L('ws.pickOne')));
      }

      paintStates(null);
      load();
    }

    // ------------------------------------------------------------ members

    function drawMembers(el) {
      const actor = account.member;
      const search = h('input', { type: 'search', class: 'acct-search', placeholder: L('acct.searchMembers'), oninput: () => schedule() });
      const list = h('div', { class: 'acct-members-list' });
      fill(el, search, list);
      let timer = null;
      const schedule = () => { clearTimeout(timer); timer = setTimeout(load, 250); };
      async function load() {
        let data;
        try { data = await account.members({ q: search.value.trim() }); } catch (err) { fill(list, h('p', { class: 'acct-note' }, err.message)); return; }
        if (!data.members.length) { fill(list, h('p', { class: 'acct-note' }, L('acct.noMembers'))); return; }
        fill(list, h('ul', { class: 'acct-list' }, data.members.map((m) => memberRow(m, actor, load))));
      }
      load();
    }

    function memberRow(m, actor, reload) {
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
      if (!self && (actor.role === 'owner' || m.role === 'member')) {
        controls.push(m.status === 'suspended'
          ? h('button', { class: 'btn small', onclick: () => act({ status: 'active' }) }, L('acct.reinstate'))
          : h('button', { class: 'btn small danger', onclick: async () => {
            if (!await shell.confirm({ title: L('acct.suspendTitle', { name: m.name }), body: L('acct.suspendBody'), confirm: L('acct.suspend'), danger: true })) return;
            act({ status: 'suspended' });
          } }, L('acct.suspend')));
      }
      return h('li', { class: m.status === 'suspended' ? 'is-suspended' : '' },
        avatar(m, 'acct-avatar small'),
        h('span', { class: 'acct-item' },
          h('span', {}, m.name, self ? h('span', { class: 'acct-sub' }, ` · ${L('acct.you')}`) : null),
          h('span', { class: 'acct-sub' }, [
            L(`acct.role.${m.role}`),
            m.status === 'suspended' ? L('acct.suspended') : null,
            m.providers.map((p) => PROVIDER_NAMES[p] ?? p).join(', '),
            m.apps ? L('acct.appsLinked', { n: m.apps }) : null,
            m.seen_at ? L('acct.seen', { when: dates.ago(m.seen_at * 1000) }) : null,
          ].filter(Boolean).join(' · '))),
        ...controls);
    }

    // ------------------------------------------------------------ settings

    async function drawSettings(el) {
      let settings;
      try { settings = await account.settings(); } catch (err) { fill(el, h('p', { class: 'acct-note' }, err.message)); return; }
      fill(el, h('ul', { class: 'acct-list' }, settings.map((s) => h('li', {},
        h('span', { class: 'acct-item' }, h('span', {}, L(`acct.setting.${s.key}`)), h('span', { class: 'acct-sub' }, s.about)),
        h('select', { 'aria-label': s.key, onchange: async (e) => {
          try { await account.setSetting(s.key, e.currentTarget.value); } catch (err) { shell.notify(err.message, 'error'); drawSettings(el); }
        } }, (OPTIONS[s.key] ?? [String(s.value)]).map((v) => h('option', { value: v, selected: v === s.value }, L(`acct.option.${v}`))))))));
    }
  },
};
