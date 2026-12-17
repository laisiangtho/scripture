/**
 * Members, for admins and owners.
 *
 *   GET  /api/members?q=&role=&status=&before=&limit=   newest first,
 *        `limit` (10–100, 50 when not given) a page, the next below `before`
 *        (the last id shown; a page is found by the id, never by skipping
 *        rows, so the hundredth page costs what the first does). Sorted by a
 *        column (`sort` name, role, signin, apps, joined, seen; `dir` asc or
 *        desc), a page is found by `offset` instead. q matches
 *        name or email. Each with its providers, the kinds of app signed in
 *        as them (ios, android, desktop; a list, each once) and when they were
 *        last seen (any request, brought up to date at most every 5 minutes);
 *        with counts by level and suspended of those the search matches.
 *   POST /api/members/{id}   { role?, status?, test? }
 *
 * Test accounts (docs/accounts.md): an owner or admin marks any account but
 * an owner's as a test account, or real again. On beta only, they also make
 * test people (no sign-in of their own) and sign in as a test account, and
 * go back (POST /api/auth/back). A test account is left out of the counts
 * here and of the usage; its groups are never in Find a group.
 *
 *   POST /api/members/test             { name, role }  a test person (beta)
 *   POST /api/members/{id}/act         sign in as that test account (beta)
 *   POST /api/members/test/remove      every test account, and all it made
 *
 * Invites: an owner or admin asks someone to the site by email, with their
 * level set ahead (only an owner invites an admin). The member is made at
 * once, without a sign-in; the link (7 days) lets them sign in with any
 * provider as that member, even while sign-ups are closed. It is emailed
 * when the site can send email (lib/email.js); it can always be copied.
 *
 *   GET  /api/members/invites          those not yet used
 *   POST /api/members/invites          { email, role, test?, send? }
 *   POST /api/members/invites/{id}/send     email it (again)
 *   POST /api/members/invites/{id}/revoke   take it back (and the member, if never signed in)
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
import { canEmail, escapeHtml, sendEmail } from '../lib/email.js';
import { ACTING_SECONDS, BACK_COOKIE, randomToken, SESSION_COOKIE, sessionToken, setCookie, sha256hex, startActingSession } from '../lib/session.js';
import { eraseMember } from './account.js';

const PAGE = 50;

/**
 * @param {Request} request
 * @param {{ APP: D1Database }} env
 * @param {import('../lib/session.js').Member} actor
 * @param {string[]} parts  Path parts after /api/.
 */
export async function members(request, env, actor, parts) {
  // Signed in as a test account, the one who started it decides what may be done.
  const real = await realActor(env, actor);
  if (!atLeast(real.role, 'admin')) throw new AppError('forbidden', 'Only admins and owners see members.');
  const { method } = request;
  const id = /^[1-9]\d{0,9}$/.test(parts[1] ?? '') ? Number(parts[1]) : null;
  if (parts.length === 1 && method === 'GET') return list(request, env);
  if (parts[1] === 'test' && parts.length === 2 && method === 'POST') return makeTest(request, env, real);
  if (parts[1] === 'test' && parts[2] === 'remove' && parts.length === 3 && method === 'POST') return removeTests(env, actor);
  if (parts[1] === 'invites') {
    if (parts.length === 2 && method === 'GET') return invites(env);
    if (parts.length === 2 && method === 'POST') return invite(request, env, real);
    const iid = /^[1-9]\d{0,9}$/.test(parts[2] ?? '') ? Number(parts[2]) : null;
    if (iid && parts.length === 4 && method === 'POST' && parts[3] === 'send') return sendInvite(request, env, iid);
    if (iid && parts.length === 4 && method === 'POST' && parts[3] === 'revoke') return revoke(env, iid);
  }
  if (id && parts.length === 3 && parts[2] === 'act' && method === 'POST') return act(request, env, actor, real, id);
  if (id && parts.length === 2 && method === 'POST') return change(request, env, real, id);
  throw new AppError('not_found', `No API route for ${request.method} ${new URL(request.url).pathname}`);
}

/**
 * The columns the list sorts by, as ORDER BY terms; `{dir}` is ASC or DESC.
 * Level: owners, admins, members. Those never seen, or with no app, go last.
 */
const SORTS = {
  name: 'lower(u.name) {dir}',
  role: "CASE u.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END {dir}",
  signin: 'providers IS NULL, providers {dir}',
  apps: 'apps IS NULL, length(apps) {dir}',
  joined: 'u.created_at {dir}',
  seen: 'u.seen_at IS NULL, u.seen_at {dir}',
};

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
  // Sorted by a column: pages by offset (newest first, the default, pages by id).
  const sort = url.searchParams.get('sort') ?? '';
  const dir = url.searchParams.get('dir') ?? '';
  if (sort && !(sort in SORTS)) throw new AppError('bad_request', `sort is one of ${Object.keys(SORTS).join(', ')}`);
  if (dir && dir !== 'asc' && dir !== 'desc') throw new AppError('bad_request', 'dir is asc or desc');
  const rawOffset = url.searchParams.get('offset') ?? '0';
  if (!/^\d{1,7}$/.test(rawOffset)) throw new AppError('bad_request', 'offset is the count of rows already shown');
  const offset = sort ? Number(rawOffset) : 0;
  const order = sort ? `${SORTS[sort].replaceAll('{dir}', dir === 'desc' ? 'DESC' : 'ASC')}, u.id DESC` : 'u.id DESC';
  const { results } = await env.APP.prepare(
    `SELECT u.id, u.name, u.email, u.avatar_url, u.role, u.status, u.created_at, u.seen_at, u.test,
            (SELECT max(expires_at) FROM invites WHERE user_id = u.id AND used_at IS NULL) AS invited_until,
            (SELECT group_concat(provider) FROM identities WHERE user_id = u.id) AS providers,
            (SELECT group_concat(DISTINCT device) FROM sessions WHERE user_id = u.id AND device IS NOT NULL AND expires_at > unixepoch()) AS apps
     FROM users u
     WHERE (?1 = '' OR lower(u.name) LIKE '%' || ?1 || '%' OR u.email LIKE '%' || ?1 || '%')
       AND (?2 = '' OR u.role = ?2) AND (?3 = '' OR u.status = ?3) AND u.id < ?4 AND (?6 = 0 OR u.test = 1)
     ORDER BY ${order} LIMIT ?5 OFFSET ?7`,
  ).bind(q, role, status, sort ? Number.MAX_SAFE_INTEGER : before, limit + 1, url.searchParams.get('test') === '1' ? 1 : 0, offset).all();
  const rows = results.slice(0, limit).map((r) => ({
    ...r,
    test: Boolean(r.test),
    // Asked by an invite, and not yet signed in.
    invited: r.invited_until ? { until: Number(r.invited_until) } : null,
    providers: r.providers ? String(r.providers).split(',') : [],
    // The apps signed in as this member, by kind (ios, android, desktop), each once.
    apps: r.apps ? String(r.apps).split(',').sort() : [],
  }));
  // How many there are at each level, and suspended, for the filter: of those the search matches.
  const counted = /** @type {{ role: string, status: string, n: number }[]} */ (
    (await env.APP.prepare(
      `SELECT role, status, test, count(*) AS n FROM users u
       WHERE (?1 = '' OR lower(u.name) LIKE '%' || ?1 || '%' OR u.email LIKE '%' || ?1 || '%') GROUP BY role, status, test`,
    ).bind(q).all()).results
  );
  // Test accounts are counted on their own, and in none of the others.
  const counts = { all: 0, owner: 0, admin: 0, member: 0, suspended: 0, test: 0 };
  for (const c of counted) {
    if (c.test) { counts.test += Number(c.n); continue; }
    counts.all += Number(c.n);
    if (c.status === 'suspended') counts.suspended += Number(c.n);
    else if (c.role in counts) counts[/** @type {'owner' | 'admin' | 'member'} */ (c.role)] += Number(c.n);
  }
  // `next`: the id to page on from, or (sorted) the offset.
  const more = results.length > limit;
  return json({ members: rows, next: more ? (sort ? offset + limit : rows.at(-1).id) : null, counts, testing: testingHere(env) });
}

/**
 * @param {Request} request
 * @param {{ APP: D1Database }} env
 * @param {import('../lib/session.js').Member} actor
 * @param {number} id
 */
async function change(request, env, actor, id) {
  const data = await body(request);
  const { role, status, test } = data;
  if (role === undefined && status === undefined && test === undefined) throw new AppError('bad_request', 'Give a role, a status or test');
  if (test !== undefined && typeof test !== 'boolean') throw new AppError('bad_request', 'test is true or false');
  if (role !== undefined && !isRole(role)) throw new AppError('bad_request', `No role ${JSON.stringify(role)}`);
  if (status !== undefined && status !== 'active' && status !== 'suspended') throw new AppError('bad_request', `No status ${JSON.stringify(status)}`);
  if (id === actor.id) throw new AppError('forbidden', 'Nobody changes their own level or suspends themselves.');

  const target = /** @type {{ id: number, role: string, status: string, test: number } | null} */ (
    await env.APP.prepare('SELECT id, role, status, test FROM users WHERE id = ?1').bind(id).first()
  );
  if (!target) throw new AppError('not_found', `No member ${id}`);
  if (test === true && (target.role === 'owner' || role === 'owner')) throw new AppError('forbidden', 'An owner is never a test account.');
  if (role === 'owner' && target.test && test !== false) throw new AppError('forbidden', 'A test account is never an owner.');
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
  if (test !== undefined && Number(test) !== Number(target.test)) {
    steps.push(env.APP.prepare('UPDATE users SET test = ?2 WHERE id = ?1').bind(id, test ? 1 : 0));
  }
  if (status !== undefined && status !== target.status) {
    steps.push(env.APP.prepare('UPDATE users SET status = ?2 WHERE id = ?1').bind(id, status));
    if (status === 'suspended') steps.push(env.APP.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(id));
  }
  if (steps.length) await env.APP.batch(steps);
  const after = await env.APP.prepare('SELECT id, name, role, status, test FROM users WHERE id = ?1').bind(id).first();
  return json({ member: { ...after, test: Boolean(after?.test) } });
}

// ------------------------------------------------------------------ test accounts

/** Where test people are made and signed in as: beta, and a local run, never live. @param {{ ENV_NAME?: string }} env */
export function testingHere(env) {
  return env.ENV_NAME === 'beta' || env.ENV_NAME === 'local';
}

/**
 * The member who is really there: the one who signed in as a test account,
 * if the session was started that way.
 * @param {{ APP: D1Database }} env @param {import('../lib/session.js').Member} actor
 */
async function realActor(env, actor) {
  if (!actor.acting_from) return actor;
  const row = await env.APP.prepare("SELECT id, name, email, avatar_url, role FROM users WHERE id = ?1 AND status = 'active'").bind(actor.acting_from).first();
  if (!row) throw new AppError('unauthorized', 'The member who started this session is no longer here. Sign in again.');
  return /** @type {import('../lib/session.js').Member} */ ({ ...row, test: false, acting_from: null });
}

/** @param {Request} request @param {{ APP: D1Database, ENV_NAME?: string }} env @param {import('../lib/session.js').Member} real */
async function makeTest(request, env, real) {
  if (!testingHere(env)) throw new AppError('forbidden', 'Test people are made on beta only.');
  const { name, role = 'member' } = await body(request);
  const text = typeof name === 'string' ? name.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
  if (!text || text.length > 60) throw new AppError('bad_request', 'Give the test person a name (at most 60 characters).');
  if (role !== 'member' && role !== 'admin') throw new AppError('bad_request', 'A test person is a member or an admin.');
  if (role === 'admin' && real.role !== 'owner') throw new AppError('forbidden', 'Only owners make a test admin.');
  const row = await env.APP.prepare("INSERT INTO users (name, role, test) VALUES (?1, ?2, 1) RETURNING id").bind(text, role).first();
  return json({ member: { id: row?.id, name: text, role, test: true } });
}

/**
 * Signs in as a test account: the session becomes theirs for 12 hours; the
 * one it came from is kept to go back to. From one test account to another,
 * the way back stays the first.
 * @param {Request} request @param {{ APP: D1Database, ENV_NAME?: string }} env
 * @param {import('../lib/session.js').Member} actor @param {import('../lib/session.js').Member} real @param {number} id
 */
async function act(request, env, actor, real, id) {
  if (!testingHere(env)) throw new AppError('forbidden', 'Signing in as a test account is for beta only.');
  const target = await env.APP.prepare("SELECT id, test, status FROM users WHERE id = ?1").bind(id).first();
  if (!target || !target.test) throw new AppError('forbidden', 'Only a test account is signed in as.');
  if (target.status !== 'active') throw new AppError('conflict', 'That test account is suspended.');
  const current = sessionToken(request);
  // An app (desktop, phone) signs in by a token, not the site's cookie: it
  // gets the test account's token, and keeps its own to go back to.
  if (/^Bearer /.test(request.headers.get('authorization') ?? '')) {
    const hash = current ? await sha256hex(current) : '';
    const mine = await env.APP.prepare('SELECT device FROM sessions WHERE id_hash = ?1').bind(hash).first();
    const token = await startActingSession(env, id, real.id, mine?.device ?? null);
    // Already a test account: that session ends; the app still holds its own.
    if (actor.acting_from) await env.APP.prepare('DELETE FROM sessions WHERE id_hash = ?1').bind(hash).run();
    return json({ ok: true, token }, { headers: { 'cache-control': 'no-store' } });
  }
  const token = await startActingSession(env, id, real.id);
  const cookies = [setCookie(SESSION_COOKIE, token, ACTING_SECONDS)];
  if (actor.acting_from) {
    // Already a test account: that session ends; the way back is kept.
    if (current) await env.APP.prepare('DELETE FROM sessions WHERE id_hash = ?1').bind(await sha256hex(current)).run();
  } else if (current) {
    cookies.push(setCookie(BACK_COOKIE, current, ACTING_SECONDS));
  }
  const headers = new Headers({ 'cache-control': 'no-store' });
  for (const c of cookies) headers.append('set-cookie', c);
  return json({ ok: true }, { headers });
}

/** Every test account, and all it made. Not from a test account. @param {{ APP: D1Database }} env @param {import('../lib/session.js').Member} actor */
async function removeTests(env, actor) {
  if (actor.acting_from || actor.test) throw new AppError('conflict', 'Go back to your own account first.');
  const { results } = await env.APP.prepare('SELECT id FROM users WHERE test = 1').all();
  for (const r of results) await eraseMember(env.APP, Number(r.id));
  return json({ removed: results.length });
}

// ------------------------------------------------------------------ invites

const INVITE_DAYS = 7;
const EMAIL_RE = /^[^\s@'"\\<>]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,}$/;

/** @param {{ APP: D1Database, EMAIL?: object, EMAIL_FROM?: string }} env */
async function invites(env) {
  const { results } = await env.APP.prepare(
    `SELECT i.id, i.code, i.email, i.created_at, i.expires_at, i.emailed_at, u.id AS user_id, u.role, u.test, b.name AS by_name
     FROM invites i JOIN users u ON u.id = i.user_id LEFT JOIN users b ON b.id = i.created_by
     WHERE i.used_at IS NULL ORDER BY i.id DESC LIMIT 200`,
  ).all();
  return json({ invites: results.map((r) => ({ ...r, test: Boolean(r.test) })), email: canEmail(env) });
}

/**
 * @param {Request} request @param {{ APP: D1Database, EMAIL?: object, EMAIL_FROM?: string }} env
 * @param {import('../lib/session.js').Member} real
 */
async function invite(request, env, real) {
  const { email, role = 'member', test = false, send = false } = await body(request);
  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(address)) throw new AppError('bad_request', 'Give an email address.');
  if (role !== 'member' && role !== 'admin') throw new AppError('bad_request', 'An invite is for a member or an admin.');
  if (role === 'admin' && real.role !== 'owner') throw new AppError('forbidden', 'Only owners invite an admin.');
  if (typeof test !== 'boolean' || typeof send !== 'boolean') throw new AppError('bad_request', 'test and send are true or false');
  const known = await env.APP.prepare('SELECT u.id, (SELECT count(*) FROM identities WHERE user_id = u.id) AS ids FROM users u WHERE u.email = ?1').bind(address).first();
  if (known && Number(known.ids) > 0) throw new AppError('conflict', 'Someone with that email address is a member already.');
  let uid = known ? Number(known.id) : null;
  if (uid) {
    // Invited before and never signed in: the new invite replaces the old.
    await env.APP.batch([
      env.APP.prepare('DELETE FROM invites WHERE user_id = ?1 AND used_at IS NULL').bind(uid),
      env.APP.prepare('UPDATE users SET role = ?2, test = ?3 WHERE id = ?1').bind(uid, role, test ? 1 : 0),
    ]);
  } else {
    const row = await env.APP.prepare('INSERT INTO users (name, email, role, test) VALUES (?1, ?2, ?3, ?4) RETURNING id')
      .bind(address.split('@')[0], address, role, test ? 1 : 0).first();
    uid = Number(row?.id);
  }
  const code = randomToken(18);
  const row = await env.APP.prepare('INSERT INTO invites (code, user_id, email, created_by, expires_at) VALUES (?1, ?2, ?3, ?4, unixepoch() + ?5) RETURNING id, expires_at')
    .bind(code, uid, address, real.id, INVITE_DAYS * 86400).first();
  const link = `${new URL(request.url).origin}/?invite=${code}`;
  let emailed = false;
  let problem = null;
  if (send) {
    try { await mailInvite(env, { to: address, link, by: real.name, role }); emailed = true; } catch (err) { problem = /** @type {Error} */ (err).message; }
    if (emailed) await env.APP.prepare('UPDATE invites SET emailed_at = unixepoch() WHERE id = ?1').bind(row?.id).run();
  }
  return json({ invite: { id: row?.id, code, link, email: address, role, test, expires_at: row?.expires_at, emailed }, problem });
}

async function mailInvite(env, { to, link, by, role }) {
  const level = role === 'admin' ? 'an admin' : 'a member';
  const text = [
    `${by} invites you to Lai Siangtho, as ${level}.`,
    '',
    `Open this link within ${INVITE_DAYS} days, and sign in with Google, GitHub or Apple:`,
    link,
    '',
    'If you did not expect this, you can leave it: nothing happens unless the link is opened and you sign in.',
  ].join('\n');
  const html = `<p>${escapeHtml(by)} invites you to <b>Lai Siangtho</b>, as ${level}.</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#7c3aed;color:#fff;text-decoration:none;font-weight:600">Accept the invite</a></p>
<p style="color:#666">Open it within ${INVITE_DAYS} days, and sign in with Google, GitHub or Apple. If you did not expect this, you can leave it: nothing happens unless the link is opened and you sign in.</p>`;
  return sendEmail(env, { to, subject: `${by} invites you to Lai Siangtho`, text, html });
}

/** @param {Request} request @param {{ APP: D1Database, EMAIL?: object, EMAIL_FROM?: string }} env @param {number} id */
async function sendInvite(request, env, id) {
  const row = await env.APP.prepare(
    `SELECT i.code, i.email, u.role, b.name AS by_name FROM invites i JOIN users u ON u.id = i.user_id LEFT JOIN users b ON b.id = i.created_by
     WHERE i.id = ?1 AND i.used_at IS NULL AND i.expires_at > unixepoch()`,
  ).bind(id).first();
  if (!row) throw new AppError('not_found', 'That invite is used or no longer works; make a new one.');
  try {
    await mailInvite(env, { to: String(row.email), link: `${new URL(request.url).origin}/?invite=${row.code}`, by: String(row.by_name ?? 'Lai Siangtho'), role: String(row.role) });
  } catch (err) {
    throw new AppError('unavailable', /** @type {Error} */ (err).message);
  }
  await env.APP.prepare('UPDATE invites SET emailed_at = unixepoch() WHERE id = ?1').bind(id).run();
  return json({ ok: true });
}

/** Taken back; the member it made goes too, if never signed in. @param {{ APP: D1Database }} env @param {number} id */
async function revoke(env, id) {
  const row = await env.APP.prepare('SELECT i.user_id, (SELECT count(*) FROM identities WHERE user_id = i.user_id) AS ids FROM invites i WHERE i.id = ?1 AND i.used_at IS NULL').bind(id).first();
  if (!row) throw new AppError('not_found', 'That invite is used or gone.');
  await env.APP.prepare('DELETE FROM invites WHERE id = ?1').bind(id).run();
  if (Number(row.ids) === 0) await eraseMember(env.APP, Number(row.user_id));
  return json({ ok: true });
}
