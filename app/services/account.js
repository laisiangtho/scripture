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
 * `available` is false when the build has no site to talk to (the API
 * answers `unavailable`, or there is no `apiBase` and no same-origin site):
 * the account feature then registers nothing, and the app is as it was.
 */

/**
 * @typedef {{ id: number, name: string, email: string | null, avatar_url: string | null,
 *             role: 'member' | 'admin' | 'owner', providers: string[] }} Member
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

/**
 * @param {{ apiBase?: string, fetch?: typeof fetch, appHeader?: string | null }} [options]
 *        `apiBase`: the site's origin when the page is not served from it.
 *        `appHeader`: the value of `x-laisiangtho-app` a native app sends.
 */
export function createAccount({ apiBase = '', fetch: doFetch = globalThis.fetch?.bind(globalThis), appHeader = null } = {}) {
  if (typeof doFetch !== 'function') throw new Error('account: no fetch');
  /** @type {Member | null} */
  let member = null;
  /** @type {string[]} */
  let providers = [];
  let available = null;
  const listeners = new Set();

  const url = (path) => `${apiBase}${path}`;
  const headers = (extra = {}) => ({ ...(appHeader ? { 'x-laisiangtho-app': appHeader } : {}), ...extra });

  /** @param {string} path @param {RequestInit} [init] */
  async function call(path, init = {}) {
    const res = await doFetch(url(path), { credentials: 'same-origin', ...init, headers: headers(init.headers) });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      // A 404 that is not the API's own JSON is a host with no API at all:
      // a static copy of the build, or a file server. Named as such, so the
      // app can tell "no site" from "the site refused".
      if (res.status === 404 && !body?.error) throw new AccountError('unavailable', `No API at ${url(path)}`, 404);
      const err = body?.error ?? {};
      throw new AccountError(err.code ?? 'http', err.message ?? `${res.status} from ${path}`, res.status);
    }
    return body;
  }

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
      member = me.member ?? null;
      available = true;
    } catch (err) {
      const silent = (err instanceof AccountError && err.code === 'unavailable') || err instanceof TypeError;
      if (!silent) throw err;
      available = false; member = null; providers = [];
    }
    emit();
    return member;
  }

  return Object.freeze({
    /** The member signed in, as last seen. */
    get member() { return member; },
    /** The providers the site offers, as last seen. */
    get providers() { return providers; },
    /** Whether the site has accounts at all; null before the first refresh. */
    get available() { return available; },
    refresh,
    /** @param {(member: Member | null) => void} fn */
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Where a page navigation starts a sign-in, coming back to `returnTo`. */
    signInUrl(provider, returnTo = '/') {
      if (!providers.includes(provider)) throw new AccountError('not_offered', `This site does not offer ${provider} sign-in`, 0);
      return url(`/api/auth/${provider}/start?return=${encodeURIComponent(returnTo)}`);
    },
    async signOut() {
      await call('/api/auth/signout', { method: 'POST' });
      member = null;
      emit();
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
    async setSetting(key, value) {
      return (await call('/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, value }) })).settings;
    },
  });
}
