/**
 * Corrections to a translation's text (docs/corrections.md). A signed-in
 * member suggests one from a verse's menu: what is wrong, the verse as it
 * should read, and where it is right (a printed edition, say). Owners and
 * admins look at each: accepted or declined, with a note the member reads.
 *
 * A correction never changes the text in the app. One accepted is kept for
 * the translation's source, taken out with Export, and reaches readers only
 * through the next published update of the translation's file.
 *
 * Open while the site setting `corrections.open` is on.
 *
 *   POST /api/corrections                     { translation, book, chapter, verse, original, suggested, kind, note? }
 *   GET  /api/corrections/mine                the member's own, newest first
 *   POST /api/corrections/{id}/withdraw       their own, while it is new
 *   GET  /api/corrections?status=&translation=   owners and admins: a page, newest first (?before=)
 *   POST /api/corrections/{id}                { status: accepted | declined | new, note? }   owners and admins
 *   GET  /api/corrections/export?translation=  owners and admins: those accepted, as JSON; marks them exported
 */
import { AppError } from '../lib/errors.js';
import { body as bodyOf, json } from '../lib/http.js';
import { atLeast } from '../lib/roles.js';
import { getSetting } from '../lib/settings.js';
import { notify } from './notifications.js';

/** @typedef {{ APP: D1Database }} CorrectionsEnv */
/** @typedef {import('../lib/session.js').Member} Member */

const NO_STORE = { headers: { 'cache-control': 'no-store' } };
const ID = /^[1-9]\d{0,9}$/;
const KINDS = ['spelling', 'word', 'missing', 'extra', 'punctuation', 'verse', 'other'];
const STATUSES = ['new', 'accepted', 'declined'];
const TRANSLATION = /^[A-Za-z0-9._-]{1,60}$/;
/** Suggestions a member may send in a day. */
const A_DAY = 40;
const PAGE = 50;

/** @param {Request} request @param {CorrectionsEnv} env @param {Member} actor @param {string[]} parts */
export async function corrections(request, env, actor, parts) {
  const { method } = request;
  const staff = atLeast(actor.role, 'admin');
  if (parts.length === 1 && method === 'POST') return suggest(request, env, actor);
  if (parts[1] === 'mine' && parts.length === 2 && method === 'GET') return mine(env, actor);
  if (ID.test(parts[1] ?? '') && parts[2] === 'withdraw' && parts.length === 3 && method === 'POST') return withdraw(env, actor, Number(parts[1]));
  if (!staff) throw new AppError('forbidden', 'Only owners and admins look at corrections.');
  if (parts.length === 1 && method === 'GET') return list(request, env);
  if (parts[1] === 'export' && parts.length === 2 && method === 'GET') return exported(request, env);
  if (ID.test(parts[1] ?? '') && parts.length === 2 && method === 'POST') return decide(request, env, actor, Number(parts[1]));
  throw new AppError('not_found', `No API route for ${method} /api/${parts.join('/')}`);
}

/** How many new corrections wait for owners and admins. @param {CorrectionsEnv} env */
export async function waitingCorrections(env) {
  const row = await env.APP.prepare("SELECT count(*) AS n FROM corrections WHERE status = 'new'").first();
  return Number(row?.n ?? 0);
}

/** @param {Request} request @param {CorrectionsEnv} env @param {Member} actor */
async function suggest(request, env, actor) {
  if (await getSetting(env, 'corrections.open') !== 'on') throw new AppError('unavailable', 'Corrections are not open on this site yet.');
  const recent = await env.APP.prepare('SELECT count(*) AS n FROM corrections WHERE user_id = ?1 AND created_at > unixepoch() - 86400').bind(actor.id).first();
  if (Number(recent?.n ?? 0) >= A_DAY) throw new AppError('rate_limited', 'That is a lot of corrections in a day. Thank you; send more tomorrow.');
  const d = await bodyOf(request);
  const whole = (n, least, most) => Number.isInteger(n) && n >= least && n <= most;
  if (typeof d.translation !== 'string' || !TRANSLATION.test(d.translation)) throw new AppError('bad_request', 'translation names the translation');
  if (!whole(d.book, 1, 66) || !whole(d.chapter, 1, 200) || !whole(d.verse, 1, 200)) throw new AppError('bad_request', 'book, chapter and verse are whole numbers');
  const text = (v, most, name, needed) => {
    if (v === undefined || v === null) { if (needed) throw new AppError('bad_request', `${name} is needed`); return null; }
    if (typeof v !== 'string') throw new AppError('bad_request', `${name} is text`);
    const t = v.normalize('NFC').trim();
    if (needed && !t) throw new AppError('bad_request', `${name} is needed`);
    if (t.length > most) throw new AppError('bad_request', `${name} is too long: at most ${most} characters`);
    return t || null;
  };
  const original = text(d.original, 4000, 'original', false) ?? '';
  const suggested = text(d.suggested, 4000, 'The verse as it should read', true);
  if (suggested === original) throw new AppError('bad_request', 'The verse as it should read is the same as it reads now.');
  if (!KINDS.includes(d.kind)) throw new AppError('bad_request', `kind is ${KINDS.join(', ')}`);
  const note = text(d.note, 1000, 'note', false);
  const row = await env.APP.prepare(
    `INSERT INTO corrections (user_id, translation, book, chapter, verse, original, suggested, kind, note)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) RETURNING id`,
  ).bind(actor.id, d.translation, d.book, d.chapter, d.verse, original, suggested, d.kind, note).first();
  return json({ id: row?.id }, NO_STORE);
}

const SHOWN = `c.id, c.created_at, c.translation, c.book, c.chapter, c.verse, c.original, c.suggested, c.kind, c.note,
               c.status, c.reviewed_at, c.review_note, c.exported_at`;

/** @param {CorrectionsEnv} env @param {Member} actor */
async function mine(env, actor) {
  const { results } = await env.APP.prepare(`SELECT ${SHOWN} FROM corrections c WHERE c.user_id = ?1 ORDER BY c.id DESC LIMIT 200`).bind(actor.id).all();
  return json({ corrections: results }, NO_STORE);
}

/** @param {CorrectionsEnv} env @param {Member} actor @param {number} id */
async function withdraw(env, actor, id) {
  const row = await env.APP.prepare('SELECT user_id, status FROM corrections WHERE id = ?1').bind(id).first();
  if (!row || row.user_id !== actor.id) throw new AppError('not_found', 'No such correction of yours.');
  if (row.status !== 'new') throw new AppError('conflict', 'It has been looked at already.');
  await env.APP.prepare('DELETE FROM corrections WHERE id = ?1').bind(id).run();
  return json({ ok: true }, NO_STORE);
}

/** @param {Request} request @param {CorrectionsEnv} env */
async function list(request, env) {
  const url = new URL(request.url);
  const status = url.searchParams.get('status');
  const translation = url.searchParams.get('translation');
  const before = url.searchParams.get('before');
  if (status !== null && !STATUSES.includes(status)) throw new AppError('bad_request', `status is ${STATUSES.join(', ')}`);
  if (translation !== null && !TRANSLATION.test(translation)) throw new AppError('bad_request', 'translation names the translation');
  if (before !== null && !ID.test(before)) throw new AppError('bad_request', 'before is a correction’s number');
  const { results } = await env.APP.prepare(
    `SELECT ${SHOWN}, u.id AS user_id, u.name AS user_name, u.avatar_url, r.name AS reviewer
     FROM corrections c LEFT JOIN users u ON u.id = c.user_id LEFT JOIN users r ON r.id = c.reviewed_by
     WHERE (?1 IS NULL OR c.status = ?1) AND (?2 IS NULL OR c.translation = ?2) AND (?3 IS NULL OR c.id < ?3)
     ORDER BY c.id DESC LIMIT ?4`,
  ).bind(status, translation, before === null ? null : Number(before), PAGE + 1).all();
  const counts = await env.APP.prepare(
    `SELECT c.status, count(*) AS n FROM corrections c WHERE (?1 IS NULL OR c.translation = ?1) GROUP BY c.status`,
  ).bind(translation).all();
  const { results: translations } = await env.APP.prepare('SELECT translation, count(*) AS n FROM corrections GROUP BY translation ORDER BY n DESC').all();
  const page = results.slice(0, PAGE);
  return json({
    corrections: page.map(({ user_id: uid, user_name: name, avatar_url: avatar, ...c }) => ({ ...c, by: uid ? { id: uid, name, avatar_url: avatar } : null })),
    next: results.length > PAGE ? page.at(-1).id : null,
    counts: Object.fromEntries(STATUSES.map((s) => [s, Number(counts.results.find((r) => r.status === s)?.n ?? 0)])),
    translations: translations.map((t) => ({ id: t.translation, n: Number(t.n) })),
  }, NO_STORE);
}

/** @param {Request} request @param {CorrectionsEnv} env @param {Member} actor @param {number} id */
async function decide(request, env, actor, id) {
  const row = await env.APP.prepare('SELECT id, user_id, translation, book, chapter, verse, status FROM corrections WHERE id = ?1').bind(id).first();
  if (!row) throw new AppError('not_found', 'No such correction.');
  const { status, note } = await bodyOf(request);
  if (!STATUSES.includes(status)) throw new AppError('bad_request', `status is ${STATUSES.join(', ')}`);
  if (note !== undefined && note !== null && typeof note !== 'string') throw new AppError('bad_request', 'note is text');
  const text = typeof note === 'string' ? note.normalize('NFC').trim() : '';
  if (text.length > 1000) throw new AppError('bad_request', 'The note is too long: at most 1000 characters.');
  await env.APP.prepare(status === 'new'
    ? "UPDATE corrections SET status = 'new', reviewed_by = NULL, reviewed_at = NULL, review_note = NULL, exported_at = NULL WHERE id = ?1"
    : 'UPDATE corrections SET status = ?2, reviewed_by = ?3, reviewed_at = unixepoch(), review_note = ?4, exported_at = NULL WHERE id = ?1')
    .bind(...(status === 'new' ? [id] : [id, status, actor.id, text || null])).run();
  // Its writer hears of the answer (once a correction is decided, not when looked at again).
  if (status !== 'new' && row.status !== status && row.user_id) {
    await notify(env, [{ user_id: Number(row.user_id), kind: 'correction', actor_id: actor.id, data: {
      status, note: text.slice(0, 200), translation: row.translation, book: row.book, chapter: row.chapter, verse: row.verse,
    } }]);
  }
  return json({ ok: true }, NO_STORE);
}

/**
 * Those accepted, for the translation's source: one file, verse by verse,
 * and each marked as taken out.
 * @param {Request} request @param {CorrectionsEnv} env
 */
async function exported(request, env) {
  const translation = new URL(request.url).searchParams.get('translation');
  if (translation === null || !TRANSLATION.test(translation)) throw new AppError('bad_request', 'translation names the translation');
  const { results } = await env.APP.prepare(
    `SELECT ${SHOWN} FROM corrections c WHERE c.translation = ?1 AND c.status = 'accepted' ORDER BY c.book, c.chapter, c.verse, c.id`,
  ).bind(translation).all();
  await env.APP.prepare("UPDATE corrections SET exported_at = unixepoch() WHERE translation = ?1 AND status = 'accepted' AND exported_at IS NULL").bind(translation).run();
  return json({
    translation, exported_at: new Date().toISOString(),
    corrections: results.map((c) => ({ id: c.id, book: c.book, chapter: c.chapter, verse: c.verse, kind: c.kind, original: c.original, suggested: c.suggested, note: c.note, review_note: c.review_note, accepted_at: c.reviewed_at, before: c.exported_at ?? null })),
  }, NO_STORE);
}

/** What a deleted account leaves: its suggestions stay, without a name. @param {D1Database} db @param {number} id */
export function forgetInCorrections(db, id) {
  return [
    db.prepare('UPDATE corrections SET user_id = NULL WHERE user_id = ?1').bind(id),
    db.prepare('UPDATE corrections SET reviewed_by = NULL WHERE reviewed_by = ?1').bind(id),
  ];
}
