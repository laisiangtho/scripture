/**
 * An invite, from the side of the one invited (routes/members.js makes them;
 * docs/accounts.md, Invites).
 *
 *   GET  /api/invites/{code}          who invites, as what, and whether it still works
 *   POST /api/invites/{code}/accept   signed in already: take it as the member signed in
 *
 * Signing in through the link (/api/auth/{provider}/start?invite=) makes the
 * member it holds yours (routes/auth.js, callback).
 */
import { AppError } from '../lib/errors.js';
import { json } from '../lib/http.js';
import { atLeast } from '../lib/roles.js';
import { currentMember } from '../lib/session.js';
import { SignInError } from '../lib/signinerror.js';

const CODE = /^[A-Za-z0-9_-]{16,40}$/;
const NO_STORE = { headers: { 'cache-control': 'no-store' } };

/** @param {Request} request @param {{ APP: D1Database }} env @param {string[]} parts */
export async function invites(request, env, parts) {
  const code = parts[1] ?? '';
  if (!CODE.test(code)) throw new AppError('not_found', 'No such invite.');
  if (parts.length === 2 && request.method === 'GET') {
    const row = await env.APP.prepare(
      `SELECT i.expires_at, i.used_at, i.email, u.role, b.name AS by_name FROM invites i JOIN users u ON u.id = i.user_id LEFT JOIN users b ON b.id = i.created_by WHERE i.code = ?1`,
    ).bind(code).first();
    if (!row) throw new AppError('not_found', 'This invite is not known. Ask for a new one.');
    const state = row.used_at ? 'used' : Number(row.expires_at) < Date.now() / 1000 ? 'expired' : 'open';
    return json({ invite: { by: row.by_name ?? null, role: row.role, state, expires_at: row.expires_at, email: maskEmail(String(row.email)) } }, NO_STORE);
  }
  if (parts.length === 3 && parts[2] === 'accept' && request.method === 'POST') {
    const member = await currentMember(request, env);
    if (!member) throw new AppError('unauthorized', 'Sign in to take the invite.');
    const invite = await env.APP.prepare('SELECT id, user_id, used_by FROM invites WHERE code = ?1').bind(code).first();
    if (invite?.used_by && Number(invite.used_by) === member.id) return json({ ok: true, already: true }, NO_STORE);
    let open;
    try { open = await openInvite(env, code); } catch (err) {
      if (err instanceof SignInError) throw new AppError('not_found', err.message);
      throw err;
    }
    await useInvite(env, open, member.id);
    return json({ ok: true }, NO_STORE);
  }
  throw new AppError('not_found', `No API route for ${request.method} /api/${parts.join('/')}`);
}

/** "k••••@gmail.com": enough to know which address it went to. @param {string} email */
function maskEmail(email) {
  const [name, domain] = email.split('@');
  return `${name.slice(0, 1)}${'•'.repeat(Math.max(2, Math.min(6, name.length - 1)))}@${domain}`;
}

/**
 * An invite that still works, or a sign-in error saying why not.
 * @param {{ APP: D1Database }} env @param {string} code
 * @returns {Promise<{ id: number, user_id: number }>}
 */
export async function openInvite(env, code) {
  const row = await env.APP.prepare('SELECT id, user_id, used_at, expires_at FROM invites WHERE code = ?1').bind(code).first();
  if (!row) throw new SignInError('invite_unknown', 'This invite is not known. Ask for a new one.');
  if (row.used_at) throw new SignInError('invite_used', 'This invite has been used already.');
  if (Number(row.expires_at) < Date.now() / 1000) throw new SignInError('invite_expired', 'This invite no longer works. Ask for a new one.');
  return { id: Number(row.id), user_id: Number(row.user_id) };
}

/**
 * The invite taken by `userId`. When that is the member it made, done. When
 * it is someone else (already a member, signed in another way), they get its
 * level if it is higher, and the member it made, never signed in, goes.
 * @param {{ APP: D1Database }} env @param {{ id: number, user_id: number }} invite @param {number} userId
 */
export async function useInvite(env, invite, userId) {
  const steps = [env.APP.prepare('UPDATE invites SET used_at = unixepoch(), used_by = ?2 WHERE id = ?1').bind(invite.id, userId)];
  if (userId !== invite.user_id) {
    const made = await env.APP.prepare('SELECT role, (SELECT count(*) FROM identities WHERE user_id = ?1) AS ids FROM users WHERE id = ?1').bind(invite.user_id).first();
    const them = await env.APP.prepare('SELECT role FROM users WHERE id = ?1').bind(userId).first();
    if (made && them && atLeast(String(made.role), String(them.role)) && made.role !== them.role) {
      steps.push(env.APP.prepare('UPDATE users SET role = ?2 WHERE id = ?1').bind(userId, made.role));
      steps.push(env.APP.prepare('INSERT INTO role_grants (user_id, role, granted_by) SELECT ?1, ?2, created_by FROM invites WHERE id = ?3').bind(userId, made.role, invite.id));
    }
    // The invite now names who took it, so it outlives the member it made.
    steps.push(env.APP.prepare('UPDATE invites SET user_id = ?2 WHERE id = ?1').bind(invite.id, userId));
    await env.APP.batch(steps);
    if (made && Number(made.ids) === 0) {
      const { eraseMember } = await import('./account.js');
      await eraseMember(env.APP, invite.user_id);
    }
    return;
  }
  steps.push(env.APP.prepare('INSERT INTO role_grants (user_id, role, granted_by) SELECT u.id, u.role, i.created_by FROM users u, invites i WHERE u.id = ?1 AND i.id = ?2 AND u.role != \'member\'').bind(userId, invite.id));
  await env.APP.batch(steps);
}
