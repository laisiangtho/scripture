/**
 * The sign-in links: "Continue with Google", one for each provider the site
 * offers (services/account.js), full width, one under another, the device's
 * own provider first and Apple's in Apple's own style. The same on the
 * Account page, on the phone's More, and on the page that approves an app.
 *
 * On the website a link is a page navigation to the provider's sign-in. An
 * app is not a page of the site: there a link starts the linking of the app
 * (features/account), which the feature gives here as it sets up.
 */
import { h } from './dom.js';

export const PROVIDER_NAMES = Object.freeze({ google: 'Google', github: 'GitHub', apple: 'Apple' });

/** What an app does with a provider tapped; set by the account feature. */
let linkApp = null;
/** @param {(provider: string) => void} start */
export function onAppSignIn(start) { linkApp = start; }

/** The device's own provider first; the site's order otherwise. */
export function providerOrder(list, agent = globalThis.navigator?.userAgent ?? '') {
  const own = /iPhone|iPad|iPod|Macintosh/.test(agent) ? 'apple' : /Android/.test(agent) ? 'google' : null;
  if (!own || !list.includes(own)) return [...list];
  return [own, ...list.filter((p) => p !== own)];
}

function appleLogo() {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<path fill="currentColor" d="M16.4 12.7c0-2.5 2-3.7 2.1-3.7-1.2-1.7-3-1.9-3.6-2-1.5-.2-3 .9-3.8.9-.8 0-2-.9-3.3-.8-1.7 0-3.2 1-4.1 2.5-1.8 3-.5 7.6 1.3 10.1.8 1.2 1.8 2.6 3.1 2.5 1.3 0 1.7-.8 3.3-.8 1.5 0 2 .8 3.3.8 1.4 0 2.2-1.2 3.1-2.5a10 10 0 0 0 1.4-2.8c0-.1-2.8-1.1-2.8-4.2zM14 5.5c.7-.8 1.1-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4z"/>';
  return el;
}

/**
 * @param {object} account  services/account.js
 * @param {{ back: string, L: (key: string, vars?: object) => string, which?: (provider: string) => boolean }} options
 *        `back`: where the website comes back to after the sign-in.
 */
export function providerLinks(account, { back, L, which = () => true }) {
  const list = providerOrder(account.providers.filter(which));
  const label = (p) => L('acct.continueWith', { name: PROVIDER_NAMES[p] ?? p });
  return h('div', { class: 'signin-providers', hidden: !list.length }, list.map((p) => {
    const cls = `signin-provider${p === 'apple' ? ' is-apple' : ''}`;
    const inside = [p === 'apple' ? appleLogo() : null, label(p)];
    if (account.app) {
      return h('button', { type: 'button', class: cls, onclick: () => {
        if (!linkApp) throw new Error('signin: the account feature has not set up the app\'s sign-in');
        linkApp(p);
      } }, inside);
    }
    return h('a', { class: cls, href: account.signInUrl(p, back), rel: 'nofollow' }, inside);
  }));
}
