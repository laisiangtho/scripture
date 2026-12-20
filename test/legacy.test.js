/**
 * Reading what the earlier Lai Siangtho (Flutter) kept: its Hive boxes, its
 * highlights and notes, and which of its files are translations.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bookmarksFromLegacy, legacyBoxes, legacyTranslations, marksFromLegacy, placeFromLegacy, readHive } from '../app/core/legacy.js';
import { category } from './helpers.js';

/** A Hive frame as Hive 2 writes it: length, key, value, and a CRC (not checked). */
function frame(key, valueBytes = null) {
  const keyBytes = typeof key === 'number'
    ? [0, ...u32(key)]
    : [1, key.length, ...new TextEncoder().encode(key)];
  const body = [...keyBytes, ...(valueBytes ?? [])];
  return [...u32(4 + body.length + 4), ...body, 0, 0, 0, 0];
}
const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return [...b]; };
const f64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, n, true); return [...b]; };
const str = (s) => { const b = new TextEncoder().encode(s); return [4, ...u32(b.length), ...b]; };
const int = (n) => [1, ...f64(n)];
/** BookmarksType, as its generated adapter writes it (typeId 2, stored as 34). */
const bookmark = (identify, ms, book, chapter) => [34, 4, 0, ...str(identify), 1, 18, ...f64(ms), 1, 2, ...int(book), 3, ...int(chapter)];

test('a Hive box: frames in order, later ones replacing, empty ones deleting', () => {
  const bytes = new Uint8Array([
    ...frame(0, bookmark('tedim1977', Date.UTC(2024, 2, 1), 43, 3)),
    ...frame(1, bookmark('kjv1611', Date.UTC(2024, 2, 2), 19, 23)),
    ...frame(2, bookmark('kjv1611', Date.UTC(2024, 2, 3), 1, 1)),
    ...frame(1),
    ...frame('name', str('kept')),
    0, 0, 0, // a frame cut short at the end, as after a crash: ignored
  ]);
  const box = readHive(bytes);
  assert.deepEqual([...box.keys()], [0, 2, 'name']);
  assert.equal(box.get('name'), 'kept');
  const first = box.get(0);
  assert.equal(first.typeId, 2);
  assert.equal(first.fields[0], 'tedim1977');
  assert.equal(first.fields[1].toISOString(), '2024-03-01T00:00:00.000Z');
  assert.equal(first.fields[2], 43);

  const { marks, skipped } = bookmarksFromLegacy(box, category);
  assert.deepEqual(marks.map((m) => [m.id, m.verse, m.created]), [['43.3.1', 1, '2024-03-01T00:00:00.000Z'], ['1.1.1', 1, '2024-03-03T00:00:00.000Z']]);
  assert.equal(skipped, 1, 'the string value is not a bookmark');
});

test('a Hive value of a kind unknown is named, not guessed', () => {
  assert.throws(() => readHive(new Uint8Array(frame(0, [13, 1, 2]))), /type 13/);
});

test('highlights and notes keep their verse; colours to the nearest of five', () => {
  const raw = { bible: [
    { book: 43, chapter: 3, verse: [{ id: 16, color: 0, note: 'God so loved' }, { id: 17, color: 4 }, { id: 18, note: '  ' }] },
    { book: 1, chapter: 1, verse: [{ id: 1, color: 13 }] },
    { book: 99, chapter: 1, verse: [{ id: 1, color: 0 }] },
  ] };
  const { marks, notes, skipped } = marksFromLegacy(raw, category, '2026-12-08T00:00:00.000Z');
  assert.deepEqual(marks.map((m) => [m.id, m.colour]), [['43.3.16', 'red'], ['43.3.17', null], ['1.1.1', 'yellow']]);
  assert.deepEqual(notes.map((n) => [n.id, n.verse, n.text]), [['old-43.3.16', 16, 'God so loved']]);
  assert.equal(skipped, 1, 'a book the canon does not have');
  assert.throws(() => marksFromLegacy({}, category, ''), /expected \{ bible/);
});

test('only catalog translations among the files; the app\'s own files are not', () => {
  const files = ['tedim1977.json', 'book.json', 'category.json', 'user_marks_v3.json', 'bible-list.hive', 'unknown.json'].map((name) => ({ name, size: 1 }));
  const known = new Set(['tedim1977', 'book']);
  assert.deepEqual(legacyTranslations(files, (id) => known.has(id)).map((f) => f.identify), ['tedim1977']);
});

/** SettingsType, as its generated adapter writes it (typeId 100, stored as 132): { value, date }. */
const setting = (valueBytes, ms = Date.UTC(2024, 5, 1)) => [132, 2, 0, ...valueBytes, 1, 18, ...f64(ms), 1];
const preferences = (values) => new Uint8Array(Object.entries(values).flatMap(([key, v]) => frame(key, setting(typeof v === 'number' ? int(v) : str(v)))));

test('the place the earlier app\'s reader was at, from its preferences box', () => {
  const box = readHive(preferences({ version: 3, fontSize: 24, identify: 'tedim1932', parallel: 'kjv1611', bookId: 43, chapterId: 3 }));
  assert.deepEqual(placeFromLegacy(box, category), { book: 43, chapter: 3, identify: 'tedim1932', parallel: 'kjv1611' });
  // No translation chosen yet: the place alone.
  assert.deepEqual(placeFromLegacy(readHive(preferences({ identify: '', parallel: '', bookId: 1, chapterId: 1 })), category), { book: 1, chapter: 1, identify: null, parallel: null });
  // A place the canon does not have, a box of something else, a name that is not one.
  assert.equal(placeFromLegacy(readHive(preferences({ bookId: 99, chapterId: 1 })), category), null);
  assert.equal(placeFromLegacy(readHive(preferences({ bookId: 43, chapterId: 99 })), category), null);
  assert.equal(placeFromLegacy(readHive(new Uint8Array(frame(0, str('a search')))), category), null);
  assert.equal(placeFromLegacy(readHive(preferences({ identify: '../x', bookId: 43, chapterId: 3 })), category).identify, null);
});

test('which boxes could be the preferences: not the app\'s other boxes, the smallest first', () => {
  const files = [
    { name: 'bible-bookmark.hive', size: 90 }, { name: 'bible-list.hive', size: 4000 }, { name: 'search-word.hive', size: 50 },
    { name: 'favorite-word.hive', size: 0 }, { name: 'purchase-list.hive', size: 0 }, { name: 'big.hive', size: 400000 },
    { name: 's00.hive', size: 700 }, { name: 'preferences.hive', size: 300 }, { name: 'tedim1932.json', size: 5 },
  ];
  assert.deepEqual(legacyBoxes(files).map((f) => f.name), ['preferences.hive', 's00.hive']);
});
