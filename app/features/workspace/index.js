/**
 * The Workspace: where admins and owners run the site, in one page.
 *
 *   Inbox     messages from the contact form (worker/routes/messages.js):
 *             read, answer (a member reads the answer in the app), note,
 *             mark, delete; a visitor is answered by email, if they left one
 *   Members   levels and suspension (worker/routes/members.js)
 *   Settings  the site's switches, owners only (worker/lib/settings.js)
 *   Tools     the command lines for the Run workflow (features/tools/page.js)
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
import { L, when as dates } from '../../shell/i18n.js';
import { toolsPane } from '../tools/page.js';

const MAY = new Set(['admin', 'owner']);
const ROLES = ['member', 'admin', 'owner'];
const STATES = ['new', 'read', 'replied', 'done'];
/** The section open last, per device. */
const KEY = 'laisiangtho:workspace';
const OPTIONS = { 'signup.open': ['on', 'off'], 'signin.apple': ['on', 'existing', 'off'], 'contact.open': ['on', 'off'] };

const remembered = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const remember = (id) => { try { localStorage.setItem(KEY, id); } catch { /* a convenience only */ } };

export default {
  id: 'workspace',
  setup(ctx) {
    const { registry, shell, account } = ctx;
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
          return () => { off(); page = null; };
        },
      });
      registry.command({ id: 'workspace', title: L('doc.workspace'), icon: 'briefcase', ribbon: true, opens: 'workspace', run: () => shell.openDoc('workspace') });
      shell.refreshCommands();
    };
    account.onChange(register);
    register();

    // ------------------------------------------------------------ the page

    function sections() {
      const role = account.member?.role;
      return [
        { id: 'inbox', label: L('ws.inbox'), icon: 'mail', draw: drawInbox },
        { id: 'members', label: L('acct.members'), icon: 'people', draw: drawMembers },
        ...(role === 'owner' ? [{ id: 'settings', label: L('acct.siteSettings'), icon: 'tune', draw: drawSettings }] : []),
        { id: 'tools', label: L('ws.tools'), icon: 'wrench', draw: (el) => fill(el, toolsPane()) },
      ];
    }

    function paint() {
      if (!page || !may()) return;
      const all = sections();
      let open = all.find((s) => s.id === remembered()) ?? all[0];
      const body = h('div', { class: 'ws-body' });
      const tabs = h('div', { class: 'ws-tabs', role: 'tablist' }, all.map((s) => {
        const b = h('button', { type: 'button', role: 'tab', class: 'ws-tab', 'data-id': s.id, 'aria-selected': String(s === open) },
          icon(s.icon), h('span', {}, s.label), s.id === 'inbox' ? h('span', { class: 'ws-badge', hidden: true }) : null);
        b.addEventListener('click', () => {
          open = s;
          remember(s.id);
          for (const t of tabs.children) t.setAttribute('aria-selected', String(t === b));
          s.draw(body);
        });
        return b;
      }));
      fill(page, h('section', { class: 'doc workspace' }, h('h1', {}, L('doc.workspace')), tabs, body));
      badge();
      open.draw(body);
    }

    /** The Inbox tab's count of unread messages, from the last answer of the site. */
    function badge(unread = account.member?.unread ?? 0) {
      const el = page?.querySelector('.ws-tab[data-id="inbox"] .ws-badge');
      if (!el) return;
      el.hidden = !unread;
      el.textContent = unread > 99 ? '99+' : String(unread);
    }

    // ------------------------------------------------------------ the Inbox

    function drawInbox(el) {
      let status = 'new';
      const search = h('input', { type: 'search', class: 'acct-search', placeholder: L('ws.searchInbox'), oninput: () => schedule() });
      const states = h('div', { class: 'ws-states', role: 'group', 'aria-label': L('ws.state') });
      const list = h('div', { class: 'ws-messages' });
      const more = h('button', { type: 'button', class: 'btn small ws-more', hidden: true }, L('ws.older'));
      fill(el, h('div', { class: 'ws-filter' }, states, search), list, more);
      let timer = null;
      const schedule = () => { clearTimeout(timer); timer = setTimeout(() => load(), 250); };
      let before = null;

      const paintStates = (counts) => fill(states, [...STATES, 'all'].map((s) => h('button', {
        type: 'button', class: 'ws-state', 'aria-pressed': String(s === status),
        onclick: () => { status = s; load(); },
      }, L(`ws.state.${s}`), s !== 'all' && counts ? h('span', { class: 'ws-count' }, String(counts[s] ?? 0)) : null)));

      async function load(older = false) {
        let data;
        try {
          data = await account.inbox({ status, q: search.value.trim(), before: older ? before : '' });
        } catch (err) { fill(list, h('p', { class: 'acct-note' }, err.message)); return; }
        paintStates(data.counts);
        badge(data.counts.new);
        const rows = data.messages.map((m) => messageCard(m, () => load()));
        if (older) list.append(...rows);
        else fill(list, rows.length ? rows : h('p', { class: 'acct-note ws-empty' }, L(status === 'new' ? 'ws.noneNew' : 'ws.none')));
        before = data.messages.at(-1)?.id ?? before;
        more.hidden = !data.more;
      }
      more.addEventListener('click', () => load(true));
      paintStates(null);
      load();
    }

    /** One message: a summary, opened in place to read and answer. */
    function messageCard(m, reload) {
      const from = m.member ?? L('ws.visitor');
      const head = h('button', { type: 'button', class: 'ws-msg-head', 'aria-expanded': 'false' },
        h('span', { class: `ws-kind is-${m.kind}` }, L(`contact.kind.${m.kind}`)),
        h('span', { class: 'ws-from' }, from),
        h('span', { class: 'acct-sub' }, dates.ago(m.created_at * 1000)),
        m.status === 'new' ? h('span', { class: 'ws-dot', 'aria-label': L('ws.state.new') }) : null);
      const preview = h('p', { class: 'ws-msg-text' }, m.body);
      const detail = h('div', { class: 'ws-msg-detail', hidden: true });
      const card = h('article', { class: `ws-msg is-${m.status}` }, head, preview, detail);

      head.addEventListener('click', async () => {
        const opening = detail.hidden;
        detail.hidden = !opening;
        card.classList.toggle('is-open', opening);
        head.setAttribute('aria-expanded', String(opening));
        if (!opening) return;
        if (!detail.childElementCount) fillDetail();
        // Opened is read: the sender sees "read" no differently, but the
        // count of new ones goes down.
        if (m.status === 'new') {
          try {
            await account.markMessage(m.id, { status: 'read' });
            m.status = 'read';
            card.classList.replace('is-new', 'is-read');
            card.querySelector('.ws-dot')?.remove();
            const pick = card.querySelector('.ws-state-pick');
            if (pick) pick.value = 'read';
            await account.refresh().catch(() => {});
            badge();
          } catch (err) { shell.notify(err.message, 'error'); }
        }
      });

      function fillDetail() {
        const facts = [
          m.reply_to ? h('a', { href: `mailto:${m.reply_to}?subject=${encodeURIComponent(L('ws.replySubject'))}` }, icon('mail'), m.reply_to) : null,
          m.page ? h('span', {}, L('ws.fromPage', { page: m.page })) : null,
          h('span', {}, [m.lang, m.app].filter(Boolean).join(' · ')),
          m.handled_by ? h('span', {}, L('ws.handled', { name: m.handled_by, when: dates.ago(m.handled_at * 1000) })) : null,
        ].filter(Boolean);

        const note = h('textarea', { class: 'ws-note', rows: 2, maxlength: 2000, placeholder: L('ws.notePlaceholder') }, m.note ?? '');
        note.addEventListener('change', () => save({ note: note.value.trim() || null }, L('ws.noteSaved')));

        // Only a member has somewhere to read an answer: in the app, under Account.
        const answer = m.member ? h('textarea', { class: 'ws-answer', rows: 3, maxlength: 2000, placeholder: L('ws.answerPlaceholder') }, m.answer ?? '') : null;
        const sendAnswer = answer ? h('button', { type: 'button', class: 'btn small primary', onclick: () => {
          if (!answer.value.trim()) { answer.focus(); return; }
          save({ answer: answer.value }, L('ws.answerSent'));
        } }, L(m.answer ? 'ws.answerUpdate' : 'ws.answerSend')) : null;

        const state = h('select', { class: 'ws-state-pick', 'aria-label': L('ws.state'), onchange: (e) => save({ status: e.currentTarget.value }) },
          STATES.map((s) => h('option', { value: s, selected: s === m.status }, L(`ws.state.${s}`))));
        const remove = h('button', { type: 'button', class: 'btn small danger', onclick: async () => {
          if (!await shell.confirm({ title: L('ws.deleteTitle'), body: L('ws.deleteBody'), confirm: L('acct.remove'), danger: true })) return;
          try { await account.deleteMessage(m.id); card.remove(); await account.refresh().catch(() => {}); badge(); } catch (err) { shell.notify(err.message, 'error'); }
        } }, L('acct.remove'));

        fill(detail,
          h('p', { class: 'ws-msg-full' }, m.body),
          h('div', { class: 'ws-facts acct-sub' }, facts),
          answer
            ? h('label', { class: 'ws-field' }, h('span', {}, L('ws.answer'), m.answer_seen ? h('span', { class: 'acct-sub' }, ` · ${L('ws.answerSeen')}`) : null), answer)
            : h('p', { class: 'acct-note' }, L(m.reply_to ? 'ws.visitorByEmail' : 'ws.visitorNoAddress')),
          h('label', { class: 'ws-field' }, h('span', {}, L('ws.note')), note),
          h('div', { class: 'ws-msg-actions' }, sendAnswer, state, remove));
      }

      async function save(change, said = null) {
        try {
          const row = await account.markMessage(m.id, change);
          Object.assign(m, row);
          if (said) shell.notify(said);
          if (change.status || change.answer) reload();
        } catch (err) { shell.notify(err.message, 'error'); }
      }
      return card;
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
