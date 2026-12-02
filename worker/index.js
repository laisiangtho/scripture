/**
 * The website's Worker. The build's files are served before this runs
 * (wrangler.toml, run_worker_first); this answers what is not a file:
 *
 *   GET /health   the build's version and the environment, as JSON
 *   /api/*        nothing yet: 404, as JSON
 *
 * A path that reaches here and is neither is handed to the files, which
 * answer it or say 404.
 */
import { VERSION } from '../app/version.js';

/** @param {unknown} body @param {number} [status] */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}

export default {
  /**
   * @param {Request} request
   * @param {{ ASSETS: { fetch: (request: Request) => Promise<Response> }, ENV_NAME?: string }} env
   */
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/health') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method not allowed' }, 405);
      return json({ ok: true, version: VERSION, env: env.ENV_NAME ?? 'unknown' });
    }
    if (pathname === '/api' || pathname.startsWith('/api/')) return json({ error: `no such endpoint: ${pathname}` }, 404);
    return env.ASSETS.fetch(request);
  },
};
