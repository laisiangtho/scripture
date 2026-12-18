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
  'groups.enabled': {
    fallback: 'off',
    valid: (v) => v === 'off' || v === 'chosen' || v === 'everyone',
    about: 'Reading groups (docs/groups.md): off; chosen (owners and admins start groups, and the people they invite take part); everyone (any member starts and joins).',
  },
  'corrections.open': {
    fallback: 'off',
    valid: (v) => v === 'on' || v === 'off',
    about: 'Whether signed-in members may suggest corrections to a translation\'s text (docs/corrections.md). A correction never changes the text in the app.',
  },
  // Counting use (docs/analytics.md). The apps read these from GET /api/site
  // at their next start; the site honours them at once.
  'usage.counting': {
    fallback: 'on',
    valid: (v) => v === 'on' || v === 'off',
    about: 'Whether the app\'s own counts are taken at all. Off, the site takes nothing and the apps stop sending.',
  },
  'usage.live': {
    fallback: 'on',
    valid: (v) => v === 'on' || v === 'off',
    about: 'The once-a-minute signal behind the Now card. Off, only the daily counts are taken.',
  },
  'usage.pulse': {
    fallback: '60',
    valid: (v) => v === '30' || v === '60' || v === '120',
    about: 'How often an app in front sends its signal, in seconds. Faster is livelier and writes more.',
  },
  'usage.staff': {
    fallback: 'skipped',
    valid: (v) => v === 'skipped' || v === 'counted',
    about: 'Whether the devices of signed-in admins and owners are counted. Skipped keeps testing out of the numbers.',
  },
  'usage.city': {
    fallback: 'on',
    valid: (v) => v === 'on' || v === 'off',
    about: 'Whether the city Cloudflare estimates is kept with the counts. Off, only the country.',
  },
  'usage.keep': {
    fallback: 'forever',
    valid: (v) => v === 'forever' || v === '2y' || v === '1y',
    about: 'How long the daily totals are kept. The signals themselves go after three months.',
  },
};

/**
 * The counting settings in one read, as the routes that take counts need
 * them on every request.
 * @param {{ APP: D1Database }} env
 * @returns {Promise<{ counting: string, live: string, pulse: string, staff: string, city: string, keep: string }>}
 */
export async function usageSettings(env) {
  const { results } = await env.APP.prepare("SELECT key, value FROM settings WHERE key LIKE 'usage.%'").all();
  const stored = new Map(results.map((r) => [r.key, r.value]));
  const out = {};
  for (const [key, known] of Object.entries(SETTINGS)) {
    if (!key.startsWith('usage.')) continue;
    const raw = stored.get(key);
    const value = raw === undefined ? known.fallback : JSON.parse(raw);
    if (!known.valid(value)) throw new AppError('internal', `Setting ${key} holds ${raw}, which it does not accept`);
    out[key.slice(6)] = value;
  }
  return /** @type {any} */ (out);
}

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
