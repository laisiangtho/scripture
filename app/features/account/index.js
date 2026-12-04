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
 *   doc `link`         the website only, at /link?code=…: where a member
 *                      approves an app that shows that code
 *
 * On the website, sign-in is a page navigation to the site, which comes back
 * to the app; a failure comes back as `?account=<code>`, said once and taken
 * off the address (shell/shell.js reads the query the same way).
 *
 * An app (desktop, phone) is not a page of the site, and signs in by being
 * linked: it shows a code, opens the website's /link page (in Apple's
 * sign-in sheet on iOS, in the browser elsewhere), and asks the site every
 * few seconds whether the member approved (services/account.js).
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

    // The website's /link page: an app sent the reader here with its code.
    const linkPage = !account.app && window.location.pathname === '/link';
    const linkQuery = new URLSearchParams(window.location.search);
    const linkCode = (linkQuery.get('code') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    const linkInSheet = linkQuery.get('sheet') === '1';
    let linkEl = null;
    if (linkPage) {
      registry.doc({
        id: 'link',
        title: L('doc.link'),
        icon: 'phone',
        mount(el) {
          linkEl = el;
          paintLink();
          const off = account.onChange(() => paintLink());
          return () => { off(); linkEl = null; };
        },
      });
      shell.whenReady(() => shell.openDoc('link'));
    }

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

    /** An address of the site: the page's own on the website, absolute in an app. */
    const site = (path) => (account.app ? account.siteUrl(path) : path);
    const siteName = () => (account.app ? new URL(account.siteUrl('/')).host : window.location.host);
    const privacyLink = () => h('a', { href: site('/privacy'), target: '_blank', rel: 'noopener' }, L('acct.privacy'));

    function signedOut() {
      if (account.app) return linking ? linkPanel() : appSignedOut();
      const offered = account.providers;
      return h('div', { class: 'acct-out' },
        h('p', { class: 'acct-lead' }, L('acct.why')),
        offered.length
          ? h('div', { class: 'acct-providers' }, offered.map((provider) => h('a', {
            class: 'btn acct-provider', href: account.signInUrl(provider, returnTo()), rel: 'nofollow',
          }, providerMark(provider), L('acct.signInWith', { name: PROVIDER_NAMES[provider] ?? provider }))))
          : h('p', { class: 'acct-note' }, L('acct.noneOffered')),
        h('p', { class: 'acct-note' }, privacyLink()));
    }

    // ------------------------------------------------- an app: link by code

    /** The link under way: its codes, where it stands, and its timers. */
    let linking = null;

    function appSignedOut() {
      const offered = account.providers;
      return h('div', { class: 'acct-out' },
        h('p', { class: 'acct-lead' }, L('acct.why')),
        offered.length
          ? h('div', { class: 'acct-providers' }, offered.map((provider) => h('button', {
            class: 'btn acct-provider', onclick: () => startLink(provider),
          }, providerMark(provider), L('acct.signInWith', { name: PROVIDER_NAMES[provider] ?? provider }))))
          : h('p', { class: 'acct-note' }, L('acct.noneOffered')),
        h('p', { class: 'acct-note' }, L('acct.linkHow', { site: siteName() })),
        h('p', { class: 'acct-note' }, privacyLink()));
    }

    function linkPanel() {
      const { state } = linking;
      const waiting = state === 'pending';
      const lead = !waiting ? (state === 'denied' ? 'acct.linkDenied' : 'acct.linkExpired')
        : linking.opened ? 'acct.linkWaiting' : 'acct.linkHow';
      return h('div', { class: 'acct-out acct-link' },
        h('p', { class: 'acct-lead' }, L(lead, { site: siteName() })),
        waiting ? h('div', { class: 'acct-code', 'aria-label': L('acct.linkCode') }, linking.userCode) : null,
        waiting && linking.closed ? h('p', { class: 'acct-note', role: 'status' }, L('acct.linkClosed')) : null,
        h('div', { class: 'acct-providers' },
          waiting ? h('button', { class: 'btn primary acct-provider', onclick: () => openSite() }, L(sheet() ? 'acct.linkContinue' : 'acct.linkBrowser')) : null,
          waiting ? null : h('button', { class: 'btn primary acct-provider', onclick: () => startLink(linking.provider) }, L('acct.linkAgain')),
          h('button', { class: 'btn acct-provider', onclick: () => endLink() }, L('acct.linkCancel'))),
        waiting ? h('p', { class: 'acct-note' }, L('acct.linkCheck')) : null);
    }

    /** iOS: the website opens in Apple's sign-in sheet over the app. */
    const sheet = () => ctx.platform.capabilities.signInSheet ?? null;

    /**
     * Links the app to an account: a code, the sign-in with the provider
     * tapped (the website offers the others too), the approval of the code on
     * the website, and asking after the code until it is answered or runs out.
     */
    async function startLink(provider) {
      endLink(false);
      let started;
      try { started = await account.startLink(); } catch (err) { shell.notify(L('acct.linkFailed', { why: err.message }), 'error'); return; }
      // Straight to the provider's sign-in, which comes back to the page that
      // approves the code.
      const back = `/link?code=${started.user_code}${sheet() ? '&sheet=1' : ''}`;
      const mine = {
        state: 'pending', provider, userCode: started.user_code, deviceCode: started.device_code,
        url: account.signInUrl(provider, back), timer: null, opened: false, closed: false, ends: Date.now() + started.expires_in * 1000,
      };
      linking = mine;
      paint();
      const ask = async () => {
        if (linking !== mine) return;
        let status;
        try {
          status = Date.now() > mine.ends ? 'expired' : await account.pollLink(mine.deviceCode);
        } catch (err) {
          // Offline for a moment (fetch's TypeError) is waited out; anything
          // else the site said ends the attempt, and is said.
          if (!(err instanceof TypeError)) { endLink(); shell.notify(L('acct.linkFailed', { why: err.message }), 'error'); return; }
          status = 'pending';
        }
        if (linking !== mine) return;
        if (status === 'pending') { mine.timer = setTimeout(ask, started.interval * 1000); return; }
        closeSheet();
        if (status === 'approved') {
          linking = null;
          paint();
          shell.refreshCommands();
          shell.notify(L('acct.linkDone', { name: account.member?.name ?? '' }));
          return;
        }
        mine.state = status;
        paint();
      };
      mine.timer = setTimeout(ask, started.interval * 1000);
      // In the sheet at once; in the browser on the reader's tap, since that
      // leaves the app.
      if (sheet()) openSite();
    }

    /** The website with the code: Apple's sheet on iOS, the browser elsewhere. */
    function openSite() {
      const mine = linking;
      if (!mine) return;
      const said = (err) => shell.notify(L('acct.linkFailed', { why: String(err?.message ?? err) }), 'error');
      mine.opened = true; mine.closed = false;
      paint();
      if (sheet()) {
        // The sheet closing decides nothing (the site's answer to the code
        // does); closed by the reader, it is said, and Continue opens it again.
        sheet().open(mine.url).then((answer) => {
          if (linking !== mine || mine.state !== 'pending' || answer?.closed === 'callback') return;
          mine.closed = true;
          paint();
        }, said);
        return;
      }
      const { openExternal } = ctx.platform.capabilities;
      if (!openExternal) throw new Error('account: this app cannot open the website (no openExternal)');
      Promise.resolve(openExternal(mine.url)).catch(said);
    }

    function closeSheet() {
      ctx.platform.capabilities.signInSheet?.close().catch((err) => console.warn('account: the sign-in sheet did not close:', err));
    }

    function endLink(repaint = true) {
      if (!linking) return;
      clearTimeout(linking.timer);
      linking = null;
      closeSheet();
      if (repaint) paint();
    }

    // ------------------------------------------- the website: approve an app

    /** The answer given on this page, once given. */
    let linkAnswer = null;

    function paintLink() {
      if (!linkEl) return;
      const body = h('div', { class: 'acct-out acct-link' });
      fill(linkEl, h('section', { class: 'doc account' }, h('h1', {}, L('doc.link')), body));
      const shown = linkCode.length === 8 ? `${linkCode.slice(0, 4)}-${linkCode.slice(4)}` : '';
      if (linkAnswer) {
        fill(body, h('p', { class: 'acct-lead' }, L(linkAnswer === 'approved' ? 'link.approved' : 'link.denied')));
        return;
      }
      if (!shown) { fill(body, h('p', { class: 'acct-lead' }, L('link.noCode'))); return; }
      const member = account.member;
      if (!member) {
        const back = `/link?code=${shown}${linkInSheet ? '&sheet=1' : ''}`;
        fill(body,
          h('p', { class: 'acct-lead' }, L('link.signInFirst')),
          h('div', { class: 'acct-code' }, shown),
          account.providers.length
            ? h('div', { class: 'acct-providers' }, account.providers.map((provider) => h('a', {
              class: 'btn acct-provider', href: account.signInUrl(provider, back), rel: 'nofollow',
            }, providerMark(provider), L('acct.signInWith', { name: PROVIDER_NAMES[provider] ?? provider }))))
            : h('p', { class: 'acct-note' }, L('acct.noneOffered')));
        return;
      }
      fill(body, h('p', { class: 'acct-note' }, L('acct.loading')));
      account.linkRequest(shown).then((asking) => {
        if (!linkEl || linkAnswer) return;
        const answer = async (approve) => {
          try { await account.answerLink(shown, approve); } catch (err) { shell.notify(err.message, 'error'); paintLink(); return; }
          linkAnswer = approve ? 'approved' : 'denied';
          window.history.replaceState(window.history.state, '', '/');
          paintLink();
          // In the app's sign-in sheet: this address ends the sheet, and the
          // reader is back in the app.
          if (linkInSheet) window.location.href = 'laisiangtho://linked';
        };
        fill(body,
          h('div', { class: 'acct-who' }, avatar(member, 'acct-avatar'),
            h('div', { class: 'acct-names' }, h('div', { class: 'acct-name' }, member.name), member.email ? h('div', { class: 'acct-email' }, member.email) : null)),
          h('p', { class: 'acct-lead' }, L('link.asks', { device: L(`acct.device.${asking.device}`) })),
          h('div', { class: 'acct-code' }, asking.code),
          h('p', { class: 'acct-note' }, L('link.check')),
          h('div', { class: 'acct-providers' },
            h('button', { class: 'btn primary acct-provider', onclick: () => answer(true) }, L('link.approve')),
            h('button', { class: 'btn acct-provider', onclick: () => answer(false) }, L('link.deny'))));
      }).catch((err) => {
        if (!linkEl) return;
        fill(body, h('p', { class: 'acct-lead' }, err.code === 'not_found' ? L('link.gone') : err.message));
      });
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
          // Adding a provider is a sign-in on the website; an app has none.
          ...(account.app ? [] : account.providers.filter((p) => !member.providers.includes(p))).map((p) => h('a', {
            class: 'btn small', href: account.signInUrl(p, returnTo()), rel: 'nofollow',
          }, L('acct.link', { name: PROVIDER_NAMES[p] ?? p })))),
        h('h2', {}, L('acct.devices')),
        h('div', { class: 'acct-devices' }, h('p', { class: 'acct-note' }, L('acct.loading'))),
        h('div', { class: 'acct-actions' },
          h('button', { class: 'btn', onclick: () => signOut() }, icon('logout'), L('acct.signOut')),
          h('span', { class: 'acct-note' }, privacyLink())));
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
