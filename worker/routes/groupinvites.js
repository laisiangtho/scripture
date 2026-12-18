/**
 * A group's leader or a helper invites someone in (docs/groups.md, Inviting):
 *
 *   GET  /api/groups/{id}/people/known?q=          people they already share a group with,
 *                                                  and the groups in common; no email addresses
 *   GET  /api/groups/{id}/people/invites           the invites waiting, and those answered lately
 *   POST /api/groups/{id}/people/invite            { users: [uid, …] } or { email }
 *   POST /api/groups/{id}/people/invites/{iid}/withdraw
 *
 * and the one asked answers:
 *
 *   GET  /api/groups/invites                       the member's invites waiting
 *   POST /api/groups/invites/{iid}                 { join }  yes or no thanks
 *   GET  /api/groups/invites/link/{token}          an emailed invite (/gi/<token>, which opens /?gi=<token>)
 *   POST /api/groups/invites/link/{token}          { join }  taken by whoever signed in with it
 *
 * Nobody's email address is shown to a leader, and nothing says whether an
 * address typed belongs to a member: the answer is the same either way
 * ("sent to l•••@gmail.com"). A member with that address also finds the
 * invite in Groups. Nobody joins without saying yes.
 */
import { AppError } from '../lib/errors.js';
import { canEmail, escapeHtml, maskEmail, sendEmail } from '../lib/email.js';
import { body as bodyOf, json } from '../lib/http.js';
import { randomToken } from '../lib/session.js';
import { notify } from './notifications.js';

/** How long an invite waits for an answer, in days. */
export const GROUP_INVITE_DAYS = 14;
/** Invites one person may send in a day, across groups; of them by email. */
export const INVITES_A_DAY = 40;
export const EMAILS_A_DAY = 15;
/** People picked at once. */
const PICK_MOST = 20;
const NO_STORE = { headers: { 'cache-control': 'no-store' } };
const ID = /^[1-9]\d{0,9}$/;
const TOKEN = /^[A-Za-z0-9_-]{24,64}$/;
const EMAIL_RE = /^[^\s@'"\\<>]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,}$/;

/**
 * @typedef {import('../lib/session.js').Member} Member
 * @typedef {{ APP: D1Database, EMAIL?: object, EMAIL_FROM?: string }} InvitesEnv
 * @typedef {{ id: number, name: string, status: string, role: string }} Held
 */

// ------------------------------------------------------------------ the leader's side

/**
 * /api/groups/{id}/people/…, for a group the actor leads or helps with.
 * @param {Request} request @param {InvitesEnv} env @param {Member} actor @param {Held} group @param {string[]} rest  after `people`
 */
export async function people(request, env, actor, group, rest) {
  if (group.role !== 'leader' && group.role !== 'helper') throw new AppError('forbidden', 'Only the group’s leader and helpers invite people.');
  const { method } = request;
  if (rest[0] === 'known' && rest.length === 1 && method === 'GET') return known(request, env, actor, group);
  if (rest[0] === 'invites' && rest.length === 1 && method === 'GET') return waiting(env, group);
  if (rest[0] === 'invite' && rest.length === 1 && method === 'POST') {
    if (group.status === 'paused') throw new AppError('conflict', 'This group is paused for now; nothing can be posted or changed.');
    return invite(request, env, actor, group);
  }
  if (rest[0] === 'invites' && ID.test(rest[1] ?? '') && rest[2] === 'withdraw' && rest.length === 3 && method === 'POST') {
    const done = await env.APP.prepare("UPDATE group_invites SET status = 'withdrawn', answered_at = unixepoch() WHERE id = ?1 AND group_id = ?2 AND status = 'pending'")
      .bind(Number(rest[1]), group.id).run();
    if (!done.meta.changes) throw new AppError('not_found', 'That invite is answered already, or gone.');
    return json({ ok: true }, NO_STORE);
  }
  throw new AppError('not_found', `No API route for ${method} …/people/${rest.join('/')}`);
}

/**
 * People the actor already shares a group with, not in this one: their name,
 * picture, and the groups in common, which tell two people of one name apart.
 * @param {Request} request @param {InvitesEnv} env @param {Member} actor @param {Held} group
 */
async function known(request, env, actor, group) {
  const q = (new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 60);
  const { results } = await env.APP.prepare(
    `SELECT u.id, u.name, u.avatar_url,
            group_concat(DISTINCT g.name) AS together,
            EXISTS (SELECT 1 FROM group_invites i WHERE i.group_id = ?2 AND i.user_id = u.id AND i.status = 'pending' AND i.expires_at > unixepoch()) AS invited
     FROM group_members mine
     JOIN groups g ON g.id = mine.group_id AND g.status != 'closed'
     JOIN group_members other ON other.group_id = mine.group_id AND other.user_id != ?1 AND other.status = 'active'
     JOIN users u ON u.id = other.user_id AND u.status = 'active'
     WHERE mine.user_id = ?1 AND mine.status = 'active' AND mine.group_id != ?2
       AND NOT EXISTS (SELECT 1 FROM group_members x WHERE x.group_id = ?2 AND x.user_id = u.id AND x.status IN ('active', 'asked'))
       AND (?3 = '' OR u.name LIKE '%' || ?3 || '%')
     GROUP BY u.id ORDER BY u.name COLLATE NOCASE LIMIT 60`,
  ).bind(actor.id, group.id, q).all();
  return json({
    people: results.map((r) => ({ id: r.id, name: r.name, avatar_url: r.avatar_url, together: String(r.together ?? '').split(',').filter(Boolean).slice(0, 3), invited: Boolean(r.invited) })),
  }, NO_STORE);
}

/** The invites waiting, and the last ones answered, as the leader sees them. @param {InvitesEnv} env @param {Held} group */
async function waiting(env, group) {
  const { results } = await env.APP.prepare(
    `SELECT i.id, i.status, i.created_at, i.answered_at, i.expires_at, i.email, i.user_id, u.name, u.avatar_url, b.name AS by_name
     FROM group_invites i LEFT JOIN users u ON u.id = i.user_id LEFT JOIN users b ON b.id = i.invited_by
     WHERE i.group_id = ?1 AND (i.status = 'pending' OR i.answered_at > unixepoch() - 14 * 86400) AND i.status != 'withdrawn'
     ORDER BY i.status = 'pending' DESC, i.id DESC LIMIT 100`,
  ).bind(group.id).all();
  return json({
    invites: results.map((r) => ({
      id: r.id,
      // Expired: still waiting as far as the person knows; the leader sees it ran out.
      status: r.status === 'pending' && Number(r.expires_at) < Date.now() / 1000 ? 'expired' : r.status,
      created_at: r.created_at, answered_at: r.answered_at, by: r.by_name ?? null,
      // An invite by email names only the address, partly hidden, even once a member took it.
      who: r.email ? { email: maskEmail(String(r.email)) } : { id: r.user_id, name: r.name, avatar_url: r.avatar_url },
    })),
    email: canEmail(env),
  }, NO_STORE);
}

/**
 * Invites people picked from those the actor knows, or one email address.
 * @param {Request} request @param {InvitesEnv} env @param {Member} actor @param {Held} group
 */
async function invite(request, env, actor, group) {
  const { users, email } = await bodyOf(request);
  const sentToday = /** @type {{ n: number, mails: number }} */ (await env.APP.prepare(
    'SELECT count(*) AS n, count(email) AS mails FROM group_invites WHERE invited_by = ?1 AND created_at > unixepoch() - 86400',
  ).bind(actor.id).first());
  if (users !== undefined) {
    if (!Array.isArray(users) || !users.length || users.length > PICK_MOST || !users.every((u) => Number.isInteger(u) && u > 0)) {
      throw new AppError('bad_request', `users is a list of 1 to ${PICK_MOST} member ids`);
    }
    if (Number(sentToday.n) + users.length > INVITES_A_DAY) throw new AppError('rate_limited', `At most ${INVITES_A_DAY} invites a day. Try again tomorrow.`);
    const asked = [];
    for (const uid of new Set(users)) {
      // Only someone the actor shares a group with; anyone else is not found, so no id is tried for who is there.
      const ok = await env.APP.prepare(
        `SELECT 1 AS n FROM group_members mine JOIN group_members other ON other.group_id = mine.group_id AND other.status = 'active'
         JOIN groups g ON g.id = mine.group_id AND g.status != 'closed' JOIN users u ON u.id = other.user_id AND u.status = 'active'
         WHERE mine.user_id = ?1 AND mine.status = 'active' AND other.user_id = ?2 AND ?2 != ?1 LIMIT 1`,
      ).bind(actor.id, uid).first();
      if (!ok) throw new AppError('not_found', 'Someone picked is not among the people you share a group with.');
      if (await alreadyIn(env, group.id, uid)) continue;
      const open = await env.APP.prepare("SELECT id FROM group_invites WHERE group_id = ?1 AND user_id = ?2 AND status = 'pending' AND expires_at > unixepoch()").bind(group.id, uid).first();
      if (open) continue;
      await env.APP.prepare('INSERT INTO group_invites (group_id, user_id, invited_by, expires_at) VALUES (?1, ?2, ?3, unixepoch() + ?4)')
        .bind(group.id, uid, actor.id, GROUP_INVITE_DAYS * 86400).run();
      asked.push(uid);
    }
    await notify(env, asked.map((uid) => ({ user_id: uid, kind: 'invited', group_id: group.id, actor_id: actor.id })));
    return json({ invited: asked.length }, NO_STORE);
  }

  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(address)) throw new AppError('bad_request', 'Give an email address, or pick people.');
  if (Number(sentToday.n) >= INVITES_A_DAY || Number(sentToday.mails) >= EMAILS_A_DAY) {
    throw new AppError('rate_limited', `At most ${EMAILS_A_DAY} invites by email a day. Try again tomorrow.`);
  }
  // A member with that address finds it in Groups too; the leader is told nothing either way.
  const member = await env.APP.prepare("SELECT id FROM users WHERE email = ?1 AND status = 'active'").bind(address).first();
  const uid = member && !(await alreadyIn(env, group.id, Number(member.id))) && Number(member.id) !== actor.id ? Number(member.id) : null;
  const token = randomToken(24);
  await env.APP.prepare('INSERT INTO group_invites (group_id, user_id, email, token, invited_by, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, unixepoch() + ?6)')
    .bind(group.id, uid, address, token, actor.id, GROUP_INVITE_DAYS * 86400).run();
  if (uid) await notify(env, [{ user_id: uid, kind: 'invited', group_id: group.id, actor_id: actor.id }]);
  let problem = null;
  if (canEmail(env)) {
    const link = `${new URL(request.url).origin}/gi/${token}`;
    try { await mailInvite(env, { to: address, link, by: actor.name, group: group.name }); } catch (err) { problem = /** @type {Error} */ (err).message; }
  } else {
    problem = 'This site does not send email yet: the invite reaches them only if they already have an account here. A join code reaches anyone.';
  }
  return json({ sent: maskEmail(address), problem }, NO_STORE);
}

/** @param {InvitesEnv} env @param {number} gid @param {number} uid */
async function alreadyIn(env, gid, uid) {
  return Boolean(await env.APP.prepare("SELECT 1 AS n FROM group_members WHERE group_id = ?1 AND user_id = ?2 AND status = 'active'").bind(gid, uid).first());
}

/** @param {InvitesEnv} env @param {{ to: string, link: string, by: string, group: string }} m */
async function mailInvite(env, { to, link, by, group }) {
  const text = [
    `${by} invites you to read with "${group}" on Lai Siangtho.`,
    '',
    `Open this link within ${GROUP_INVITE_DAYS} days and sign in with Google, GitHub or Apple; then say whether to join:`,
    link,
    '',
    'If you did not expect this, you can leave it: nothing happens unless you open the link and say yes.',
  ].join('\n');
  const html = `<p>${escapeHtml(by)} invites you to read with <b>${escapeHtml(group)}</b> on Lai Siangtho.</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#7c3aed;color:#fff;text-decoration:none;font-weight:600">See the invite</a></p>
<p style="color:#666">The link works for ${GROUP_INVITE_DAYS} days. If you did not expect this, you can leave it: nothing happens unless you open it and say yes.</p>`;
  return sendEmail(env, { to, subject: `${by} invites you to ${group}`, text, html });
}

// ------------------------------------------------------------------ the one asked

/**
 * /api/groups/invites…
 * @param {Request} request @param {InvitesEnv} env @param {Member} actor @param {string[]} rest  after `invites`
 */
export async function answers(request, env, actor, rest) {
  const { method } = request;
  if (!rest.length && method === 'GET') return json({ invites: await mine(env, actor.id) }, NO_STORE);
  if (rest.length === 1 && ID.test(rest[0]) && method === 'POST') {
    const row = await env.APP.prepare("SELECT id, group_id FROM group_invites WHERE id = ?1 AND user_id = ?2 AND status = 'pending' AND expires_at > unixepoch()").bind(Number(rest[0]), actor.id).first();
    if (!row) throw new AppError('not_found', 'That invite is answered already, taken back, or ran out.');
    return answer(request, env, actor, row);
  }
  if (rest[0] === 'link' && TOKEN.test(rest[1] ?? '') && rest.length === 2) {
    const row = await env.APP.prepare(
      "SELECT i.id, i.group_id, i.user_id, i.status, i.expires_at FROM group_invites i JOIN groups g ON g.id = i.group_id AND g.status != 'closed' WHERE i.token = ?1",
    ).bind(rest[1]).first();
    if (!row) throw new AppError('not_found', 'This invite is not known, or its group is closed.');
    // Someone else took it already: not theirs to see.
    if (row.user_id && Number(row.user_id) !== actor.id && row.status !== 'pending') throw new AppError('not_found', 'This invite has been answered.');
    const state = row.status !== 'pending' ? String(row.status) : Number(row.expires_at) < Date.now() / 1000 ? 'expired' : 'pending';
    if (method === 'GET') {
      const [one] = await shaped(env, [Number(row.id)], actor.id);
      return json({ invite: { ...one, state } }, NO_STORE);
    }
    if (method === 'POST') {
      if (state !== 'pending') throw new AppError('conflict', state === 'expired' ? 'This invite ran out. Ask for a new one.' : 'This invite has been answered.');
      // The link was the invite: whoever signed in with it is the one asked.
      await env.APP.prepare('UPDATE group_invites SET user_id = ?2 WHERE id = ?1').bind(row.id, actor.id).run();
      return answer(request, env, actor, row);
    }
  }
  throw new AppError('not_found', `No API route for ${method} /api/groups/invites/${rest.join('/')}`);
}

/** Yes or no thanks; yes joins. @param {Request} request @param {InvitesEnv} env @param {Member} actor @param {{ id: unknown, group_id: unknown }} row */
async function answer(request, env, actor, row) {
  const { join } = await bodyOf(request);
  if (typeof join !== 'boolean') throw new AppError('bad_request', 'join is true or false');
  const gid = Number(row.group_id);
  const steps = [env.APP.prepare('UPDATE group_invites SET status = ?2, answered_at = unixepoch() WHERE id = ?1').bind(row.id, join ? 'joined' : 'declined')];
  if (join) {
    steps.push(env.APP.prepare(
      "INSERT INTO group_members (group_id, user_id, role, status) VALUES (?1, ?2, 'member', 'active') ON CONFLICT (group_id, user_id) DO UPDATE SET status = 'active'",
    ).bind(gid, actor.id));
    // Other invites to the same group are answered by this one.
    steps.push(env.APP.prepare("UPDATE group_invites SET status = 'joined', answered_at = unixepoch() WHERE group_id = ?1 AND user_id = ?2 AND status = 'pending' AND id != ?3").bind(gid, actor.id, row.id));
  }
  await env.APP.batch(steps);
  return json({ ok: true, id: join ? gid : null }, NO_STORE);
}

/** The member's invites waiting. @param {InvitesEnv} env @param {number} uid */
export async function mine(env, uid) {
  const { results } = await env.APP.prepare(
    `SELECT i.id FROM group_invites i JOIN groups g ON g.id = i.group_id AND g.status = 'active'
     WHERE i.user_id = ?1 AND i.status = 'pending' AND i.expires_at > unixepoch()
       AND NOT EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = i.group_id AND m.user_id = ?1 AND m.status = 'active')
       AND NOT EXISTS (SELECT 1 FROM hidden_people h WHERE h.user_id = ?1 AND h.hidden_id = i.invited_by)
     ORDER BY i.id DESC LIMIT 20`,
  ).bind(uid).all();
  return shaped(env, results.map((r) => Number(r.id)), uid);
}

/** How many wait, for /api/me. @param {InvitesEnv} env @param {number} uid */
export async function waitingFor(env, uid) {
  const row = await env.APP.prepare(
    `SELECT count(DISTINCT i.group_id) AS n FROM group_invites i JOIN groups g ON g.id = i.group_id AND g.status = 'active'
     WHERE i.user_id = ?1 AND i.status = 'pending' AND i.expires_at > unixepoch()
       AND NOT EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = i.group_id AND m.user_id = ?1 AND m.status = 'active')
       AND NOT EXISTS (SELECT 1 FROM hidden_people h WHERE h.user_id = ?1 AND h.hidden_id = i.invited_by)`,
  ).bind(uid).first();
  return Number(row?.n ?? 0);
}

/** Invites as the one asked sees them: the group, who asks. @param {InvitesEnv} env @param {number[]} ids @param {number} uid */
async function shaped(env, ids, uid) {
  const out = [];
  for (const id of ids) {
    const r = await env.APP.prepare(
      `SELECT i.id, i.created_at, i.expires_at, g.id AS gid, g.name, g.about, b.name AS by_name, b.avatar_url AS by_avatar,
              (SELECT count(*) FROM group_members x WHERE x.group_id = g.id AND x.status = 'active') AS people,
              EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = g.id AND m.user_id = ?2 AND m.status = 'active') AS member
       FROM group_invites i JOIN groups g ON g.id = i.group_id LEFT JOIN users b ON b.id = i.invited_by WHERE i.id = ?1`,
    ).bind(id, uid).first();
    if (!r) continue;
    out.push({
      id: r.id, created_at: r.created_at, expires_at: r.expires_at,
      group: { id: r.gid, name: r.name, about: r.about, people: Number(r.people), member: Boolean(r.member) },
      by: r.by_name ? { name: r.by_name, avatar_url: r.by_avatar } : null,
    });
  }
  return out;
}

/**
 * An emailed invite still waiting, by its token: a sign-in through it may
 * make a new member even with sign-ups closed (worker/routes/auth.js).
 * @param {InvitesEnv} env @param {string} token
 */
export async function inviteLinkOpen(env, token) {
  if (!TOKEN.test(token)) return false;
  return Boolean(await env.APP.prepare(
    "SELECT 1 AS n FROM group_invites i JOIN groups g ON g.id = i.group_id AND g.status = 'active' WHERE i.token = ?1 AND i.status = 'pending' AND i.expires_at > unixepoch()",
  ).bind(token).first());
}

/** A member's part in invites, when their account goes (routes/account.js). @param {D1Database} db @param {number} id */
export function forgetInGroupInvites(db, id) {
  return [
    db.prepare('DELETE FROM group_invites WHERE user_id = ?1').bind(id),
    db.prepare('UPDATE group_invites SET invited_by = NULL WHERE invited_by = ?1').bind(id),
  ];
}
