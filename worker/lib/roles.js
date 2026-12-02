/**
 * Levels, lowest first. An owner gives and takes every level and may suspend
 * anyone but themselves; an admin may suspend members, nobody above. Nobody
 * changes their own level or suspends themselves, and the site always keeps
 * one active owner (worker/routes/members.js).
 */
export const ROLES = /** @type {const} */ (['member', 'admin', 'owner']);

/** @param {unknown} role @returns {role is 'member' | 'admin' | 'owner'} */
export function isRole(role) {
  return typeof role === 'string' && ROLES.includes(/** @type {any} */ (role));
}

/** @param {string} role @param {'member' | 'admin' | 'owner'} least */
export function atLeast(role, least) {
  return ROLES.indexOf(/** @type {any} */ (role)) >= ROLES.indexOf(least);
}
