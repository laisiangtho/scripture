/**
 * Site settings owners change (table settings). Each key has a default and a
 * check; a key not listed is refused, and a stored value that no longer
 * passes its check is an error, not a quiet return to the default.
 */
import { AppError } from './errors.js';

/** @type {Record<string, { fallback: unknown, valid: (v: unknown) => boolean, about: string }>} */
export const SETTINGS = {
  'signup.open': {
    fallback: 'on',
    valid: (v) => v === 'on' || v === 'off',
    about: 'Whether a sign-in may create a new account. Members who have one still sign in.',
  },
  'contact.open': {
    fallback: 'on',
    valid: (v) => v === 'on' || v === 'off',
    about: 'Whether the contact form takes messages. Off, the page says it is closed for now.',
  },
  'signin.apple': {
    fallback: 'on',
    valid: (v) => v === 'on' || v === 'existing' || v === 'off',
    about: 'Sign in with Apple: on; existing (members who already use Apple still sign in with it; no new Apple accounts or links); off (not offered). Needs the Apple configuration (docs/accounts.md).',
  },
};

/** @param {{ APP: D1Database }} env @param {string} key */
export async function getSetting(env, key) {
  const known = SETTINGS[key];
  if (!known) throw new AppError('bad_request', `No setting ${key}`);
  const row = /** @type {{ value: string } | null} */ (await env.APP.prepare('SELECT value FROM settings WHERE key = ?1').bind(key).first());
  if (!row) return known.fallback;
  const value = JSON.parse(row.value);
  if (!known.valid(value)) throw new AppError('internal', `Setting ${key} holds ${row.value}, which it does not accept`);
  return value;
}

/** Every setting with its value and what it does. @param {{ APP: D1Database }} env */
export async function getSettings(env) {
  const out = [];
  for (const [key, { about }] of Object.entries(SETTINGS)) out.push({ key, value: await getSetting(env, key), about });
  return out;
}

/** @param {{ APP: D1Database }} env @param {string} key @param {unknown} value @param {number} by */
export async function setSetting(env, key, value, by) {
  const known = SETTINGS[key];
  if (!known) throw new AppError('bad_request', `No setting ${key}`);
  if (!known.valid(value)) throw new AppError('bad_request', `${key} does not take ${JSON.stringify(value)}`);
  await env.APP.prepare(
    'INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?1, ?2, ?3, unixepoch()) ON CONFLICT (key) DO UPDATE SET value = ?2, updated_by = ?3, updated_at = unixepoch()',
  ).bind(key, JSON.stringify(value), by).run();
}
