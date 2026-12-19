/**
 * The website's Worker. The build's files are served before this runs
 * (wrangler.toml, run_worker_first); this answers what is not a file:
 *
 *   GET  /health             the build's version and the environment
 *   GET  /link               the page, where a member approves an app (?code=)
 *   GET  /api/site           what this site offers: the sign-in providers
 *   GET  /api/me             the member signed in, or null
 *        /api/auth/…         sign-in and sign-out (routes/auth.js)
 *        /api/link/…         linking the app (routes/link.js)
 *        /api/devices…       the member's linked apps (routes/link.js)
 *        /api/account/…      the member's own account (routes/account.js)
 *        /api/members…       admins and owners (routes/members.js)
 *        /api/messages…      the contact form; /api/inbox… admins read it
 *                            (routes/messages.js)
 *        /api/ping, /api/pulse, /api/stats, /api/live
 *                               how the app is used (routes/usage.js)
 *        /api/groups…, /api/hidden…
 *                            reading groups (routes/groups.js)
 *        /api/settings       owners: the site's settings
 *   GET  /john/3/16          the app's page on a passage, with link-preview
 *        /g/…, /gi/…         group invites; /.well-known/… for phones'
 *                            app links (routes/applinks.js)
 *   GET  /api/fetch?url=     a translation file for this site's pages
 *                            (routes/relay.js)
 *
 * Accounts need the database (binding APP); a site without it answers the
 * account routes with `unavailable`, naming what is missing. Writes come only
 * from this site's own pages or from the app (lib/app.js), apart from Apple's
 * sign-in form, which is checked by its state instead.
 */
import { VERSION } from '../app/version.js';
import { trustedWrite } from './lib/app.js';
import { AppError } from './lib/errors.js';
import { body, errorResponse, json } from './lib/http.js';
import { getSetting, getSettings, setSetting, usageSettings } from './lib/settings.js';
import { currentMember } from './lib/session.js';
import { account } from './routes/account.js';
import { sync } from './routes/sync.js';
import { auth, me, providersOffered } from './routes/auth.js';
import { devices, link } from './routes/link.js';
import { corrections } from './routes/corrections.js';
import { invites } from './routes/invites.js';
import { notifications, remind } from './routes/notifications.js';
import { groups, hidden } from './routes/groups.js';
import { members } from './routes/members.js';
import { inbox, messages } from './routes/messages.js';
import { relay } from './routes/relay.js';
import { applinks } from './routes/applinks.js';
import { rollup } from './lib/usage-rollup.js';
import { live, ping, pulse, rollupNow, stats } from './routes/usage.js';

/**
 * @typedef {import('./routes/auth.js').AuthEnv & {
 *   ASSETS: { fetch: (request: Request) => Promise<Response> },
 *   ENV_NAME?: string,
 * }} Env
 */

export default {
  /** @param {Request} request @param {Env} env */
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname === '/health') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: { code: 'bad_request', message: 'GET /health' } }, { status: 405 });
      return json({ ok: true, version: VERSION, env: env.ENV_NAME ?? 'unknown', accounts: Boolean(env.APP) });
    }
    // The app's page answers /link, /contact and /account; the app reads
    // which from the address.
    if ((pathname === '/link' || pathname === '/contact' || pathname === '/account') && (request.method === 'GET' || request.method === 'HEAD')) {
      return env.ASSETS.fetch(new Request(new URL('/', url), request));
    }
    // A passage by its readable address, the two invites, and what phones ask
    // before they open these in the app (routes/applinks.js).
    if (!pathname.startsWith('/api')) {
      try {
        const answered = await applinks(request, env);
        if (answered) return answered;
      } catch (err) {
        return errorResponse(err);
      }
    }
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      try {
        return await api(request, env, pathname.slice(5).split('/').filter(Boolean));
      } catch (err) {
        return errorResponse(err);
      }
    }
    return env.ASSETS.fetch(request);
  },

  /**
   * Once an hour (wrangler.toml, triggers): the day's totals of use, worked
   * out from Analytics Engine and kept in D1. A failure is kept with the
   * totals' status, which the Overview shows, and thrown, so the Worker's
   * logs have it too.
   * @param {unknown} _controller @param {Env} env
   */
  async scheduled(_controller, env) {
    if (!env.APP) throw new Error('scheduled: the database (binding APP) is missing');
    // The reading reminder, at each member's own hour (routes/notifications.js);
    // a failure here is logged and does not stop the totals.
    try {
      await remind(env);
    } catch (err) {
      console.warn(JSON.stringify({ event: 'remind_failed', detail: String(err?.message ?? err) }));
    }
    // Beta shares live's database and runs only for the reminders: the totals are live's to work out.
    if (env.ENV_NAME === 'beta') return;
    await rollup(env);
  },
};

/**
 * @param {Request} request
 * @param {Env} env
 * @param {string[]} parts  Path parts after /api/.
 */
async function api(request, env, parts) {
  const [head] = parts;
  const appleForm = head === 'auth' && parts[1] === 'apple' && parts[2] === 'callback' && request.method === 'POST';
  if (request.method !== 'GET' && request.method !== 'HEAD' && !appleForm && !trustedWrite(request)) {
    throw new AppError('forbidden', 'Writes come from this site or the Lai Siangtho app.');
  }
  // Needs no database for the translation sources (routes/relay.js).
  if (head === 'fetch' && parts.length === 1) return relay(request, env);
  if (!env.APP) throw new AppError('unavailable', 'Accounts are not set up on this site yet: the database (binding APP) is missing (docs/accounts.md).');

  if (head === 'site' && parts.length === 1 && request.method === 'GET') {
    const usage = await usageSettings(env);
    return json({ version: VERSION, env: env.ENV_NAME ?? 'unknown', signin: await providersOffered(env), contact: await getSetting(env, 'contact.open') === 'on', groups: await getSetting(env, 'groups.enabled'), corrections: await getSetting(env, 'corrections.open') === 'on', usage: { counting: usage.counting, live: usage.live, pulse: Number(usage.pulse), staff: usage.staff } }, { headers: { 'cache-control': 'no-store' } });
  }
  if (head === 'me' && parts.length === 1 && request.method === 'GET') return me(request, env);
  if (head === 'auth') return auth(request, env, parts);
  if (head === 'link') return link(request, env, parts);
  if (head === 'invites') return invites(request, env, parts);
  if (head === 'devices') return devices(request, env, parts);
  if (head === 'account') return account(request, env, parts);
  if (head === 'messages') return messages(request, env, parts);
  if ((head === 'ping' || head === 'pulse') && parts.length === 1) {
    // Sent by the app; a browser opening it is told so, not that it is not there.
    if (request.method === 'POST') return head === 'ping' ? ping(request, env) : pulse(request, env);
    throw new AppError('method_not_allowed', 'The app sends this (POST); it has nothing to show.');
  }
  if (head === 'members' || head === 'settings' || head === 'inbox' || head === 'stats' || head === 'live' || head === 'groups' || head === 'hidden' || head === 'corrections' || head === 'notifications' || head === 'push' || head === 'sync') {
    const actor = await currentMember(request, env);
    if (!actor) throw new AppError('unauthorized', 'Sign in to do this.');
    if (head === 'sync') return sync(request, env, actor, parts);
    if (head === 'corrections') return corrections(request, env, actor, parts);
    if (head === 'notifications' || head === 'push') return notifications(request, env, actor, parts);
    if (head === 'groups') return groups(request, env, actor, parts);
    if (head === 'hidden') return hidden(request, env, actor, parts);
    if (head === 'members') return members(request, env, actor, parts);
    if (head === 'inbox') return inbox(request, env, actor, parts);
    if (head === 'stats' && parts.length === 1 && request.method === 'GET') return stats(request, env, actor);
    if (head === 'stats' && parts[1] === 'rollup' && parts.length === 2 && request.method === 'POST') return rollupNow(request, env, actor);
    if (head === 'live' && parts.length === 1 && request.method === 'GET') return live(request, env, actor);
    if (head === 'stats' || head === 'live') throw new AppError('not_found', `No API route for ${request.method} /api/${parts.join('/')}`);
    return settings(request, env, actor, parts);
  }
  throw new AppError('not_found', `No API route for ${request.method} /api/${parts.join('/')}`);
}

/**
 * GET /api/settings, POST /api/settings { key, value }: owners only.
 * @param {Request} request
 * @param {Env} env
 * @param {import('./lib/session.js').Member} actor
 * @param {string[]} parts
 */
async function settings(request, env, actor, parts) {
  if (actor.role !== 'owner') throw new AppError('forbidden', 'Only owners change the site’s settings.');
  if (parts.length !== 1) throw new AppError('not_found', `No API route for /api/${parts.join('/')}`);
  if (request.method === 'GET') return json({ settings: await getSettings(env) });
  if (request.method === 'POST') {
    const { key, value } = await body(request);
    if (typeof key !== 'string') throw new AppError('bad_request', 'key is required');
    await setSetting(env, key, value, actor.id);
    return json({ settings: await getSettings(env) });
  }
  throw new AppError('not_found', `No API route for ${request.method} /api/settings`);
}
