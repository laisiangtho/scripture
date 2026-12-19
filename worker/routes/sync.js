/**
 * A member's own material, the same on every device they sign in on
 * (docs/sync.md): notes; marks (bookmarks and highlights); the records
 * features keep (a reading plan, memory verses, projects, the board, cards,
 * ink, what the guide learned), each whole; and the settings that are the
 * reader's. The site keeps each item as the device sent it and does not look
 * inside: which records and settings are sent is the app's to say
 * (app/core/sync.js).
 *
 *   GET  /api/sync?since=<rev>   the member's items written after `since`,
 *                                oldest first, a page at a time:
 *                                { items: [{ kind, id, changed, deleted, body, rev }], rev, more }
 *   POST /api/sync               { items: [{ kind, id, changed, deleted?, body? }] }, at most PUSH_MAX
 *                                and POST_MAX characters of bodies together:
 *                                { rev, kept }
 *
 * Of two changes to one item the later is kept, by `changed` (the device's
 * clock, in milliseconds; one that claims a time ahead of the server's is
 * given the server's, so a clock set wrong cannot win for good). An item
 * that loses is not an error: the device learns the kept one on its next GET.
 *
 * `rev` is the member's own counter. Every row written gets the next one, in
 * the statement that writes it, so a device that asks "after rev N" misses
 * nothing and a page can end anywhere.
 *
 * Only the member reads their items. Nothing here is listed to owners or
 * admins.
 */
import { AppError } from '../lib/errors.js';
import { body as bodyOf, json } from '../lib/http.js';

/** @typedef {{ APP: D1Database }} SyncEnv */
/** @typedef {import('../lib/session.js').Member} Member */

const NO_STORE = { headers: { 'cache-control': 'no-store' } };
export const KINDS = Object.freeze(['notes', 'marks', 'records', 'settings']);
/** Items in one POST, and in one page of a GET. */
export const PUSH_MAX = 100;
export const PAGE = 500;
/** The longest an item's JSON may be, by kind: a long note; a bookmark is a few fields; a record may be a board or a Bible's worth of ink. */
export const BODY_MAX = Object.freeze({ notes: 64_000, marks: 1_000, records: 1_000_000, settings: 8_000 });
/** The bodies of one POST together. */
export const POST_MAX = 2_000_000;
/** Items a member may keep (deleted ones apart). */
export const ITEMS_MAX = 20_000;
const ID = /^[A-Za-z0-9._:-]{1,80}$/;
const REV = /^\d{1,15}$/;

/** @param {Request} request @param {SyncEnv} env @param {Member} actor @param {string[]} parts */
export async function sync(request, env, actor, parts) {
  if (parts.length !== 1) throw new AppError('not_found', `No API route for ${request.method} /api/${parts.join('/')}`);
  if (request.method === 'GET') return pull(request, env, actor);
  if (request.method === 'POST') return push(request, env, actor);
  throw new AppError('method_not_allowed', 'GET /api/sync?since=, or POST /api/sync { items }');
}

/** @param {Request} request @param {SyncEnv} env @param {Member} actor */
async function pull(request, env, actor) {
  const asked = new URL(request.url).searchParams.get('since') ?? '0';
  if (!REV.test(asked)) throw new AppError('bad_request', `since is a rev, a whole number: ${asked.slice(0, 40)}`);
  const since = Number(asked);
  const { results } = await env.APP.prepare(
    'SELECT kind, id, body, changed_at, deleted, rev FROM sync_items WHERE user_id = ?1 AND rev > ?2 ORDER BY rev LIMIT ?3',
  ).bind(actor.id, since, PAGE + 1).all();
  const page = results.slice(0, PAGE);
  const items = page.map((r) => ({
    kind: r.kind, id: r.id, changed: Number(r.changed_at), deleted: r.deleted === 1,
    body: r.body === null ? null : JSON.parse(String(r.body)), rev: Number(r.rev),
  }));
  return json({ items, rev: items.length ? items[items.length - 1].rev : since, more: results.length > PAGE }, NO_STORE);
}

/**
 * One item of a POST, checked: what is wrong with it is said with where it is.
 * @param {unknown} raw @param {number} at @param {number} now
 */
function checked(raw, at, now) {
  const where = `items[${at}]`;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new AppError('bad_request', `${where} is not an item`);
  const { kind, id, changed, deleted = false, body = null } = /** @type {Record<string, unknown>} */ (raw);
  if (typeof kind !== 'string' || !KINDS.includes(kind)) throw new AppError('bad_request', `${where}.kind is one of ${KINDS.join(', ')}`);
  if (typeof id !== 'string' || !ID.test(id)) throw new AppError('bad_request', `${where}.id is 1 to 80 letters, digits, dots, colons, dashes or underscores`);
  if (!Number.isSafeInteger(changed) || /** @type {number} */ (changed) <= 0) throw new AppError('bad_request', `${where}.changed is a time in milliseconds`);
  if (typeof deleted !== 'boolean') throw new AppError('bad_request', `${where}.deleted is true or false`);
  let text = null;
  if (deleted) {
    if (body !== null) throw new AppError('bad_request', `${where}: a deleted item has no body`);
  } else {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new AppError('bad_request', `${where}.body is the item, an object`);
    if (/** @type {{ id?: unknown }} */ (body).id !== id) throw new AppError('bad_request', `${where}.body.id is not ${id}`);
    text = JSON.stringify(body);
    const max = BODY_MAX[/** @type {keyof typeof BODY_MAX} */ (kind)];
    if (text.length > max) throw new AppError('bad_request', `${where} is ${text.length} characters; one of ${kind} is at most ${max}`);
  }
  return { kind, id, changed: Math.min(/** @type {number} */ (changed), now), deleted, text };
}

/** @param {Request} request @param {SyncEnv} env @param {Member} actor */
async function push(request, env, actor) {
  const { items } = await bodyOf(request);
  if (!Array.isArray(items)) throw new AppError('bad_request', 'items is a list');
  if (items.length > PUSH_MAX) throw new AppError('bad_request', `${items.length} items; at most ${PUSH_MAX} are sent at once`);
  const now = Date.now();
  const list = items.map((raw, at) => checked(raw, at, now));
  const keys = new Set(list.map((i) => `${i.kind}:${i.id}`));
  if (keys.size !== list.length) throw new AppError('bad_request', 'An item is in the list twice.');
  const size = list.reduce((n, i) => n + (i.text?.length ?? 0), 0);
  if (size > POST_MAX) throw new AppError('too_large', `${size} characters of items; at most ${POST_MAX} are sent at once`);

  const adding = list.filter((i) => !i.deleted).length;
  if (adding) {
    const row = await env.APP.prepare('SELECT COUNT(*) AS n FROM sync_items WHERE user_id = ?1 AND deleted = 0').bind(actor.id).first();
    // Counted as if every one sent were new: over by at most one POST, never by more.
    if (Number(row?.n ?? 0) + adding > ITEMS_MAX + PUSH_MAX) {
      throw new AppError('too_large', `An account keeps at most ${ITEMS_MAX} items; this one has ${row?.n}.`);
    }
  }

  // Each statement takes the next rev as it writes, and writes only over an
  // older change; the batch is one transaction.
  const write = env.APP.prepare(
    `INSERT INTO sync_items (user_id, kind, id, body, changed_at, deleted, rev)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, (SELECT COALESCE(MAX(rev), 0) + 1 FROM sync_items WHERE user_id = ?1))
     ON CONFLICT (user_id, kind, id) DO UPDATE
       SET body = excluded.body, changed_at = excluded.changed_at, deleted = excluded.deleted, rev = excluded.rev
       WHERE excluded.changed_at > sync_items.changed_at`,
  );
  const done = list.length ? await env.APP.batch(list.map((i) => write.bind(actor.id, i.kind, i.id, i.text, i.changed, i.deleted ? 1 : 0))) : [];
  const kept = done.reduce((n, r) => n + (r.meta?.changes ? 1 : 0), 0);
  const top = await env.APP.prepare('SELECT COALESCE(MAX(rev), 0) AS rev FROM sync_items WHERE user_id = ?1').bind(actor.id).first();
  return json({ rev: Number(top?.rev ?? 0), kept }, NO_STORE);
}
