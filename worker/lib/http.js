/**
 * Responses. Every error leaves as JSON with a stable code; an unexpected one
 * is logged and answered as `internal`.
 */
import { AppError } from './errors.js';

export const NO_STORE = Object.freeze({ 'cache-control': 'no-store' });

/** @param {unknown} data @param {ResponseInit} [init] */
export function json(data, init = {}) {
  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('x-content-type-options', 'nosniff');
  if (!headers.has('cache-control')) headers.set('cache-control', 'no-store');
  return new Response(JSON.stringify(data), { ...init, headers });
}

/** @param {unknown} err */
export function errorResponse(err) {
  if (err instanceof AppError) return json(err.toJSON(), { status: err.status });
  console.error(err);
  // The code is ahead of the database: a migration has not been applied.
  const missing = /no such (table|column): ([\w.]+)/.exec(String(err?.message ?? ''));
  if (missing) {
    return json(new AppError('unavailable', `The database has no ${missing[1]} ${missing[2]} yet: a migration is waiting (Actions › Run on this branch: database migrate --apply).`).toJSON(), { status: 503 });
  }
  return json(new AppError('internal', 'Something went wrong on the server').toJSON(), { status: 500 });
}

/**
 * The request's JSON body as an object, or a bad_request.
 * @param {Request} request
 * @returns {Promise<Record<string, unknown>>}
 */
export async function body(request) {
  const data = await request.json().catch(() => null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new AppError('bad_request', 'The request body must be a JSON object');
  return /** @type {Record<string, unknown>} */ (data);
}
