/**
 * Links into the app, by readable address.
 *
 *   GET /john/3/16          the app's page, opened on the passage, with the
 *                           tags a link preview reads (its title and a line)
 *   GET /g/{code}           a group invite: /?g={code}, which the page reads
 *   GET /gi/{token}         an emailed group invite: /?gi={token}
 *   GET /.well-known/apple-app-site-association
 *   GET /.well-known/assetlinks.json
 *                           what iOS and Android ask before they open these
 *                           addresses in the installed app instead of the
 *                           browser (docs/deep-links.md)
 *
 * The passages are read by shared/passagepath.js, as the app reads them; the
 * app's own `#/43/3/16` addresses keep working beside them.
 */
import category from '../../public/category.json' with { type: 'json' };
import { createPassagePaths } from '../../shared/passagepath.js';
import { AppError } from '../lib/errors.js';
import { json } from '../lib/http.js';

/** The app's identity on each store (targets/tauri/src-tauri/tauri.*.conf.json). */
export const IOS_BUNDLE = 'zotune.willsol.zo.laisiangtho';
export const ANDROID_PACKAGE = 'com.laisiangtho.bible';

export const passages = createPassagePaths(category.book.map((b) => ({
  id: b.id, name: b.info.name, abbr: b.info.abbr, chapters: b.clue.c, verses: b.clue.v,
})));

/** What a phone opens in the app: every passage, and the two group invites. */
export const APP_PATHS = [...passages.slugs.map((slug) => `/${slug}`), '/g/', '/gi/'];

const INVITE = /^\/g\/([A-Za-z0-9]{8,32})\/?$/;
const LINK_INVITE = /^\/gi\/([A-Za-z0-9_-]{24,64})\/?$/;

/**
 * The response for an address this route answers, or null when it is not
 * one of them.
 * @param {Request} request
 * @param {{ ASSETS: { fetch: (r: Request) => Promise<Response> }, APPLE_TEAM_ID?: string, ANDROID_CERT_SHA256?: string }} env
 */
export async function applinks(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const url = new URL(request.url);
  const { pathname } = url;

  if (pathname === '/.well-known/apple-app-site-association') return appleAssociation(env);
  if (pathname === '/.well-known/assetlinks.json') return androidAssociation(env);

  const invite = INVITE.exec(pathname);
  if (invite) return Response.redirect(new URL(`/?g=${invite[1]}`, url).href, 302);
  const linkInvite = LINK_INVITE.exec(pathname);
  if (linkInvite) return Response.redirect(new URL(`/?gi=${linkInvite[1]}`, url).href, 302);

  const passage = passages.read(pathname);
  if (!passage) return null;
  // A different spelling of the same passage (/jn/3/16, /43/3/16) settles on its own address.
  const own = passages.pathOf(passage);
  if (own !== pathname.replace(/\/$/, '')) return Response.redirect(new URL(`${own}${url.search}`, url).href, 301);
  const page = await env.ASSETS.fetch(new Request(new URL('/', url), request));
  if (!page.ok) return page;
  return preview(page, passage, url);
}

/** The book and passage as a reader names them, in English: "John 3:16–18". */
function named({ book, chapter, verse, to }) {
  const b = category.book.find((x) => x.id === book);
  return `${b.info.name} ${chapter}${verse ? `:${verse}${to ? `–${to}` : ''}` : ''}`;
}

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * The page, with what a link preview shows: the passage as its title, a
 * line, the app's icon. The page is the build's index.html (a few kB), so it
 * is edited as text.
 */
export async function preview(page, passage, url) {
  const title = `${named(passage)} · Lai Siangtho`;
  const line = `Read ${named(passage)} in Lai Siangtho: the Bible offline, in Zolai, Burmese, English and many more languages, translations side by side.`;
  const address = `${url.origin}${passages.pathOf(passage)}`;
  const tags = [
    ['og:title', title], ['og:description', line], ['og:url', address], ['og:type', 'website'],
    ['og:site_name', 'Lai Siangtho'], ['og:image', `${url.origin}/icons/icon-512.png`],
  ].map(([p, c]) => `<meta property="${p}" content="${escape(c)}">`).join('')
    + `<meta name="twitter:card" content="summary"><link rel="canonical" href="${escape(address)}">`;
  const html = (await page.text())
    // The page asks for its own files relative to where it is (./assets/…),
    // which here would be under /john/3/: they are asked of the site's root.
    .replace(/(\s(?:src|href)=")\.\//g, '$1/')
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escape(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, `$1${escape(line)}$2`)
    .replace('</head>', `${tags}</head>`);
  const headers = new Headers(page.headers);
  headers.set('cache-control', 'public, max-age=300');
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.delete('content-length');
  headers.delete('etag');
  return new Response(html, { status: 200, headers });
}

/**
 * iOS: which app may open which addresses (Universal Links). The app is the
 * Apple team and the bundle together.
 */
function appleAssociation(env) {
  if (!env.APPLE_TEAM_ID) throw new AppError('unavailable', 'APPLE_TEAM_ID is not set for this site (wrangler.toml vars), so no app is associated with it.');
  const components = APP_PATHS.flatMap((path) => (path.endsWith('/') ? [{ '/': `${path}*` }] : [{ '/': path }, { '/': `${path}/*` }]));
  return json({
    applinks: { details: [{ appIDs: [`${env.APPLE_TEAM_ID}.${IOS_BUNDLE}`], components }] },
  }, { headers: { 'cache-control': 'public, max-age=3600' } });
}

/**
 * Android: the app and the fingerprints of the certificates it is signed
 * with (App Links). Without a fingerprint there is nothing to say: Android
 * then opens these addresses in the browser, and this says why.
 */
function androidAssociation(env) {
  const prints = String(env.ANDROID_CERT_SHA256 ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (!prints.length) throw new AppError('unavailable', 'ANDROID_CERT_SHA256 is not set for this site (wrangler.toml vars): the SHA-256 fingerprint of the app\'s signing certificate, from Play Console → App integrity.');
  const bad = prints.find((p) => !/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(p));
  if (bad) throw new AppError('internal', `ANDROID_CERT_SHA256 has ${bad}, which is not a SHA-256 fingerprint (32 pairs, colons between).`);
  return json([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: prints },
  }], { headers: { 'cache-control': 'public, max-age=3600' } });
}
