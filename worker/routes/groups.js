/**
 * Reading groups (docs/groups.md). A group reads one plan together, and its
 * members share what a verse meant to them and answer each other.
 *
 * Who may use them is the site's setting `groups.enabled`: off; chosen (owners
 * and admins start groups, and anyone they bring in by an invite link takes
 * part); everyone (any member starts and joins). A group is private (joined
 * by an invite link), open (listed in Find a group, anyone joins) or ask (listed;
 * the leader or a helper lets each one in). An open or ask group is listed only
 * once an owner or admin has looked at it (worker/routes/groupsreview.js).
 *
 *   GET  /api/groups                          the member's groups (?day=: whether each one's reading is read)
 *   POST /api/groups                          { name, about?, lang?, plan? }  start one
 *   GET  /api/groups/find?q=                  groups listed in Find a group
 *   GET  /api/groups/open/{id}                one of them
 *   POST /api/groups/open/{id}                { withdraw? }  join it, ask to, or take the asking back
 *   …    /api/groups/review…                  owners and admins (groupsreview.js)
 *   GET  /api/groups/join/{code}              what an invite link is for
 *   POST /api/groups/join/{code}              join by it
 *   GET  /api/groups/{id}                     the group: plan, pin, people, who has read (?day=),
 *                                             the days the member read (?from= to ?day=)
 *   POST /api/groups/{id}                     { name?, about?, lang?, plan? }   leader, helpers
 *   POST /api/groups/{id}/asking/{uid}        { let }  let someone in who asked, or not: leader, helpers
 *   POST /api/groups/{id}/pin                 { pin: null | { post } | { verse } }  leader, helpers
 *   POST /api/groups/{id}/invite              { days }  a new link; the old one stops  leader, helpers
 *   POST /api/groups/{id}/read                { day, read }  the day's passage read
 *   POST /api/groups/{id}/leave               the leader hands the group on first
 *   POST /api/groups/{id}/close               leader
 *   POST /api/groups/{id}/members/{uid}       { role }  leader: helper, member, leader (hands it on)
 *   POST /api/groups/{id}/members/{uid}/remove   leader; a helper removes members only
 *   GET  /api/groups/{id}/posts               the latest messages, oldest of them first
 *   GET  /api/groups/{id}/posts?after={pid}   the messages since that one
 *   GET  /api/groups/{id}/posts?before={pid}  the page before that one
 *   GET  /api/groups/{id}/posts?kind=prayer   the latest prayer requests
 *   POST /api/groups/{id}/posts               { body, parent?, verse? { book, chapter, verse, to?, translation, quote },
 *                                               prayer?, private? (leaders only), nameless? }  as the group allows
 *   POST /api/groups/{id}/posts/{pid}/answered { answered }   a prayer request: the one who asked, leader, helpers
 *   POST /api/groups/{id}/seen                { upto }  the messages read, for the unread count
 *   POST /api/groups/{id}/posts/{pid}/react   { kind: love | prayed, on }
 *   POST /api/groups/{id}/posts/{pid}/remove  its writer, the leader or a helper
 *   POST /api/groups/{id}/posts/{pid}/report  { reason }
 *   GET  /api/groups/{id}/reports             leader, helpers: what is reported and open
 *   POST /api/groups/{id}/reports/{pid}       { action: remove | keep }  leader, helpers: a reported post
 *   …    /api/groups/invites…, /api/groups/{id}/people…   inviting people in (groupinvites.js)
 *   GET  /api/hidden                          the people the member hid
 *   POST /api/hidden/{uid}                    { hide }  that person's posts left out, in every group
 *
 * A group is the business of its people: everything but joining answers
 * not_found to someone who is not in it, so a group's existence is not given
 * away by its number.
 */
import { checkPlan } from '../../app/core/groupplan.js';
import { AppError } from '../lib/errors.js';
import { body as bodyOf, json } from '../lib/http.js';
import { atLeast } from '../lib/roles.js';
import { getSetting } from '../lib/settings.js';
import { review, waitingReview } from './groupsreview.js';
import { notify } from './notifications.js';
import { answers, people, waitingFor } from './groupinvites.js';

export const NAME_MAX = 60;
export const ABOUT_MAX = 500;
export const POST_MAX = 2000;
export const QUOTE_MAX = 1200;
export const REASON_MAX = 300;
/** Posts (replies included) a member may write in an hour, across groups. */
export const POSTS_AN_HOUR = 60;
/** How long an invite link works, in days, at most. */
export const INVITE_DAYS_MOST = 30;
const NO_STORE = { headers: { 'cache-control': 'no-store' } };
const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CODE = /^[A-Za-z0-9]{8,32}$/;
const ID = /^[1-9]\d{0,9}$/;

/**
 * @typedef {{ APP: D1Database }} GroupsEnv
 * @typedef {import('../lib/session.js').Member} Member
 * @typedef {{ id: number, name: string, about: string|null, lang: string|null, visibility: string, status: string,
 *   plan: string|null, pin: string|null, invite_code: string|null, invite_until: number|null, created_at: number, role: string }} Held
 */

/**
 * What the member may do with groups, for /api/me: use them, and start one.
 * @param {GroupsEnv} env @param {Member} member
 */
export async function groupAccess(env, member) {
  const setting = await getSetting(env, 'groups.enabled');
  if (setting === 'off') return { use: false, start: false, unread: 0 };
  // Messages others wrote since the member last looked, across their groups.
  const row = await env.APP.prepare(
    `SELECT count(DISTINCT m.group_id) AS groups,
            (SELECT count(*) FROM group_posts p JOIN group_members x ON x.group_id = p.group_id AND x.user_id = ?1 AND x.status = 'active'
               JOIN groups g2 ON g2.id = p.group_id AND g2.status != 'closed'
             WHERE p.removed_at IS NULL AND p.id > x.seen_post AND p.user_id != ?1 AND p.seen_by = 'all'
               AND NOT EXISTS (SELECT 1 FROM hidden_people h WHERE h.user_id = ?1 AND h.hidden_id = p.user_id)) AS unread
     FROM group_members m JOIN groups g ON g.id = m.group_id
     WHERE m.user_id = ?1 AND m.status = 'active' AND g.status != 'closed'`,
  ).bind(member.id).first();
  const unread = Number(row?.unread ?? 0);
  // Groups that invited the member and wait for an answer (routes/groupinvites.js).
  const invites = await waitingFor(env, member.id);
  // Owners and admins: open groups to look at, and reports passed on to them.
  if (atLeast(member.role, 'admin')) return { use: true, start: true, unread, invites, review: await waitingReview(env) };
  if (setting === 'everyone') return { use: true, start: true, unread, invites };
  // Chosen people: in a group, or asked into one.
  return { use: Number(row?.groups ?? 0) > 0 || invites > 0, start: false, unread, invites };
}

/**
 * /api/groups…
 * @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {string[]} parts
 */
export async function groups(request, env, actor, parts) {
  const setting = await getSetting(env, 'groups.enabled');
  if (setting === 'off') throw new AppError('unavailable', 'Reading groups are not open on this site yet.');
  const { method } = request;
  if (parts.length === 1 && method === 'GET') return mine(request, env, actor);
  if (parts.length === 1 && method === 'POST') return start(request, env, actor);
  if (parts[1] === 'find' && parts.length === 2 && method === 'GET') return find(request, env, actor);
  if (parts[1] === 'open' && ID.test(parts[2] ?? '') && parts.length === 3) {
    if (method === 'GET') return listedOne(env, actor, Number(parts[2]));
    if (method === 'POST') return askToJoin(request, env, actor, Number(parts[2]));
  }
  if (parts[1] === 'review') return review(request, env, actor, parts.slice(2));
  if (parts[1] === 'invites') return answers(request, env, actor, parts.slice(2));
  if (parts[1] === 'join' && parts.length === 3 && CODE.test(parts[2])) {
    if (method === 'GET') return invited(env, actor, parts[2]);
    if (method === 'POST') return join(env, actor, parts[2]);
  }
  if (!ID.test(parts[1] ?? '')) throw new AppError('not_found', `No API route for ${method} /api/${parts.join('/')}`);
  const group = await held(env, actor, Number(parts[1]));
  const rest = parts.slice(2);
  const [what, sub, deed] = rest;
  if (!rest.length && method === 'GET') return show(request, env, actor, group);
  if (!rest.length && method === 'POST') return change(request, env, actor, group);
  if (method === 'POST' && rest.length === 1) {
    if (what === 'invite') return invite(request, env, group);
    if (what === 'pin') return pin(request, env, actor, group);
    if (what === 'read') return markRead(request, env, actor, group);
    if (what === 'leave') return leave(env, actor, group);
    if (what === 'seen') return seenUpto(request, env, actor, group);
    if (what === 'close') return close(env, group);
  }
  if (what === 'people') return people(request, env, actor, group, rest.slice(1));
  if (what === 'asking' && ID.test(sub ?? '') && rest.length === 2 && method === 'POST') return letIn(request, env, actor, group, Number(sub));
  if (what === 'members' && ID.test(sub ?? '') && method === 'POST') {
    if (rest.length === 2) return setRole(request, env, actor, group, Number(sub));
    if (rest.length === 3 && deed === 'remove') return removeMember(env, actor, group, Number(sub));
  }
  if (what === 'posts') {
    if (rest.length === 1 && method === 'GET') return posts(request, env, actor, group);
    if (rest.length === 1 && method === 'POST') return write(request, env, actor, group);
    if (ID.test(sub ?? '') && rest.length === 3 && method === 'POST') {
      if (deed === 'react') return react(request, env, actor, group, Number(sub));
      if (deed === 'answered') return answered(request, env, actor, group, Number(sub));
      if (deed === 'remove') return removePost(env, actor, group, Number(sub));
      if (deed === 'report') return report(request, env, actor, group, Number(sub));
    }
  }
  if (what === 'reports') {
    if (rest.length === 1 && method === 'GET') return reports(env, group);
    if (rest.length === 2 && ID.test(sub ?? '') && method === 'POST') return settle(request, env, actor, group, Number(sub));
  }
  throw new AppError('not_found', `No API route for ${method} /api/${parts.join('/')}`);
}

/**
 * /api/hidden…: the people a member hid.
 * @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {string[]} parts
 */
export async function hidden(request, env, actor, parts) {
  if (parts.length === 1 && request.method === 'GET') {
    const { results } = await env.APP.prepare('SELECT u.id, u.name, u.avatar_url FROM hidden_people h JOIN users u ON u.id = h.hidden_id WHERE h.user_id = ?1 ORDER BY h.created_at DESC').bind(actor.id).all();
    return json({ people: results }, NO_STORE);
  }
  if (parts.length === 2 && ID.test(parts[1]) && request.method === 'POST') {
    const other = Number(parts[1]);
    if (other === actor.id) throw new AppError('bad_request', 'You cannot hide yourself.');
    const { hide } = await bodyOf(request);
    if (typeof hide !== 'boolean') throw new AppError('bad_request', 'hide is true or false');
    if (hide) {
      const known = await env.APP.prepare('SELECT 1 AS n FROM users WHERE id = ?1').bind(other).first();
      if (!known) throw new AppError('not_found', 'No such member');
      await env.APP.prepare('INSERT OR IGNORE INTO hidden_people (user_id, hidden_id) VALUES (?1, ?2)').bind(actor.id, other).run();
    } else {
      await env.APP.prepare('DELETE FROM hidden_people WHERE user_id = ?1 AND hidden_id = ?2').bind(actor.id, other).run();
    }
    return json({ ok: true }, NO_STORE);
  }
  throw new AppError('not_found', `No API route for ${request.method} /api/${parts.join('/')}`);
}

/**
 * What a member leaves in groups when their account goes: their places,
 * posts, marks and reports. A group they led passes to its longest-standing
 * helper, else its longest-standing member, else it is closed.
 * @param {D1Database} db @param {number} id
 * @returns {Promise<D1PreparedStatement[]>}
 */
export async function forgetInGroups(db, id) {
  const { results: led } = await db.prepare("SELECT group_id FROM group_members WHERE user_id = ?1 AND role = 'leader'").bind(id).all();
  const handover = [];
  for (const { group_id: gid } of led) {
    const next = await db.prepare(
      "SELECT user_id FROM group_members WHERE group_id = ?1 AND user_id != ?2 AND status = 'active' ORDER BY role = 'helper' DESC, joined_at, user_id LIMIT 1",
    ).bind(gid, id).first();
    handover.push(next
      ? db.prepare("UPDATE group_members SET role = 'leader' WHERE group_id = ?1 AND user_id = ?2").bind(gid, next.user_id)
      : db.prepare("UPDATE groups SET status = 'closed', invite_code = NULL WHERE id = ?1").bind(gid));
  }
  return [
    db.prepare('DELETE FROM group_reactions WHERE user_id = ?1').bind(id),
    db.prepare('DELETE FROM group_reactions WHERE post_id IN (SELECT id FROM group_posts WHERE user_id = ?1)').bind(id),
    db.prepare('DELETE FROM group_reports WHERE user_id = ?1 OR post_id IN (SELECT id FROM group_posts WHERE user_id = ?1)').bind(id),
    db.prepare('UPDATE group_reports SET handled_by = NULL WHERE handled_by = ?1').bind(id),
    // Others' replies stay in the conversation, no longer quoting what went.
    db.prepare('UPDATE group_posts SET parent_id = NULL WHERE parent_id IN (SELECT id FROM group_posts WHERE user_id = ?1)').bind(id),
    db.prepare('DELETE FROM group_posts WHERE user_id = ?1').bind(id),
    db.prepare('UPDATE group_posts SET removed_by = NULL WHERE removed_by = ?1').bind(id),
    db.prepare('DELETE FROM group_reads WHERE user_id = ?1').bind(id),
    db.prepare('DELETE FROM hidden_people WHERE user_id = ?1 OR hidden_id = ?1').bind(id),
    db.prepare('DELETE FROM group_members WHERE user_id = ?1').bind(id),
    ...handover,
    db.prepare('UPDATE groups SET created_by = NULL WHERE created_by = ?1').bind(id),
    db.prepare('UPDATE groups SET listed_by = NULL WHERE listed_by = ?1').bind(id),
    db.prepare('UPDATE groups SET pinned_by = NULL WHERE pinned_by = ?1').bind(id),
  ];
}

// ------------------------------------------------------------------ the member's groups

/** @param {GroupsEnv} env @param {Member} actor */
async function mine(request, env, actor) {
  const access = await groupAccess(env, actor);
  const day = dayParam(request, 'day');
  const { results } = await env.APP.prepare(
    `SELECT g.id, g.name, g.about, g.lang, g.visibility, g.status, g.status_note, g.plan, g.pin, m.role,
            (SELECT 1 FROM group_reads r WHERE r.group_id = g.id AND r.user_id = ?1 AND r.day = ?2) AS read_today,
            (SELECT count(*) FROM group_members x WHERE x.group_id = g.id AND x.status = 'active') AS people,
            CASE WHEN m.role = 'member' THEN 0 ELSE (SELECT count(*) FROM group_members a WHERE a.group_id = g.id AND a.status = 'asked') END AS asking,
            (SELECT count(*) FROM group_posts p WHERE p.group_id = g.id AND p.removed_at IS NULL AND p.id > m.seen_post AND p.user_id != ?1 AND p.seen_by = 'all'
               AND NOT EXISTS (SELECT 1 FROM hidden_people h WHERE h.user_id = ?1 AND h.hidden_id = p.user_id)) AS unread,
            l.id AS last_id, l.body AS last_body, l.created_at AS last_at, l.user_id = ?1 AS last_mine,
            CASE WHEN l.nameless = 1 AND l.user_id != ?1 AND m.role = 'member' THEN NULL ELSE lu.name END AS last_name
     FROM group_members m JOIN groups g ON g.id = m.group_id
     LEFT JOIN group_posts l ON l.id = (SELECT max(p.id) FROM group_posts p WHERE p.group_id = g.id AND p.removed_at IS NULL AND (p.seen_by = 'all' OR p.user_id = ?1))
     LEFT JOIN users lu ON lu.id = l.user_id
     WHERE m.user_id = ?1 AND m.status = 'active' AND g.status != 'closed'
     ORDER BY coalesce(l.created_at, g.created_at) DESC`,
  ).bind(actor.id, day ?? '').all();
  const out = [];
  for (const { last_id: lid, last_body: body, last_at: at, last_name: name, last_mine: me, read_today: read, pin: held, ...row } of results) {
    out.push({
      ...shape(row), unread: Number(row.unread), asking: Number(row.asking),
      read: day ? Boolean(read) : null,
      pin: await pinOf(env, actor, row.id, held),
      last: lid ? { id: lid, body: String(body).slice(0, 140), at, name, mine: Boolean(me) } : null,
    });
  }
  return json({ groups: out, start: access.start }, NO_STORE);
}

/** A date asked for by name, checked; null when not asked. */
function dayParam(request, name) {
  const day = new URL(request.url).searchParams.get(name);
  if (day !== null && !ISO_DATE.test(day)) throw new AppError('bad_request', `${name} is a date, YYYY-MM-DD`);
  return day;
}

/**
 * What is pinned at the top of a group, as the member sees it: a message
 * (gone, or by someone the member hid: nothing) or a verse with its words.
 * @param {GroupsEnv} env @param {Member} actor @param {number} gid @param {string|null} held
 */
async function pinOf(env, actor, gid, held) {
  if (!held) return null;
  const saved = JSON.parse(held);
  if (saved.verse) return { kind: 'verse', verse: saved.verse };
  const row = await env.APP.prepare(
    `SELECT p.id, p.body, p.created_at, p.book, p.chapter, p.verse, p.verse_to, p.translation, p.quote, p.nameless, p.kind, u.id AS uid, u.name, u.avatar_url
     FROM group_posts p LEFT JOIN users u ON u.id = p.user_id
     WHERE p.id = ?1 AND p.group_id = ?2 AND p.removed_at IS NULL AND p.seen_by = 'all'
       AND NOT EXISTS (SELECT 1 FROM hidden_people h WHERE h.user_id = ?3 AND h.hidden_id = p.user_id)`,
  ).bind(saved.post, gid, actor.id).first();
  if (!row) return null;
  return {
    kind: 'post', id: row.id, body: row.body, created_at: row.created_at, prayer: row.kind === 'prayer',
    by: row.uid && !row.nameless ? { id: row.uid, name: row.name, avatar_url: row.avatar_url } : null,
    verse: row.book ? { book: row.book, chapter: row.chapter, verse: row.verse, to: row.verse_to, translation: row.translation, quote: row.quote } : null,
  };
}

/** A group's row as the app reads it: the plan parsed. */
export function shape(row) {
  const out = { ...row, plan: row.plan ? JSON.parse(row.plan) : null };
  if ('prayer_private' in row) out.prayer_private = Boolean(row.prayer_private);
  if ('prayer_nameless' in row) out.prayer_nameless = Boolean(row.prayer_nameless);
  return out;
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor */
async function start(request, env, actor) {
  const access = await groupAccess(env, actor);
  if (!access.start) throw new AppError('forbidden', 'Starting a group is open to owners and admins for now.');
  const data = await bodyOf(request);
  const fields = details(data, true);
  const row = /** @type {{ id: number }} */ (await env.APP.prepare(
    'INSERT INTO groups (created_by, name, about, lang, plan) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id',
  ).bind(actor.id, fields.name, fields.about ?? null, fields.lang ?? null, fields.plan ?? null).first());
  await env.APP.prepare("INSERT INTO group_members (group_id, user_id, role) VALUES (?1, ?2, 'leader')").bind(row.id, actor.id).run();
  return json({ id: row.id }, NO_STORE);
}

/**
 * The fields a group's name and plan may be changed by, checked.
 * @param {Record<string, unknown>} data @param {boolean} creating
 */
function details(data, creating) {
  /** @type {{ name?: string, about?: string|null, lang?: string|null, plan?: string|null, visibility?: string, prayer_private?: number, prayer_nameless?: number }} */
  const out = {};
  // Whether a prayer request may be for the leader and helpers only, or go without a name.
  if (data.visibility !== undefined) {
    if (!['private', 'open', 'ask'].includes(data.visibility)) throw new AppError('bad_request', 'visibility is private, open or ask');
    out.visibility = data.visibility;
  }
  for (const key of ['prayer_private', 'prayer_nameless']) {
    if (data[key] === undefined) continue;
    if (typeof data[key] !== 'boolean') throw new AppError('bad_request', `${key} is true or false`);
    out[key] = data[key] ? 1 : 0;
  }
  if (creating || data.name !== undefined) {
    const name = typeof data.name === 'string' ? data.name.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
    if (!name) throw new AppError('bad_request', 'Give the group a name.');
    if (name.length > NAME_MAX) throw new AppError('bad_request', `The name is too long: at most ${NAME_MAX} characters.`);
    out.name = name;
  }
  if (data.about !== undefined) {
    if (data.about !== null && typeof data.about !== 'string') throw new AppError('bad_request', 'about is text');
    const about = typeof data.about === 'string' ? data.about.normalize('NFC').trim() : '';
    if (about.length > ABOUT_MAX) throw new AppError('bad_request', `The description is too long: at most ${ABOUT_MAX} characters.`);
    out.about = about || null;
  }
  if (data.lang !== undefined) {
    if (data.lang !== null && (typeof data.lang !== 'string' || !LANG.test(data.lang))) throw new AppError('bad_request', 'lang is a language code, such as ctd or en');
    out.lang = data.lang;
  }
  if (data.plan !== undefined) {
    if (data.plan === null) out.plan = null;
    else {
      const wrong = checkPlan(data.plan);
      if (wrong) throw new AppError('bad_request', wrong);
      out.plan = JSON.stringify(data.plan);
    }
  }
  return out;
}

// ------------------------------------------------------------------ joining

/** The group an invite code is for, while it works. @param {GroupsEnv} env @param {string} code */
async function byCode(env, code) {
  const group = await env.APP.prepare(
    "SELECT id, name, about, lang, status, invite_until FROM groups WHERE invite_code IN (?1, ?2) AND status = 'active'",
  ).bind(code, code.toUpperCase()).first(); // a short code typed in lower case; links made before them are mixed case
  if (!group || (group.invite_until && Number(group.invite_until) < Date.now() / 1000)) {
    throw new AppError('not_found', 'This invite link no longer works. Ask the group for a new one.');
  }
  return group;
}

/** @param {GroupsEnv} env @param {Member} actor @param {string} code */
async function invited(env, actor, code) {
  const group = await byCode(env, code);
  const counts = /** @type {{ people: number }} */ (await env.APP.prepare("SELECT count(*) AS people FROM group_members WHERE group_id = ?1 AND status = 'active'").bind(group.id).first());
  const leader = await env.APP.prepare("SELECT u.name FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ?1 AND m.role = 'leader'").bind(group.id).first();
  const member = await env.APP.prepare("SELECT 1 AS n FROM group_members WHERE group_id = ?1 AND user_id = ?2 AND status = 'active'").bind(group.id, actor.id).first();
  return json({ group: { id: group.id, name: group.name, about: group.about, lang: group.lang, people: Number(counts.people), leader: leader?.name ?? null, member: Boolean(member) } }, NO_STORE);
}

/** @param {GroupsEnv} env @param {Member} actor @param {string} code */
async function join(env, actor, code) {
  const group = await byCode(env, code);
  await env.APP.prepare(
    "INSERT INTO group_members (group_id, user_id, role, status) VALUES (?1, ?2, 'member', 'active') ON CONFLICT (group_id, user_id) DO UPDATE SET status = 'active'",
  ).bind(group.id, actor.id).run();
  return json({ id: group.id }, NO_STORE);
}

/**
 * The groups listed in Find a group: open or ask, looked at by the site's
 * team, active; the most people first. `q` looks in names and descriptions.
 * @param {Request} request @param {GroupsEnv} env @param {Member} actor
 */
async function find(request, env, actor) {
  const access = await groupAccess(env, actor);
  if (!access.use) throw new AppError('forbidden', 'Reading groups are open to chosen people for now.');
  const q = (new URL(request.url).searchParams.get('q') ?? '').normalize('NFC').trim().slice(0, 60);
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const { results } = await env.APP.prepare(
    `${LISTED_SELECT}
     WHERE g.listed_at IS NOT NULL AND g.visibility != 'private' AND g.status = 'active' AND ${NOT_TEST}
       AND (?2 = '' OR g.name LIKE ?3 ESCAPE '\\' OR coalesce(g.about, '') LIKE ?3 ESCAPE '\\')
     ORDER BY people DESC, g.listed_at DESC LIMIT 60`,
  ).bind(actor.id, q, like).all();
  return json({ groups: results.map(listedShape) }, NO_STORE);
}

/** A group led by a test account is never in Find a group. */
const NOT_TEST = `NOT EXISTS (SELECT 1 FROM group_members tl JOIN users tu ON tu.id = tl.user_id WHERE tl.group_id = g.id AND tl.role = 'leader' AND tu.test = 1)`;

const LISTED_SELECT = `SELECT g.id, g.name, g.about, g.lang, g.visibility, g.plan,
            (SELECT count(*) FROM group_members x WHERE x.group_id = g.id AND x.status = 'active') AS people,
            (SELECT u.name FROM group_members l JOIN users u ON u.id = l.user_id WHERE l.group_id = g.id AND l.role = 'leader') AS leader,
            (SELECT m.status FROM group_members m WHERE m.group_id = g.id AND m.user_id = ?1) AS place
     FROM groups g`;

function listedShape({ place, ...row }) {
  return { ...shape(row), people: Number(row.people), member: place === 'active', asked: place === 'asked' };
}

/** A group of Find a group, or not_found. @param {GroupsEnv} env @param {Member} actor @param {number} id */
async function listedOne(env, actor, id) {
  const access = await groupAccess(env, actor);
  if (!access.use) throw new AppError('forbidden', 'Reading groups are open to chosen people for now.');
  const row = await env.APP.prepare(`${LISTED_SELECT}
     WHERE g.id = ?2 AND g.listed_at IS NOT NULL AND g.visibility != 'private' AND g.status = 'active' AND ${NOT_TEST}`).bind(actor.id, id).first();
  if (!row) throw new AppError('not_found', 'That group is not open to join.');
  return json({ group: listedShape(row) }, NO_STORE);
}

/**
 * Join an open group; ask to join one that asks (the leader or a helper lets
 * each one in); or take the asking back.
 * @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {number} id
 */
async function askToJoin(request, env, actor, id) {
  const shown = await (await listedOne(env, actor, id)).json();
  const group = shown.group;
  const { withdraw } = await bodyOf(request);
  if (withdraw === true) {
    await env.APP.prepare("DELETE FROM group_members WHERE group_id = ?1 AND user_id = ?2 AND status = 'asked'").bind(id, actor.id).run();
    return json({ id, status: null }, NO_STORE);
  }
  if (group.member) return json({ id, status: 'active' }, NO_STORE);
  const status = group.visibility === 'open' ? 'active' : 'asked';
  await env.APP.prepare(
    "INSERT INTO group_members (group_id, user_id, role, status) VALUES (?1, ?2, 'member', ?3) ON CONFLICT (group_id, user_id) DO UPDATE SET status = ?3, joined_at = unixepoch()",
  ).bind(id, actor.id, status).run();
  if (status === 'asked') {
    const { results: leading } = await env.APP.prepare("SELECT user_id FROM group_members WHERE group_id = ?1 AND status = 'active' AND role != 'member'").bind(id).all();
    await notify(env, leading.map((l) => ({ user_id: Number(l.user_id), kind: 'asked', group_id: id, actor_id: actor.id })));
  }
  return json({ id, status }, NO_STORE);
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group @param {number} uid */
async function letIn(request, env, actor, group, uid) {
  mustLead(group);
  mustBeActive(group);
  const { let: yes } = await bodyOf(request);
  if (typeof yes !== 'boolean') throw new AppError('bad_request', 'let is true or false');
  const row = await env.APP.prepare("SELECT 1 AS n FROM group_members WHERE group_id = ?1 AND user_id = ?2 AND status = 'asked'").bind(group.id, uid).first();
  if (!row) throw new AppError('not_found', 'That person is not waiting to join.');
  await env.APP.prepare(yes
    ? "UPDATE group_members SET status = 'active', joined_at = unixepoch() WHERE group_id = ?1 AND user_id = ?2"
    : 'DELETE FROM group_members WHERE group_id = ?1 AND user_id = ?2').bind(group.id, uid).run();
  if (yes) await notify(env, [{ user_id: uid, kind: 'let_in', group_id: group.id, actor_id: actor.id }]);
  return json({ ok: true }, NO_STORE);
}

// ------------------------------------------------------------------ a group

/**
 * The group, as the member holds it; not_found to anyone not in it.
 * @param {GroupsEnv} env @param {Member} actor @param {number} id @returns {Promise<Held>}
 */
async function held(env, actor, id) {
  const row = await env.APP.prepare(
    `SELECT g.id, g.name, g.about, g.lang, g.visibility, g.status, g.status_note, g.plan, g.pin, g.invite_code, g.invite_until, g.created_at, g.prayer_private, g.prayer_nameless, g.listed_at, m.role, m.muted_until
     FROM groups g JOIN group_members m ON m.group_id = g.id AND m.user_id = ?2 AND m.status = 'active'
     WHERE g.id = ?1 AND g.status != 'closed'`,
  ).bind(id, actor.id).first();
  if (!row) throw new AppError('not_found', 'No such group, or you are not in it.');
  return /** @type {Held} */ (row);
}

const leads = (group) => group.role === 'leader' || group.role === 'helper';
function mustLead(group) {
  if (!leads(group)) throw new AppError('forbidden', 'Only the group’s leader and helpers do this.');
}
function mustBeActive(group) {
  if (group.status === 'paused') throw new AppError('conflict', 'This group is paused for now; nothing can be posted or changed.');
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group */
async function show(request, env, actor, group) {
  const day = dayParam(request, 'day');
  const from = dayParam(request, 'from');
  const { results } = await env.APP.prepare(
    `SELECT u.id, u.name, u.avatar_url, m.role, m.joined_at, m.show_read,
            (SELECT 1 FROM group_reads r WHERE r.group_id = m.group_id AND r.user_id = m.user_id AND r.day = ?3) AS read
     FROM group_members m JOIN users u ON u.id = m.user_id
     WHERE m.group_id = ?1 AND m.status = 'active'
     ORDER BY m.role = 'leader' DESC, m.role = 'helper' DESC, u.name COLLATE NOCASE`,
  ).bind(group.id, actor.id, day ?? '').all();
  // Whether someone has read is theirs to show; the member sees their own.
  const people = results.map((p) => ({
    id: p.id, name: p.name, avatar_url: p.avatar_url, role: p.role, joined_at: p.joined_at,
    read: day && (p.show_read || p.id === actor.id) ? Boolean(p.read) : null,
  }));
  const open = leads(group)
    ? Number((/** @type {{ n: number }} */ (await env.APP.prepare("SELECT count(*) AS n FROM group_reports WHERE group_id = ?1 AND status = 'new'").bind(group.id).first())).n)
    : 0;
  // The member's own reading days, for the week at the top of the conversation.
  const { results: days } = day && from
    ? await env.APP.prepare('SELECT day FROM group_reads WHERE group_id = ?1 AND user_id = ?2 AND day >= ?3 AND day <= ?4 ORDER BY day')
      .bind(group.id, actor.id, from, day).all()
    : { results: [] };
  // Those waiting to be let in, for the leader and helpers.
  const { results: asked } = leads(group)
    ? await env.APP.prepare(
      `SELECT u.id, u.name, u.avatar_url, m.joined_at AS asked_at FROM group_members m JOIN users u ON u.id = m.user_id
       WHERE m.group_id = ?1 AND m.status = 'asked' ORDER BY m.joined_at`,
    ).bind(group.id).all()
    : { results: [] };
  const { invite_code: code, invite_until: until, muted_until: muted, pin: held, listed_at: listed, ...rest } = group;
  return json({
    group: {
      ...shape(rest),
      pin: await pinOf(env, actor, group.id, held),
      read_days: days.map((r) => r.day),
      // The link is for those who bring people in.
      invite: leads(group) && code ? { code, until } : null,
      muted_until: muted && Number(muted) > Date.now() / 1000 ? muted : null,
      reports: open,
      listed: Boolean(listed),
    },
    people,
    asking: asked,
  }, NO_STORE);
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group */
async function change(request, env, actor, group) {
  mustLead(group);
  mustBeActive(group);
  const fields = details(await bodyOf(request), false);
  const keys = Object.keys(fields);
  if (!keys.length) throw new AppError('bad_request', 'Nothing to change: name, about, lang, plan, visibility, prayer_private or prayer_nameless.');
  if (fields.visibility !== undefined && group.role !== 'leader') throw new AppError('forbidden', 'Only the leader chooses who may join.');
  // Private again: out of Find a group; listed again only after another look.
  const unlist = fields.visibility === 'private' ? ', listed_at = NULL, listed_by = NULL, reviewed_at = NULL' : '';
  await env.APP.prepare(`UPDATE groups SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(', ')}${unlist} WHERE id = ?1`).bind(group.id, ...keys.map((k) => fields[k])).run();
  return show(new Request('https://x/'), env, actor, await held(env, actor, group.id));
}

/**
 * What is held at the top of the conversation: a message of the group, a
 * verse with its words, or nothing.
 * @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group
 */
async function pin(request, env, actor, group) {
  mustLead(group);
  mustBeActive(group);
  const { pin: asked } = await bodyOf(request);
  let saved = null;
  if (asked !== null) {
    if (typeof asked !== 'object' || Array.isArray(asked) || asked === undefined) throw new AppError('bad_request', 'pin is null, { post } or { verse }');
    const o = /** @type {Record<string, unknown>} */ (asked);
    if (o.post !== undefined) {
      if (!Number.isInteger(o.post) || /** @type {number} */ (o.post) < 1) throw new AppError('bad_request', 'pin.post is a message’s number');
      const post = await postIn(env, group, /** @type {number} */ (o.post));
      if (post.seen_by !== 'all') throw new AppError('bad_request', 'Only a message everyone sees is pinned.');
      saved = { post: o.post };
    } else if (o.verse !== undefined) {
      saved = { verse: verseOf(o.verse) };
    } else {
      throw new AppError('bad_request', 'pin is null, { post } or { verse }');
    }
  }
  await env.APP.prepare('UPDATE groups SET pin = ?2, pinned_by = ?3, pinned_at = ?4 WHERE id = ?1')
    .bind(group.id, saved ? JSON.stringify(saved) : null, saved ? actor.id : null, saved ? Math.floor(Date.now() / 1000) : null).run();
  return json({ pin: await pinOf(env, actor, group.id, saved ? JSON.stringify(saved) : null) }, NO_STORE);
}

/** @param {Request} request @param {GroupsEnv} env @param {Held} group */
async function invite(request, env, group) {
  mustLead(group);
  mustBeActive(group);
  const { days } = await bodyOf(request);
  if (!Number.isInteger(days) || days < 1 || days > INVITE_DAYS_MOST) throw new AppError('bad_request', `days is a whole number from 1 to ${INVITE_DAYS_MOST}`);
  const code = randomCode();
  const until = Math.floor(Date.now() / 1000) + /** @type {number} */ (days) * 86400;
  await env.APP.prepare('UPDATE groups SET invite_code = ?2, invite_until = ?3 WHERE id = ?1').bind(group.id, code, until).run();
  return json({ invite: { code, until } }, NO_STORE);
}

/**
 * Eight capitals and digits, from the platform's random source: short
 * enough to read out or type (shown as KX7M-4QPA), no look-alikes (0 O 1 I),
 * 32 of them so every byte maps evenly. 32^8 is about 10^12.
 */
function randomCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((b) => letters[b % 32]).join('');
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group */
async function markRead(request, env, actor, group) {
  const { day, read } = await bodyOf(request);
  if (typeof day !== 'string' || !ISO_DATE.test(day)) throw new AppError('bad_request', 'day is a date, YYYY-MM-DD');
  if (typeof read !== 'boolean') throw new AppError('bad_request', 'read is true or false');
  await env.APP.prepare(read
    ? 'INSERT OR IGNORE INTO group_reads (group_id, user_id, day) VALUES (?1, ?2, ?3)'
    : 'DELETE FROM group_reads WHERE group_id = ?1 AND user_id = ?2 AND day = ?3').bind(group.id, actor.id, day).run();
  return json({ ok: true }, NO_STORE);
}

/** @param {GroupsEnv} env @param {Member} actor @param {Held} group */
async function leave(env, actor, group) {
  if (group.role === 'leader') {
    const others = /** @type {{ n: number }} */ (await env.APP.prepare("SELECT count(*) AS n FROM group_members WHERE group_id = ?1 AND user_id != ?2 AND status = 'active'").bind(group.id, actor.id).first());
    if (Number(others.n) > 0) throw new AppError('conflict', 'Hand the group to someone else first, or close it.');
    await env.APP.batch([
      env.APP.prepare('DELETE FROM group_members WHERE group_id = ?1 AND user_id = ?2').bind(group.id, actor.id),
      env.APP.prepare("UPDATE groups SET status = 'closed', invite_code = NULL WHERE id = ?1").bind(group.id),
    ]);
    return json({ ok: true, closed: true }, NO_STORE);
  }
  await env.APP.prepare('DELETE FROM group_members WHERE group_id = ?1 AND user_id = ?2').bind(group.id, actor.id).run();
  return json({ ok: true }, NO_STORE);
}

/** @param {GroupsEnv} env @param {Held} group */
async function close(env, group) {
  if (group.role !== 'leader') throw new AppError('forbidden', 'Only the leader closes the group.');
  await env.APP.prepare("UPDATE groups SET status = 'closed', invite_code = NULL WHERE id = ?1").bind(group.id).run();
  return json({ ok: true }, NO_STORE);
}

/** The other member's place in the group, or not_found. */
async function placeOf(env, group, uid) {
  const row = await env.APP.prepare("SELECT role FROM group_members WHERE group_id = ?1 AND user_id = ?2 AND status = 'active'").bind(group.id, uid).first();
  if (!row) throw new AppError('not_found', 'That person is not in this group.');
  return String(row.role);
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group @param {number} uid */
async function setRole(request, env, actor, group, uid) {
  if (group.role !== 'leader') throw new AppError('forbidden', 'Only the leader chooses helpers and hands the group on.');
  mustBeActive(group);
  if (uid === actor.id) throw new AppError('bad_request', 'Hand the group to someone else to change your own place.');
  const { role } = await bodyOf(request);
  if (role !== 'helper' && role !== 'member' && role !== 'leader') throw new AppError('bad_request', 'role is leader, helper or member');
  await placeOf(env, group, uid);
  if (role === 'leader') {
    // Handing the group on: the leader becomes a helper, in one step.
    await env.APP.batch([
      env.APP.prepare("UPDATE group_members SET role = 'helper' WHERE group_id = ?1 AND user_id = ?2").bind(group.id, actor.id),
      env.APP.prepare("UPDATE group_members SET role = 'leader' WHERE group_id = ?1 AND user_id = ?2").bind(group.id, uid),
    ]);
  } else {
    await env.APP.prepare('UPDATE group_members SET role = ?3 WHERE group_id = ?1 AND user_id = ?2').bind(group.id, uid, role).run();
  }
  return json({ ok: true }, NO_STORE);
}

/** @param {GroupsEnv} env @param {Member} actor @param {Held} group @param {number} uid */
async function removeMember(env, actor, group, uid) {
  mustLead(group);
  if (uid === actor.id) throw new AppError('bad_request', 'Leave the group instead.');
  const role = await placeOf(env, group, uid);
  if (role === 'leader') throw new AppError('forbidden', 'The leader cannot be removed.');
  if (role === 'helper' && group.role !== 'leader') throw new AppError('forbidden', 'Only the leader removes a helper.');
  await env.APP.prepare('DELETE FROM group_members WHERE group_id = ?1 AND user_id = ?2').bind(group.id, uid).run();
  return json({ ok: true }, NO_STORE);
}

// ------------------------------------------------------------------ posts

/** A page of messages. */
const PAGE = 50;

/**
 * The conversation, oldest first: the latest page; or what came after a
 * message (for what arrived since); or the page before one (scrolling up).
 * Removed messages, and the people the member hid, are left out; a message
 * the member wrote is always theirs to see.
 * @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group
 */
async function posts(request, env, actor, group) {
  const url = new URL(request.url);
  const after = url.searchParams.get('after');
  const before = url.searchParams.get('before');
  if (after !== null && !ID.test(after)) throw new AppError('bad_request', 'after is the number of the last message held');
  if (before !== null && !ID.test(before)) throw new AppError('bad_request', 'before is the number of the first message held');
  const kind = url.searchParams.get('kind');
  if (kind !== null && kind !== 'prayer') throw new AppError('bad_request', 'kind is prayer');
  const lead = leads(group) ? 1 : 0;
  // Requests for the leaders only: theirs, their writer's, and the answers to them for their writer.
  const seen = `p.removed_at IS NULL AND (p.user_id IS NULL OR p.user_id = ?2 OR p.user_id NOT IN (SELECT hidden_id FROM hidden_people WHERE user_id = ?2))
                AND (p.seen_by = 'all' OR p.user_id = ?2 OR ?3 = 1 OR q.user_id = ?2)`;
  const where = `${after !== null ? 'p.id > ?4' : before !== null ? 'p.id < ?4' : '?4 = 0'}${kind ? " AND p.kind = 'prayer'" : ''}`;
  const order = after !== null ? 'ASC' : 'DESC';
  const { results } = await env.APP.prepare(
    `SELECT p.id, p.parent_id, p.kind, p.created_at, p.body, p.book, p.chapter, p.verse, p.verse_to, p.translation, p.quote, p.seen_by, p.nameless, p.answered_at,
            p.user_id, u.name, u.avatar_url,
            q.body AS parent_body, qu.name AS parent_name, q.removed_at AS parent_removed, q.nameless AS parent_nameless, q.user_id AS parent_user,
            (SELECT count(*) FROM group_reactions r WHERE r.post_id = p.id AND r.kind = 'love') AS loves,
            (SELECT count(*) FROM group_reactions r WHERE r.post_id = p.id AND r.kind = 'prayed') AS prayed,
            (SELECT group_concat(r.kind) FROM group_reactions r WHERE r.post_id = p.id AND r.user_id = ?2) AS mine_kinds
     FROM group_posts p LEFT JOIN users u ON u.id = p.user_id
     LEFT JOIN group_posts q ON q.id = p.parent_id LEFT JOIN users qu ON qu.id = q.user_id
     WHERE p.group_id = ?1 AND ${where} AND ${seen}
     ORDER BY p.id ${order} LIMIT ?5`,
  ).bind(group.id, actor.id, lead, Number(after ?? before ?? 0), PAGE + 1).all();
  const more = results.length > PAGE;
  const page = results.slice(0, PAGE);
  if (order === 'DESC') page.reverse();
  const out = (p) => {
    const nameless = Boolean(p.nameless) && p.user_id !== actor.id && !lead;
    const mineKinds = String(p.mine_kinds ?? '').split(',');
    return {
      id: p.id, kind: p.kind, created_at: p.created_at, body: p.body,
      verse: p.book ? { book: p.book, chapter: p.chapter, verse: p.verse, to: p.verse_to, translation: p.translation, quote: p.quote } : null,
      parent: p.parent_id ? {
        id: p.parent_id,
        name: p.parent_nameless && p.parent_user !== actor.id && !lead ? null : p.parent_name ?? null,
        body: p.parent_removed ? null : String(p.parent_body ?? '').slice(0, 140),
      } : null,
      seen_by: p.seen_by, nameless: Boolean(p.nameless), answered_at: p.answered_at,
      reactions: { love: Number(p.loves), prayed: Number(p.prayed) },
      reacted: { love: mineKinds.includes('love'), prayed: mineKinds.includes('prayed') },
      mine: p.user_id === actor.id,
      by: nameless ? null : { id: p.user_id, name: p.name, avatar_url: p.avatar_url },
    };
  };
  // "more": older messages wait above the latest page, or a page before.
  return json({ posts: page.map(out), more: after === null ? more : false, behind: after !== null ? more : false }, NO_STORE);
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group */
async function seenUpto(request, env, actor, group) {
  const { upto } = await bodyOf(request);
  if (!Number.isInteger(upto) || upto < 0) throw new AppError('bad_request', 'upto is the number of the last message read');
  await env.APP.prepare('UPDATE group_members SET seen_post = max(seen_post, ?3) WHERE group_id = ?1 AND user_id = ?2').bind(group.id, actor.id, upto).run();
  return json({ ok: true }, NO_STORE);
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group */
async function write(request, env, actor, group) {
  mustBeActive(group);
  if (group.muted_until && Number(group.muted_until) > Date.now() / 1000) throw new AppError('forbidden', 'You cannot post in this group for now.');
  const recent = /** @type {{ n: number }} */ (await env.APP.prepare('SELECT count(*) AS n FROM group_posts WHERE user_id = ?1 AND created_at > unixepoch() - 3600').bind(actor.id).first());
  if (Number(recent.n) >= POSTS_AN_HOUR) throw new AppError('rate_limited', 'That is a lot of posts in an hour. Wait a little, then try again.');
  const data = await bodyOf(request);
  const text = typeof data.body === 'string' ? data.body.normalize('NFC').trim() : '';
  if (!text) throw new AppError('bad_request', 'Write something first.');
  if (text.length > POST_MAX) throw new AppError('bad_request', `That is too long: at most ${POST_MAX} characters.`);
  for (const key of ['prayer', 'private', 'nameless']) {
    if (data[key] !== undefined && typeof data[key] !== 'boolean') throw new AppError('bad_request', `${key} is true or false`);
  }
  const prayer = data.prayer === true;
  if ((data.private || data.nameless) && !prayer) throw new AppError('bad_request', 'Only a prayer request is for the leaders only, or without a name.');
  if (data.private && !group.prayer_private) throw new AppError('forbidden', 'This group keeps no requests for the leaders only.');
  if (data.nameless && !group.prayer_nameless) throw new AppError('forbidden', 'This group has no requests without a name.');
  let parent = null;
  /** Whose message this answers, to tell them. */
  let answered = null;
  let seenBy = prayer && data.private ? 'leaders' : 'all';
  if (data.parent !== undefined) {
    if (prayer) throw new AppError('bad_request', 'A prayer request is a message of its own, not an answer.');
    if (!Number.isInteger(data.parent)) throw new AppError('bad_request', 'parent is the number of the post answered');
    const row = await env.APP.prepare('SELECT id, seen_by, user_id FROM group_posts WHERE id = ?1 AND group_id = ?2 AND removed_at IS NULL').bind(data.parent, group.id).first();
    answered = row ? Number(row.user_id) : null;
    if (!row || (row.seen_by !== 'all' && row.user_id !== actor.id && !leads(group))) throw new AppError('not_found', 'The message answered is no longer there.');
    // A reply quotes the message it answers, in the one conversation; an
    // answer to a request for the leaders only is for them (and its writer) too.
    parent = row.id;
    if (row.seen_by === 'leaders') seenBy = 'leaders';
  }
  const verse = verseOf(data.verse);
  const row = /** @type {{ id: number }} */ (await env.APP.prepare(
    `INSERT INTO group_posts (group_id, user_id, kind, parent_id, body, book, chapter, verse, verse_to, translation, quote, seen_by, nameless)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13) RETURNING id`,
  ).bind(group.id, actor.id, prayer ? 'prayer' : parent ? 'reply' : 'thought', parent, text,
    verse?.book ?? null, verse?.chapter ?? null, verse?.verse ?? null, verse?.to ?? null, verse?.translation ?? null, verse?.quote ?? null,
    seenBy, prayer && data.nameless ? 1 : 0).first());
  // What the member wrote they have read.
  await env.APP.prepare('UPDATE group_members SET seen_post = max(seen_post, ?3) WHERE group_id = ?1 AND user_id = ?2').bind(group.id, actor.id, row.id).run();
  if (answered) await notify(env, [{ user_id: answered, kind: 'reply', group_id: group.id, post_id: row.id, actor_id: actor.id, data: { body: text.slice(0, 140) } }]);
  return json({ id: row.id }, NO_STORE);
}

/** The verse a post is on, checked. @param {unknown} v */
function verseOf(v) {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw new AppError('bad_request', 'verse is { book, chapter, verse, to?, translation, quote }');
  const o = /** @type {Record<string, unknown>} */ (v);
  const whole = (n, least, most) => Number.isInteger(n) && n >= least && n <= most;
  if (!whole(o.book, 1, 66) || !whole(o.chapter, 1, 200) || !whole(o.verse, 1, 200)) throw new AppError('bad_request', 'verse.book, chapter and verse are whole numbers');
  if (o.to !== undefined && o.to !== null && !whole(o.to, /** @type {number} */ (o.verse) + 1, 200)) throw new AppError('bad_request', 'verse.to comes after verse.verse');
  if (typeof o.translation !== 'string' || !o.translation || o.translation.length > 60) throw new AppError('bad_request', 'verse.translation names the translation quoted');
  const quote = typeof o.quote === 'string' ? o.quote.normalize('NFC').trim() : '';
  if (!quote || quote.length > QUOTE_MAX) throw new AppError('bad_request', `verse.quote is the words quoted, at most ${QUOTE_MAX} characters`);
  return { book: o.book, chapter: o.chapter, verse: o.verse, to: o.to ?? null, translation: o.translation, quote };
}

/** A post in the group, or not_found. */
async function postIn(env, group, pid) {
  const row = await env.APP.prepare('SELECT id, user_id, removed_at, seen_by, kind, body FROM group_posts WHERE id = ?1 AND group_id = ?2').bind(pid, group.id).first();
  if (!row || row.removed_at) throw new AppError('not_found', 'That post is no longer there.');
  return row;
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group @param {number} pid */
async function react(request, env, actor, group, pid) {
  const post = await postIn(env, group, pid);
  const { kind, on } = await bodyOf(request);
  if (kind !== 'love' && kind !== 'prayed') throw new AppError('bad_request', 'kind is love or prayed');
  if (typeof on !== 'boolean') throw new AppError('bad_request', 'on is true or false');
  await env.APP.prepare(on
    ? 'INSERT OR IGNORE INTO group_reactions (post_id, user_id, kind) VALUES (?1, ?2, ?3)'
    : 'DELETE FROM group_reactions WHERE post_id = ?1 AND user_id = ?2 AND kind = ?3').bind(pid, actor.id, kind).run();
  // Someone prays for a request: its writer is told (a name kept back is kept back here too).
  if (on && kind === 'prayed' && post.kind === 'prayer') {
    await notify(env, [{ user_id: Number(post.user_id), kind: 'prayed', group_id: group.id, post_id: pid, actor_id: actor.id, data: { body: String(post.body ?? '').slice(0, 140) } }]);
  }
  return json({ ok: true }, NO_STORE);
}

/**
 * A prayer request answered, or not after all: by the one who asked, or the leader or a helper.
 * @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group @param {number} pid
 */
async function answered(request, env, actor, group, pid) {
  const post = await env.APP.prepare("SELECT id, user_id, kind FROM group_posts WHERE id = ?1 AND group_id = ?2 AND removed_at IS NULL").bind(pid, group.id).first();
  if (!post || post.kind !== 'prayer') throw new AppError('not_found', 'That prayer request is no longer there.');
  if (post.user_id !== actor.id && !leads(group)) throw new AppError('forbidden', 'Only the one who asked, the leader or a helper marks a request answered.');
  const { answered: on } = await bodyOf(request);
  if (typeof on !== 'boolean') throw new AppError('bad_request', 'answered is true or false');
  await env.APP.prepare(`UPDATE group_posts SET answered_at = ${on ? 'unixepoch()' : 'NULL'} WHERE id = ?1`).bind(pid).run();
  return json({ ok: true }, NO_STORE);
}

/** @param {GroupsEnv} env @param {Member} actor @param {Held} group @param {number} pid */
async function removePost(env, actor, group, pid) {
  const post = await postIn(env, group, pid);
  if (post.user_id !== actor.id && !leads(group)) throw new AppError('forbidden', 'Only its writer, the leader or a helper removes a post.');
  await env.APP.batch([
    env.APP.prepare('UPDATE group_posts SET removed_at = unixepoch(), removed_by = ?2 WHERE id = ?1').bind(pid, actor.id),
    env.APP.prepare("UPDATE group_reports SET status = 'done', handled_by = ?2, handled_at = unixepoch() WHERE post_id = ?1 AND status = 'new'").bind(pid, actor.id),
  ]);
  return json({ ok: true }, NO_STORE);
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group @param {number} pid */
async function report(request, env, actor, group, pid) {
  const post = await postIn(env, group, pid);
  if (post.user_id === actor.id) throw new AppError('bad_request', 'Remove your own post instead.');
  const { reason } = await bodyOf(request);
  const text = typeof reason === 'string' ? reason.normalize('NFC').trim() : '';
  if (!text || text.length > REASON_MAX) throw new AppError('bad_request', `Say why, in at most ${REASON_MAX} characters.`);
  // A report about the leader goes to the site's team: the leader does not judge their own post.
  const writer = await env.APP.prepare('SELECT role FROM group_members WHERE group_id = ?1 AND user_id = ?2').bind(group.id, post.user_id).first();
  const status = writer?.role === 'leader' ? 'passed' : 'new';
  await env.APP.prepare('INSERT INTO group_reports (group_id, post_id, user_id, reason, status) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (post_id, user_id) DO UPDATE SET reason = ?4, status = ?5')
    .bind(group.id, pid, actor.id, text, status).run();
  return json({ ok: true }, NO_STORE);
}

/** @param {GroupsEnv} env @param {Held} group */
async function reports(env, group) {
  mustLead(group);
  const { results } = await env.APP.prepare(
    `SELECT p.id AS post_id, p.body, p.created_at, w.id AS writer_id, w.name AS writer, count(r.id) AS reports,
            group_concat(r.reason, '\n') AS reasons
     FROM group_reports r JOIN group_posts p ON p.id = r.post_id LEFT JOIN users w ON w.id = p.user_id
     WHERE r.group_id = ?1 AND r.status = 'new' AND p.removed_at IS NULL
     GROUP BY p.id ORDER BY max(r.id) DESC`,
  ).bind(group.id).all();
  return json({ reports: results.map((r) => ({ ...r, reports: Number(r.reports), reasons: String(r.reasons ?? '').split('\n') })) }, NO_STORE);
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group @param {number} pid */
async function settle(request, env, actor, group, pid) {
  mustLead(group);
  await postIn(env, group, pid);
  const { action } = await bodyOf(request);
  if (action !== 'remove' && action !== 'keep' && action !== 'pass') throw new AppError('bad_request', 'action is remove, keep or pass');
  if (action === 'remove') return removePost(env, actor, group, pid);
  if (action === 'pass') {
    // Too much for the group to judge: to the site's owners and admins.
    await env.APP.prepare("UPDATE group_reports SET status = 'passed', handled_by = ?2, handled_at = unixepoch() WHERE post_id = ?1 AND status = 'new'").bind(pid, actor.id).run();
    return json({ ok: true }, NO_STORE);
  }
  await env.APP.prepare("UPDATE group_reports SET status = 'done', handled_by = ?2, handled_at = unixepoch() WHERE post_id = ?1 AND status = 'new'").bind(pid, actor.id).run();
  return json({ ok: true }, NO_STORE);
}
