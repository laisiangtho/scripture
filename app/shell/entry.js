/**
 * The readable address the page was opened at (`/john/3/16`,
 * worker/routes/applinks.js), taken in before anything else runs.
 *
 * The page asks for its own files by relative address (`./category.json`),
 * which on `/john/3/16` would mean `/john/3/category.json`. So the address
 * is set back to `/` at once, keeping what came after `?` and `#`, and the
 * path is kept here for the shell to open (shell.js, applyHash).
 *
 * Only on the website, which serves the page at such addresses: a copy of
 * the page elsewhere (a folder on GitHub Pages, a local server) lives at its
 * own path, which is left alone. The site's own pages (/link, /contact,
 * /account) are read from the address and stay as they are.
 */

const OWN_PAGES = /^\/(link|contact|account)\/?$/;

let entry = null;

/** Whether this page is served by the website, which answers readable addresses. */
export function servedBySite(where = globalThis.location) {
  if (!where || !/^https?:$/.test(where.protocol)) return false;
  const host = where.hostname;
  return host === 'laisiangtho.com' || host.endsWith('.laisiangtho.com') || host.endsWith('.workers.dev')
    || ((host === 'localhost' || host === '127.0.0.1') && where.port === '8787');
}

/** Called first by boot.js. */
export function takeEntry() {
  if (!servedBySite()) return;
  const path = location.pathname;
  if (path === '/' || OWN_PAGES.test(path) || /\.[a-z0-9]+$/i.test(path)) return;
  entry = path;
  history.replaceState(history.state, '', `/${location.search}${location.hash}`);
}

/** The path the page was opened at, once; null when there was none. */
export function entryPath() {
  const path = entry;
  entry = null;
  return path;
}
