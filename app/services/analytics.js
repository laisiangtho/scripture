/**
 * Google Analytics, on the website and in the apps, to learn whether and how
 * Lai Siangtho is used. Copied from MyOrdbok's (app/core/consent.js there)
 * and carried into the apps.
 *
 * Consent where the law asks for it, and only there: the site says, from the
 * country the request comes from, whether a reader is asked first
 * (`account.consentRequired`, worker/lib/consent.js).
 *
 *   asked, and chose      as chosen
 *   not chosen, asked     asked once settled (ask); nothing loads before the answer
 *   not chosen, not asked on, with a switch in Settings to turn it off
 *   the site not reached  nothing loads
 *
 * The choice is kept on this device. Advertising features are off. The
 * page is not the address in an app, so each view is sent by name
 * (`body[data-view]`, set by the shell): Reading, Library, Settings, …,
 * under laisiangtho.com/app/. The client id is the app's own, kept on the
 * device, as an app's webview may keep no cookies.
 */
import { h } from '../shell/dom.js';
import { L } from '../shell/i18n.js';

export const ANALYTICS = Object.freeze({
  /** The web stream of the lai-siangtho property, which the Flutter app reported to. */
  id: 'G-P493VRQXQJ',
  /** Hosts of the website it runs on; the apps run it wherever they are. */
  hosts: Object.freeze(['laisiangtho.com', 'beta.laisiangtho.com']),
});

const CHOICE = 'laisiangtho:analytics';
const CLIENT = 'laisiangtho:analytics-client';
const EVENT = 'lai:analytics';

/** @typedef {'granted' | 'denied'} Choice */

/** @returns {Choice | null} */
export function getChoice() {
  try {
    const value = localStorage.getItem(CHOICE);
    return value === 'granted' || value === 'denied' ? value : null;
  } catch {
    return null; // storage blocked: not chosen, so nothing loads where asking is required
  }
}

let state = { available: false, required: true, platform: 'web', version: '', privacy: '/privacy' };
let loaded = false;

/** Whether analytics can run here at all: in an app, or on the site's own hosts. */
export function analyticsAvailable() { return state.available; }

/** Whether it runs now: chosen, or not chosen where asking is not required. */
export function analyticsOn() {
  const choice = getChoice();
  return state.available && (choice === 'granted' || (choice === null && state.required === false));
}

/** Whether this reader was asked (or is to be): the law where they are asks for it. */
export const consentAsked = () => state.required !== false;

/** @param {Choice} choice */
export function setChoice(choice) {
  try {
    localStorage.setItem(CHOICE, choice);
  } catch (err) {
    console.warn('analytics: the choice could not be kept on this device; it holds for this visit only:', err);
  }
  if (choice === 'granted') load();
  else forget();
  window.dispatchEvent(new CustomEvent(EVENT, { detail: choice }));
}

/** @param {(choice: Choice) => void} fn */
export function onChoice(fn) {
  const listener = (e) => fn(e.detail);
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

function clientId() {
  try {
    let id = localStorage.getItem(CLIENT);
    if (!id) {
      id = `${Math.floor(Math.random() * 2 ** 31)}.${Math.floor(Date.now() / 1000)}`;
      localStorage.setItem(CLIENT, id);
    }
    return id;
  } catch {
    return undefined; // gtag makes its own
  }
}

function load() {
  if (loaded || !state.available) return;
  loaded = true;
  const w = window;
  w[`ga-disable-${ANALYTICS.id}`] = false;
  w.dataLayer = w.dataLayer || [];
  // gtag reads its arguments object, as Google's snippet has it.
  w.gtag = function gtag() { w.dataLayer.push(arguments); }; // eslint-disable-line prefer-rest-params
  w.gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  w.gtag('js', new Date());
  // Pages are sent by view below: neither the website nor the apps change address with them.
  w.gtag('config', ANALYTICS.id, {
    send_page_view: false,
    client_id: clientId(),
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    app_platform: state.platform,
    app_version: state.version,
  });
  const script = h('script', { async: true, src: `https://www.googletagmanager.com/gtag/js?id=${ANALYTICS.id}` });
  script.addEventListener('error', () => console.warn('analytics: Google Analytics did not load (blocked or offline)'));
  document.head.append(script);
  lastView = null;
  trackView();
}

/** Stops collection, and removes the cookies and the client id. */
function forget() {
  window[`ga-disable-${ANALYTICS.id}`] = true;
  loaded = false;
  try { localStorage.removeItem(CLIENT); } catch { /* nothing kept */ }
  const domain = location.hostname.split('.').slice(-2).join('.');
  for (const name of document.cookie.split(';').map((c) => c.split('=')[0].trim())) {
    if (name === '_ga' || name.startsWith('_ga_')) {
      for (const d of ['', `; domain=.${domain}`, `; domain=${location.hostname}`]) document.cookie = `${name}=; max-age=0; path=/${d}`;
    }
  }
}

let lastView = null;
/** The view in front, sent once each time it changes. */
function trackView() {
  if (!loaded) return;
  const view = document.body.dataset.view || 'reading';
  if (view === lastView) return;
  lastView = view;
  const path = view.replace(/[^a-z0-9:_-]/gi, '').replace(':', '/');
  window.gtag('event', 'page_view', {
    page_location: state.platform === 'web' ? `${location.origin}/${path}` : `https://laisiangtho.com/app/${path}`,
    page_title: view,
    app_platform: state.platform,
  });
}

/** An event worth counting by name: a translation downloaded, say. */
export function track(name, params = {}) {
  if (loaded) window.gtag('event', name, params);
}

/**
 * Once, at start-up, after the site has answered (`account.refresh`).
 * @param {{ account: object, platform: { os?: string, capabilities: object }, version: string }} p
 */
export function startAnalytics({ account, platform, version }) {
  const os = platform.os;
  const app = Boolean(os);
  state = {
    available: app || ANALYTICS.hosts.includes(location.hostname),
    required: account.consentRequired,
    platform: !app ? 'web' : os === 'ios' || os === 'android' ? os : 'desktop',
    version,
    privacy: account.app ? account.siteUrl('/privacy') : '/privacy',
  };
  if (!state.available || !account.available) return;
  new MutationObserver(() => trackView()).observe(document.body, { attributes: true, attributeFilter: ['data-view'] });
  const choice = getChoice();
  if (choice === 'granted' || (choice === null && state.required === false)) load();
  else if (choice === null) ask();
}

/**
 * The question, once a reader is settled: never over the welcome or the
 * tour, never over a sheet or a dialog, and only after some reading. It is
 * a letter, not a banner: in the middle, in the reading's own type, two
 * answers of equal weight. Put away without an answer (Escape, outside),
 * nothing is sent, and it is asked again at the next start.
 */
let asking = false;
function ask() {
  if (asking) return;
  asking = true;
  let calm = 0;
  const timer = setInterval(() => {
    calm = quiet() ? calm + 1 : 0;
    if (calm < 4) return;
    clearInterval(timer);
    if (getChoice() === null) letter();
  }, 1500);
}

/** A chapter in front and nothing over it: no tour, no sheet, no dialog, the page in view. */
function quiet() {
  if (document.visibilityState !== 'visible' || document.body.dataset.view !== 'reading') return false;
  if (document.querySelector('.tour-card, .ph-sheet.is-on, .consent-scrim')) return false;
  // A dialog kept in the page while closed is not one in front.
  return ![...document.querySelectorAll('[aria-modal="true"]:not(.ph-sheet)')].some((el) => el.getClientRects().length > 0);
}

function letter() {
  const close = () => {
    scrim.classList.remove('is-on');
    document.removeEventListener('keydown', keys, true);
    setTimeout(() => scrim.remove(), 220);
    back?.focus?.({ preventScroll: true });
  };
  const answer = (choice) => { setChoice(choice); close(); };
  const keys = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const back = document.activeElement;
  const mark = h('span', { class: 'consent-mark', 'aria-hidden': 'true' });
  mark.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20V11"/><path d="M12 20V5"/><path d="M19 20v-6"/></svg>';
  const card = h('div', { class: 'consent', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'consent-t', 'aria-describedby': 'consent-b' },
    mark,
    h('h2', { class: 'consent-t', id: 'consent-t' }, L('an.title')),
    h('p', { class: 'consent-b', id: 'consent-b' }, L('an.ask')),
    h('a', { class: 'consent-more', href: state.privacy, target: '_blank', rel: 'noopener' }, L('an.privacy')),
    h('div', { class: 'consent-actions' },
      h('button', { type: 'button', class: 'consent-btn', onclick: () => answer('denied') }, L('an.no')),
      h('button', { type: 'button', class: 'consent-btn', onclick: () => answer('granted') }, L('an.yes'))));
  const scrim = h('div', { class: 'consent-scrim', onclick: (e) => { if (e.target === scrim) close(); } }, card);
  document.body.append(scrim);
  document.addEventListener('keydown', keys, true);
  requestAnimationFrame(() => requestAnimationFrame(() => scrim.classList.add('is-on')));
  card.querySelector('.consent-btn')?.focus({ preventScroll: true });
}
