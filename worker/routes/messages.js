/**
 * The contact form, and the Inbox where admins read what it sends.
 *
 *   POST /api/messages            { kind, body, reply_to?, page?, lang, website? }
 *                                 anyone; the contact form
 *   GET  /api/messages            a member's own messages, with the answers
 *   POST /api/messages/seen       the member has read the answers
 *   GET  /api/inbox?status=new|read|replied|done|all&before=&q=&limit=
 *                                 newest first, `limit` (10–100, 30 when not
 *                                 given) a page, the next below `before`
 *                                 admins and owners
 *   POST /api/inbox/read          admins: every new message marked read
 *   POST /api/inbox/{id}          { status?, note?, answer? }   admins
 *   POST /api/inbox/{id}/delete   admins: gone for good
 *
 * States: new (unread) → read (opened) → replied → done; any can be set
 * again. The note is the admins' own and never sent anywhere. An answer is a
 * text the member reads in the app (Account → Messages), so only a message
 * sent signed in can have one; a visitor's reply goes by email to the
 * address they left, if any.
 *
 * Spam: the form has a field people never see (website); a message that
 * fills it is answered as sent and not kept. Each address may send a few
 * messages a minute (the RATE_MESSAGES binding, wrangler.toml), and writes
 * come only from the site's own pages or the app (worker/index.js).
 */
import { AppError } from '../lib/errors.js';
import { body as bodyOf, json } from '../lib/http.js';
import { appOf } from '../lib/app.js';
import { atLeast } from '../lib/roles.js';
import { getSetting } from '../lib/settings.js';
import { currentMember } from '../lib/session.js';
import { beforeOf, limitOf } from '../lib/paging.js';

export const KINDS = Object.freeze(['feedback', 'question', 'problem', 'translation']);
export const STATES = Object.freeze(['new', 'read', 'replied', 'done']);
export const BODY_MAX = 4000;
export const ANSWER_MAX = 2000;
const NOTE_MAX = 2000;
const PAGE_SIZE = 30;
/** A member's own messages listed at once: the latest. */
const MINE_MAX = 100;
const NO_STORE = { headers: { 'cache-control': 'no-store' } };
/** One @ and a dot after it; whether the address is real is the reader's to find out. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** An interface language's code: en, nb, my, ctd, zh-Hant. */
const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

/**
 * @typedef {{ APP: D1Database, RATE_MESSAGES?: { limit(o: { key: string }): Promise<{ success: boolean }> } }} MessagesEnv
 * @typedef {import('../lib/session.js').Member} Member
 */

/**
 * /api/messages…
 * @param {Request} request
 * @param {MessagesEnv} env
 * @param {string[]} parts  Path parts after /api/.
 */
export async function messages(request, env, parts) {
  if (parts.length === 1 && request.method === 'POST') return send(request, env);
  if (parts.length === 1 && request.method === 'GET') return mine(request, env);
  if (parts.length === 2 && parts[1] === 'seen' && request.method === 'POST') return seen(request, env);
  throw new AppError('not_found', `No API route for ${request.method} /api/${parts.join('/')}`);
}

/**
 * /api/inbox…, for admins and owners.
 * @param {Request} request
 * @param {MessagesEnv} env
 * @param {Member} actor
 * @param {string[]} parts
 */
export async function inbox(request, env, actor, parts) {
  if (!atLeast(actor.role, 'admin')) throw new AppError('forbidden', 'Only admins and owners read the Inbox.');
  if (parts.length === 1 && request.method === 'GET') return list(request, env);
  if (parts.length === 2 && parts[1] === 'read' && request.method === 'POST') return readAll(env, actor);
  const id = /^[1-9]\d{0,9}$/.test(parts[1] ?? '') ? Number(parts[1]) : null;
  if (id && parts.length === 2 && request.method === 'POST') return mark(request, env, actor, id);
  if (id && parts.length === 3 && parts[2] === 'delete' && request.method === 'POST') return remove(env, id);
  throw new AppError('not_found', `No API route for ${request.method} /api/${parts.join('/')}`);
}

/**
 * Counts for the badges: unread messages for admins, answers a member has
 * not read yet. Part of /api/me.
 * @param {MessagesEnv} env
 * @param {Member} member
 */
export async function messageCounts(env, member) {
  const answers = /** @type {{ n: number }} */ (await env.APP.prepare('SELECT count(*) AS n FROM messages WHERE user_id = ?1 AND answered_at IS NOT NULL AND seen_at IS NULL').bind(member.id).first());
  const out = { answers: Number(answers.n) };
  if (atLeast(member.role, 'admin')) {
    const unread = /** @type {{ n: number }} */ (await env.APP.prepare("SELECT count(*) AS n FROM messages WHERE status = 'new'").first());
    out.unread = Number(unread.n);
  }
  return out;
}

/** @param {Request} request @param {MessagesEnv} env */
async function send(request, env) {
  if (await getSetting(env, 'contact.open') !== 'on') throw new AppError('unavailable', 'The contact form is closed for now.');
  if (!env.RATE_MESSAGES) throw new AppError('internal', 'Rate limit binding RATE_MESSAGES is missing; it is declared in wrangler.toml for each environment.');
  const { success } = await env.RATE_MESSAGES.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
  if (!success) throw new AppError('rate_limited', 'Too many messages in a short time. Wait a minute, then try again.');
  const data = await bodyOf(request);
  // A field people never see: filled, it was a script. Answered as sent.
  if (typeof data.website === 'string' && data.website.trim()) {
    console.warn(JSON.stringify({ event: 'message_trap' }));
    return json({ ok: true }, NO_STORE);
  }
  if (!KINDS.includes(/** @type {string} */ (data.kind))) throw new AppError('bad_request', `kind must be one of ${KINDS.join(', ')}`);
  const text = typeof data.body === 'string' ? data.body.normalize('NFC').trim() : '';
  if (!text) throw new AppError('bad_request', 'Write a message first.');
  if (text.length > BODY_MAX) throw new AppError('bad_request', `The message is too long: at most ${BODY_MAX} characters.`);
  const replyTo = typeof data.reply_to === 'string' ? data.reply_to.trim() : '';
  if (replyTo && (replyTo.length > 254 || !EMAIL.test(replyTo))) throw new AppError('bad_request', 'The email address does not look right.');
  const page = typeof data.page === 'string' && data.page.startsWith('/') && !data.page.startsWith('//') ? data.page.slice(0, 300) : null;
  const lang = typeof data.lang === 'string' && LANG.test(data.lang) ? data.lang : 'en';
  const member = await currentMember(request, env);
  await env.APP.prepare('INSERT INTO messages (kind, body, reply_to, page, lang, app, user_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
    .bind(data.kind, text, replyTo || null, page, lang, appOf(request), member?.id ?? null)
    .run();
  return json({ ok: true }, NO_STORE);
}

/** @param {Request} request @param {MessagesEnv} env */
async function mine(request, env) {
  const member = await currentMember(request, env);
  if (!member) throw new AppError('unauthorized', 'Sign in to see the messages you sent.');
  const { results } = await env.APP.prepare(
    `SELECT id, created_at, kind, body, status, answer, answered_at, (answered_at IS NOT NULL AND seen_at IS NULL) AS unseen
     FROM messages WHERE user_id = ?1 ORDER BY id DESC LIMIT ?2`,
  ).bind(member.id, MINE_MAX).all();
  return json({ messages: results.map((r) => ({ ...r, unseen: Boolean(r.unseen) })) }, NO_STORE);
}

/** @param {Request} request @param {MessagesEnv} env */
async function seen(request, env) {
  const member = await currentMember(request, env);
  if (!member) throw new AppError('unauthorized', 'Sign in first.');
  await env.APP.prepare('UPDATE messages SET seen_at = unixepoch() WHERE user_id = ?1 AND answered_at IS NOT NULL AND seen_at IS NULL').bind(member.id).run();
  return json({ ok: true }, NO_STORE);
}

/** @param {Request} request @param {MessagesEnv} env */
async function list(request, env) {
  const url = new URL(request.url);
  const status = url.searchParams.get('status') ?? 'new';
  if (status !== 'all' && !STATES.includes(status)) throw new AppError('bad_request', `status must be one of ${STATES.join(', ')} or all`);
  const before = beforeOf(url);
  const limit = limitOf(url, PAGE_SIZE);
  const q = (url.searchParams.get('q') ?? '').normalize('NFC').trim();
  if (q.length > 100) throw new AppError('bad_request', 'q is longer than 100 characters');
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : '';
  const match = `(?1 = '' OR m.body LIKE ?1 ESCAPE '\\' OR m.reply_to LIKE ?1 ESCAPE '\\' OR m.note LIKE ?1 ESCAPE '\\' OR m.answer LIKE ?1 ESCAPE '\\' OR u.name LIKE ?1 ESCAPE '\\')`;
  const { results } = await env.APP.prepare(
    `SELECT m.id, m.created_at, m.kind, m.body, m.reply_to, m.page, m.lang, m.app, m.status, m.note, m.handled_at,
            m.answer, m.answered_at, (m.answered_at IS NOT NULL AND m.seen_at IS NOT NULL) AS answer_seen,
            u.name AS member, a.name AS handled_by
     FROM messages m LEFT JOIN users u ON u.id = m.user_id LEFT JOIN users a ON a.id = m.handled_by
     WHERE ${match} AND (?2 = 'all' OR m.status = ?2) AND m.id < ?3 ORDER BY m.id DESC LIMIT ?4`,
  ).bind(like, status, before, limit + 1).all();
  const { results: counted } = await env.APP.prepare(
    `SELECT m.status, count(*) AS n FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE ${match} GROUP BY m.status`,
  ).bind(like).all();
  const counts = Object.fromEntries(STATES.map((s) => [s, 0]));
  for (const r of counted) counts[String(r.status)] = Number(r.n);
  return json({ messages: results.slice(0, limit).map((r) => ({ ...r, answer_seen: Boolean(r.answer_seen) })), more: results.length > limit, counts }, NO_STORE);
}

/**
 * A message's state, its note, its answer, or several of them.
 * @param {Request} request @param {MessagesEnv} env @param {Member} actor @param {number} id
 */
async function mark(request, env, actor, id) {
  const data = await bodyOf(request);
  if (data.status === undefined && data.note === undefined && data.answer === undefined) throw new AppError('bad_request', 'Send { status }, { note }, { answer } or several');
  if (data.status !== undefined && !STATES.includes(/** @type {string} */ (data.status))) throw new AppError('bad_request', `status must be one of ${STATES.join(', ')}`);
  const { note, answer } = data;
  if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > NOTE_MAX)) throw new AppError('bad_request', `note must be text of at most ${NOTE_MAX} characters, or null`);
  if (answer !== undefined && answer !== null && typeof answer !== 'string') throw new AppError('bad_request', 'answer must be text, or null to take it back');
  const cleanNote = typeof note === 'string' ? note.trim() || null : null;
  const cleanAnswer = typeof answer === 'string' ? answer.normalize('NFC').trim() : null;
  if (typeof answer === 'string') {
    if (!cleanAnswer) throw new AppError('bad_request', 'Write the answer first.');
    if (cleanAnswer.length > ANSWER_MAX) throw new AppError('bad_request', `The answer is too long: at most ${ANSWER_MAX} characters.`);
  }
  const before = /** @type {{ user_id: number | null, status: string } | null} */ (await env.APP.prepare('SELECT user_id, status FROM messages WHERE id = ?1').bind(id).first());
  if (!before) throw new AppError('not_found', `No message ${id}`);
  if (cleanAnswer && before.user_id === null) throw new AppError('bad_request', 'The sender was not signed in and has nowhere to read an answer. Reply by email to the address left, if there is one.');
  // An answer written without a state says "replied"; the sender sees the state either way.
  const next = /** @type {string} */ (data.status ?? (cleanAnswer ? 'replied' : before.status));
  // New to the sender: an answer written, or the state moved to replied or done.
  const answered = Boolean(cleanAnswer) || (next !== before.status && (next === 'replied' || next === 'done'));
  await env.APP.prepare(
    `UPDATE messages SET
       status = ?1,
       note = CASE WHEN ?2 THEN ?3 ELSE note END,
       answer = CASE WHEN ?4 THEN ?5 ELSE answer END,
       answered_at = CASE WHEN ?6 THEN unixepoch() ELSE answered_at END,
       answered_by = CASE WHEN ?6 THEN ?7 ELSE answered_by END,
       seen_at = CASE WHEN ?6 THEN NULL ELSE seen_at END,
       handled_by = ?7, handled_at = unixepoch()
     WHERE id = ?8`,
  ).bind(next, note !== undefined ? 1 : 0, cleanNote, answer !== undefined ? 1 : 0, cleanAnswer, answered ? 1 : 0, actor.id, id).run();
  const row = await env.APP.prepare('SELECT status, note, answer, answered_at FROM messages WHERE id = ?1').bind(id).first();
  return json({ ok: true, ...row }, NO_STORE);
}

/**
 * Every new message marked read, as if each were opened; the rest are left
 * as they are. Answers how many it marked.
 * @param {MessagesEnv} env @param {Member} actor
 */
async function readAll(env, actor) {
  const { meta } = await env.APP.prepare("UPDATE messages SET status = 'read', handled_by = ?1, handled_at = unixepoch() WHERE status = 'new'").bind(actor.id).run();
  return json({ ok: true, marked: meta.changes ?? 0 }, NO_STORE);
}

/** @param {MessagesEnv} env @param {number} id */
async function remove(env, id) {
  const { meta } = await env.APP.prepare('DELETE FROM messages WHERE id = ?1').bind(id).run();
  if (!meta.changes) throw new AppError('not_found', `No message ${id}`);
  return json({ ok: true }, NO_STORE);
}
