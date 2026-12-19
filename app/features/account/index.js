/**
 * The reader's account: signing in with Google, GitHub or Apple on the
 * website, what is kept about them, the apps linked to the account, the
 * messages they sent and the answers, and deleting the account. Admins and
 * owners find the members, the Inbox and the site's settings in the
 * Workspace (features/workspace).
 *
 * Reading needs no account, and a build that has no site to talk to
 * (`ctx.account.available` false) gets none of this: no page, no button, no
 * row. When the site is there, the feature contributes:
 *
 *   doc `account`      the page: sign in, or who is signed in, devices,
 *                      messages, the way to the Workspace (admins)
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
import { PROVIDER_NAMES, mark, onAppSignIn, providerLinks } from '../../shell/signin.js';
import { h, fill } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { L, when as dates } from '../../shell/i18n.js';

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
  test_account: 'test.noProvider',
  invite_unknown: 'invite.unknown',
  invite_used: 'invite.used',
  invite_expired: 'invite.expired',
};

/** The app in the stores (README.md links the same). */
const STORES = Object.freeze({
  apple: 'https://apps.apple.com/app/lai-siangtho/id600127635',
  play: 'https://play.google.com/store/apps/details?id=com.laisiangtho.bible',
});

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

    // The website's `?invite=<code>`: an invite to the site, by email or a
    // link (worker/routes/invites.js). Read once and taken off the address;
    // its page says who asks, and takes it by signing in, or at once for
    // someone signed in already.
    const inviteQuery = new URLSearchParams(window.location.search);
    const inviteCode = account.app ? '' : (inviteQuery.get('invite') ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
    let inviteEl = null;
    /** What the site said of the invite, once asked; `taken` once taken here. */
    let inviteSeen = null;
    if (inviteCode) {
      inviteQuery.delete('invite');
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${inviteQuery.size ? `?${inviteQuery}` : ''}${window.location.hash}`);
      registry.doc({
        id: 'invite',
        title: L('doc.invite'),
        icon: 'mail',
        mount(el) {
          inviteEl = el;
          paintInvite();
          const off = account.onChange(() => paintInvite());
          return () => { off(); inviteEl = null; };
        },
      });
      account.invite.show(inviteCode)
        .then((answer) => { inviteSeen = answer.invite; })
        .catch((err) => { inviteSeen = { state: err.status === 404 ? 'unknown' : 'error', why: err.message }; })
        .finally(() => paintInvite());
      shell.whenReady(() => shell.openDoc('invite'));
    }

    /** The invite page: who asks, at which level; signing in, or taking it. */
    function paintInvite() {
      if (!inviteEl) return;
      const card = h('div', { class: 'link-card invite-card' });
      fill(inviteEl, h('section', { class: 'doc account link' }, h('h1', {}, L('doc.invite')), card));
      const seen = inviteSeen;
      const head = (lead, done = false) => [
        h('div', { class: `link-mark${done ? ' is-done' : ''}`, 'aria-hidden': 'true' }, icon(done ? 'check' : 'mail')),
        h('h2', {}, L('invite.title')),
        h('p', { class: 'link-lead' }, lead),
      ];
      if (!seen) { fill(card, head(L('invite.checking'))); return; }
      if (seen.state === 'taken') {
        fill(card, head(L('invite.welcome', { name: account.member?.name ?? '' }), true),
          h('button', { type: 'button', class: 'btn primary', onclick: () => shell.openDoc('account') }, L('doc.account')));
        return;
      }
      if (seen.state !== 'open') {
        const why = { used: 'invite.used', expired: 'invite.expired', unknown: 'invite.unknown' }[seen.state];
        fill(card, head(why ? L(why) : L('acct.cannotReach', { why: seen.why ?? '' })));
        return;
      }
      const lead = L(seen.role === 'admin' ? 'invite.asksAdmin' : 'invite.asks', { name: seen.by ?? L('app.name') });
      const member = account.member;
      if (!member) {
        fill(card, head(lead),
          h('p', { class: 'acct-note' }, L('invite.sentTo', { email: seen.email })),
          account.providers.length
            ? providerLinks(account, { back: '/?doc=account', L, invite: inviteCode })
            : h('p', { class: 'acct-note' }, L('acct.noneOffered')),
          h('p', { class: 'acct-note' }, L('invite.anyAccount')));
        return;
      }
      const result = h('p', { class: 'link-result', role: 'alert' });
      const take = h('button', { type: 'button', class: 'btn primary' }, L('invite.take', { name: member.name }));
      take.addEventListener('click', async () => {
        take.disabled = true;
        try {
          await account.invite.accept(inviteCode);
          inviteSeen = { ...seen, state: 'taken' };
          await account.refresh();
          paintInvite();
        } catch (err) {
          take.disabled = false;
          result.textContent = err.message;
        }
      });
      fill(card, head(lead), h('p', { class: 'acct-note' }, L('invite.signedIn', { name: member.name })), take, result);
    }

    // Signed in as a test account (worker/routes/members.js, act): said where
    // the member is always shown, never over the reading. A thin line across
    // the top of the window; the account button marked, its menu the way
    // back (shell/chrome.js); on the Account page, a card (signedIn). The
    // phone marks its More tab the same way (shell/phone.js).
    const paintActing = () => {
      document.body.classList.toggle('is-acting', Boolean(account.member?.acting));
    };
    /** Back to one's own account, said when done. */
    async function goBack(button) {
      const was = account.member?.acting?.name ?? '';
      if (button) button.disabled = true;
      try {
        await account.goBack();
        shell.notify(L('test.backDone', { name: account.member?.name ?? was }));
      } catch (err) {
        if (button) button.disabled = false;
        shell.notify(err.message, 'error');
      }
    }

    // The member changes in place (a test account signed in as, and back):
    // the ribbon's mark and the commands follow at once.
    let lastId = null;
    account.onChange((member) => {
      paintActing();
      const id = member?.id ?? null;
      if (id !== lastId) { lastId = id; shell.whenReady(() => shell.refreshCommands()); }
    });

    // What the site sent back: `?doc=account` reopens the page after a
    // sign-in, `?account=<code>` says why one did not end in a member. Both
    // are read once and taken off the address.
    const query = new URLSearchParams(window.location.search);
    const failed = query.get('account');
    const missing = query.get('missing');
    // The website's /account (the privacy page's way to deleting one) opens it too.
    const reopen = query.get('doc') === 'account' || (!account.app && window.location.pathname === '/account');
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
        member ? signedIn(member) : [signedOut(), stores()]));
    }

    /**
     * The app in the stores, from the website and the desktop app: the
     * account is the same in all of them. An app on a phone is already
     * there, and neither store wants the other named in it. The device's
     * own store first.
     */
    function stores() {
      const os = ctx.platform?.os;
      if (os === 'ios' || os === 'android') return null;
      const android = /Android/.test(navigator.userAgent);
      const links = [
        ['apple', STORES.apple, L('acct.storeApple'), 'App Store'],
        ['play', STORES.play, L('acct.storePlay'), 'Google Play'],
      ].map(([id, href, small, name]) => h('a', { class: `acct-store is-${id}`, href, target: '_blank', rel: 'noopener' },
        mark(id), h('span', {}, h('small', {}, small), h('b', {}, name))));
      return h('div', { class: 'acct-stores' },
        h('h2', {}, L('acct.stores')),
        h('p', { class: 'acct-note' }, L('acct.storesWhy')),
        h('div', { class: 'acct-store-row' }, android ? links.reverse() : links));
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

    /**
     * The member's notes on every device (services/sync.js): what is kept,
     * when it was last synced, what is waiting, and a button to sync now.
     * The line follows the engine while the page is shown.
     */
    function syncPanel(member) {
      const { sync } = ctx;
      const line = h('p', { class: 'acct-note acct-sync-line', role: 'status' });
      const now = h('button', { type: 'button', class: 'btn small', onclick: () => sync.run() }, icon('sync'), L('sync.now'));
      // A record too long for the site to take, named as the reader knows it.
      const NAMES = { ink: 'cmd.ink', cards: 'doc.cards', board: 'doc.board', projects: 'doc.projects', memory: 'doc.memory', plan: 'pane.plan', reading: 'pane.plan', guide: 'pane.guide' };
      const over = h('p', { class: 'acct-note acct-sync-over', hidden: true });
      const paint = (state) => {
        const text = member.acting ? L('sync.acting')
          : state.status === 'syncing' ? L('sync.syncing')
            : state.status === 'failed' ? (state.waiting ? L('sync.failed', { n: state.waiting }) : L('sync.failedNone'))
              : state.at ? L('sync.last', { when: dates.ago(state.at) }) : L('sync.never');
        line.textContent = text;
        line.dataset.status = member.acting ? 'off' : state.status;
        now.disabled = Boolean(member.acting) || state.status === 'syncing';
        const large = member.acting ? [] : (state.tooLarge ?? []);
        over.hidden = large.length === 0;
        over.textContent = large.map((item) => L('sync.tooLarge', { what: NAMES[item.id] ? L(NAMES[item.id]) : item.id })).join(' ');
      };
      paint(sync.state);
      const stop = sync.onChange((state) => { if (line.isConnected) paint(state); else stop(); });
      return h('div', { class: 'acct-sync' },
        h('h2', {}, L('sync.title')),
        h('p', { class: 'acct-note' }, L('sync.what')),
        h('div', { class: 'acct-row' }, line, now),
        over);
    }

    function signedIn(member) {
      const back = member.acting ? h('button', { type: 'button', class: 'btn small' }, icon('undo'), L('test.backTo', { name: member.acting.name })) : null;
      back?.addEventListener('click', () => goBack(back));
      const panel = h('div', { class: 'acct-in' },
        member.acting ? h('div', { class: 'acct-acting' },
          h('span', { class: 'acct-acting-dot', 'aria-hidden': 'true' }),
          h('span', { class: 'acct-acting-text' }, h('b', {}, L('test.actingAs', { name: member.name })), h('small', {}, L('test.actingNote'))),
          back) : null,
        h('div', { class: 'acct-who' },
          avatar(member, 'acct-avatar'),
          h('div', { class: 'acct-names' },
            h('div', { class: 'acct-name' }, member.name),
            member.email ? h('div', { class: 'acct-email' }, member.email) : null,
            h('div', { class: 'acct-role' }, L(`acct.role.${member.role}`)))),
        // Signed in as a test account: no provider is added to it.
        member.acting ? null : h('div', { class: 'acct-row' },
          h('span', {}, L('acct.signsInWith', { names: member.providers.map((p) => PROVIDER_NAMES[p] ?? p).join(', ') })),
          // Adding a provider is a sign-in on the website; an app has none.
          ...(account.app ? [] : account.providers.filter((p) => !member.providers.includes(p))).map((p) => h('a', {
            class: 'btn small', href: account.signInUrl(p, returnTo()), rel: 'nofollow',
          }, L('acct.link', { name: PROVIDER_NAMES[p] ?? p })))),
        // Members, the Inbox and the site's settings are the Workspace's.
        member.role === 'admin' || member.role === 'owner'
          ? h('button', { type: 'button', class: 'acct-workspace', onclick: () => shell.openDoc('workspace') },
            icon('briefcase'), h('span', {}, L('acct.openWorkspace')),
            member.unread ? h('span', { class: 'wk-badge' }, member.unread > 99 ? '99+' : String(member.unread)) : null, icon('chev'))
          : null,
        syncPanel(member),
        h('h2', {}, L('acct.devices')),
        h('div', { class: 'acct-devices' }, h('p', { class: 'acct-note' }, L('acct.loading'))),
        h('h2', {}, L('acct.messages')),
        h('div', { class: 'acct-messages' }, h('p', { class: 'acct-note' }, L('acct.loading'))),
        h('div', { class: 'acct-corrections' }),
        h('div', { class: 'acct-actions' },
          h('button', { class: 'btn', onclick: () => signOut() }, icon('logout'), L('acct.signOut')),
          h('span', { class: 'acct-note' }, privacyLink())),
        stores(),
        // Signed in as a test account: it is removed from Members, not from here.
        member.acting ? null : deletion(member));
      fillDevices(panel.querySelector('.acct-devices'));
      fillMessages(panel.querySelector('.acct-messages'), member);
      fillCorrections(panel.querySelector('.acct-corrections'));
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

    /**
     * What the member sent through the contact form, newest first, each with
     * its state and the answer, if one came. Shown, the answers are read.
     */
    async function fillMessages(el, member) {
      const write = h('button', { type: 'button', class: 'btn small', onclick: () => shell.openDoc('contact') }, icon('mail'), L('acct.writeToUs'));
      let list;
      try { list = await account.myMessages(); } catch (err) { fill(el, h('p', { class: 'acct-note' }, err.message)); return; }
      if (!list.length) { fill(el, h('p', { class: 'acct-note' }, L('acct.noMessages')), write); return; }
      fill(el, h('ul', { class: 'acct-list acct-sent' }, list.map((m) => h('li', { class: m.unseen ? 'is-unseen' : '' },
        h('div', { class: 'acct-item' },
          h('span', { class: 'acct-sub' }, [L(`contact.kind.${m.kind}`), dates.date(m.created_at * 1000), L(`acct.msgState.${m.status}`)].join(' · ')),
          h('p', { class: 'acct-sent-body' }, m.body),
          m.answer ? h('div', { class: 'acct-answer' },
            h('span', { class: 'acct-sub' }, L('acct.answered', { when: dates.date(m.answered_at * 1000) })),
            h('p', {}, m.answer)) : null)))), write);
      if (member.answers || list.some((m) => m.unseen)) account.seenMessages().catch((err) => console.warn('account: answers not marked read:', err));
    }

    /**
     * Corrections the member suggested, with what became of each and the
     * note that came with the answer; a new one can be taken back. Shown
     * once there are any.
     */
    async function fillCorrections(el) {
      let list;
      try { list = (await account.corrections.mine()).corrections; } catch { return; }
      if (!list.length) { fill(el); return; }
      const draw = () => fill(el, h('h2', {}, L('cor.yours')),
        h('ul', { class: 'acct-list acct-sent' }, list.map((c) => h('li', { class: `acct-correction is-${c.status}` },
          h('div', { class: 'acct-item' },
            h('span', { class: 'acct-sub' }, [shell.workspace.refLabel(c.book, c.chapter, c.verse, null), c.translation, L(`cor.kind.${c.kind}`), dates.date(c.created_at * 1000), L(`cor.status.${c.status}`)].join(' · ')),
            h('p', { class: 'acct-sent-body' }, c.suggested),
            c.review_note ? h('div', { class: 'acct-answer' }, h('span', { class: 'acct-sub' }, L(`cor.status.${c.status}`)), h('p', {}, c.review_note)) : null,
            c.status === 'new' ? h('button', { type: 'button', class: 'btn small', onclick: async () => {
              try { await account.corrections.withdraw(c.id); list = list.filter((x) => x.id !== c.id); draw(); } catch (err) { shell.notify(err.message, 'error'); }
            } }, L('cor.withdraw')) : null)))));
      draw();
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

