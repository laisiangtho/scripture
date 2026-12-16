/**
 * Reading groups, as the site's owners and admins look after them
 * (docs/groups.md): every group but the closed ones, the open ones waiting to
 * be listed in Find a group, pausing a group with a reason, and the reports
 * passed on to the site (by a group's leader or helper, or about a leader).
 *
 *   GET  /api/groups/review                  the groups, and how many wait
 *   POST /api/groups/review/{id}             { listed?, status?: active | paused, note? }
 *   GET  /api/groups/review/reports          reports passed on, still open
 *   POST /api/groups/review/reports/{pid}    { action: keep | remove }
 *
 * Listing is the site's word that it looked: an open or ask group works for
 * the people already in it, and shows in Find a group only once listed.
 */
import { AppError } from '../lib/errors.js';
import { body as bodyOf, json } from '../lib/http.js';
import { atLeast } from '../lib/roles.js';
import { notify } from './notifications.js';

/** @typedef {import('./groups.js').GroupsEnv} GroupsEnv */
/** @typedef {import('../lib/session.js').Member} Member */

const NO_STORE = { headers: { 'cache-control': 'no-store' } };
const ID = /^[1-9]\d{0,9}$/;
const NOTE_MAX = 500;

/** What waits for the site's team: open groups not yet listed, and reports passed on. @param {GroupsEnv} env */
export async function waitingReview(env) {
  const row = await env.APP.prepare(
    `SELECT (SELECT count(*) FROM groups WHERE visibility != 'private' AND listed_at IS NULL AND status = 'active' AND reviewed_at IS NULL) AS groups,
            (SELECT count(DISTINCT r.post_id) FROM group_reports r JOIN group_posts p ON p.id = r.post_id
             WHERE r.status = 'passed' AND p.removed_at IS NULL) AS reports`,
  ).first();
  return { groups: Number(row?.groups ?? 0), reports: Number(row?.reports ?? 0) };
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {string[]} parts */
export async function review(request, env, actor, parts) {
  if (!atLeast(actor.role, 'admin')) throw new AppError('forbidden', 'Only owners and admins look after the groups.');
  const { method } = request;
  if (!parts.length && method === 'GET') return all(env);
  if (parts[0] === 'reports') {
    if (parts.length === 1 && method === 'GET') return passed(env);
    if (parts.length === 2 && ID.test(parts[1]) && method === 'POST') return settle(request, env, actor, Number(parts[1]));
  }
  if (parts.length === 1 && ID.test(parts[0]) && method === 'POST') return decide(request, env, actor, Number(parts[0]));
  throw new AppError('not_found', `No API route for ${method} /api/groups/review/${parts.join('/')}`);
}

/** @param {GroupsEnv} env */
async function all(env) {
  const { results } = await env.APP.prepare(
    `SELECT g.id, g.name, g.about, g.lang, g.visibility, g.status, g.status_note, g.listed_at, g.reviewed_at, g.created_at,
            (SELECT count(*) FROM group_members x WHERE x.group_id = g.id AND x.status = 'active') AS people,
            (SELECT u.name FROM group_members l JOIN users u ON u.id = l.user_id WHERE l.group_id = g.id AND l.role = 'leader') AS leader,
            (SELECT count(*) FROM group_posts p WHERE p.group_id = g.id AND p.removed_at IS NULL) AS posts,
            (SELECT max(p.created_at) FROM group_posts p WHERE p.group_id = g.id) AS active_at,
            (SELECT count(DISTINCT r.post_id) FROM group_reports r JOIN group_posts p ON p.id = r.post_id
             WHERE r.group_id = g.id AND r.status = 'passed' AND p.removed_at IS NULL) AS reports
     FROM groups g WHERE g.status != 'closed'
     ORDER BY (g.visibility != 'private' AND g.listed_at IS NULL AND g.reviewed_at IS NULL AND g.status = 'active') DESC,
              coalesce((SELECT max(p.created_at) FROM group_posts p WHERE p.group_id = g.id), g.created_at) DESC
     LIMIT 500`,
  ).all();
  return json({
    groups: results.map((g) => ({
      ...g, people: Number(g.people), posts: Number(g.posts), reports: Number(g.reports),
      waiting: g.visibility !== 'private' && !g.listed_at && !g.reviewed_at && g.status === 'active',
    })),
    waiting: await waitingReview(env),
  }, NO_STORE);
}

/**
 * Listed or not; paused (with a reason the group sees) or active again.
 * @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {number} id
 */
async function decide(request, env, actor, id) {
  const group = await env.APP.prepare("SELECT id, visibility, status FROM groups WHERE id = ?1 AND status != 'closed'").bind(id).first();
  if (!group) throw new AppError('not_found', 'No such group, or it is closed.');
  const { listed, status, note } = await bodyOf(request);
  if (listed === undefined && status === undefined) throw new AppError('bad_request', 'Nothing to decide: listed or status.');
  const steps = [];
  if (listed !== undefined) {
    if (typeof listed !== 'boolean') throw new AppError('bad_request', 'listed is true or false');
    if (listed && group.visibility === 'private') throw new AppError('conflict', 'A private group is not listed; its leader opens it first.');
    // Looked at either way: a group left unlisted no longer waits.
    steps.push(env.APP.prepare(listed
      ? 'UPDATE groups SET listed_at = unixepoch(), listed_by = ?2, reviewed_at = unixepoch() WHERE id = ?1'
      : 'UPDATE groups SET listed_at = NULL, listed_by = NULL, reviewed_at = unixepoch() WHERE id = ?1').bind(id, actor.id));
  }
  if (status !== undefined) {
    if (status !== 'active' && status !== 'paused') throw new AppError('bad_request', 'status is active or paused');
    const text = typeof note === 'string' ? note.normalize('NFC').trim() : '';
    if (status === 'paused' && !text) throw new AppError('bad_request', 'Say why the group is paused: its people read it.');
    if (text.length > NOTE_MAX) throw new AppError('bad_request', `The reason is too long: at most ${NOTE_MAX} characters.`);
    steps.push(env.APP.prepare('UPDATE groups SET status = ?2, status_note = ?3 WHERE id = ?1').bind(id, status, status === 'paused' ? text : null));
  }
  await env.APP.batch(steps);
  // The leader hears of it: listed, or paused with the reason.
  const leader = await env.APP.prepare("SELECT user_id FROM group_members WHERE group_id = ?1 AND role = 'leader'").bind(id).first();
  if (leader) {
    const notices = [];
    if (listed === true) notices.push({ user_id: Number(leader.user_id), kind: 'listed', group_id: id, actor_id: actor.id });
    if (status === 'paused' && group.status !== 'paused') notices.push({ user_id: Number(leader.user_id), kind: 'paused', group_id: id, actor_id: actor.id, data: { note: String(note ?? '').trim().slice(0, 200) } });
    await notify(env, notices);
  }
  return json({ ok: true }, NO_STORE);
}

/** Reports passed on and not yet settled, a post at a time. @param {GroupsEnv} env */
async function passed(env) {
  const { results } = await env.APP.prepare(
    `SELECT p.id AS post_id, p.body, p.created_at, p.kind, g.id AS group_id, g.name AS group_name,
            w.id AS writer_id, w.name AS writer, wm.role AS writer_role,
            count(r.id) AS reports, group_concat(r.reason, '\n') AS reasons
     FROM group_reports r JOIN group_posts p ON p.id = r.post_id JOIN groups g ON g.id = r.group_id
     LEFT JOIN users w ON w.id = p.user_id LEFT JOIN group_members wm ON wm.group_id = g.id AND wm.user_id = p.user_id
     WHERE r.status = 'passed' AND p.removed_at IS NULL
     GROUP BY p.id ORDER BY max(r.id) DESC LIMIT 200`,
  ).all();
  return json({ reports: results.map((r) => ({ ...r, reports: Number(r.reports), reasons: String(r.reasons ?? '').split('\n') })) }, NO_STORE);
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {number} pid */
async function settle(request, env, actor, pid) {
  const post = await env.APP.prepare('SELECT id, removed_at FROM group_posts WHERE id = ?1').bind(pid).first();
  if (!post || post.removed_at) throw new AppError('not_found', 'That post is no longer there.');
  const { action } = await bodyOf(request);
  if (action !== 'keep' && action !== 'remove') throw new AppError('bad_request', 'action is keep or remove');
  const steps = [env.APP.prepare("UPDATE group_reports SET status = 'done', handled_by = ?2, handled_at = unixepoch() WHERE post_id = ?1 AND status != 'done'").bind(pid, actor.id)];
  if (action === 'remove') steps.unshift(env.APP.prepare('UPDATE group_posts SET removed_at = unixepoch(), removed_by = ?2 WHERE id = ?1').bind(pid, actor.id));
  await env.APP.batch(steps);
  return json({ ok: true }, NO_STORE);
}
