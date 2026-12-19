/**
 * The reader's account on the website (docs/accounts.md): who is signed in,
 * which providers the site offers, linked devices, and for admins the
 * members. Pure fetch against `/api`, so it runs in the web build as it is;
 * a build served from elsewhere (the desktop app, a phone) reaches the site
 * through the `apiBase` the platform gives it.
 *
 * Nothing here is cached beyond the member last seen: `refresh()` asks
 * again, and every change goes through the API and then asks again, so what
 * the app shows is what the server holds. An API error is surfaced with its
 * code and message, never swallowed.
 *
 * The web build is signed in by the site's cookie. An app (desktop, phone) is
 * not a page of the site and gets no cookie: it is linked to an account
 * instead (worker/routes/link.js). It shows a code, the reader approves the
 * code on the website, and the site hands the app a session token of its
 * own, which the app keeps (`tokens`) and sends with every request. Removing
 * the device on the Account page, or signing out in the app, ends it.
 *
 * `available` is false when the build has no site to talk to (the API
 * answers `unavailable`, or there is no `apiBase` and no same-origin site):
 * the account feature then registers nothing, and the app is as it was.
 */

/**
 * @typedef {{ id: number, name: string, email: string | null, avatar_url: string | null,
 *             role: 'member' | 'admin' | 'owner', providers: string[],
 *             answers?: number, unread?: number }} Member
 *        answers: answers to their messages not read yet; unread: for admins,
 *        messages in the Inbox not opened yet.
 * @typedef {{ id: number, device: string, created_at: number, expires_at: number }} Device
 */

export class AccountError extends Error {
  /** @param {string} code @param {string} message @param {number} status */
  constructor(code, message, status) {
    super(message);
    this.name = 'AccountError';
    this.code = code;
    this.status = status;
  }
}

/** Where an app keeps its session token. */
const TOKEN_KEY = 'laisiangtho:app-token';

/**
 * The app's session token, kept in the webview's own storage, which the
 * system keeps for the app alone. Not part of the reader's library: it is
 * never exported or backed up with it.
 *
 * @param {Storage} [storage]
 * @returns {{ get(): string | null, set(token: string): void, clear(): void,
 *            getBack(): string | null, setBack(token: string): void, clearBack(): void }}
 */
export function tokenStore(storage = globalThis.localStorage) {
  if (!storage) throw new Error('account: no storage to keep the app\'s session in');
  return Object.freeze({
    get: () => storage.getItem(TOKEN_KEY),
    set: (token) => storage.setItem(TOKEN_KEY, token),
    clear: () => storage.removeItem(TOKEN_KEY),
    // Signed in as a test account: the app's own token, to go back to.
    getBack: () => storage.getItem(`${TOKEN_KEY}:back`),
    setBack: (token) => storage.setItem(`${TOKEN_KEY}:back`, token),
    clearBack: () => storage.removeItem(`${TOKEN_KEY}:back`),
  });
}

/**
 * @param {{ apiBase?: string, fetch?: typeof fetch, appHeader?: string | null,
 *           tokens?: ReturnType<typeof tokenStore> | null }} [options]
 *        `apiBase`: the site's origin when the page is not served from it.
 *        `appHeader`: the value of `x-laisiangtho-app`, where the page sends
 *        it itself (an app's shell adds its own).
 *        `tokens`: given by an app; its presence is what makes this an app,
 *        signed in by a linked token and not by the site's cookie.
 */
const JSON_TYPE = Object.freeze({ 'content-type': 'application/json' });

export function createAccount({ apiBase = '', fetch: doFetch = globalThis.fetch?.bind(globalThis), appHeader = null, tokens = null } = {}) {
  if (typeof doFetch !== 'function') throw new Error('account: no fetch');
  /** @type {Member | null} */
  let member = null;
  /** @type {string[]} */
  let providers = [];
  let available = null;
  /** Whether the site's contact form takes messages, as last seen. */
  let contactOpen = false;
  /** Reading groups on the site (worker/routes/groups.js): off, chosen or everyone, as last seen. */
  let groupsOpen = 'off';
  let correctionsOpen = false;
  /** How the site's owners set counting (worker/lib/settings.js, usage.*), as last seen. */
  const USAGE_DEFAULT = Object.freeze({ counting: 'on', live: 'on', pulse: 60, staff: 'skipped' });
  let usage = USAGE_DEFAULT;
  const listeners = new Set();

  const url = (path) => `${apiBase}${path}`;
  const headers = (extra = {}) => ({ ...(appHeader ? { 'x-laisiangtho-app': appHeader } : {}), ...extra });

  /** @param {string} path @param {RequestInit} [init] */
  async function call(path, init = {}, { anonymous = false } = {}) {
    // A request that must not say who is asking (the daily count) goes
    // without the session: no token, no cookie.
    const token = anonymous ? null : (tokens?.get() ?? null);
    const res = await doFetch(url(path), tokens
      ? { ...init, headers: headers(init.headers), token }
      : { credentials: anonymous ? 'omit' : 'same-origin', ...init, headers: headers(init.headers) });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      // The site no longer knows the token (the device was removed, or the
      // year ran out): it is spent, and the app is signed out.
      if (res.status === 401 && token) tokens.clear();
      // A 404 that is not the API's own JSON is a host with no API at all:
      // a static copy of the build, or a file server. Named as such, so the
      // app can tell "no site" from "the site refused".
      if (res.status === 404 && !body?.error) throw new AccountError('unavailable', `No API at ${url(path)}`, 404);
      const err = body?.error ?? {};
      throw new AccountError(err.code ?? 'http', err.message ?? `${res.status} from ${path}`, res.status);
    }
    return body;
  }

  /** A write with a JSON body. @param {string} path @param {object} [data] */
  const send = (path, data = {}) => call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });

  const emit = () => { for (const fn of listeners) fn(member); };

  /**
   * Asks the site who is signed in and what it offers. A site with no
   * accounts, no API, or no network at all leaves `available` false and
   * says nothing: reading needs none of it. Only an answer the site did
   * give and the app cannot use is an error.
   */
  async function refresh() {
    try {
      const [site, me] = await Promise.all([call('/api/site'), call('/api/me')]);
      providers = Array.isArray(site.signin) ? site.signin : [];
      contactOpen = site.contact === true;
      groupsOpen = site.groups === 'chosen' || site.groups === 'everyone' ? site.groups : 'off';
      correctionsOpen = site.corrections === true;
      usage = site.usage && typeof site.usage === 'object' ? { ...USAGE_DEFAULT, ...site.usage } : USAGE_DEFAULT;
      member = me.member ?? null;
      // An app signed in as a test account whose 12 hours ran out: back to its own.
      if (!member && tokens?.getBack?.()) {
        tokens.set(/** @type {string} */ (tokens.getBack()));
        tokens.clearBack();
        member = (await call('/api/me')).member ?? null;
      }
      available = true;
    } catch (err) {
      const silent = (err instanceof AccountError && err.code === 'unavailable') || err instanceof TypeError;
      if (!silent) throw err;
      available = false; member = null; providers = []; contactOpen = false; groupsOpen = 'off'; correctionsOpen = false; usage = USAGE_DEFAULT;
    }
    emit();
    return member;
  }

  return Object.freeze({
    /** The member signed in, as last seen. */
    get member() { return member; },
    /** The providers the site offers, as last seen. */
    get providers() { return providers; },
    /** Whether the site's contact form takes messages. */
    get contactOpen() { return contactOpen; },
    /** Reading groups on the site: off, chosen or everyone. */
    get groupsOpen() { return groupsOpen; },
    /** Whether members may suggest corrections to a translation's text. */
    get correctionsOpen() { return correctionsOpen; },
    /** Notifications, and Web Push to this browser (worker/routes/notifications.js). */
    notifications: {
      list: (before) => call(`/api/notifications${before ? `?before=${before}` : ''}`),
      count: () => call('/api/notifications/count'),
      read: (upto) => send('/api/notifications/read', upto ? { upto } : {}),
      settings: () => call('/api/notifications/settings'),
      change: (data) => send('/api/notifications/settings', data),
      push: () => call('/api/push'),
      subscribe: (subscription, lang) => send('/api/push/subscribe', { ...subscription, ...(lang ? { lang } : {}) }),
      unsubscribe: (endpoint) => send('/api/push/unsubscribe', { endpoint }),
    },
    /** Corrections to a translation's text (worker/routes/corrections.js). */
    corrections: {
      suggest: (data) => send('/api/corrections', data),
      mine: () => call('/api/corrections/mine'),
      withdraw: (id) => send(`/api/corrections/${id}/withdraw`, {}),
      list: ({ status, translation, before } = {}) => {
        const q = new URLSearchParams();
        if (status) q.set('status', status);
        if (translation) q.set('translation', translation);
        if (before) q.set('before', String(before));
        const text = q.toString();
        return call(`/api/corrections${text ? `?${text}` : ''}`);
      },
      decide: (id, status, note) => send(`/api/corrections/${id}`, { status, ...(note ? { note } : {}) }),
      exportFor: (translation) => call(`/api/corrections/export?translation=${encodeURIComponent(translation)}`),
    },
    /** The member's own notes and marks on the site (worker/routes/sync.js). */
    sync: {
      pull: (since = 0) => call(`/api/sync?since=${since}`),
      push: (items) => send('/api/sync', { items }),
    },
    /** How counting is set for the site: { counting, live, pulse (seconds), staff }. */
    get usage() { return usage; },
    /** Whether the site has accounts at all; null before the first refresh. */
    get available() { return available; },
    refresh,
    /** @param {(member: Member | null) => void} fn */
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Where a page navigation starts a sign-in, coming back to `returnTo`. */
    signInUrl(provider, returnTo = '/', { invite = null, groupInvite = null } = {}) {
      if (!providers.includes(provider)) throw new AccountError('not_offered', `This site does not offer ${provider} sign-in`, 0);
      return url(`/api/auth/${provider}/start?return=${encodeURIComponent(returnTo)}${invite ? `&invite=${encodeURIComponent(invite)}` : ''}${groupInvite ? `&ginvite=${encodeURIComponent(groupInvite)}` : ''}`);
    },
    /** From a test account signed in as, back to one's own (worker/routes/auth.js). */
    async goBack() {
      if (tokens) {
        const back = tokens.getBack();
        if (!back) throw new AccountError('conflict', 'There is no account to go back to here.', 409);
        await call('/api/auth/back', { method: 'POST' }).catch((err) => console.warn('account: the test account\'s session did not end:', err));
        tokens.set(back);
        tokens.clearBack();
        return refresh();
      }
      await call('/api/auth/back', { method: 'POST' });
      return refresh();
    },
    /** An invite: what it is, before signing in; taken, once signed in (worker/routes/invites.js). */
    invite: {
      show: (code) => call(`/api/invites/${encodeURIComponent(code)}`, {}, { anonymous: true }),
      accept: (code) => send(`/api/invites/${encodeURIComponent(code)}/accept`, {}),
    },
    /** Test accounts and invites, for admins and owners (worker/routes/members.js). */
    testing: {
      add: (name, role) => send('/api/members/test', { name, ...(role ? { role } : {}) }),
      removeAll: () => send('/api/members/test/remove', {}),
      async signInAs(id) {
        const answer = await send(`/api/members/${id}/act`, {});
        // An app holds the test account's token, and keeps its own (the first, from one test account to another).
        if (tokens) {
          if (typeof answer?.token !== 'string') throw new AccountError('http', 'The site gave no session for the test account.', 500);
          if (!tokens.getBack()) tokens.setBack(/** @type {string} */ (tokens.get()));
          tokens.set(answer.token);
        }
        return refresh();
      },
      invites: () => call('/api/members/invites'),
      invite: (data) => send('/api/members/invites', data),
      send: (id) => send(`/api/members/invites/${id}/send`, {}),
      revoke: (id) => send(`/api/members/invites/${id}/revoke`, {}),
    },
    async signOut() {
      await call('/api/auth/signout', { method: 'POST' });
      // Signed in as a test account in an app: the app's own session ends too.
      const back = tokens?.getBack?.();
      if (back) {
        tokens.set(back);
        tokens.clearBack();
        await call('/api/auth/signout', { method: 'POST' }).catch((err) => console.warn('account: the app\'s own session did not end:', err));
      }
      tokens?.clear();
      member = null;
      emit();
    },
    /**
     * Deletes the account signed in, and everything the site keeps with it;
     * `confirm` is the account's email (DELETE for one without), as typed.
     * Every browser and app is signed out with it, this one too.
     */
    async deleteAccount(confirm) {
      await call('/api/account/delete', { method: 'POST', headers: JSON_TYPE, body: JSON.stringify({ confirm }) });
      tokens?.clear();
      member = null;
      emit();
    },
    /** Whether this is an app, signed in by linking and not by the site's cookie. */
    get app() { return tokens !== null; },
    /** An address of the site, for a link that leaves an app. */
    siteUrl(path = '/') { return url(path); },
    /**
     * An app asks for a code to show.
     * @returns {Promise<{ device_code: string, user_code: string, url: string, expires_in: number, interval: number }>}
     */
    async startLink() {
      if (!tokens) throw new AccountError('not_an_app', 'Only an app links itself; the website signs in directly', 0);
      return call('/api/link/start', { method: 'POST' });
    },
    /**
     * An app asks after its code. Approved: the token is kept and the member
     * read, and listeners hear of it.
     * @returns {Promise<'pending' | 'approved' | 'denied' | 'expired'>}
     */
    async pollLink(deviceCode) {
      if (!tokens) throw new AccountError('not_an_app', 'Only an app links itself; the website signs in directly', 0);
      const answer = await call('/api/link/poll', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device_code: deviceCode }) });
      if (answer.status === 'approved') {
        if (typeof answer.token !== 'string' || !answer.token) throw new AccountError('bad_answer', 'The site approved the app but sent no session', 0);
        tokens.set(answer.token);
        await refresh();
      }
      return answer.status;
    },
    /** The website, signed in: which device a code belongs to. */
    async linkRequest(code) { return call(`/api/link/code/${encodeURIComponent(code)}`); },
    /** The website, signed in: the member's answer to a code. */
    async answerLink(code, approve) {
      return call(`/api/link/code/${encodeURIComponent(code)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ approve: approve === true }) });
    },
    /** @returns {Promise<Device[]>} */
    async devices() { return (await call('/api/devices')).devices; },
    async removeDevice(id) { await call(`/api/devices/${id}/remove`, { method: 'POST' }); },
    /** Admins and owners. */
    async members(query = {}) {
      const params = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)]));
      const q = params.toString();
      return call(`/api/members${q ? `?${q}` : ''}`);
    },
    async changeMember(id, change) {
      return (await call(`/api/members/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(change) })).member;
    },
    async settings() { return (await call('/api/settings')).settings; },
    /**
     * A message through the contact form; anyone, signed in or not.
     * @param {{ kind: string, body: string, reply_to?: string, page?: string, lang: string, website?: string }} message
     */
    async sendMessage(message) {
      await call('/api/messages', { method: 'POST', headers: JSON_TYPE, body: JSON.stringify(message) });
    },
    /**
     * The day's count of use (worker/routes/usage.js), sent without the
     * session, so it cannot be told whose it is.
     * @param {object} counts  as features/usage gathers them
     */
    async ping(counts) {
      // keepalive: a top-up sent as the page is put away still arrives.
      await call('/api/ping', { method: 'POST', headers: JSON_TYPE, body: JSON.stringify(counts), keepalive: true }, { anonymous: true });
    },
    /**
     * What is in front, once a minute while the app is: with the sitting, a
     * random id held in memory for as long as the app is open. Sent without
     * the session, as the daily count is.
     * @param {{ view: string, sitting: string }} pulse
     */
    async pulse(pulse) {
      await call('/api/pulse', { method: 'POST', headers: JSON_TYPE, body: JSON.stringify(pulse) }, { anonymous: true });
    },
    /** Admins and owners: the statistics for the last `days` days. */
    async stats(days = 7) { return call(`/api/stats?days=${days}`); },
    /** Admins and owners: the totals worked out now, rather than at the hour. */
    async rollup() { return call('/api/stats/rollup', { method: 'POST' }); },
    /** Admins and owners: the last 30 minutes; reading now is a signal within `window` minutes. */
    async live(window = 3) { return call(`/api/live?window=${window}`); },
    /** The member's own messages, with the answers. */
    async myMessages() { return (await call('/api/messages')).messages; },
    /** The member has read the answers: the count goes. */
    async seenMessages() {
      await call('/api/messages/seen', { method: 'POST' });
      if (member?.answers) { member = { ...member, answers: 0 }; emit(); }
    },
    /** Admins and owners: the Inbox, a page of it. */
    async inbox(query = {}) {
      const params = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)]));
      const q = params.toString();
      return call(`/api/inbox${q ? `?${q}` : ''}`);
    },
    /** Admins and owners: a message's state, note or answer. */
    async markMessage(id, change) {
      return call(`/api/inbox/${id}`, { method: 'POST', headers: JSON_TYPE, body: JSON.stringify(change) });
    },
    async readAllMessages() { return call('/api/inbox/read', { method: 'POST' }); },
    async deleteMessage(id) { await call(`/api/inbox/${id}/delete`, { method: 'POST' }); },
    async setSetting(key, value) {
      return (await call('/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, value }) })).settings;
    },
    /** Reading groups (worker/routes/groups.js), each call as the site names it. */
    groups: Object.freeze({
      /** The member's groups; with `day`, whether each one's reading is read that day. */
      mine: (day) => call(`/api/groups${day ? `?day=${day}` : ''}`),
      start: (data) => send('/api/groups', data),
      /** The group; with `day`, who has read it, and with `from` too, the days the member read. */
      get: (id, day, from) => call(`/api/groups/${id}${day ? `?day=${day}${from ? `&from=${from}` : ''}` : ''}`),
      pin: (id, pin) => send(`/api/groups/${id}/pin`, { pin }),
      change: (id, data) => send(`/api/groups/${id}`, data),
      invite: (id, days) => send(`/api/groups/${id}/invite`, { days }),
      read: (id, day, read) => send(`/api/groups/${id}/read`, { day, read }),
      leave: (id) => send(`/api/groups/${id}/leave`),
      close: (id) => send(`/api/groups/${id}/close`),
      setRole: (id, uid, role) => send(`/api/groups/${id}/members/${uid}`, { role }),
      remove: (id, uid) => send(`/api/groups/${id}/members/${uid}/remove`),
      /** The latest messages; or those `after` one, or the page `before` one. */
      posts: (id, { after, before } = {}) => call(`/api/groups/${id}/posts${after ? `?after=${after}` : before ? `?before=${before}` : ''}`),
      seen: (id, upto) => send(`/api/groups/${id}/seen`, { upto }),
      write: (id, data) => send(`/api/groups/${id}/posts`, data),
      react: (id, pid, kind, on) => send(`/api/groups/${id}/posts/${pid}/react`, { kind, on }),
      /** Groups listed in Find a group, matching `q` if given. */
      find: (q) => call(`/api/groups/find${q ? `?q=${encodeURIComponent(q)}` : ''}`),
      listed: (id) => call(`/api/groups/open/${id}`),
      /** Join an open group, or ask to join one that asks; `withdraw` takes the asking back. */
      joinOpen: (id, withdraw = false) => send(`/api/groups/open/${id}`, withdraw ? { withdraw: true } : {}),
      letIn: (id, uid, yes) => send(`/api/groups/${id}/asking/${uid}`, { let: yes }),
      /** Owners and admins: the groups, deciding on one, and reports passed on. */
      review: () => call('/api/groups/review'),
      decide: (id, data) => send(`/api/groups/review/${id}`, data),
      passedReports: () => call('/api/groups/review/reports'),
      settlePassed: (pid, action) => send(`/api/groups/review/reports/${pid}`, { action }),
      /** The latest prayer requests the member may see. */
      prayers: (id) => call(`/api/groups/${id}/posts?kind=prayer`),
      answered: (id, pid, answered) => send(`/api/groups/${id}/posts/${pid}/answered`, { answered }),
      removePost: (id, pid) => send(`/api/groups/${id}/posts/${pid}/remove`),
      report: (id, pid, reason) => send(`/api/groups/${id}/posts/${pid}/report`, { reason }),
      reports: (id) => call(`/api/groups/${id}/reports`),
      settle: (id, pid, action) => send(`/api/groups/${id}/reports/${pid}`, { action }),
      invited: (code) => call(`/api/groups/join/${encodeURIComponent(code)}`),
      /** Inviting people in, and answering (worker/routes/groupinvites.js). */
      known: (id, q = '') => call(`/api/groups/${id}/people/known${q ? `?q=${encodeURIComponent(q)}` : ''}`),
      sentInvites: (id) => call(`/api/groups/${id}/people/invites`),
      invitePeople: (id, users) => send(`/api/groups/${id}/people/invite`, { users }),
      inviteEmail: (id, email) => send(`/api/groups/${id}/people/invite`, { email }),
      withdrawInvite: (id, iid) => send(`/api/groups/${id}/people/invites/${iid}/withdraw`, {}),
      myInvites: () => call('/api/groups/invites'),
      answerInvite: (iid, join) => send(`/api/groups/invites/${iid}`, { join }),
      linkInvite: (token) => call(`/api/groups/invites/link/${encodeURIComponent(token)}`),
      answerLink: (token, join) => send(`/api/groups/invites/link/${encodeURIComponent(token)}`, { join }),
      join: (code) => send(`/api/groups/join/${encodeURIComponent(code)}`),
      hide: (uid, hide) => send(`/api/hidden/${uid}`, { hide }),
      hidden: () => call('/api/hidden'),
    }),
  });
}
