/**
 * What the app counts of its own use (features/usage): a feature used, or a
 * download from a source and how it ended, said where it happens and counted
 * in one place. Plain names, never what was searched, written or read.
 *
 * Whether this device counts at all is the reader's choice, in Settings
 * (Send usage counts); on until turned off, and kept on this device.
 */

export const USED = 'lai:used';
const CHOICE = 'laisiangtho:usage-counts';
/** The choice, where this device's storage could not keep it. */
let held = null;

/**
 * @param {'feature' | 'fetch'} name
 * @param {string} key  feature: search, speech, parallel, note, mark, ink,
 *   card, menu (the verse's own menu, or the phone's bars for words held); fetch: 'source:outcome', as worker/routes/usage.js takes them
 */
export function used(name, key) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(USED, { detail: { name, key } }));
}

/** Which source a download is from, by its address. @param {string} url */
export function sourceOf(url) {
  const host = (() => { try { return new URL(url).hostname; } catch { return ''; } })();
  if (host === 'getbible.net' || host.endsWith('.getbible.net')) return 'getbible';
  if (host === 'ebible.org' || host.endsWith('.ebible.org')) return 'ebible';
  return 'other';
}

/** Whether this device sends its counts: on unless turned off. */
export function counting() {
  if (held !== null) return held;
  try {
    return localStorage.getItem(CHOICE) !== 'off';
  } catch {
    return true; // storage blocked: the default
  }
}

/** @param {boolean} on */
export function setCounts(on) {
  try {
    if (on) localStorage.removeItem(CHOICE);
    else localStorage.setItem(CHOICE, 'off');
    held = null;
  } catch (err) {
    console.warn('usage: the choice could not be kept on this device; it holds for this visit only:', err);
    held = on;
  }
  window.dispatchEvent(new CustomEvent(`${USED}:choice`, { detail: on }));
}
