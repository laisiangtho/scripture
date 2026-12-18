/**
 * Notifications (docs/notifications.md): what happened that concerns a
 * member, kept for the list in the app, and sent by Web Push to the devices
 * they allowed (worker/lib/webpush.js), as their settings say.
 *
 *   GET  /api/notifications?before=        the latest, and how many are unread
 *   GET  /api/notifications/count          how many are unread
 *   POST /api/notifications/read           { upto? }  read, up to one or all
 *   GET  /api/notifications/settings       what the member wants told
 *   POST /api/notifications/settings       { kinds?, push?, reminder? { on, hour, zone } }
 *   GET  /api/push                         whether the site sends pushes, and its public key
 *   POST /api/push/subscribe               { endpoint, keys: { p256dh, auth }, lang? }
 *   POST /api/push/unsubscribe             { endpoint }
 *
 * Made elsewhere through `notify` (routes/groups.js, groupsreview.js,
 * corrections.js), and once an hour the reading reminder (`remind`, from
 * the Worker's scheduled run).
 */
import { planDay } from '../../app/core/groupplan.js';
import { dayNumber, PLANS } from '../../app/core/plans.js';
import { AppError } from '../lib/errors.js';
import { body as bodyOf, json } from '../lib/http.js';
import { pushText } from '../lib/notifytext.js';
import { pushConfigured, sendPush } from '../lib/webpush.js';

/** @typedef {{ APP: D1Database, VAPID_PUBLIC_KEY?: string, VAPID_PRIVATE_KEY?: string, VAPID_SUBJECT?: string }} NotifyEnv */
/** @typedef {import('../lib/session.js').Member} Member */
/**
 * @typedef {{ user_id: number, kind: string, group_id?: number|null, post_id?: number|null,
 *             actor_id?: number|null, data?: Record<string, unknown> }} Notice
 */

const NO_STORE = { headers: { 'cache-control': 'no-store' } };
const ID = /^[1-9]\d{0,9}$/;
const PAGE = 40;
export const KINDS = ['reply', 'prayed', 'asked', 'let_in', 'invited', 'correction', 'listed', 'paused'];
/** Until a member says otherwise: everything in the list, pushed where allowed; no reminder. */
const PREFS = Object.freeze({ kinds: Object.fromEntries(KINDS.map((k) => [k, true])), push: true, reminder: { on: false, hour: 7, zone: 'UTC' } });
/** A subscription that failed this many times running is forgotten. */
const FAILURES = 5;

/** @param {Request} request @param {NotifyEnv} env @param {Member} actor @param {string[]} parts */
export async function notifications(request, env, actor, parts) {
  const { method } = request;
  if (parts[0] === 'push') {
    if (parts.length === 1 && method === 'GET') return json({ push: pushConfigured(env), key: pushConfigured(env) ? env.VAPID_PUBLIC_KEY : null }, NO_STORE);
    if (parts[1] === 'subscribe' && parts.length === 2 && method === 'POST') return subscribe(request, env, actor);
    if (parts[1] === 'unsubscribe' && parts.length === 2 && method === 'POST') return unsubscribe(request, env, actor);
  } else {
    if (parts.length === 1 && method === 'GET') return list(request, env, actor);
    if (parts[1] === 'count' && parts.length === 2 && method === 'GET') return json({ unread: await unreadNotifications(env, actor.id) }, NO_STORE);
    if (parts[1] === 'read' && parts.length === 2 && method === 'POST') return markRead(request, env, actor);
    if (parts[1] === 'settings' && parts.length === 2) {
      if (method === 'GET') return json({ settings: await prefsOf(env, actor.id), push: pushConfigured(env) }, NO_STORE);
      if (method === 'POST') return changePrefs(request, env, actor);
    }
  }
  throw new AppError('not_found', `No API route for ${method} /api/${parts.join('/')}`);
}

/** How many notifications the member has not read. @param {NotifyEnv} env @param {number} uid */
export async function unreadNotifications(env, uid) {
  const row = await env.APP.prepare('SELECT count(*) AS n FROM notifications WHERE user_id = ?1 AND read_at IS NULL').bind(uid).first();
  return Number(row?.n ?? 0);
}

/** @param {NotifyEnv} env @param {number} uid */
async function prefsOf(env, uid) {
  const row = await env.APP.prepare('SELECT prefs FROM notify_prefs WHERE user_id = ?1').bind(uid).first();
  let saved = {};
  try { saved = row ? JSON.parse(String(row.prefs)) : {}; } catch { saved = {}; }
  return {
    kinds: { ...PREFS.kinds, ...(saved.kinds ?? {}) },
    push: saved.push ?? PREFS.push,
    reminder: { ...PREFS.reminder, ...(saved.reminder ?? {}) },
  };
}

/** @param {Request} request @param {NotifyEnv} env @param {Member} actor */
async function changePrefs(request, env, actor) {
  const data = await bodyOf(request);
  const now = await prefsOf(env, actor.id);
  if (data.kinds !== undefined) {
    if (typeof data.kinds !== 'object' || data.kinds === null) throw new AppError('bad_request', 'kinds is { kind: true | false }');
    for (const [k, v] of Object.entries(data.kinds)) {
      if (!KINDS.includes(k) || typeof v !== 'boolean') throw new AppError('bad_request', `kinds: ${KINDS.join(', ')}, each true or false`);
      now.kinds[k] = v;
    }
  }
  if (data.push !== undefined) {
    if (typeof data.push !== 'boolean') throw new AppError('bad_request', 'push is true or false');
    now.push = data.push;
  }
  if (data.reminder !== undefined) {
    const r = data.reminder;
    if (typeof r !== 'object' || r === null) throw new AppError('bad_request', 'reminder is { on, hour, zone }');
    if (r.on !== undefined) { if (typeof r.on !== 'boolean') throw new AppError('bad_request', 'reminder.on is true or false'); now.reminder.on = r.on; }
    if (r.hour !== undefined) { if (!Number.isInteger(r.hour) || r.hour < 0 || r.hour > 23) throw new AppError('bad_request', 'reminder.hour is 0 to 23'); now.reminder.hour = r.hour; }
    if (r.zone !== undefined) {
      if (typeof r.zone !== 'string' || !validZone(r.zone)) throw new AppError('bad_request', 'reminder.zone is a time zone, such as Europe/Oslo');
      now.reminder.zone = r.zone;
    }
  }
  await env.APP.prepare('INSERT INTO notify_prefs (user_id, prefs) VALUES (?1, ?2) ON CONFLICT (user_id) DO UPDATE SET prefs = ?2').bind(actor.id, JSON.stringify(now)).run();
  return json({ settings: now }, NO_STORE);
}

function validZone(zone) {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return zone.length <= 60; } catch { return false; }
}

/** @param {Request} request @param {NotifyEnv} env @param {Member} actor */
async function list(request, env, actor) {
  const before = new URL(request.url).searchParams.get('before');
  if (before !== null && !ID.test(before)) throw new AppError('bad_request', 'before is a notification’s number');
  const { results } = await env.APP.prepare(
    `SELECT n.id, n.created_at, n.kind, n.group_id, n.post_id, n.count, n.data, n.read_at,
            a.id AS actor_id, a.name AS actor_name, a.avatar_url AS actor_avatar, g.name AS group_name
     FROM notifications n LEFT JOIN users a ON a.id = n.actor_id LEFT JOIN groups g ON g.id = n.group_id
     WHERE n.user_id = ?1 AND (?2 IS NULL OR n.id < ?2)
     ORDER BY n.id DESC LIMIT ?3`,
  ).bind(actor.id, before === null ? null : Number(before), PAGE + 1).all();
  const page = results.slice(0, PAGE);
  return json({
    notifications: page.map((n) => ({
      id: n.id, created_at: n.created_at, kind: n.kind, group: n.group_id ? { id: n.group_id, name: n.group_name } : null,
      post_id: n.post_id, count: Number(n.count), read: Boolean(n.read_at),
      by: n.actor_id ? { id: n.actor_id, name: n.actor_name, avatar_url: n.actor_avatar } : null,
      data: n.data ? JSON.parse(String(n.data)) : {},
    })),
    next: results.length > PAGE ? page.at(-1).id : null,
    unread: await unreadNotifications(env, actor.id),
  }, NO_STORE);
}

/** @param {Request} request @param {NotifyEnv} env @param {Member} actor */
async function markRead(request, env, actor) {
  const { upto } = await bodyOf(request);
  if (upto !== undefined && (!Number.isInteger(upto) || upto < 1)) throw new AppError('bad_request', 'upto is a notification’s number');
  await env.APP.prepare('UPDATE notifications SET read_at = unixepoch() WHERE user_id = ?1 AND read_at IS NULL AND (?2 IS NULL OR id <= ?2)')
    .bind(actor.id, upto ?? null).run();
  return json({ unread: await unreadNotifications(env, actor.id) }, NO_STORE);
}

/** @param {Request} request @param {NotifyEnv} env @param {Member} actor */
async function subscribe(request, env, actor) {
  if (!pushConfigured(env)) throw new AppError('unavailable', 'This site does not send notifications to devices yet.');
  const { endpoint, keys, lang } = await bodyOf(request);
  let url;
  try { url = new URL(String(endpoint)); } catch { url = null; }
  if (!url || url.protocol !== 'https:' || String(endpoint).length > 1000) throw new AppError('bad_request', 'endpoint is the push service’s https address');
  const ok = (v, n) => typeof v === 'string' && /^[A-Za-z0-9_-]+$/.test(v) && v.length >= n && v.length <= 200;
  if (!keys || !ok(keys.p256dh, 80) || !ok(keys.auth, 16)) throw new AppError('bad_request', 'keys are { p256dh, auth }, base64url');
  if (lang !== undefined && (typeof lang !== 'string' || !/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(lang))) throw new AppError('bad_request', 'lang is a language code');
  // The same browser signed in as someone else now: it is theirs.
  await env.APP.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, lang) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = ?1, p256dh = ?3, auth = ?4, lang = ?5, failures = 0`,
  ).bind(actor.id, String(endpoint), keys.p256dh, keys.auth, lang ?? null).run();
  return json({ ok: true }, NO_STORE);
}

/** @param {Request} request @param {NotifyEnv} env @param {Member} actor */
async function unsubscribe(request, env, actor) {
  const { endpoint } = await bodyOf(request);
  if (typeof endpoint !== 'string') throw new AppError('bad_request', 'endpoint is the push service’s address');
  await env.APP.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?1 AND user_id = ?2').bind(endpoint, actor.id).run();
  return json({ ok: true }, NO_STORE);
}

// ------------------------------------------------------------------ making them

/**
 * Keeps each notice for its member (not for the one who caused it, nor when
 * the member hid them or turned that kind off) and pushes it to their
 * devices. A push that fails is not the caller's failure: it is logged.
 * @param {NotifyEnv} env @param {Notice[]} notices
 */
export async function notify(env, notices) {
  for (const n of notices) {
    try {
      await one(env, n);
    } catch (err) {
      console.warn(JSON.stringify({ event: 'notify_failed', kind: n.kind, detail: String(err?.message ?? err) }));
    }
  }
}

/** @param {NotifyEnv} env @param {Notice} n */
async function one(env, n) {
  if (!n.user_id || n.user_id === n.actor_id) return;
  if (n.actor_id) {
    const hid = await env.APP.prepare('SELECT 1 AS n FROM hidden_people WHERE user_id = ?1 AND hidden_id = ?2').bind(n.user_id, n.actor_id).first();
    if (hid) return;
  }
  const prefs = await prefsOf(env, n.user_id);
  if (prefs.kinds[n.kind] === false) return;
  let count = 1;
  if (n.kind === 'prayed' && n.post_id) {
    // One a request while unread: the count grows, the latest one to pray named.
    const open = await env.APP.prepare("SELECT id, count FROM notifications WHERE user_id = ?1 AND kind = 'prayed' AND post_id = ?2 AND read_at IS NULL").bind(n.user_id, n.post_id).first();
    if (open) {
      count = Number(open.count) + 1;
      await env.APP.prepare('UPDATE notifications SET count = ?2, actor_id = ?3, created_at = unixepoch() WHERE id = ?1').bind(open.id, count, n.actor_id ?? null).run();
    }
  }
  if (count === 1) {
    await env.APP.prepare('INSERT INTO notifications (user_id, kind, group_id, post_id, actor_id, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
      .bind(n.user_id, n.kind, n.group_id ?? null, n.post_id ?? null, n.actor_id ?? null, n.data ? JSON.stringify(n.data) : null).run();
  }
  if (!prefs.push || !pushConfigured(env)) return;
  const names = await env.APP.prepare('SELECT (SELECT name FROM users WHERE id = ?1) AS actor, (SELECT name FROM groups WHERE id = ?2) AS grp')
    .bind(n.actor_id ?? 0, n.group_id ?? 0).first();
  const key = n.kind === 'correction' ? `correction.${n.data?.status}` : n.kind;
  const vars = { name: names?.actor ?? '', group: names?.grp ?? '', n: count, body: String(n.data?.body ?? ''), ref: String(n.data?.ref ?? ''), note: String(n.data?.note ?? '') };
  const url = n.kind === 'correction' ? '/?doc=account' : n.kind === 'invited' ? '/?doc=groups' : n.group_id ? `/?doc=groups&group=${n.group_id}${n.post_id ? `&post=${n.post_id}` : ''}` : '/?doc=notifications';
  await pushTo(env, n.user_id, (lang) => ({ ...pushText(lang, key, vars), tag: `${n.kind}-${n.post_id ?? n.group_id ?? ''}`, url }));
}

/**
 * Sends to each of the member's devices; forgets those the push service
 * says are gone, and those that keep failing.
 * @param {NotifyEnv} env @param {number} uid @param {(lang: string|null) => object} messageFor
 * @param {{ urgency?: 'low'|'normal'|'high', topic?: string }} [options]
 */
async function pushTo(env, uid, messageFor, options = {}) {
  const { results: subs } = await env.APP.prepare('SELECT id, endpoint, p256dh, auth, lang FROM push_subscriptions WHERE user_id = ?1').bind(uid).all();
  await Promise.all(subs.map(async (sub) => {
    let status = 0;
    try {
      status = await sendPush(/** @type {any} */ (sub), messageFor(sub.lang ?? null), /** @type {any} */ (env), options);
    } catch (err) {
      console.warn(JSON.stringify({ event: 'push_failed', detail: String(err?.message ?? err) }));
    }
    if (status === 404 || status === 410) {
      await env.APP.prepare('DELETE FROM push_subscriptions WHERE id = ?1').bind(sub.id).run();
    } else if (status >= 200 && status < 300) {
      await env.APP.prepare('UPDATE push_subscriptions SET failures = 0, sent_at = unixepoch() WHERE id = ?1').bind(sub.id).run();
    } else {
      await env.APP.prepare(`UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?1`).bind(sub.id).run();
      await env.APP.prepare('DELETE FROM push_subscriptions WHERE id = ?1 AND failures >= ?2').bind(sub.id, FAILURES).run();
    }
  }));
}

/** The member's own date and hour in their zone. */
function localNow(zone, at) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '';
  return { day: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

/**
 * Whether a group's plan has a reading on that day, as far as the site can
 * tell without the book list: a list of readings by its dates; other plans
 * every day from their start but on their days of rest.
 */
function readsOn(plan, day) {
  if (!plan || day < plan.start) return false;
  if (plan.kind === 'list') return Boolean(planDay(plan, null, day).reading);
  if (plan.kind === 'ready') {
    const days = PLANS.find((p) => p.id === plan.id)?.days ?? 0;
    return dayNumber(day) - dayNumber(plan.start) < days;
  }
  return !(plan.rest ?? []).includes(new Date(`${day}T12:00:00Z`).getUTCDay());
}

/**
 * Once an hour: the reading reminder, to each member who asked for it, at
 * their hour in their zone, once a day, naming the groups whose reading of
 * the day they have not marked read. None due, none sent.
 * @param {NotifyEnv} env @param {Date} [at]
 */
export async function remind(env, at = new Date()) {
  if (!pushConfigured(env)) return 0;
  const { results } = await env.APP.prepare(
    `SELECT p.user_id, p.prefs, p.reminded_on FROM notify_prefs p
     WHERE EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.user_id)`,
  ).all();
  let sent = 0;
  for (const row of results) {
    let prefs;
    try { prefs = JSON.parse(String(row.prefs)); } catch { continue; }
    const reminder = { ...PREFS.reminder, ...(prefs.reminder ?? {}) };
    if (!reminder.on || prefs.push === false || !validZone(reminder.zone)) continue;
    const { day, hour } = localNow(reminder.zone, at);
    if (hour !== reminder.hour || row.reminded_on === day) continue;
    const { results: groups } = await env.APP.prepare(
      `SELECT g.id, g.name, g.plan FROM group_members m JOIN groups g ON g.id = m.group_id
       WHERE m.user_id = ?1 AND m.status = 'active' AND g.status = 'active' AND g.plan IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM group_reads r WHERE r.group_id = g.id AND r.user_id = ?1 AND r.day = ?2)`,
    ).bind(row.user_id, day).all();
    const due = groups.filter((g) => { try { return readsOn(JSON.parse(String(g.plan)), day); } catch { return false; } });
    await env.APP.prepare('UPDATE notify_prefs SET reminded_on = ?2 WHERE user_id = ?1').bind(row.user_id, day).run();
    if (!due.length) continue;
    const names = due.map((g) => g.name).slice(0, 3).join(', ');
    await pushTo(env, Number(row.user_id), (lang) => ({
      ...pushText(lang, 'reminder', { groups: names }),
      tag: `reminder-${day}`, url: due.length === 1 ? `/?doc=groups&group=${due[0].id}&read=1` : '/?doc=groups',
    }), { urgency: 'low', topic: 'reading' });
    sent += 1;
  }
  return sent;
}

/** What a deleted account leaves: nothing of its notifications or devices. @param {D1Database} db @param {number} id */
export function forgetInNotifications(db, id) {
  return [
    db.prepare('DELETE FROM notifications WHERE user_id = ?1').bind(id),
    db.prepare('UPDATE notifications SET actor_id = NULL WHERE actor_id = ?1').bind(id),
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?1').bind(id),
    db.prepare('DELETE FROM notify_prefs WHERE user_id = ?1').bind(id),
  ];
}
