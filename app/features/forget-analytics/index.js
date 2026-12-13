/**
 * Google Analytics is no longer used (docs/analytics.md). A device that ran
 * it still holds what it left behind: the choice and the client id in this
 * device's storage, and on the website the cookies _ga and _ga_<id>. They
 * are removed at each start, which costs nothing once they are gone; this
 * feature can go itself once the apps and the website have run it for a
 * release or two.
 */

const KEYS = ['laisiangtho:analytics', 'laisiangtho:analytics-client'];

/** Removes what Google Analytics left on this device. */
export function forgetAnalytics() {
  try {
    for (const key of KEYS) localStorage.removeItem(key);
  } catch {
    // Storage this device does not allow holds nothing to remove.
  }
  const names = document.cookie.split(';').map((c) => c.split('=')[0].trim()).filter((n) => n === '_ga' || n.startsWith('_ga_'));
  if (!names.length) return;
  // Set by Google on the site's own domain, so removed there and on this host.
  const host = location.hostname;
  const site = host.split('.').slice(-2).join('.');
  for (const name of names) {
    for (const domain of ['', `; domain=.${site}`, `; domain=${host}`]) {
      document.cookie = `${name}=; max-age=0; path=/${domain}`;
    }
  }
}

export default {
  id: 'forget-analytics',
  setup() {
    forgetAnalytics();
  },
};
