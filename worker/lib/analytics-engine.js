/**
 * Workers Analytics Engine: where the app's counts are written as they come
 * (binding USAGE, one dataset per site), and read back with SQL.
 *
 * Reading goes through Cloudflare's SQL API, which needs the account id and
 * an API token with Account Analytics: Read, both Worker secrets
 * (docs/analytics.md):
 *
 *   CF_ACCOUNT_ID        the account's id
 *   CF_ANALYTICS_TOKEN   the token
 *   USAGE_DATASET        (vars) the dataset the binding writes to
 *
 * Nothing falls back: a missing binding, secret or dataset name is said, as
 * is any answer from the API that is not rows.
 */
import { AppError } from './errors.js';

/**
 * @typedef {{
 *   USAGE?: { writeDataPoint(point: { blobs?: string[], doubles?: number[], indexes?: string[] }): void },
 *   USAGE_DATASET?: string,
 *   CF_ACCOUNT_ID?: string,
 *   CF_ANALYTICS_TOKEN?: string,
 * }} AnalyticsEnv
 */

const DATASET = /^[a-z][a-z0-9_]{0,63}$/;

/** The binding that writes, or what is missing. @param {AnalyticsEnv} env */
export function writer(env) {
  if (!env.USAGE) throw new AppError('internal', 'Analytics Engine binding USAGE is missing; it is declared in wrangler.toml for each environment.');
  return env.USAGE;
}

/** The dataset's name, checked, for SQL. @param {AnalyticsEnv} env */
export function dataset(env) {
  const name = env.USAGE_DATASET;
  if (!name) throw new AppError('internal', 'USAGE_DATASET is not set; it names the Analytics Engine dataset in wrangler.toml (vars).');
  if (!DATASET.test(name)) throw new AppError('internal', `USAGE_DATASET "${name}" is not a dataset name (lower-case letters, digits and _).`);
  return name;
}

/**
 * Rows for a query, as objects keyed by column.
 * @param {AnalyticsEnv} env
 * @param {string} sql
 * @param {typeof fetch} [fetcher]
 * @returns {Promise<Record<string, string | number>[]>}
 */
export async function query(env, sql, fetcher = fetch) {
  if (!env.CF_ACCOUNT_ID || !env.CF_ANALYTICS_TOKEN) {
    throw new AppError('unavailable', 'Reading the counts needs the Worker secrets CF_ACCOUNT_ID and CF_ANALYTICS_TOKEN (docs/analytics.md).');
  }
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID)}/analytics_engine/sql`;
  let response;
  try {
    response = await fetcher(url, { method: 'POST', headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}` }, body: `${sql} FORMAT JSON` });
  } catch (err) {
    throw new AppError('unavailable', `Analytics Engine could not be reached: ${err.message}`);
  }
  const text = await response.text();
  if (!response.ok) {
    const why = response.status === 401 || response.status === 403
      ? 'the token was refused; it needs Account Analytics: Read on this account'
      : text.slice(0, 300);
    throw new AppError('unavailable', `Analytics Engine answered HTTP ${response.status}: ${why}`);
  }
  let out;
  try {
    out = JSON.parse(text);
  } catch {
    throw new AppError('unavailable', `Analytics Engine answered with something that is not JSON: ${text.slice(0, 200)}`);
  }
  if (!Array.isArray(out?.data)) throw new AppError('unavailable', 'Analytics Engine answered without rows (no "data").');
  return out.data;
}

/** A moment as the SQL API takes it: '2026-12-13 14:05:00'. @param {Date} at */
export const sqlTime = (at) => at.toISOString().slice(0, 19).replace('T', ' ');
