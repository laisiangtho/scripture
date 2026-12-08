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
import { PROVIDER_NAMES, onAppSignIn, providerLinks } from '../../shell/signin.js';
import { h, fill } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { L, when as dates } from '../../shell/i18n.js';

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

    /** The sign-in card: the same on the Account page, the phone's More and the approve page. */
    function signedOut() {
      return h('div', { class: 'acct-out signin-card' },
        h('strong', {}, L('acct.signIn')),
        h('p', {}, L('acct.why')),
        account.providers.length
          ? providerLinks(account, { back: returnTo(), L })
          : h('p', { class: 'acct-note' }, L('acct.noneOffered')),
        h('p', { class: 'acct-note' }, privacyLink()));
    }

    // ------------------------------------------------- an app: link by code

    /** The link under way: its dialog, and whether it is still wanted. */
    let linking = null;
    /** iOS: the website opens in Apple's sign-in sheet over the app. */
    const sheet = () => ctx.platform.capabilities.signInSheet ?? null;
    const closeSheet = () => { sheet()?.close().catch((err) => console.warn('account: the sign-in sheet did not close:', err)); };

    /**
     * Links the app to an account: a code, the sign-in with the provider
     * tapped (the website offers the others too), the approval of the code on
     * the website, and asking after the code until it is answered or runs out.
     * All of it in one dialog over the app.
     */
    async function linkApp(provider) {
      if (linking) return;
      const mine = { open: true };
      linking = mine;
      const status = h('p', { class: 'signin-status', role: 'status' }, L('acct.linkGetting'));
      const code = h('p', { class: 'signin-code', 'aria-label': L('acct.linkCode') });
      const go = h('button', { type: 'button', class: 'signin-go', disabled: true }, L(sheet() ? 'acct.linkContinue' : 'acct.linkBrowser'));
      const cancel = h('button', { type: 'button', class: 'signin-cancel' }, L('acct.linkCancel'));
      const dialog = h('div', { class: 'signin-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'signin-title' },
        h('div', { class: 'signin-box' },
          h('h2', { id: 'signin-title' }, L('acct.signIn')),
          h('p', {}, L('acct.linkHow', { site: siteName() })),
          code, go, status, cancel));
      const close = () => {
        if (!mine.open) return;
        mine.open = false;
        linking = null;
        dialog.remove();
        closeSheet();
      };
      cancel.addEventListener('click', close);
      dialog.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
      document.body.append(dialog);
      cancel.focus();
      /** The attempt is over, with why; the dialog stays to say it. */
      const over = (text) => { closeSheet(); status.textContent = text; go.disabled = true; };
      try {
        const started = await account.startLink();
        if (!mine.open) return;
        code.textContent = started.user_code;
        status.textContent = '';
        // Straight to the provider's sign-in, which comes back to the page
        // that approves the code.
        const back = `/link?code=${started.user_code}${sheet() ? '&sheet=1' : ''}`;
        const url = account.signInUrl(provider, back);
        // On iOS the website opens in Apple's sign-in sheet over the app, at
        // once; elsewhere in the browser, on the reader's tap.
        const begin = () => {
          status.textContent = L('acct.linkWaiting');
          if (sheet()) {
            sheet().open(url).then((answer) => {
              if (mine.open && answer?.closed !== 'callback') status.textContent = L('acct.linkClosed');
            }, (err) => { if (mine.open) status.textContent = String(err?.message ?? err); });
            return;
          }
          const { openExternal } = ctx.platform.capabilities;
          if (!openExternal) throw new Error('account: this app cannot open the website (no openExternal)');
          Promise.resolve(openExternal(url)).catch((err) => { if (mine.open) status.textContent = String(err?.message ?? err); });
        };
        go.disabled = false;
        go.addEventListener('click', begin);
        if (sheet()) begin();
        const until = Date.now() + started.expires_in * 1000;
        while (mine.open && Date.now() < until) {
          await new Promise((resolve) => { setTimeout(resolve, started.interval * 1000); });
          if (!mine.open) return;
          let answer;
          try {
            answer = await account.pollLink(started.device_code);
          } catch (err) {
            // Offline for a moment (fetch's TypeError) is waited out; anything
            // else the site said ends the attempt, and is said.
            if (err instanceof TypeError) continue;
            throw err;
          }
          if (answer === 'pending') continue;
          if (answer === 'approved') {
            close();
            paint();
            shell.refreshCommands();
            shell.notify(L('acct.linkDone', { name: account.member?.name ?? '' }));
            return;
          }
          over(L(answer === 'denied' ? 'acct.linkDenied' : 'acct.linkExpired'));
          return;
        }
        if (mine.open) over(L('acct.linkExpired'));
      } catch (err) {
        if (mine.open) over(err.message);
      }
    }
    onAppSignIn(linkApp);

    // ------------------------------------------- the website: approve an app

    function paintLink() {
      if (!linkEl) return;
      const card = h('div', { class: 'link-card' });
      fill(linkEl, h('section', { class: 'doc account link' }, h('h1', {}, L('doc.link')), card));
      const shown = linkCode.length === 8 ? `${linkCode.slice(0, 4)}-${linkCode.slice(4)}` : '';
      const member = account.member;
      if (!member) {
        fill(card,
          h('div', { class: 'link-mark', 'aria-hidden': 'true' }, icon('phone')),
          h('h2', {}, L('doc.link')),
          h('p', { class: 'link-lead' }, L('link.signInFirst')),
          shown ? h('p', { class: 'link-code-still' }, h('span', {}, L('link.codeShown')), h('b', {}, shown)) : null,
          account.providers.length
            ? providerLinks(account, { back: `/link${shown ? `?code=${shown}${linkInSheet ? '&sheet=1' : ''}` : ''}`, L })
            : h('p', { class: 'acct-note' }, L('acct.noneOffered')));
        return;
      }

      const field = h('input', {
        type: 'text', class: 'link-code-field', value: shown, maxlength: 9, autocomplete: 'off', autocapitalize: 'characters',
        spellcheck: 'false', placeholder: 'ABCD-EFGH', 'aria-label': L('link.codeShown'),
      });
      const asking = h('div', { class: 'link-asking', role: 'status' });
      const result = h('p', { class: 'link-result', role: 'alert' });
      const approve = h('button', { type: 'button', class: 'btn primary link-approve', disabled: true }, L('link.approve'));
      const deny = h('button', { type: 'button', class: 'btn link-deny', disabled: true }, L('link.deny'));
      /** The code checked last, ready to answer. */
      let ready = '';
      const check = async () => {
        const code = field.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
        ready = '';
        approve.disabled = deny.disabled = true;
        result.textContent = '';
        fill(asking);
        if (code.length !== 8) return;
        fill(asking, h('p', { class: 'acct-note' }, L('link.checking')));
        try {
          const ask = await account.linkRequest(code);
          ready = code;
          fill(asking,
            h('div', { class: 'link-device' },
              h('span', { class: 'link-device-icon', 'aria-hidden': 'true' }, icon('phone')),
              h('p', {}, h('strong', {}, L(`acct.device.${ask.device}`)), ' ', L('link.asks', { name: member.name }))),
            h('p', { class: 'acct-note link-warn' }, L('link.check')));
          approve.disabled = deny.disabled = false;
        } catch (err) {
          fill(asking);
          result.textContent = err.code === 'not_found' ? L('link.gone') : err.message;
        }
      };
      field.addEventListener('input', () => {
        // Written as the app shows it: four, a dash, four.
        const raw = field.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
        field.value = raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
        if (raw.length === 8) check();
        else { ready = ''; approve.disabled = deny.disabled = true; fill(asking); }
      });
      const answer = async (yes) => {
        if (!ready) return;
        approve.disabled = deny.disabled = field.disabled = true;
        try {
          await account.answerLink(ready, yes);
          // In the app's sign-in sheet: the app's own address ends the sheet,
          // and the reader is back in the app.
          if (linkInSheet) { window.location.assign(`laisiangtho://linked?approved=${yes ? 1 : 0}`); return; }
          window.history.replaceState(window.history.state, '', '/');
          fill(card,
            h('div', { class: `link-mark${yes ? ' is-done' : ''}`, 'aria-hidden': 'true' }, icon(yes ? 'check' : 'x')),
            h('h2', {}, L(yes ? 'link.linked' : 'link.cancelled')),
            h('p', { class: 'link-lead' }, yes ? L('link.approved', { name: member.name }) : L('link.denied')),
            h('p', { class: 'acct-note' }, L('link.listed')));
        } catch (err) {
          field.disabled = false;
          result.textContent = err.message;
        }
      };
      approve.addEventListener('click', () => answer(true));
      deny.addEventListener('click', () => answer(false));
      fill(card,
        h('p', { class: 'link-who' }, avatar(member, 'acct-avatar small'), h('span', {}, L('link.signedInAs', { name: member.name }))),
        h('h2', {}, L('doc.link')),
        h('label', { class: 'link-code' }, h('span', {}, L('link.codeShown')), field),
        asking,
        h('div', { class: 'link-actions' }, approve, deny),
        result);
      if (shown) check();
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
          h('span', { class: 'acct-note' }, privacyLink())),
        deletion(member));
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

    /**
     * Deleting the account, behind the account's email typed out (DELETE for
     * one without), never more than two taps from the page: both stores ask
     * it of an app that makes accounts.
     */
    function deletion(member) {
      const expected = member.email ?? 'DELETE';
      const field = h('input', { type: 'text', class: 'acct-delete-field', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': 'acct-delete-help' });
      const go = h('button', { type: 'submit', class: 'btn danger', disabled: true }, L('acct.delete'));
      const result = h('p', { class: 'acct-delete-result', role: 'alert' });
      field.addEventListener('input', () => { go.disabled = field.value.trim().toLowerCase() !== expected.toLowerCase(); });
      const form = h('form', { class: 'acct-delete-form' },
        h('p', { id: 'acct-delete-help', class: 'acct-note' }, L('acct.deleteBody')),
        h('label', { class: 'acct-delete-label' }, h('span', {}, L('acct.deleteType', { text: expected })), field),
        go,
        result);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        go.disabled = field.disabled = true;
        result.textContent = '';
        try {
          await account.deleteAccount(field.value.trim());
          shell.notify(L('acct.deleted'));
        } catch (err) {
          go.disabled = field.disabled = false;
          result.textContent = err.message;
        }
      });
      return h('details', { class: 'acct-delete' }, h('summary', {}, L('acct.delete')), form);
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

