/**
 * Reading aloud by the phone's own player (the Android and iOS apps), which
 * goes on with the screen off and answers the lock screen, headphones and a
 * car: the page hands it whole chapters and follows what it reports.
 *
 * A page in a phone's webview is held still while the app is in the
 * background (iOS stops it outright), so the player cannot ask for the next
 * chapter when it gets there. It is handed a window instead: the chapter
 * before (for "previous"), the chapter being read, and when reading goes on
 * from chapter to chapter the next few after it. Whenever the page is awake
 * to hear that a new chapter has begun, it tops the window up again. The art
 * goes with the chapter being read and the one after.
 *
 * The player's side is the platform's `capabilities.reader`, given only by
 * the phone apps: read, queue, control, tune.
 * It reports on a channel: `verse` (a verse begun), `chapter` (a chapter
 * begun), `state` (playing, paused, or stopped and why) and `error`.
 */

import { nextChapter, previousChapter } from '../../core/speechplan.js';

/** Chapters handed over beyond the one being read, when reading goes on. */
export const AHEAD = 6;

const key = (book, chapter) => `${book}.${chapter}`;

/** A blob's bytes as base64, which the player's bridge carries as text. */
export async function base64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/**
 * @param {{
 *   reader: { read(args: object, onEvent: (e: any) => void): Promise<unknown>, queue(chapters: object[]): Promise<unknown>,
 *             control(action: string, at?: number): Promise<unknown>, tune(settings: object): Promise<unknown> },
 *   category: any,
 *   text(book: number, chapter: number): Promise<null | { verses: Record<number, { text: string }>, numbers: number[] }>,
 *   describe(book: number, chapter: number, text: { numbers: number[] }): { album: string, artist: string, intro: string, title(verse: number): string },
 *   art(book: number, chapter: number, text: { numbers: number[] }): Promise<string>,
 *   on: { verse(at: { book: number, chapter: number, at: number, text: any }): void, state(state: string, why?: string): void, error(message: string): void },
 * }} deps
 */
export function createNativeReading({ reader, category, text, describe, art, on }) {
  /** The chapters handed over in this reading: their text, and whether their art went with them. */
  const held = new Map();
  let run = 0;
  let goesOn = false;

  async function pack(book, chapter, withArt) {
    const words = held.get(key(book, chapter))?.text ?? await text(book, chapter);
    if (!words) return null;
    const about = describe(book, chapter, words);
    const sent = {
      book, chapter, album: about.album, artist: about.artist, intro: about.intro,
      verses: words.numbers.map((n) => ({ n, text: String(words.verses[n]?.text ?? ''), title: about.title(n) })),
      art: withArt ? await art(book, chapter, words).catch(() => '') : '',
    };
    held.set(key(book, chapter), { text: words, art: Boolean(sent.art) });
    return sent;
  }

  /** The chapters a reading at `book chapter` needs that the player does not have yet. */
  async function window(book, chapter) {
    const want = [];
    const before = previousChapter(category, book, chapter);
    if (before) want.push([before, false]);
    want.push([{ book, chapter }, true]);
    if (goesOn) {
      let at = { book, chapter };
      for (let i = 0; i < AHEAD; i += 1) {
        at = nextChapter(category, at.book, at.chapter);
        if (!at) break;
        want.push([at, i === 0]);
      }
    }
    const out = [];
    for (const [{ book: b, chapter: c }, withArt] of want) {
      const had = held.get(key(b, c));
      if (had && (had.art || !withArt)) continue;
      const one = await pack(b, c, withArt);
      if (one) out.push(one);
    }
    return out;
  }

  function heard(mine, event) {
    if (mine !== run) return;
    switch (event?.type) {
      case 'verse': {
        const words = held.get(key(event.book, event.chapter))?.text;
        if (words) on.verse({ book: event.book, chapter: event.chapter, at: event.at, text: words });
        break;
      }
      case 'chapter':
        // Awake to hear it: the window moved on with the reading.
        window(event.book, event.chapter)
          .then((more) => (mine === run && more.length ? reader.queue(more) : null))
          .catch((err) => on.error(String(err?.message ?? err)));
        break;
      case 'state':
        on.state(event.state, event.why);
        break;
      case 'error':
        on.error(String(event.message ?? 'the speech engine reported an error'));
        break;
      default:
    }
  }

  return {
    /**
     * Reading from `at` (a verse's index) of a chapter.
     * @param {{ book: number, chapter: number, at: number, voice: string, lang: string, rate: number,
     *           end: string, stopAt: number, stopAtChapterEnd: boolean }} o
     */
    async start(o) {
      const mine = ++run;
      held.clear();
      goesOn = o.end === 'next';
      const chapters = await window(o.book, o.chapter);
      if (mine !== run) return;
      if (!held.has(key(o.book, o.chapter))) throw new Error('read aloud: the chapter has no text to read');
      await reader.read({
        chapters, book: o.book, chapter: o.chapter, at: o.at,
        voice: o.voice, lang: o.lang, rate: o.rate, end: o.end, stopAt: o.stopAt, stopAtChapterEnd: o.stopAtChapterEnd,
      }, (event) => heard(mine, event));
    },
    /** What the page already has of a chapter in this reading. */
    textOf: (book, chapter) => held.get(key(book, chapter))?.text ?? null,
    control: (action, at) => reader.control(action, at),
    async tune(settings) {
      if (settings.end !== undefined) goesOn = settings.end === 'next';
      await reader.tune(settings);
    },
    /** Nothing more is heard from the reading that was going. */
    forget() { run += 1; held.clear(); },
  };
}
