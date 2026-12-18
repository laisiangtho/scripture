/**
 * The sign-in links: "Continue with Google", one for each provider the site
 * offers (services/account.js), full width, one under another, the device's
 * own provider first, all three in one plain style with each one's mark
 * (Apple allows its outlined style beside the others). The same on the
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

/**
 * Each provider's own mark, at the start of its button. Google's "G" keeps
 * its four colours, as Google's branding asks; Apple's and GitHub's take the
 * button's text colour, as theirs allow.
 */
const MARKS = Object.freeze({
  google: '<path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.7-4.9H1.3v3.1A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.3 14.4a7.2 7.2 0 0 1 0-4.7V6.6h-4a12 12 0 0 0 0 10.9l4-3.1z"/><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c1-2.8 3.6-4.9 6.7-4.9z"/>',
  github: '<path fill="currentColor" d="M12 .5a11.5 11.5 0 0 0-3.6 22.4c.6.1.8-.3.8-.6v-2c-3.2.7-3.9-1.5-3.9-1.5-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11 11 0 0 1 5.8 0c2.2-1.5 3.2-1.2 3.2-1.2.6 1.6.2 2.8.1 3.1.8.8 1.2 1.9 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A11.5 11.5 0 0 0 12 .5z"/>',
  apple: '<path fill="currentColor" d="M16.4 12.7c0-2.5 2-3.7 2.1-3.7-1.2-1.7-3-1.9-3.6-2-1.5-.2-3 .9-3.8.9-.8 0-2-.9-3.3-.8-1.7 0-3.2 1-4.1 2.5-1.8 3-.5 7.6 1.3 10.1.8 1.2 1.8 2.6 3.1 2.5 1.3 0 1.7-.8 3.3-.8 1.5 0 2 .8 3.3.8 1.4 0 2.2-1.2 3.1-2.5a10 10 0 0 0 1.4-2.8c0-.1-2.8-1.1-2.8-4.2zM14 5.5c.7-.8 1.1-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4z"/>',
  // Google Play's triangle, for the link to the app there (features/account).
  play: '<path fill="#00D7FE" d="M3.6 1.6c-.3.3-.4.8-.4 1.4v18c0 .6.1 1.1.4 1.4l10-10.4z"/><path fill="#FFCE00" d="m17 15.4-3.4-3.4L17 8.6l4 2.3c1.2.7 1.2 1.7 0 2.4z"/><path fill="#FF3A44" d="M17 15.4 13.6 12 3.6 22.4c.4.4 1 .4 1.7 0z"/><path fill="#00F076" d="M17 8.6 5.3 1.6c-.7-.4-1.3-.4-1.7 0L13.6 12z"/>',
});

/** A provider's mark (or Google Play's), as an <svg>; null for one without. */
export function mark(provider) {
  if (!MARKS[provider]) return null;
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = MARKS[provider];
  return el;
}

/**
 * @param {object} account  services/account.js
 * @param {{ back: string, L: (key: string, vars?: object) => string, which?: (provider: string) => boolean, invite?: string | null, groupInvite?: string | null }} options
 *        `back`: where the website comes back to after the sign-in; `invite`: an invite's code the sign-in takes (worker/routes/invites.js).
 */
export function providerLinks(account, { back, L, which = () => true, invite = null, groupInvite = null }) {
  const list = providerOrder(account.providers.filter(which));
  const label = (p) => L('acct.continueWith', { name: PROVIDER_NAMES[p] ?? p });
  return h('div', { class: 'signin-providers', hidden: !list.length }, list.map((p) => {
    const cls = `signin-provider is-${p}`;
    const inside = [mark(p), h('span', {}, label(p))];
    if (account.app) {
      return h('button', { type: 'button', class: cls, onclick: () => {
        if (!linkApp) throw new Error('signin: the account feature has not set up the app\'s sign-in');
        linkApp(p);
      } }, inside);
    }
    return h('a', { class: cls, href: account.signInUrl(p, back, { invite, groupInvite }), rel: 'nofollow' }, inside);
  }));
}
