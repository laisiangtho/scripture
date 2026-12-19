/**
 * GET /api/fetch?url=…: a translation file fetched for this site's own pages.
 *
 * A web page may read what another site sends only if that site allows it
 * (CORS). eBible.org does not, so the web app asks here instead; the apps
 * download directly and never use this. Nothing is stored by the site: the
 * file streams through, and Cloudflare's own cache may answer the same
 * address again for up to a day (RELAY_CACHE_SECONDS), so a translation
 * many readers add is asked of its source about once a day per region.
 *
 * Who may ask:
 *   - only this site's own pages (Sec-Fetch-Site, or the Referer where a
 *     browser sends no Sec-Fetch-Site);
 *   - anyone, for the translation sources (OPEN_HOSTS);
 *   - a signed-in member, for any other https address.
 * Every caller is limited by RATE_FETCH (wrangler.toml), per address.
 *
 * What comes back: only files the importers read (TYPES), at most
 * RELAY_MAX_BYTES, never a page: an answer from this site's own origin is
 * served as a download that cannot run (sandbox, nosniff, attachment).
 */
import { VERSION } from '../../app/version.js';
import { AppError } from '../lib/errors.js';
import { json } from '../lib/http.js';
import { currentMember } from '../lib/session.js';

export const RELAY_CACHE_SECONDS = 86_400;
export const RELAY_MAX_BYTES = 64 * 1024 * 1024;
const MAX_REDIRECTS = 3;

/** Hosts open to everyone: the translation sources the Library lists. */
export const OPEN_HOSTS = Object.freeze(['ebible.org', 'getbible.net']);

/** Content types a translation file comes as; the type is not trusted further. */
const TYPES = [
  'application/zip', 'application/x-zip-compressed', 'application/octet-stream', 'binary/octet-stream',
  'application/json', 'text/json', 'text/plain', 'text/csv', 'application/csv',
  'application/xml', 'text/xml', 'application/x-usfm', 'text/x-usfm',
];

/** @param {string} host */
export function openHost(host) {
  return OPEN_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** @param {Request} request */
function fromOwnPage(request) {
  const own = new URL(request.url).origin;
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const referer = request.headers.get('referer');
  try {
    return Boolean(referer) && new URL(referer).origin === own;
  } catch {
    return false;
  }
}

/** @param {string} raw */
function target(raw) {
  if (!raw) throw new AppError('bad_request', 'url is required: /api/fetch?url=https://…');
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new AppError('bad_request', `Not an address: ${raw.slice(0, 200)}`);
  }
  if (u.protocol !== 'https:') throw new AppError('bad_request', 'Only https addresses are fetched.');
  if (u.username || u.password) throw new AppError('bad_request', 'An address with a name or password in it is not fetched.');
  if (u.port && u.port !== '443') throw new AppError('bad_request', 'Only the standard https port is fetched.');
  u.hash = '';
  return u;
}

/**
 * @param {Request} request
 * @param {{ APP?: D1Database, RATE_FETCH?: { limit(o: { key: string }): Promise<{ success: boolean }> } }} env
 * @param {typeof fetch} [fetcher]
 */
export async function relay(request, env, fetcher = fetch) {
  if (request.method !== 'GET') throw new AppError('method_not_allowed', 'GET /api/fetch?url=https://…');
  if (!fromOwnPage(request)) throw new AppError('forbidden', 'Files are fetched only for this site’s own pages.');
  let u = target(new URL(request.url).searchParams.get('url') ?? '');

  if (!env.RATE_FETCH) throw new AppError('internal', 'Rate limit binding RATE_FETCH is missing; it is declared in wrangler.toml for each environment.');
  const { success } = await env.RATE_FETCH.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
  if (!success) throw new AppError('rate_limited', 'Too many downloads in a short time. Wait a minute, then try again.');

  // A member is looked up only when an address outside the sources needs one.
  let member;
  const allowed = async (host) => {
    if (openHost(host)) return;
    if (member === undefined) member = env.APP ? await currentMember(request, env) : null;
    if (!member) throw new AppError('unauthorized', `Sign in to download from ${host} on the web; the translation sources (${OPEN_HOSTS.join(', ')}) need no account.`);
  };

  let answer;
  for (let hop = 0; ; hop += 1) {
    await allowed(u.hostname);
    answer = await fetcher(u.href, {
      redirect: 'manual',
      headers: { 'user-agent': `LaiSiangtho/${VERSION} (+https://laisiangtho.com)` },
      cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': RELAY_CACHE_SECONDS, '404': 60, '500-599': 0 } },
    });
    const next = answer.status >= 300 && answer.status < 400 ? answer.headers.get('location') : null;
    if (!next) break;
    if (hop === MAX_REDIRECTS) throw new AppError('bad_request', `${u.hostname} sent the request on more than ${MAX_REDIRECTS} times.`);
    u = target(new URL(next, u).href);
  }

  if (!answer.ok) {
    return json({ error: { code: 'upstream', status: answer.status, message: `${u.hostname} answered with HTTP ${answer.status}` } }, { status: 502, headers: { 'cache-control': 'no-store' } });
  }
  const type = (answer.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (type && !TYPES.includes(type)) {
    throw new AppError('bad_request', `${u.hostname} sent ${type}, which is not a translation file.`);
  }
  const length = Number(answer.headers.get('content-length') ?? 0);
  if (length > RELAY_MAX_BYTES) {
    throw new AppError('bad_request', `The file is ${Math.round(length / 1048576)} MB; at most ${RELAY_MAX_BYTES / 1048576} MB is fetched.`);
  }

  // A file that does not say its length is counted as it streams.
  let seen = 0;
  const body = answer.body?.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      seen += chunk.byteLength;
      if (seen > RELAY_MAX_BYTES) controller.error(new Error(`over ${RELAY_MAX_BYTES} bytes`));
      else controller.enqueue(chunk);
    },
  })) ?? null;

  const headers = new Headers({
    'content-type': type || 'application/octet-stream',
    'content-disposition': 'attachment',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cache-control': 'no-store',
    'x-relayed-from': u.hostname,
  });
  // The length is passed on only for a body sent as it is: of one that came
  // compressed (gzip, br) it is the compressed size, while the body here is
  // already unpacked, and a length that is short cuts the file off.
  if (length && !answer.headers.get('content-encoding')) headers.set('content-length', String(length));
  return new Response(body, { status: 200, headers });
}
