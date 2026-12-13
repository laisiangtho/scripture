/**
 * How many rows a list asks for at once. The app asks for what fits the
 * screen it is shown on (about two screens' worth); the site keeps it between
 * the bounds, so a list is never one long request.
 */
import { AppError } from './errors.js';

export const LIMIT = Object.freeze({ least: 10, most: 100 });

/**
 * The limit asked for, or the list's own when none is.
 * @param {URL} url @param {number} fallback
 */
export function limitOf(url, fallback) {
  const raw = url.searchParams.get('limit');
  if (raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < LIMIT.least || n > LIMIT.most) throw new AppError('bad_request', `limit is a whole number from ${LIMIT.least} to ${LIMIT.most}`);
  return n;
}

/**
 * Where the next page starts: below this id (lists run newest first).
 * @param {URL} url
 */
export function beforeOf(url) {
  const raw = url.searchParams.get('before');
  if (raw === null || raw === '') return Number.MAX_SAFE_INTEGER;
  if (!/^[1-9]\d{0,15}$/.test(raw)) throw new AppError('bad_request', 'before is the id of the last row shown');
  return Number(raw);
}
