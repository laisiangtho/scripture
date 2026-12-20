/**
 * What the earlier Lai Siangtho (the Flutter app, to version 1.2.8) kept on
 * the device, read into this app's records (features/bringover):
 *
 *   <identify>.json      a translation, the catalog's own file: installed as
 *                        it is (services/library.js, installHeld)
 *   user_marks_v3.json   highlights and notes, by book, chapter and verse:
 *                        { bible: [{ book, chapter, verse: [{ id, color?, note? }] }] }
 *   bible-bookmark.hive  chapter bookmarks, in Hive's own file format:
 *                        { identify, date, bookId, chapterId } (typeId 2)
 *   <name>.hive          its preferences, a Hive box whose name was set at
 *                        its build: among them the translation being read
 *                        (`identify`), the one beside it (`parallel`) and
 *                        the place (`bookId`, `chapterId`), each
 *                        { value, date } (typeId 100) under its own name
 *
 * The earlier app's marks belonged to the verse, not to a translation, as
 * this app's do; they keep their place. A highlight's colour is the nearest
 * of this app's five; a chapter bookmark marks the chapter's first verse.
 * Ids are made from the passage, so bringing the same file over twice
 * writes the same records, not copies.
 */
import { passageId } from './annotations.js';

/** The earlier app's highlight colours, by index, to this app's nearest. */
const COLOUR_OF = Object.freeze([
  'red', 'blue', 'green', 'yellow', null, 'yellow', 'red', 'blue', 'purple', 'green', 'red', 'purple', 'green', 'yellow',
  // red, blue, green, orange, grey, amber, brown, cyan, indigo, lime, pink, purple, teal, yellow
]);

/** Files that are the earlier app's own, never a translation. */
const NOT_TRANSLATIONS = new Set(['book', 'bible', 'category', 'env', 'user_marks_v1', 'user_marks_v2', 'user_marks_v3', 'backups']);

/**
 * Which of the listed files are translations this catalog has.
 * @param {{ name: string, size: number }[]} files
 * @param {(identify: string) => boolean} inCatalog
 */
export function legacyTranslations(files, inCatalog) {
  return files
    .filter((f) => f.name.endsWith('.json'))
    .map((f) => ({ ...f, identify: f.name.slice(0, -'.json'.length) }))
    .filter((f) => !NOT_TRANSLATIONS.has(f.identify) && inCatalog(f.identify));
}

/**
 * Highlights and notes from user_marks_v3.json, as this app's bookmarks
 * (a highlight is a coloured bookmark) and notes. A verse the canon does not
 * have is left out, and counted.
 *
 * @param {unknown} raw  the parsed file
 * @param {{ hasBook(n: number): boolean, book(n: number): { chapters: number } }} category
 * @param {string} at  when, for records that carry a date
 */
export function marksFromLegacy(raw, category, at) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.bible)) {
    throw new Error('user_marks_v3.json: expected { bible: [...] }');
  }
  const marks = [];
  const notes = [];
  let skipped = 0;
  for (const chapter of raw.bible) {
    const { book, chapter: number } = chapter ?? {};
    if (!placeOk(category, book, number) || !Array.isArray(chapter.verse)) { skipped += 1; continue; }
    for (const v of chapter.verse) {
      const verse = v?.id;
      if (!Number.isInteger(verse) || verse < 1) { skipped += 1; continue; }
      const colour = Number.isInteger(v.color) ? (COLOUR_OF[v.color] ?? null) : null;
      if (Number.isInteger(v.color) && v.color >= 0 && v.color < COLOUR_OF.length) {
        marks.push({ id: passageId(book, number, verse), book, chapter: number, verse, to: null, colour, created: at });
      }
      if (typeof v.note === 'string' && v.note.trim()) {
        notes.push({ id: `old-${book}.${number}.${verse}`, book, chapter: number, verse, to: null, text: v.note, created: at, updated: at });
      }
    }
  }
  return { marks, notes, skipped };
}

/**
 * Chapter bookmarks from the bible-bookmark Hive box, as bookmarks on each
 * chapter's first verse.
 * @param {Map<unknown, unknown>} box  readHive's answer
 */
export function bookmarksFromLegacy(box, category) {
  const marks = [];
  let skipped = 0;
  for (const value of box.values()) {
    const fields = value?.typeId === 2 ? value.fields : null;
    const book = fields?.[2];
    const chapter = fields?.[3];
    if (!placeOk(category, book, chapter)) { skipped += 1; continue; }
    const date = fields[1] instanceof Date && !Number.isNaN(fields[1].getTime()) ? fields[1].toISOString() : new Date().toISOString();
    marks.push({ id: passageId(book, chapter, 1), book, chapter, verse: 1, to: null, colour: null, created: date });
  }
  return { marks, skipped };
}

/** The earlier app's Hive boxes that are not its preferences. */
const OTHER_BOXES = new Set(['bible-bookmark', 'bible-list', 'search-word', 'favorite-word', 'purchase-list']);

/**
 * Which of the listed files could be the preferences box, smallest first:
 * it is a handful of values, and a box of a hundred searches is not it.
 * @param {{ name: string, size: number }[]} files
 */
export function legacyBoxes(files) {
  return files
    .filter((f) => f.name.endsWith('.hive') && !OTHER_BOXES.has(f.name.slice(0, -'.hive'.length)) && f.size <= 262144)
    .sort((a, b) => a.size - b.size);
}

/**
 * Where the earlier app's reader was, from its preferences box, or null when
 * the box holds no place the canon has.
 * @param {Map<unknown, unknown>} box  readHive's answer
 * @returns {{ book: number, chapter: number, identify: string | null, parallel: string | null } | null}
 */
export function placeFromLegacy(box, category) {
  const value = (key) => { const held = box.get(key); return held?.typeId === 100 ? held.fields?.[0] : undefined; };
  const book = value('bookId');
  const chapter = value('chapterId');
  if (!placeOk(category, book, chapter)) return null;
  const name = (key) => { const v = value(key); return typeof v === 'string' && /^[a-z0-9][a-z0-9_-]{0,39}$/i.test(v) ? v : null; };
  return { book, chapter, identify: name('identify'), parallel: name('parallel') };
}

function placeOk(category, book, chapter) {
  return Number.isInteger(book) && category.hasBook(book)
    && Number.isInteger(chapter) && chapter >= 1 && chapter <= category.book(book).chapters;
}

/**
 * A Hive box file (Hive 2), read: every frame in order, a later frame for a
 * key replacing an earlier one and a frame with no value deleting it, as Hive
 * itself reads the file. A frame cut short ends the reading there, as Hive
 * does; a value of a kind this reader does not know is an error, naming it.
 *
 * Values: null, int and double (stored as float64), bool, string, the lists,
 * maps, DateTime (with or without its zone) and objects written by Hive's
 * generated adapters, read as { typeId, fields: { index: value } }.
 *
 * @param {Uint8Array} bytes
 * @returns {Map<number | string, unknown>}
 */
export function readHive(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = new TextDecoder();
  const box = new Map();
  let at = 0;
  while (bytes.byteLength - at >= 4) {
    const length = view.getUint32(at, true);
    if (length < 8 || at + length > bytes.byteLength) break;
    const end = at + length - 4; // the CRC's four bytes close the frame
    let pos = at + 4;
    const need = (n) => { if (pos + n > end) throw new Error(`hive: a frame at byte ${at} ends early`); };
    const u8 = () => { need(1); return bytes[pos++]; };
    const u32 = () => { need(4); const v = view.getUint32(pos, true); pos += 4; return v; };
    const f64 = () => { need(8); const v = view.getFloat64(pos, true); pos += 8; return v; };
    const str = (n) => { need(n); const v = text.decode(bytes.subarray(pos, pos + n)); pos += n; return v; };
    const many = (read) => { const n = u32(); const out = []; for (let i = 0; i < n; i += 1) out.push(read()); return out; };
    const value = () => {
      const type = u8();
      switch (type) {
        case 0: return null;
        case 1: return Math.trunc(f64());
        case 2: return f64();
        case 3: return u8() > 0;
        case 4: return str(u32());
        case 5: { const n = u32(); need(n); const v = bytes.slice(pos, pos + n); pos += n; return v; }
        case 6: return many(() => Math.trunc(f64()));
        case 7: return many(f64);
        case 8: return many(() => u8() > 0);
        case 9: return many(() => str(u32()));
        case 10: return many(value);
        case 11: { const n = u32(); const m = new Map(); for (let i = 0; i < n; i += 1) { const k = value(); m.set(k, value()); } return m; }
        case 16: return new Date(Math.trunc(f64()));
        case 18: { const ms = Math.trunc(f64()); u8(); return new Date(ms); }
        default: {
          if (type < 32) throw new Error(`hive: a value of type ${type} at byte ${pos - 1}, which this reader does not know`);
          const count = u8();
          const fields = {};
          for (let i = 0; i < count; i += 1) { const index = u8(); fields[index] = value(); }
          return { typeId: type - 32, fields };
        }
      }
    };
    const keyType = u8();
    const key = keyType === 0 ? u32() : keyType === 1 ? str(u8()) : null;
    if (key === null) throw new Error(`hive: a key of type ${keyType} at byte ${at + 4}`);
    if (pos === end) box.delete(key);
    else box.set(key, value());
    at += length;
  }
  return box;
}

