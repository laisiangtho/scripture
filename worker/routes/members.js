/**
 * Members, for admins and owners.
 *
 *   GET  /api/members?q=&role=&status=&before=&limit=   newest first,
 *        `limit` (10–100, 50 when not given) a page, the next below `before`
 *        (the last id shown; a page is found by the id, never by skipping
 *        rows, so the hundredth page costs what the first does). q matches
 *        name or email. Each with its providers, the kinds of app signed in
 *        as them (ios, android, desktop; a list, each once) and when they were
 *        last seen (any request, brought up to date at most every 5 minutes);
 *        with counts by level and suspended of those the search matches.
 *   POST /api/members/{id}   { role?, status? }
 *
 * Who may change what (worker/lib/roles.js): an owner gives and takes every
 * level and suspends anyone but themselves; an admin suspends and reinstates
 * members, nobody above. Nobody changes their own level or suspends
 * themselves, and the site keeps at least one active owner. A change of level
 * is kept in role_grants with who made it; suspending signs the member out
 * everywhere at once.
 *
 * A member's own notes, bookmarks and highlights are not listed here, nor
 * anywhere admins see: only how many there are, once they exist.
 */
import { AppError } from '../lib/errors.js';
import { beforeOf, limitOf } from '../lib/paging.js';
import { body, json } from '../lib/http.js';
import { atLeast, isRole } from '../lib/roles.js';

const PAGE = 50;

/**
 * @param {Request} request
 * @param {{ APP: D1Database }} env
 * @param {import('../lib/session.js').Member} actor
 * @param {string[]} parts  Path parts after /api/.
 */
export async function members(request, env, actor, parts) {
  if (!atLeast(actor.role, 'admin')) throw new AppError('forbidden', 'Only admins and owners see members.');
  if (parts.length === 1 && request.method === 'GET') return list(request, env);
  if (parts.length === 2 && /^[1-9]\d{0,9}$/.test(parts[1]) && request.method === 'POST') return change(request, env, actor, Number(parts[1]));
  throw new AppError('not_found', `No API route for ${request.method} ${new URL(request.url).pathname}`);
}

/** @param {Request} request @param {{ APP: D1Database }} env */
async function list(request, env) {
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 100);
  const role = url.searchParams.get('role') ?? '';
  const status = url.searchParams.get('status') ?? '';
  const before = beforeOf(url);
  const limit = limitOf(url, PAGE);
  if (role && !isRole(role)) throw new AppError('bad_request', `No role ${role}`);
  if (status && status !== 'active' && status !== 'suspended') throw new AppError('bad_request', `No status ${status}`);
  const { results } = await env.APP.prepare(
    `SELECT u.id, u.name, u.email, u.avatar_url, u.role, u.status, u.created_at, u.seen_at,
            (SELECT group_concat(provider) FROM identities WHERE user_id = u.id) AS providers,
            (SELECT group_concat(DISTINCT device) FROM sessions WHERE user_id = u.id AND device IS NOT NULL AND expires_at > unixepoch()) AS apps
     FROM users u
     WHERE (?1 = '' OR lower(u.name) LIKE '%' || ?1 || '%' OR u.email LIKE '%' || ?1 || '%')
       AND (?2 = '' OR u.role = ?2) AND (?3 = '' OR u.status = ?3) AND u.id < ?4
     ORDER BY u.id DESC LIMIT ?5`,
  ).bind(q, role, status, before, limit + 1).all();
  const rows = results.slice(0, limit).map((r) => ({
    ...r,
    providers: r.providers ? String(r.providers).split(',') : [],
    // The apps signed in as this member, by kind (ios, android, desktop), each once.
    apps: r.apps ? String(r.apps).split(',').sort() : [],
  }));
  // How many there are at each level, and suspended, for the filter: of those the search matches.
  const counted = /** @type {{ role: string, status: string, n: number }[]} */ (
    (await env.APP.prepare(
      `SELECT role, status, count(*) AS n FROM users u
       WHERE (?1 = '' OR lower(u.name) LIKE '%' || ?1 || '%' OR u.email LIKE '%' || ?1 || '%') GROUP BY role, status`,
    ).bind(q).all()).results
  );
  const counts = { all: 0, owner: 0, admin: 0, member: 0, suspended: 0 };
  for (const c of counted) {
    counts.all += Number(c.n);
    if (c.status === 'suspended') counts.suspended += Number(c.n);
    else if (c.role in counts) counts[/** @type {'owner' | 'admin' | 'member'} */ (c.role)] += Number(c.n);
  }
  return json({ members: rows, next: results.length > limit ? rows.at(-1).id : null, counts });
}

/**
 * @param {Request} request
 * @param {{ APP: D1Database }} env
 * @param {import('../lib/session.js').Member} actor
 * @param {number} id
 */
async function change(request, env, actor, id) {
  const data = await body(request);
  const { role, status } = data;
  if (role === undefined && status === undefined) throw new AppError('bad_request', 'Give a role, a status, or both');
  if (role !== undefined && !isRole(role)) throw new AppError('bad_request', `No role ${JSON.stringify(role)}`);
  if (status !== undefined && status !== 'active' && status !== 'suspended') throw new AppError('bad_request', `No status ${JSON.stringify(status)}`);
  if (id === actor.id) throw new AppError('forbidden', 'Nobody changes their own level or suspends themselves.');

  const target = /** @type {{ id: number, role: string, status: string } | null} */ (
    await env.APP.prepare('SELECT id, role, status FROM users WHERE id = ?1').bind(id).first()
  );
  if (!target) throw new AppError('not_found', `No member ${id}`);
  if (role !== undefined && role !== target.role && actor.role !== 'owner') throw new AppError('forbidden', 'Only owners give and take levels.');
  if (status !== undefined && status !== target.status && actor.role !== 'owner' && target.role !== 'member') {
    throw new AppError('forbidden', 'Admins suspend and reinstate members only.');
  }
  // Unreachable through the rules above (the actor is another active owner),
  // and kept so that no future rule can leave the site without one.
  const losesOwner = target.role === 'owner' && ((role !== undefined && role !== 'owner') || status === 'suspended');
  if (losesOwner) {
    const others = /** @type {{ n: number }} */ (
      await env.APP.prepare("SELECT count(*) AS n FROM users WHERE role = 'owner' AND status = 'active' AND id != ?1").bind(id).first()
    );
    if (others.n === 0) throw new AppError('conflict', 'The site keeps at least one active owner.');
  }

  const steps = [];
  if (role !== undefined && role !== target.role) {
    steps.push(env.APP.prepare('UPDATE users SET role = ?2 WHERE id = ?1').bind(id, role));
    steps.push(env.APP.prepare('INSERT INTO role_grants (user_id, role, granted_by) VALUES (?1, ?2, ?3)').bind(id, role, actor.id));
  }
  if (status !== undefined && status !== target.status) {
    steps.push(env.APP.prepare('UPDATE users SET status = ?2 WHERE id = ?1').bind(id, status));
    if (status === 'suspended') steps.push(env.APP.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(id));
  }
  if (steps.length) await env.APP.batch(steps);
  const after = await env.APP.prepare('SELECT id, name, role, status FROM users WHERE id = ?1').bind(id).first();
  return json({ member: after });
}
