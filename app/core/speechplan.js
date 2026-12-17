/**
 * What reading aloud does when a chapter ends, how fast it reads, and when it
 * stops by itself: the decisions, apart from the speech engine and the page.
 *
 * Kept per device in the feature's record (`features/speech`), checked here
 * on the way in, so a record written by an older or newer build is read as
 * far as it makes sense and the rest falls back to the defaults.
 */

/** Speeds offered, as the engine's rate; 1 is the voice's own. */
export const RATES = Object.freeze([0.75, 0.9, 1, 1.25, 1.5]);

/**
 * At the end of a chapter: `stop`; `next`, on to the next chapter, from the
 * last chapter of one book into the first of the next; `again`, the same
 * chapter from its first verse.
 */
export const ENDS = Object.freeze(['stop', 'next', 'again']);

/**
 * Where the player stands on a phone: in the top bar, in place of the
 * chapter's name (`top`), or above the strip over the tab bar (`strip`).
 */
export const PLAYERS = Object.freeze(['top', 'strip']);

/** Stops by itself: never, at the end of the chapter, or after so many minutes. */
export const SLEEPS = Object.freeze(['off', 'end', 15, 30, 60]);

export const DEFAULT_PREFS = Object.freeze({ rate: 1, end: 'next', player: 'top' });

/**
 * The stored preferences, as far as they hold good.
 * @param {unknown} raw
 * @returns {{ rate: number, end: string, player: string }}
 */
export function parsePrefs(raw) {
  const o = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  return Object.freeze({
    rate: RATES.includes(/** @type {number} */ (o.rate)) ? /** @type {number} */ (o.rate) : DEFAULT_PREFS.rate,
    end: ENDS.includes(/** @type {string} */ (o.end)) ? /** @type {string} */ (o.end) : DEFAULT_PREFS.end,
    player: PLAYERS.includes(/** @type {string} */ (o.player)) ? /** @type {string} */ (o.player) : DEFAULT_PREFS.player,
  });
}

/**
 * The chapter after this one in the canon, across the end of a book; null
 * after the last chapter of the last book.
 * @param {{ hasBook(id: number): boolean, book(id: number): { chapters: number } }} category
 * @param {number} book @param {number} chapter
 * @returns {{ book: number, chapter: number } | null}
 */
export function nextChapter(category, book, chapter) {
  if (chapter < category.book(book).chapters) return { book, chapter: chapter + 1 };
  return category.hasBook(book + 1) ? { book: book + 1, chapter: 1 } : null;
}

/**
 * The chapter before this one in the canon, across the start of a book; null
 * before the first chapter of the first book.
 * @param {{ hasBook(id: number): boolean, book(id: number): { chapters: number } }} category
 * @param {number} book @param {number} chapter
 * @returns {{ book: number, chapter: number } | null}
 */
export function previousChapter(category, book, chapter) {
  if (chapter > 1) return { book, chapter: chapter - 1 };
  return category.hasBook(book - 1) ? { book: book - 1, chapter: category.book(book - 1).chapters } : null;
}

/**
 * Verses into a chapter past which "previous" goes back to the chapter's own
 * start rather than to the chapter before, as a music player's does.
 */
export const RESTART_AFTER = 2;

/**
 * Where a chapter button from outside the app (headphones, a car, the lock
 * screen, a keyboard's media keys) takes the reading. Next is the next
 * chapter; previous is this chapter again from its start once a few verses
 * have been read, else the chapter before. Null where there is nowhere to go.
 * @param {number} by 1 or -1
 * @param {number} at the index of the verse being read in its chapter
 * @returns {{ book: number, chapter: number } | null}
 */
export function chapterStep(category, book, chapter, at, by) {
  if (by !== 1 && by !== -1) throw new Error(`chapterStep: by is 1 or -1, not ${JSON.stringify(by)}`);
  if (by === 1) return nextChapter(category, book, chapter);
  if (at >= RESTART_AFTER) return { book, chapter };
  return previousChapter(category, book, chapter);
}

/**
 * What to do when the last verse of a chapter has been read.
 * @param {string} end one of ENDS
 * @param {string|number} sleep one of SLEEPS
 * @returns {{ do: 'stop', why: 'ended' | 'sleep' | 'last' } | { do: 'go', book: number, chapter: number, turn: boolean }}
 *          `turn`: the next chapter is in another book.
 */
export function afterChapter(end, sleep, category, book, chapter) {
  if (!ENDS.includes(end)) throw new Error(`afterChapter: end is one of ${ENDS.join(', ')}, not ${JSON.stringify(end)}`);
  if (sleep === 'end') return { do: 'stop', why: 'sleep' };
  if (end === 'stop') return { do: 'stop', why: 'ended' };
  if (end === 'again') return { do: 'go', book, chapter, turn: false };
  const next = nextChapter(category, book, chapter);
  return next ? { do: 'go', ...next, turn: next.book !== book } : { do: 'stop', why: 'last' };
}

/**
 * The speed shown to a reader: "1×", "0.75×", "1.25×".
 * @param {number} rate
 */
export const rateLabel = (rate) => `${rate}×`;
