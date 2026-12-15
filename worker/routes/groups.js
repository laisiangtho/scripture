/**
 * Reading groups (docs/groups.md). A group reads one plan together, and its
 * members share what a verse meant to them and answer each other.
 *
 * Who may use them is the site's setting `groups.enabled`: off; chosen (owners
 * and admins start groups, and anyone they bring in by an invite link takes
 * part); everyone (any member starts and joins). This step has private groups
 * only: joined by an invite link. Open groups, prayer requests and reports
 * passed on to the site come in later steps; the tables already hold them.
 *
 *   GET  /api/groups                          the member's groups
 *   POST /api/groups                          { name, about?, lang?, plan? }  start one
 *   GET  /api/groups/join/{code}              what an invite link is for
 *   POST /api/groups/join/{code}              join by it
 *   GET  /api/groups/{id}                     the group: plan, people, who has read (?day=)
 *   POST /api/groups/{id}                     { name?, about?, lang?, plan? }   leader, helpers
 *   POST /api/groups/{id}/invite              { days }  a new link; the old one stops  leader, helpers
 *   POST /api/groups/{id}/read                { day, read }  the day's passage read
 *   POST /api/groups/{id}/leave               the leader hands the group on first
 *   POST /api/groups/{id}/close               leader
 *   POST /api/groups/{id}/members/{uid}       { role }  leader: helper, member, leader (hands it on)
 *   POST /api/groups/{id}/members/{uid}/remove   leader; a helper removes members only
 *   GET  /api/groups/{id}/posts?before=&limit=   newest first, each with its replies
 *   POST /api/groups/{id}/posts               { body, parent?, verse? { book, chapter, verse, to?, translation, quote } }
 *   POST /api/groups/{id}/posts/{pid}/love    { on }
 *   POST /api/groups/{id}/posts/{pid}/remove  its writer, the leader or a helper
 *   POST /api/groups/{id}/posts/{pid}/report  { reason }
 *   GET  /api/groups/{id}/reports             leader, helpers: what is reported and open
 *   POST /api/groups/{id}/reports/{pid}       { action: remove | keep }  leader, helpers: a reported post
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
import { beforeOf, limitOf } from '../lib/paging.js';
import { atLeast } from '../lib/roles.js';
import { getSetting } from '../lib/settings.js';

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
 *   plan: string|null, invite_code: string|null, invite_until: number|null, created_at: number, role: string }} Held
 */

/**
 * What the member may do with groups, for /api/me: use them, and start one.
 * @param {GroupsEnv} env @param {Member} member
 */
export async function groupAccess(env, member) {
  const setting = await getSetting(env, 'groups.enabled');
  if (setting === 'off') return { use: false, start: false };
  if (setting === 'everyone') return { use: true, start: true };
  const staff = atLeast(member.role, 'admin');
  if (staff) return { use: true, start: true };
  const row = await env.APP.prepare("SELECT 1 AS n FROM group_members m JOIN groups g ON g.id = m.group_id WHERE m.user_id = ?1 AND m.status = 'active' AND g.status != 'closed' LIMIT 1").bind(member.id).first();
  return { use: Boolean(row), start: false };
}

/**
 * /api/groups…
 * @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {string[]} parts
 */
export async function groups(request, env, actor, parts) {
  const setting = await getSetting(env, 'groups.enabled');
  if (setting === 'off') throw new AppError('unavailable', 'Reading groups are not open on this site yet.');
  const { method } = request;
  if (parts.length === 1 && method === 'GET') return mine(env, actor);
  if (parts.length === 1 && method === 'POST') return start(request, env, actor);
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
    if (what === 'read') return markRead(request, env, actor, group);
    if (what === 'leave') return leave(env, actor, group);
    if (what === 'close') return close(env, group);
  }
  if (what === 'members' && ID.test(sub ?? '') && method === 'POST') {
    if (rest.length === 2) return setRole(request, env, actor, group, Number(sub));
    if (rest.length === 3 && deed === 'remove') return removeMember(env, actor, group, Number(sub));
  }
  if (what === 'posts') {
    if (rest.length === 1 && method === 'GET') return posts(request, env, actor, group);
    if (rest.length === 1 && method === 'POST') return write(request, env, actor, group);
    if (ID.test(sub ?? '') && rest.length === 3 && method === 'POST') {
      if (deed === 'love') return love(request, env, actor, group, Number(sub));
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
    db.prepare('DELETE FROM group_reactions WHERE post_id IN (SELECT id FROM group_posts WHERE user_id = ?1 OR parent_id IN (SELECT id FROM group_posts WHERE user_id = ?1))').bind(id),
    db.prepare('DELETE FROM group_reports WHERE user_id = ?1 OR post_id IN (SELECT id FROM group_posts WHERE user_id = ?1 OR parent_id IN (SELECT id FROM group_posts WHERE user_id = ?1))').bind(id),
    db.prepare('UPDATE group_reports SET handled_by = NULL WHERE handled_by = ?1').bind(id),
    // Replies to their posts go with them: a reply alone answers nothing.
    db.prepare('DELETE FROM group_posts WHERE parent_id IN (SELECT id FROM group_posts WHERE user_id = ?1)').bind(id),
    db.prepare('DELETE FROM group_posts WHERE user_id = ?1').bind(id),
    db.prepare('UPDATE group_posts SET removed_by = NULL WHERE removed_by = ?1').bind(id),
    db.prepare('DELETE FROM group_reads WHERE user_id = ?1').bind(id),
    db.prepare('DELETE FROM hidden_people WHERE user_id = ?1 OR hidden_id = ?1').bind(id),
    db.prepare('DELETE FROM group_members WHERE user_id = ?1').bind(id),
    ...handover,
    db.prepare('UPDATE groups SET created_by = NULL WHERE created_by = ?1').bind(id),
    db.prepare('UPDATE groups SET listed_by = NULL WHERE listed_by = ?1').bind(id),
  ];
}

// ------------------------------------------------------------------ the member's groups

/** @param {GroupsEnv} env @param {Member} actor */
async function mine(env, actor) {
  const access = await groupAccess(env, actor);
  const { results } = await env.APP.prepare(
    `SELECT g.id, g.name, g.about, g.lang, g.visibility, g.status, g.status_note, g.plan, m.role,
            (SELECT count(*) FROM group_members x WHERE x.group_id = g.id AND x.status = 'active') AS people,
            (SELECT max(p.id) FROM group_posts p WHERE p.group_id = g.id AND p.removed_at IS NULL) AS latest
     FROM group_members m JOIN groups g ON g.id = m.group_id
     WHERE m.user_id = ?1 AND m.status = 'active' AND g.status != 'closed'
     ORDER BY g.name COLLATE NOCASE`,
  ).bind(actor.id).all();
  return json({ groups: results.map(shape), start: access.start }, NO_STORE);
}

/** A group's row as the app reads it: the plan parsed. */
function shape(row) {
  return { ...row, plan: row.plan ? JSON.parse(row.plan) : null };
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
  /** @type {{ name?: string, about?: string|null, lang?: string|null, plan?: string|null }} */
  const out = {};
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
    "SELECT id, name, about, lang, status, invite_until FROM groups WHERE invite_code = ?1 AND status = 'active'",
  ).bind(code).first();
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

// ------------------------------------------------------------------ a group

/**
 * The group, as the member holds it; not_found to anyone not in it.
 * @param {GroupsEnv} env @param {Member} actor @param {number} id @returns {Promise<Held>}
 */
async function held(env, actor, id) {
  const row = await env.APP.prepare(
    `SELECT g.id, g.name, g.about, g.lang, g.visibility, g.status, g.status_note, g.plan, g.invite_code, g.invite_until, g.created_at, g.prayer_private, g.prayer_nameless, m.role, m.muted_until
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
  const day = new URL(request.url).searchParams.get('day');
  if (day !== null && !ISO_DATE.test(day)) throw new AppError('bad_request', 'day is a date, YYYY-MM-DD');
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
  const { invite_code: code, invite_until: until, muted_until: muted, ...rest } = group;
  return json({
    group: {
      ...shape(rest),
      // The link is for those who bring people in.
      invite: leads(group) && code ? { code, until } : null,
      muted_until: muted && Number(muted) > Date.now() / 1000 ? muted : null,
      reports: open,
    },
    people,
  }, NO_STORE);
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group */
async function change(request, env, actor, group) {
  mustLead(group);
  mustBeActive(group);
  const fields = details(await bodyOf(request), false);
  const keys = Object.keys(fields);
  if (!keys.length) throw new AppError('bad_request', 'Nothing to change: name, about, lang or plan.');
  await env.APP.prepare(`UPDATE groups SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(', ')} WHERE id = ?1`).bind(group.id, ...keys.map((k) => fields[k])).run();
  return show(new Request('https://x/'), env, actor, await held(env, actor, group.id));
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

/** Ten letters and digits, from the platform's random source; no look-alikes (0 O 1 l I). */
function randomCode() {
  const letters = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return [...bytes].map((b) => letters[b % letters.length]).join('');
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

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group */
async function posts(request, env, actor, group) {
  const url = new URL(request.url);
  const before = beforeOf(url);
  const limit = limitOf(url, 20);
  // Removed posts, and the people the member hid, are left out; a post the
  // member wrote is always theirs to see.
  const seen = `p.removed_at IS NULL AND (p.user_id IS NULL OR p.user_id = ?2 OR p.user_id NOT IN (SELECT hidden_id FROM hidden_people WHERE user_id = ?2))
                AND (p.seen_by = 'all' OR p.user_id = ?2 OR ?3 = 1)`;
  const columns = `p.id, p.parent_id, p.kind, p.created_at, p.body, p.book, p.chapter, p.verse, p.verse_to, p.translation, p.quote, p.seen_by, p.nameless, p.answered_at,
     p.user_id, u.name, u.avatar_url,
     (SELECT count(*) FROM group_reactions r WHERE r.post_id = p.id AND r.kind = 'love') AS loves,
     (SELECT 1 FROM group_reactions r WHERE r.post_id = p.id AND r.kind = 'love' AND r.user_id = ?2) AS loved`;
  const lead = leads(group) ? 1 : 0;
  const { results: top } = await env.APP.prepare(
    `SELECT ${columns} FROM group_posts p LEFT JOIN users u ON u.id = p.user_id
     WHERE p.group_id = ?1 AND p.parent_id IS NULL AND p.id < ?4 AND ${seen}
     ORDER BY p.id DESC LIMIT ?5`,
  ).bind(group.id, actor.id, lead, before, limit + 1).all();
  const page = top.slice(0, limit);
  const ids = page.map((p) => Number(p.id));
  const replies = ids.length ? (await env.APP.prepare(
    `SELECT ${columns} FROM group_posts p LEFT JOIN users u ON u.id = p.user_id
     WHERE p.group_id = ?1 AND p.parent_id IN (${ids.map((_, i) => `?${i + 4}`).join(', ')}) AND ${seen}
     ORDER BY p.id`,
  ).bind(group.id, actor.id, lead, ...ids).all()).results : [];
  const out = (p) => {
    const { user_id: uid, name, avatar_url: avatar, loved, ...rest } = p;
    const nameless = Boolean(p.nameless) && uid !== actor.id && !lead;
    return { ...rest, nameless: Boolean(p.nameless), loves: Number(p.loves), loved: Boolean(loved), mine: uid === actor.id, by: nameless ? null : { id: uid, name, avatar_url: avatar } };
  };
  return json({
    posts: page.map((p) => ({ ...out(p), replies: replies.filter((r) => r.parent_id === p.id).map(out) })),
    more: top.length > limit,
  }, NO_STORE);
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
  let parent = null;
  if (data.parent !== undefined) {
    if (!Number.isInteger(data.parent)) throw new AppError('bad_request', 'parent is the number of the post answered');
    const row = await env.APP.prepare('SELECT id, parent_id FROM group_posts WHERE id = ?1 AND group_id = ?2 AND removed_at IS NULL').bind(data.parent, group.id).first();
    if (!row) throw new AppError('not_found', 'The post answered is no longer there.');
    // Replies answer a post, not another reply: one level, as the group reads it.
    parent = row.parent_id ?? row.id;
  }
  const verse = parent ? null : verseOf(data.verse);
  const row = /** @type {{ id: number }} */ (await env.APP.prepare(
    `INSERT INTO group_posts (group_id, user_id, kind, parent_id, body, book, chapter, verse, verse_to, translation, quote)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) RETURNING id`,
  ).bind(group.id, actor.id, parent ? 'reply' : 'thought', parent, text,
    verse?.book ?? null, verse?.chapter ?? null, verse?.verse ?? null, verse?.to ?? null, verse?.translation ?? null, verse?.quote ?? null).first());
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
  const row = await env.APP.prepare('SELECT id, user_id, removed_at FROM group_posts WHERE id = ?1 AND group_id = ?2').bind(pid, group.id).first();
  if (!row || row.removed_at) throw new AppError('not_found', 'That post is no longer there.');
  return row;
}

/** @param {Request} request @param {GroupsEnv} env @param {Member} actor @param {Held} group @param {number} pid */
async function love(request, env, actor, group, pid) {
  await postIn(env, group, pid);
  const { on } = await bodyOf(request);
  if (typeof on !== 'boolean') throw new AppError('bad_request', 'on is true or false');
  await env.APP.prepare(on
    ? "INSERT OR IGNORE INTO group_reactions (post_id, user_id, kind) VALUES (?1, ?2, 'love')"
    : "DELETE FROM group_reactions WHERE post_id = ?1 AND user_id = ?2 AND kind = 'love'").bind(pid, actor.id).run();
  return json({ ok: true }, NO_STORE);
}

/** @param {GroupsEnv} env @param {Member} actor @param {Held} group @param {number} pid */
async function removePost(env, actor, group, pid) {
  const post = await postIn(env, group, pid);
  if (post.user_id !== actor.id && !leads(group)) throw new AppError('forbidden', 'Only its writer, the leader or a helper removes a post.');
  await env.APP.batch([
    env.APP.prepare('UPDATE group_posts SET removed_at = unixepoch(), removed_by = ?2 WHERE id = ?1 OR parent_id = ?1').bind(pid, actor.id),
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
  await env.APP.prepare('INSERT INTO group_reports (group_id, post_id, user_id, reason) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (post_id, user_id) DO UPDATE SET reason = ?4, status = \'new\'')
    .bind(group.id, pid, actor.id, text).run();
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
  if (action !== 'remove' && action !== 'keep') throw new AppError('bad_request', 'action is remove or keep');
  if (action === 'remove') return removePost(env, actor, group, pid);
  await env.APP.prepare("UPDATE group_reports SET status = 'done', handled_by = ?2, handled_at = unixepoch() WHERE post_id = ?1 AND status = 'new'").bind(pid, actor.id).run();
  return json({ ok: true }, NO_STORE);
}
