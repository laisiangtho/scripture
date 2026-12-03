/**
 * The reader's account: signing in with Google, GitHub or Apple on the
 * website, what is kept about them, the apps linked to the account, and for
 * admins and owners the members.
 *
 * Reading needs no account, and a build that has no site to talk to
 * (`ctx.account.available` false) gets none of this: no page, no button, no
 * row. When the site is there, the feature contributes:
 *
 *   doc `account`      the page: sign in, or who is signed in, devices,
 *                      members (admins), the site's settings (owners)
 *   command `account`  opens it; the shell gives it the foot of the ribbon
 *                      and the first row of the phone's More list
 *                      (shell/chrome.js, shell/phone.js), where its button
 *                      shows the member's picture or initial once signed in
 *
 * Sign-in is a page navigation to the site, which comes back to the app;
 * a failure comes back as `?account=<code>`, said once and taken off the
 * address (shell/shell.js reads the query the same way).
 */

import { avatar } from '../../shell/avatar.js';
import { h, fill } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { L, when as dates } from '../../shell/i18n.js';

const PROVIDER_NAMES = { google: 'Google', github: 'GitHub', apple: 'Apple' };
const ROLES = ['member', 'admin', 'owner'];
/** What a sign-in failure's code means to the reader (worker/routes/auth.js). */
const FAILURES = {
  denied: 'acct.failDenied',
  expired: 'acct.failExpired',
  state: 'acct.failExpired',
  provider: 'acct.failProvider',
  no_email: 'acct.failNoEmail',
  linked_elsewhere: 'acct.failLinked',
  signups_closed: 'acct.failClosed',
  suspended: 'acct.failSuspended',
  not_configured: 'acct.failNotConfigured',
};

export default {
  id: 'account',
  setup(ctx) {
    const { account, registry, shell } = ctx;
    let page = null;

    // The page and the command are offered only once the site has answered
    // that it has accounts; a build with no site keeps its shape.
    registry.doc({
      id: 'account',
      title: L('doc.account'),
      icon: 'user',
      mount(el) {
        page = el;
        paint();
        const off = account.onChange(() => paint());
        return () => { off(); page = null; };
      },
    });
    registry.command({
      id: 'account',
      title: L('doc.account'),
      icon: 'user',
      opens: 'account',
      run: () => shell.openDoc('account'),
    });

    // What the site sent back: `?doc=account` reopens the page after a
    // sign-in, `?account=<code>` says why one did not end in a member. Both
    // are read once and taken off the address.
    const query = new URLSearchParams(window.location.search);
    const failed = query.get('account');
    const missing = query.get('missing');
    const reopen = query.get('doc') === 'account';
    if (failed || missing || reopen) {
      for (const key of ['account', 'missing', 'doc']) query.delete(key);
      const clean = `${window.location.pathname}${query.size ? `?${query}` : ''}${window.location.hash}`;
      window.history.replaceState(window.history.state, '', clean);
      shell.whenReady(() => {
        if (reopen || failed) shell.openDoc('account');
        if (failed) shell.notify(L(FAILURES[failed] ?? 'acct.failOther', { code: failed, missing: missing ?? '' }), 'error');
      });
    }

    // The answer is applied once the shell has drawn, whichever comes first.
    account.refresh()
      .then(() => shell.whenReady(() => shell.refreshCommands()))
      .catch((err) => shell.whenReady(() => shell.notify(L('acct.cannotReach', { why: err.message }), 'error')));

    // ------------------------------------------------------------ the page

    function paint() {
      if (!page) return;
      const member = account.member;
      fill(page, h('section', { class: 'doc account' },
        h('h1', {}, L('doc.account')),
        member ? signedIn(member) : signedOut()));
    }

    function signedOut() {
      const offered = account.providers;
      return h('div', { class: 'acct-out' },
        h('p', { class: 'acct-lead' }, L('acct.why')),
        offered.length
          ? h('div', { class: 'acct-providers' }, offered.map((provider) => h('a', {
            class: 'btn acct-provider', href: account.signInUrl(provider, returnTo()), rel: 'nofollow',
          }, providerMark(provider), L('acct.signInWith', { name: PROVIDER_NAMES[provider] ?? provider }))))
          : h('p', { class: 'acct-note' }, L('acct.noneOffered')),
        h('p', { class: 'acct-note' }, h('a', { href: '/privacy', target: '_blank', rel: 'noopener' }, L('acct.privacy'))));
    }

    function signedIn(member) {
      const panel = h('div', { class: 'acct-in' },
        h('div', { class: 'acct-who' },
          avatar(member, 'acct-avatar'),
          h('div', { class: 'acct-names' },
            h('div', { class: 'acct-name' }, member.name),
            member.email ? h('div', { class: 'acct-email' }, member.email) : null,
            h('div', { class: 'acct-role' }, L(`acct.role.${member.role}`)))),
        h('div', { class: 'acct-row' },
          h('span', {}, L('acct.signsInWith', { names: member.providers.map((p) => PROVIDER_NAMES[p] ?? p).join(', ') })),
          ...account.providers.filter((p) => !member.providers.includes(p)).map((p) => h('a', {
            class: 'btn small', href: account.signInUrl(p, returnTo()), rel: 'nofollow',
          }, L('acct.link', { name: PROVIDER_NAMES[p] ?? p })))),
        h('h2', {}, L('acct.devices')),
        h('div', { class: 'acct-devices' }, h('p', { class: 'acct-note' }, L('acct.loading'))),
        h('div', { class: 'acct-actions' },
          h('button', { class: 'btn', onclick: () => signOut() }, icon('logout'), L('acct.signOut')),
          h('a', { class: 'acct-note', href: '/privacy', target: '_blank', rel: 'noopener' }, L('acct.privacy'))));
      fillDevices(panel.querySelector('.acct-devices'));
      if (member.role === 'admin' || member.role === 'owner') {
        const members = h('div', { class: 'acct-members' });
        panel.append(h('h2', {}, L('acct.members')), members);
        fillMembers(members, member);
      }
      if (member.role === 'owner') {
        const settings = h('div', { class: 'acct-settings' });
        panel.append(h('h2', {}, L('acct.siteSettings')), settings);
        fillSettings(settings);
      }
      return panel;
    }

    async function fillDevices(el) {
      let devices;
      try { devices = await account.devices(); } catch (err) { fill(el, h('p', { class: 'acct-note' }, err.message)); return; }
      if (!devices.length) { fill(el, h('p', { class: 'acct-note' }, L('acct.noDevices'))); return; }
      fill(el, h('ul', { class: 'acct-list' }, devices.map((d) => h('li', {},
        icon(d.device === 'desktop' ? 'monitor' : 'phone'),
        h('span', { class: 'acct-item' }, L(`acct.device.${d.device}`), h('span', { class: 'acct-sub' }, L('acct.linkedOn', { when: dates.date(d.created_at * 1000) }))),
        h('button', { class: 'btn small', onclick: async () => {
          if (!await shell.confirm({ title: L('acct.removeDevice'), body: L('acct.removeDeviceBody'), confirm: L('acct.remove'), danger: true })) return;
          await account.removeDevice(d.id).catch((err) => shell.notify(err.message, 'error'));
          fillDevices(el);
        } }, L('acct.remove'))))));
    }

    async function fillMembers(el, actor) {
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

    async function fillSettings(el) {
      let settings;
      try { settings = await account.settings(); } catch (err) { fill(el, h('p', { class: 'acct-note' }, err.message)); return; }
      const options = { 'signup.open': ['on', 'off'], 'signin.apple': ['on', 'existing', 'off'] };
      fill(el, h('ul', { class: 'acct-list' }, settings.map((s) => h('li', {},
        h('span', { class: 'acct-item' }, h('span', {}, L(`acct.setting.${s.key}`)), h('span', { class: 'acct-sub' }, s.about)),
        h('select', { 'aria-label': s.key, onchange: async (e) => {
          try { await account.setSetting(s.key, e.currentTarget.value); } catch (err) { shell.notify(err.message, 'error'); fillSettings(el); }
        } }, (options[s.key] ?? [String(s.value)]).map((v) => h('option', { value: v, selected: v === s.value }, L(`acct.option.${v}`))))))));
    }

    async function signOut() {
      try { await account.signOut(); } catch (err) { shell.notify(err.message, 'error'); return; }
      shell.refreshCommands();
      shell.notify(L('acct.signedOut'));
    }

    /** Where the site brings the reader back to: this page, with the account open. */
    function returnTo() {
      const here = new URL(window.location.href);
      for (const key of ['account', 'missing']) here.searchParams.delete(key);
      here.searchParams.set('doc', 'account');
      return `${here.pathname}${here.search}${here.hash}`;
    }
  },
};

/**
 * Each provider's own mark, drawn inline so the page carries no image of
 * theirs: Google's four-colour G, GitHub's cat, Apple's apple. Each follows
 * that provider's brand guidance for a sign-in button.
 */
function providerMark(provider) {
  const svg = (inner, viewBox = '0 0 24 24') => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    el.setAttribute('viewBox', viewBox);
    el.setAttribute('class', `acct-mark acct-mark-${provider}`);
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = inner;
    return el;
  };
  if (provider === 'google') {
    return svg('<path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3a7.2 7.2 0 0 1-10.7-3.8H1.4v3.1A12 12 0 0 0 12 24z"/><path fill="#FBBC04" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.4a12 12 0 0 0 0 10.8l3.9-3.1z"/><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.4 6.6l3.9 3.1A7.2 7.2 0 0 1 12 4.8z"/>');
  }
  if (provider === 'github') {
    return svg('<path fill="currentColor" d="M12 .5A12 12 0 0 0 8.2 23.9c.6.1.8-.3.8-.6v-2.2c-3.3.7-4-1.4-4-1.4-.6-1.4-1.4-1.8-1.4-1.8-1.1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1.1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.8-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0c2.3-1.5 3.3-1.2 3.3-1.2.7 1.7.3 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .5z"/>');
  }
  if (provider === 'apple') {
    return svg('<path fill="currentColor" d="M16.4 12.7c0-2.5 2-3.7 2.1-3.7-1.2-1.7-3-1.9-3.6-2-1.5-.2-3 .9-3.8.9-.8 0-2-.9-3.3-.8-1.7 0-3.2 1-4.1 2.5-1.8 3-.5 7.6 1.3 10.1.8 1.2 1.8 2.6 3.1 2.5 1.3 0 1.7-.8 3.3-.8 1.5 0 2 .8 3.3.8 1.4 0 2.2-1.2 3.1-2.5a10 10 0 0 0 1.4-2.8c0-.1-2.8-1.1-2.8-4.2zM14 5.5c.7-.8 1.1-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4z"/>');
  }
  return svg('<circle cx="12" cy="12" r="5" fill="currentColor"/>');
}
