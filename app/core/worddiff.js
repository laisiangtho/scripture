/**
 * The difference between two short texts, word by word: what both have,
 * what only the first has (taken out), what only the second has (put in).
 * For a correction to a verse, shown as the verse with its changes marked.
 *
 * Words are runs of letters and marks; spaces and punctuation are words of
 * their own, so a comma put in is shown as just that. Longest common
 * subsequence over the words, which is quadratic: a verse is a few hundred
 * words at most, and texts longer than LIMIT words are shown whole, as one
 * taken out and one put in.
 */

const LIMIT = 1500;
const WORD = /[\p{L}\p{M}\p{N}]+|\s+|[^\p{L}\p{M}\p{N}\s]/gu;

/** @param {string} text */
export function words(text) {
  return String(text).match(WORD) ?? [];
}

/**
 * @param {string} before @param {string} after
 * @returns {{ kind: 'same'|'out'|'in', text: string }[]}  runs, in order
 */
export function diffWords(before, after) {
  const a = words(before);
  const b = words(after);
  if (a.length > LIMIT || b.length > LIMIT) {
    return [...(before ? [{ kind: 'out', text: before }] : []), ...(after ? [{ kind: 'in', text: after }] : [])];
  }
  // lengths[i][j]: the longest common run of a[i..] and b[j..].
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const out = [];
  const push = (kind, text) => {
    const last = out.at(-1);
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { push('same', a[i]); i += 1; j += 1; }
    else if (lengths[i + 1][j] >= lengths[i][j + 1]) { push('out', a[i]); i += 1; }
    else { push('in', b[j]); j += 1; }
  }
  while (i < a.length) { push('out', a[i]); i += 1; }
  while (j < b.length) { push('in', b[j]); j += 1; }
  return out;
}
