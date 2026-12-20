/**
 * The bring-over from the earlier Lai Siangtho, whole: its folder as a phone
 * would list it, into this app's real notes and bookmarks.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAnnotations } from '../app/services/annotations.js';
import { BRINGOVER, bringOver } from '../app/services/bringover.js';
import { category } from './helpers.js';

const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return [...b]; };
const f64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, n, true); return [...b]; };
const str = (s) => { const b = new TextEncoder().encode(s); return [4, ...u32(b.length), ...b]; };
const int = (n) => [1, ...f64(n)];
const frame = (key, value) => {
  const keyBytes = typeof key === 'number' ? [0, ...u32(key)] : [1, key.length, ...new TextEncoder().encode(key)];
  const body = [...keyBytes, ...value];
  return [...u32(4 + body.length + 4), ...body, 0, 0, 0, 0];
};
const bookmark = (identify, ms, book, chapter) => [34, 4, 0, ...str(identify), 1, 18, ...f64(ms), 1, 2, ...int(book), 3, ...int(chapter)];
const setting = (value) => [132, 2, 0, ...value, 1, 18, ...f64(Date.UTC(2024, 5, 1)), 1];
const json = (value) => new TextEncoder().encode(JSON.stringify(value));

/** The earlier app's folder: a reader of Tedim with John 3 open, a highlight, a note and two bookmarks. */
const folder = () => ({
  'tedim1932.json': json({ a: 'translation' }),
  'kjv1611.json': json({ another: 'translation' }),
  'gone2001.json': json({ not: 'in the catalog any more' }),
  'book.json': json([]),
  'category.json': json({}),
  'user_marks_v3.json': json({ bible: [
    { book: 43, chapter: 3, verse: [{ id: 16, color: 13, note: 'God so loved the world' }, { id: 17, color: 1 }] },
    { book: 19, chapter: 23, verse: [{ id: 1, note: 'The Lord is my shepherd' }] },
  ] }),
  'bible-bookmark.hive': new Uint8Array([
    ...frame(0, bookmark('tedim1932', Date.UTC(2024, 2, 1), 45, 8)),
    ...frame(1, bookmark('tedim1932', Date.UTC(2024, 2, 2), 43, 3)),
  ]),
  'search-word.hive': new Uint8Array(frame(0, str('love'))),
  's00.hive': new Uint8Array([
    ...frame('identify', setting(str('tedim1932'))), ...frame('parallel', setting(str('kjv1611'))),
    ...frame('bookId', setting(int(43))), ...frame('chapterId', setting(int(3))), ...frame('fontSize', setting([2, ...f64(24)])),
  ]),
});

/** This app, with nothing in it, over that folder. */
async function phone(files = folder(), { catalog = ['tedim1932', 'kjv1611'], fails = [] } = {}) {
  const held = { notes: new Map(), marks: new Map() };
  const annotations = await createAnnotations({
    store: {
      annotations: async () => ({ notes: [...held.notes.values()], marks: [...held.marks.values()] }),
      putAnnotation: async (kind, record) => { held[kind].set(record.id, record); },
      deleteAnnotation: async (kind, id) => { held[kind].delete(id); },
      mergeAnnotations: async ({ notes = [], marks = [] }) => { for (const n of notes) held.notes.set(n.id, n); for (const m of marks) held.marks.set(m.id, m); },
    },
    category,
  });
  const installed = new Map();
  const records = new Map();
  const states = [];
  const steps = [];
  let began = 0;
  const reads = [];
  const with_ = {
    legacy: {
      // By name, as the phone lists them (legacy.rs).
      list: async () => (files ? { found: true, files: Object.entries(files).map(([name, bytes]) => ({ name, size: bytes.byteLength })).sort((a, b) => a.name.localeCompare(b.name)) } : { found: false, files: [] }),
      read: async (name) => { reads.push(name); if (!(name in files)) throw new Error(`${name}: no such file`); return files[name]; },
    },
    library: {
      catalog: { get: (id) => (catalog.includes(id) ? { name: id.toUpperCase() } : undefined) },
      installHeld: async (id, bytes) => { if (fails.includes(id)) throw new Error('not a translation file'); installed.set(id, bytes); },
    },
    annotations,
    records: { save: async (key, value) => { records.set(key, value); } },
    category,
    store: { list: async () => [...installed.keys()].map((identify) => ({ identify })) },
    state: { set: (next) => states.push(next) },
    progress: (step) => steps.push(step),
    begin: () => { began += 1; },
  };
  return { with_, annotations, installed, records, states, steps, reads, began: () => began };
}

test('everything of the earlier app\'s comes over, and its reader is where they were', async () => {
  const p = await phone();
  const done = await bringOver(p.with_);

  assert.deepEqual([...p.installed.keys()], ['kjv1611', 'tedim1932'], 'the translations the catalog has, by name');
  assert.ok(!p.reads.includes('gone2001.json') && !p.reads.includes('book.json'), 'nothing else is read as one');
  const { marks, notes } = p.annotations.toJSON();
  assert.deepEqual(marks.map((m) => [m.id, m.colour]).sort(), [['43.3.1', null], ['43.3.16', 'yellow'], ['43.3.17', 'blue'], ['45.8.1', null]]);
  assert.deepEqual(notes.map((n) => [n.book, n.chapter, n.verse, n.text]).sort(), [[19, 23, 1, 'The Lord is my shepherd'], [43, 3, 16, 'God so loved the world']]);
  assert.equal(marks.find((m) => m.id === '45.8.1').created, '2024-03-01T00:00:00.000Z', 'a bookmark keeps its day');

  assert.deepEqual(p.states, [{ book: 43, chapter: 3, translation: 'tedim1932', parallel: ['kjv1611'] }], 'opened where the reader was');
  assert.deepEqual(done.brought, { translations: 2, marks: 4, notes: 2, identifies: ['kjv1611', 'tedim1932'], place: true });
  assert.deepEqual(done.failed, []);
  assert.equal(done.held, 2);
  assert.equal(p.began(), 1);
  assert.deepEqual(p.steps.map((s) => s.kind), ['translation', 'translation', 'marks']);
  const record = p.records.get(BRINGOVER);
  assert.equal(record.found, true);
  assert.equal(record.brought.translations, 2);
});

test('brought over a second time, nothing is added and the reader is not moved', async () => {
  const p = await phone();
  await bringOver(p.with_);
  const before = JSON.stringify(p.annotations.toJSON());
  p.states.length = 0;
  const again = await bringOver(p.with_);
  assert.deepEqual(again.brought, { translations: 0, marks: 0, notes: 0, identifies: [], place: false });
  assert.equal(again.held, 2, 'what was there is known to be here');
  assert.equal(JSON.stringify(p.annotations.toJSON()), before);
  assert.deepEqual(p.states, []);
});

test('what the reader has made here since is theirs: a bookmark and a note at the same places stay', async () => {
  const p = await phone();
  await p.annotations.markWith(43, 3, 16, 'green');
  await bringOver(p.with_);
  assert.equal(p.annotations.toJSON().marks.find((m) => m.id === '43.3.16').colour, 'green');
});

test('a reader already at home in this app is not moved to the earlier app\'s place', async () => {
  const p = await phone();
  p.installed.set('kjv1611', new Uint8Array());
  const done = await bringOver(p.with_);
  assert.deepEqual(p.states, []);
  assert.equal(done.brought.place, false);
  assert.deepEqual(done.brought.identifies, ['tedim1932'], 'the one not here yet still comes');
});

test('a translation that will not install is named, and the rest comes over', async () => {
  const p = await phone(folder(), { fails: ['tedim1932'] });
  const done = await bringOver(p.with_);
  assert.deepEqual(done.failed, ['tedim1932: not a translation file']);
  assert.deepEqual([...p.installed.keys()], ['kjv1611']);
  assert.equal(done.brought.marks, 4);
  // The place, without the translation that did not come.
  assert.deepEqual(p.states, [{ book: 43, chapter: 3 }]);
  assert.deepEqual(p.records.get(BRINGOVER).failed, ['tedim1932: not a translation file']);
});

test('a marks file or a box that cannot be read is named, and the rest comes over', async () => {
  const files = folder();
  files['user_marks_v3.json'] = new TextEncoder().encode('{ not json');
  files['bible-bookmark.hive'] = new Uint8Array(frame(0, [13, 0]));
  const p = await phone(files);
  const done = await bringOver(p.with_);
  assert.equal(done.failed.length, 2);
  assert.match(done.failed[0], /^user_marks_v3\.json: /);
  assert.match(done.failed[1], /^bible-bookmark\.hive: hive: a value of type 13/);
  assert.equal(done.brought.translations, 2);
  assert.equal(done.brought.marks, 0);
});

test('a phone the earlier app was never on: noted, and nothing shown', async () => {
  const p = await phone(null);
  const done = await bringOver(p.with_);
  assert.deepEqual(done, { found: false, brought: null, failed: [], held: 0 });
  assert.equal(p.began(), 0);
  assert.equal(p.records.get(BRINGOVER).found, false);
});

test('the earlier app\'s folder with nothing of a reader\'s in it: noted, and nothing shown', async () => {
  const p = await phone({ 'book.json': json([]), 'search-word.hive': new Uint8Array() });
  const done = await bringOver(p.with_);
  assert.equal(done.found, true);
  assert.equal(done.brought, null);
  assert.equal(p.began(), 0);
});
