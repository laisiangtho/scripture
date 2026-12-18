/**
 * Notifications (docs/notifications.md; the site's side:
 * worker/routes/notifications.js).
 *
 *   doc `notifications`      what happened that concerns the member: answers to
 *                            their messages, prayers for their requests, people
 *                            asking to join, being let in, corrections answered,
 *                            a group listed or paused; and what they want told
 *   command `notifications`  opens it; a dot while some are unread
 *
 * Opening the page reads them. A notification opens where it happened: the
 * group at that message, or Account for a correction.
 *
 * On the website, the member may let this browser show them when the app is
 * closed (Web Push, through the service worker, targets/web/sw.js), and ask
 * for a reminder of the day's reading at an hour of theirs. The site says
 * whether it sends pushes at all (its keys are the owner's to set). The
 * desktop and phone apps keep them in this list.
 */
import { avatar } from '../../shell/avatar.js';
import { fill, h } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { L, currentLocale, when as dates } from '../../shell/i18n.js';

/** How often the unread count is asked for while the window is in front. */
const COUNT_MS = 90 * 1000;
const KINDS = ['reply', 'prayed', 'asked', 'let_in', 'invited', 'correction', 'listed', 'paused'];
const KIND_ICON = { reply: 'undo', prayed: 'heart', asked: 'people', let_in: 'check', invited: 'mail', correction: 'edit', listed: 'search', paused: 'alert' };

export default {
  id: 'notifications',
  setup(ctx) {
    const { account, registry, shell } = ctx;
    if (!account) return;
    let registered = false;
    let page = null;
    let counter = 0;

    const member = () => account.member;
    const unread = () => member()?.notifications ?? 0;

    function register() {
      if (registered || !account.available || !member()) return;
      registered = true;
      registry.doc({
        id: 'notifications',
        title: L('nt.title'),
        icon: 'bell',
        mount(el) {
          page = el;
          draw();
          return () => { page = null; };
        },
      });
      registry.command({
        id: 'notifications', title: L('nt.title'), icon: 'bell', ribbon: true, opens: 'notifications',
        state: () => (unread() ? { dot: true, title: L('nt.nUnread', { n: unread() }) } : {}),
        run: () => shell.openDoc('notifications'),
      });
      shell.refreshCommands();
      counter = setInterval(() => { if (!document.hidden && member()) count(); }, COUNT_MS);
      // A push opened while the app is open: the service worker says where to.
      navigator.serviceWorker?.addEventListener?.('message', (event) => {
        if (event.data?.type === 'open' && typeof event.data.url === 'string') go(new URL(event.data.url, location.origin));
      });
      if (!account.app && new URLSearchParams(location.search).get('doc') === 'notifications') shell.whenReady(() => shell.openDoc('notifications'));
    }
    account.onChange(() => { register(); if (!member()) clearInterval(counter); });
    register();

    async function count() {
      try {
        const { unread: n } = await account.notifications.count();
        setUnread(n);
      } catch { /* the next time */ }
    }

    function setUnread(n) {
      if (!member() || member().notifications === n) return;
      member().notifications = n;
      shell.refreshCommands();
    }

    /** Where an address from a push leads, inside the app. */
    function go(url) {
      const q = url.searchParams;
      if (q.get('doc') === 'groups' && q.get('group') && ctx.provided.groups) {
        ctx.provided.groups.open(Number(q.get('group')), { post: Number(q.get('post')) || null, read: q.get('read') === '1' });
      } else if (q.get('doc')) {
        shell.openDoc(q.get('doc'));
      }
    }

    function open(n) {
      if (n.kind === 'correction') { shell.openDoc('account'); return; }
      if (n.kind === 'invited') { shell.openDoc('groups'); return; }
      if (n.group && ctx.provided.groups) ctx.provided.groups.open(n.group.id, { post: n.kind === 'asked' || n.kind === 'let_in' || n.kind === 'listed' || n.kind === 'paused' ? null : n.post_id });
    }

    // ------------------------------------------------------------ the page

    async function draw() {
      if (!page) return;
      const list = h('div', { class: 'nt-list', 'aria-live': 'polite' }, h('p', { class: 'nt-quiet' }, L('acct.loading')));
      const settingsBox = h('div', { class: 'nt-settings', hidden: true });
      const settingsButton = h('button', { type: 'button', class: 'grc-tool', 'aria-label': L('nt.settings'), title: L('nt.settings'), 'aria-expanded': 'false' }, icon('settings'));
      settingsButton.addEventListener('click', () => {
        const on = settingsBox.hidden;
        settingsBox.hidden = !on;
        settingsButton.setAttribute('aria-expanded', String(on));
        if (on) drawSettings(settingsBox);
      });
      fill(page, h('section', { class: 'doc nt-page' },
        h('header', { class: 'grc-bar nt-bar' }, h('h1', { class: 'grc-bar-title' }, L('nt.title')), h('span', { class: 'spacer' }), settingsButton),
        settingsBox,
        list));
      let data;
      try { data = await account.notifications.list(); } catch (err) { fill(list, h('p', { class: 'nt-quiet' }, err.message)); return; }
      paint(list, data);
      // Seen: read, on the site and on the bell.
      if (data.unread) {
        account.notifications.read().then((r) => setUnread(r.unread)).catch(() => {});
      } else {
        setUnread(0);
      }
    }

    function paint(list, data) {
      if (!data.notifications.length) {
        fill(list, h('div', { class: 'nt-empty' }, h('span', { class: 'grc-big' }, icon('bell')), h('p', {}, L('nt.none')), h('p', { class: 'nt-quiet' }, L('nt.noneNote'))));
        return;
      }
      const today = new Date().toDateString();
      const groups = [[L('gr.today'), []], [L('nt.earlier'), []]];
      for (const n of data.notifications) groups[new Date(n.created_at * 1000).toDateString() === today ? 0 : 1][1].push(n);
      fill(list, groups.filter(([, rows]) => rows.length).map(([label, rows]) => h('section', { class: 'nt-day' },
        h('h2', {}, label),
        h('ul', {}, rows.map((n) => h('li', {}, row(n)))))));
      if (data.next) {
        const more = h('button', { type: 'button', class: 'btn small nt-more' }, L('ws.loadMore'));
        more.addEventListener('click', async () => {
          more.disabled = true;
          try {
            const older = await account.notifications.list(data.next);
            data = { ...older, notifications: [...data.notifications, ...older.notifications] };
            paint(list, data);
          } catch (err) { shell.notify(err.message, 'error'); more.disabled = false; }
        });
        list.append(more);
      }
    }

    function row(n) {
      const name = n.by?.name ?? L('gr.someone');
      const group = n.group?.name ?? '';
      const text = {
        reply: L('nt.reply', { name, group }),
        prayed: L('nt.prayed', { name, n: n.count, group }),
        asked: L('nt.asked', { name, group }),
        let_in: L('nt.letIn', { group }),
        invited: L('nt.invited', { name, group }),
        correction: L(n.data.status === 'accepted' ? 'nt.correctionAccepted' : 'nt.correctionDeclined', { ref: n.data.book ? `${shell.workspace.refLabel(n.data.book, n.data.chapter, n.data.verse, null)} (${n.data.translation})` : '' }),
        listed: L('nt.listed', { group }),
        paused: L('nt.paused', { group }),
      }[n.kind] ?? n.kind;
      const quote = n.data.body || n.data.note || '';
      return h('button', { type: 'button', class: `nt-row${n.read ? '' : ' is-unread'}`, dataset: { kind: n.kind }, onclick: () => open(n) },
        h('span', { class: 'nt-face' }, n.by && n.kind !== 'let_in' && n.kind !== 'listed' && n.kind !== 'paused' ? avatar(n.by, 'acct-avatar small') : h('span', { class: 'nt-glyph' }, icon(KIND_ICON[n.kind] ?? 'bell')),
          h('span', { class: `nt-kind is-${n.kind}` }, icon(KIND_ICON[n.kind] ?? 'bell'))),
        h('span', { class: 'nt-text' },
          h('span', { class: 'nt-what' }, text),
          quote ? h('span', { class: 'nt-quote', dir: 'auto' }, quote) : null,
          h('small', {}, dates.ago(n.created_at * 1000))));
    }

    // ------------------------------------------------------------ what to be told

    async function drawSettings(box) {
      fill(box, h('p', { class: 'nt-quiet' }, L('acct.loading')));
      let got;
      try { got = await account.notifications.settings(); } catch (err) { fill(box, h('p', { class: 'nt-quiet' }, err.message)); return; }
      const prefs = got.settings;
      const save = async (data) => {
        try { Object.assign(prefs, (await account.notifications.change(data)).settings); } catch (err) { shell.notify(err.message, 'error'); drawSettings(box); }
      };
      const kinds = h('div', { class: 'nt-kinds' }, KINDS.map((k) => h('label', { class: 'grc-allow' },
        h('input', { type: 'checkbox', checked: prefs.kinds[k] !== false, onchange: (e) => save({ kinds: { [k]: e.target.checked } }) }),
        h('span', {}, h('b', {}, L(`nt.kind.${k}`)), h('small', {}, L(`nt.kindNote.${k}`))))));
      const device = h('div', { class: 'nt-device' });
      fill(box,
        h('h2', {}, L('nt.tellMe')), kinds,
        h('h2', {}, L('nt.onDevices')), device);
      drawDevice(device, got.push, prefs, save);
    }

    /** This browser: whether it shows them when the app is closed, and the reading reminder. */
    async function drawDevice(el, sitePushes, prefs, save) {
      const support = !account.app && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
      if (!sitePushes || !support) {
        fill(el, h('p', { class: 'nt-quiet' }, !sitePushes ? L('nt.noPushSite') : account.app ? L('nt.noPushApp') : L('nt.noPushBrowser')));
        return;
      }
      const reg = await navigator.serviceWorker.ready.catch(() => null);
      const sub = await reg?.pushManager.getSubscription().catch(() => null);
      const on = Boolean(sub) && Notification.permission === 'granted';
      const toggle = h('button', { type: 'button', class: `btn small${on ? '' : ' primary'}` }, icon('bell'), on ? L('nt.pushOff') : L('nt.pushOn'));
      toggle.addEventListener('click', async () => {
        toggle.disabled = true;
        try {
          if (on) {
            await account.notifications.unsubscribe(sub.endpoint).catch(() => {});
            await sub.unsubscribe();
          } else {
            await subscribe(reg);
            if (!prefs.push) await save({ push: true });
          }
        } catch (err) {
          shell.notify(err.message, 'error');
        }
        drawDevice(el, sitePushes, prefs, save);
      });
      const hours = h('select', { class: 'wk-select', 'aria-label': L('nt.reminderHour'), onchange: (e) => save({ reminder: { hour: Number(e.target.value), zone: zone() } }) },
        Array.from({ length: 24 }, (_, hr) => h('option', { value: hr, selected: prefs.reminder.hour === hr }, new Date(2026, 0, 1, hr).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))));
      const reminder = h('label', { class: 'grc-allow' },
        h('input', { type: 'checkbox', checked: Boolean(prefs.reminder.on), disabled: !on, onchange: (e) => save({ reminder: { on: e.target.checked, hour: Number(hours.value), zone: zone() } }) }),
        h('span', {}, h('b', {}, L('nt.reminder')), h('small', {}, L('nt.reminderNote'))));
      fill(el,
        h('p', { class: 'nt-quiet' }, on ? L('nt.pushIsOn') : Notification.permission === 'denied' ? L('nt.pushDenied') : L('nt.pushNote')),
        toggle,
        h('div', { class: 'nt-reminder' }, reminder, hours));
    }

    async function subscribe(reg) {
      if (!reg) throw new Error(L('nt.noPushBrowser'));
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error(L('nt.pushDenied'));
      const { key } = await account.notifications.push();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(key) });
      const json = sub.toJSON();
      await account.notifications.subscribe({ endpoint: json.endpoint, keys: json.keys }, currentLocale());
    }

    const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

    function fromB64url(text) {
      const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
      const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
      return Uint8Array.from(bin, (c) => c.charCodeAt(0));
    }
  },
};
