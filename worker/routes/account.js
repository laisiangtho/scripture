/**
 * The member's own account.
 *
 *   POST /api/account/delete   { confirm }: the account's email, or DELETE
 *                              for an account without one
 *
 * Deleting removes the member and everything kept with them: sign-ins,
 * sessions in every browser and app, codes waiting to link an app, the
 * messages they sent, and their history of levels. Where the member is named
 * as the one who changed something for others (a level given, a site
 * setting, a message answered), the record stays without the name. The site keeps at least one active owner, so the last
 * one cannot delete themselves until another member is made owner.
 *
 * Asked for from the app as from the site: both stores require an app that
 * makes accounts to delete them inside the app.
 */
import { forgetInCorrections } from './corrections.js';
import { forgetInGroups } from './groups.js';
import { forgetInGroupInvites } from './groupinvites.js';
import { forgetInNotifications } from './notifications.js';
import { AppError } from '../lib/errors.js';
import { body, json } from '../lib/http.js';
import { SESSION_COOKIE, currentMember, setCookie } from '../lib/session.js';

/**
 * @param {Request} request
 * @param {{ APP: D1Database }} env
 * @param {string[]} parts  Path parts after /api/.
 */
export async function account(request, env, parts) {
  if (parts.length === 2 && parts[1] === 'delete' && request.method === 'POST') return deleteAccount(request, env);
  throw new AppError('not_found', `No API route for ${request.method} /api/${parts.join('/')}`);
}

/** What has to be typed to delete an account. @param {{ email?: string | null }} member */
export const confirmWord = (member) => member.email ?? 'DELETE';

/**
 * @param {Request} request
 * @param {{ APP: D1Database }} env
 */
async function deleteAccount(request, env) {
  const member = await currentMember(request, env);
  if (!member) throw new AppError('unauthorized', 'Sign in to delete the account.');
  const { confirm } = await body(request);
  const expected = confirmWord(member);
  if (typeof confirm !== 'string' || confirm.trim().toLowerCase() !== expected.toLowerCase()) {
    throw new AppError('bad_request', member.email ? 'Type the email address of the account to confirm.' : 'Type DELETE to confirm.');
  }
  const db = env.APP;
  if (member.role === 'owner') {
    const owners = /** @type {{ n: number }} */ (await db.prepare("SELECT count(*) AS n FROM users WHERE role = 'owner' AND status = 'active'").first());
    if (Number(owners.n) <= 1) throw new AppError('conflict', 'The only owner cannot be deleted. Make another member owner first.');
  }
  await eraseMember(db, member.id);
  // Every session went with the account; the browser's cookie goes too.
  return json({ ok: true }, { headers: { 'set-cookie': setCookie(SESSION_COOKIE, '', 0), 'cache-control': 'no-store' } });
}

/**
 * Everything of a member, gone, in one batch: what they leave in reading
 * groups passes on (routes/groups.js), corrections stay without a name, the
 * rest is deleted. Deleting an account, and removing test accounts.
 * @param {D1Database} db @param {number} id
 */
export async function eraseMember(db, id) {
  const inGroups = await forgetInGroups(db, id);
  await db.batch([
    ...inGroups,
    ...forgetInGroupInvites(db, id),
    ...forgetInCorrections(db, id),
    ...forgetInNotifications(db, id),
    db.prepare('UPDATE role_grants SET granted_by = NULL WHERE granted_by = ?1').bind(id),
    db.prepare('DELETE FROM role_grants WHERE user_id = ?1').bind(id),
    db.prepare('UPDATE settings SET updated_by = NULL WHERE updated_by = ?1').bind(id),
    db.prepare('DELETE FROM messages WHERE user_id = ?1').bind(id),
    db.prepare('UPDATE messages SET handled_by = NULL WHERE handled_by = ?1').bind(id),
    db.prepare('UPDATE messages SET answered_by = NULL WHERE answered_by = ?1').bind(id),
    db.prepare('UPDATE sessions SET acting_from = NULL WHERE acting_from = ?1').bind(id),
    db.prepare('DELETE FROM sync_items WHERE user_id = ?1').bind(id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(id),
    // A code approved minutes ago still names the account.
    db.prepare('DELETE FROM device_links WHERE user_id = ?1').bind(id),
    db.prepare('UPDATE invites SET created_by = NULL WHERE created_by = ?1').bind(id),
    db.prepare('UPDATE invites SET used_by = NULL WHERE used_by = ?1').bind(id),
    db.prepare('DELETE FROM invites WHERE user_id = ?1').bind(id),
    db.prepare('DELETE FROM test_signins WHERE by_user = ?1 OR as_user = ?1').bind(id),
    db.prepare('DELETE FROM identities WHERE user_id = ?1').bind(id),
    db.prepare('DELETE FROM users WHERE id = ?1').bind(id),
  ]);
}
