/**
 * Bringing over what the earlier Lai Siangtho kept on a phone (the Flutter
 * app, to version 1.2.8; core/legacy.js says what its files are): its
 * translations, highlights, notes, chapter bookmarks, and where its reader
 * was. The work itself, with no page: features/bringover shows it.
 *
 * Nothing of the earlier app's is written or removed. What this app already
 * holds is not touched: a translation here stays as it is, and a bookmark or
 * a note at a place is the reader's newer word. Ids are made from the
 * passage, so the same files brought over twice add nothing the second time.
 */
import { bookmarksFromLegacy, legacyBoxes, legacyTranslations, marksFromLegacy, placeFromLegacy, readHive } from '../core/legacy.js';

/** The record of what was found and brought, of this device. */
export const BRINGOVER = 'bringover';
const MARKS = 'user_marks_v3.json';
const BOOKMARKS = 'bible-bookmark.hive';

/**
 * @param {{
 *   legacy: { list(): Promise<{ found: boolean, files?: { name: string, size: number }[] }>, read(name: string): Promise<Uint8Array> },
 *   library: { catalog: { get(id: string): { name?: string } | undefined } | null, installHeld(id: string, bytes: Uint8Array): Promise<unknown> },
 *   annotations: { toJSON(): { marks: { id: string }[], notes: { id: string }[] }, merge(what: { marks: object[], notes: object[] }): Promise<unknown> },
 *   records: { save(key: string, value: unknown): Promise<unknown> },
 *   category: object,
 *   store: { list(): Promise<{ identify: string }[]> },
 *   state: { set(next: object): void },
 *   progress?: (step: { kind: 'translation', n: number, total: number, identify: string } | { kind: 'marks' }) => void,
 *   begin?: () => void,
 * }} with  `begin` is called once there is something to bring, before the work
 * @returns {Promise<{ found: boolean, brought: null | { translations: number, marks: number, notes: number, identifies: string[], place: boolean }, failed: string[], held: number }>}
 *   `held` is how many of the earlier app's translations this catalog has, brought now or here already
 */
export async function bringOver({ legacy, library, annotations, records, category, store, state, progress = () => {}, begin = () => {} }) {
  const at = new Date().toISOString();
  const listed = await legacy.list();
  const files = listed.files ?? [];
  const translations = legacyTranslations(files, (id) => Boolean(library.catalog?.get(id)));
  const has = (name) => files.some((f) => f.name === name);
  if (!listed.found || (!translations.length && !has(MARKS) && !has(BOOKMARKS))) {
    await records.save(BRINGOVER, { at, found: listed.found, brought: null });
    return { found: listed.found, brought: null, failed: [], held: 0 };
  }
  begin();

  const before = new Set((await store.list()).map((row) => row.identify));
  const identifies = [];
  const failed = [];
  const todo = translations.filter((t) => !before.has(t.identify));
  for (const [i, t] of todo.entries()) {
    progress({ kind: 'translation', n: i + 1, total: todo.length, identify: t.identify });
    try {
      await library.installHeld(t.identify, await legacy.read(t.name));
      identifies.push(t.identify);
    } catch (err) {
      failed.push(`${t.identify}: ${err.message}`);
    }
  }

  const existing = annotations.toJSON();
  const markIds = new Set(existing.marks.map((m) => m.id));
  const noteIds = new Set(existing.notes.map((n) => n.id));
  let marks = [];
  let notes = [];
  if (has(MARKS)) {
    progress({ kind: 'marks' });
    try {
      const read = marksFromLegacy(JSON.parse(new TextDecoder().decode(await legacy.read(MARKS))), category, at);
      marks.push(...read.marks);
      notes = read.notes;
    } catch (err) { failed.push(`${MARKS}: ${err.message}`); }
  }
  if (has(BOOKMARKS)) {
    try {
      const read = bookmarksFromLegacy(readHive(await legacy.read(BOOKMARKS)), category);
      const highlighted = new Set(marks.map((m) => m.id));
      marks.push(...read.marks.filter((m) => !highlighted.has(m.id)));
    } catch (err) { failed.push(`${BOOKMARKS}: ${err.message}`); }
  }
  marks = marks.filter((m) => !markIds.has(m.id));
  notes = notes.filter((n) => !noteIds.has(n.id));
  if (marks.length || notes.length) await annotations.merge({ marks, notes });

  // Where the reader was, and in which translation: only into an app that
  // held nothing to read before this, so a reader already at home in this
  // app is not moved. The earlier app's preferences are a Hive box whose
  // name was set at its build: the first box that holds a place is it.
  let place = false;
  if (!before.size) {
    const here = new Set(identifies);
    for (const file of legacyBoxes(files)) {
      try {
        const was = placeFromLegacy(readHive(await legacy.read(file.name)), category);
        if (!was) continue;
        const translation = was.identify && here.has(was.identify) ? was.identify : null;
        const parallel = was.parallel && was.parallel !== translation && here.has(was.parallel) ? [was.parallel] : [];
        state.set({ book: was.book, chapter: was.chapter, ...(translation ? { translation, parallel } : {}) });
        place = true;
        break;
      } catch (err) { failed.push(`${file.name}: ${err.message}`); }
    }
  }

  const brought = { translations: identifies.length, marks: marks.length, notes: notes.length, identifies, place };
  await records.save(BRINGOVER, { at, found: true, brought, failed });
  return { found: true, brought, failed, held: translations.length };
}
