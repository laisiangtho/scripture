/**
 * IndexedDB storage for offline translations and the fetched catalog.
 *
 * Object stores
 *   translations  key: identify                  value: parsed meta + install info
 *   chapters      key: [identify, book, chapter] value: { identify, book, chapter, verses }
 *   catalog       key: 'current'                 value: { id, raw, fetchedAt }
 *   settings      key: 'current'                 value: { id, ...settings }
 *   records       key: feature key               value: { id, value } — feature-owned
 *                                                documents (plan progress, board, ink)
 *   notes         key: id                        value: note (keyed on the passage, not a translation)
 *   marks         key: "book.chapter.verse"      value: bookmark
 *   sync          key: "kind:id" | '#state'    value: what the site has not been told yet, and
 *                                                how far its changes have been read (core/sync.js)
 *   lexicon       key: 'H' | 'G'                 value: a Strong's lexicon
 *   guide         key: path                      value: a downloaded guide file
 *   lemmas        key: identify                  value: { stamp, index } — core/lemmas.js
 *   locales       key: code                      value: an interface language fetched from
 *                                                the catalog repository (core/locale.js)
 *   study         key: id                        value: what a study data set is (no data)
 *   studyrows     key: [id, part]                value: { id, part, data } — a set's data, by
 *                                                chapter ("b.c") for cross-references, or
 *                                                whole ("entries") for topics and a dictionary
 *
 * Works in the main thread and in workers. Install and remove are single
 * transactions: a failed install leaves the previous copy untouched.
 */

import { plainVerses } from '../core/strongs.js';
import { SYNCED_RECORDS } from '../core/sync.js';
import { FAULTS, faultsOf } from '../core/translation.js';

const DB_NAME = 'lai-siangtho';
const DB_VERSION = 10;
const DIAGNOSTIC_LIMIT = 400;

/** Chapters read per request when a translation is scanned (see #scanRange). */
const SCAN_PAGE = 100;

/**
 * @param {{ name?: string, onLost?: (reason: string) => void }} [options]
 *   onLost is called when the connection is closed from outside this tab — an
 *   upgrade started elsewhere, or the browser dropping the database. Everything
 *   after that point would fail one call at a time, so the caller is told once.
 */
export async function openStore({ name = DB_NAME, onLost = null } = {}) {
  if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is not available in this environment');
  const store = new TranslationStore(() => connect(name, store, onLost));
  await store.ready();
  return store;
}

/** The key of the device's place in the site's changes, among the sync rows. */
const SYNC_STATE = '#state';
/** A sync row for an item the reader has just changed. @param {string} kind @param {string} id @param {boolean} deleted */
const changedRow = (kind, id, deleted) => ({ key: `${kind}:${id}`, kind, id, changed: Date.now(), deleted, dirty: true });

/**
 * One connection to the database. A connection the system closes (a phone
 * suspending the app takes its storage connections away; so can a browser
 * reclaiming space) is not the end of storage: the store opens another the
 * next time it is used (TranslationStore#tx). Only a newer version of the app
 * opening the database elsewhere is reported, since that one cannot be
 * reopened from here.
 */
async function connect(name, store, onLost) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('translations')) d.createObjectStore('translations', { keyPath: 'identify' });
      if (!d.objectStoreNames.contains('chapters')) d.createObjectStore('chapters', { keyPath: ['identify', 'book', 'chapter'] });
      if (!d.objectStoreNames.contains('catalog')) d.createObjectStore('catalog', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('settings')) d.createObjectStore('settings', { keyPath: 'id' }); // added in v2
      if (!d.objectStoreNames.contains('notes')) d.createObjectStore('notes', { keyPath: 'id' }); // added in v3
      if (!d.objectStoreNames.contains('marks')) d.createObjectStore('marks', { keyPath: 'id' }); // added in v3
      if (!d.objectStoreNames.contains('records')) d.createObjectStore('records', { keyPath: 'id' }); // added in v4
      // A lexicon is megabytes, so it gets a store of its own rather than a
      // place in `records`, which is read whole at startup. Added in v5.
      if (!d.objectStoreNames.contains('lexicon')) d.createObjectStore('lexicon', { keyPath: 'id' });
      // Downloaded guide answers, one row per file, keyed by its path in the
      // catalog repository. Not in `records`: those travel in every settings
      // export, and these are the catalog's, fetched again at will. Added in v6.
      if (!d.objectStoreNames.contains('guide')) d.createObjectStore('guide', { keyPath: 'path' });
      // A tagged translation's Strong's numbers gathered (core/lemmas.js),
      // one row per translation, built the first time a word is studied.
      // Rebuilt from the chapters at will, so never exported. Added in v7.
      if (!d.objectStoreNames.contains('lemmas')) d.createObjectStore('lemmas', { keyPath: 'identify' });
      // Study data the reader imported (core/studydata.js): what each set is,
      // listed without its data, and the data by part, so the reading surface
      // reads one chapter's cross-references and not 340,000. Added in v8.
      if (!d.objectStoreNames.contains('study')) d.createObjectStore('study', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('studyrows')) d.createObjectStore('studyrows', { keyPath: ['id', 'part'] });
      // Interface languages that are not built in, fetched when chosen and
      // read at every start. The catalog's, fetched again at will, so never
      // exported. Added in v9.
      if (!d.objectStoreNames.contains('locales')) d.createObjectStore('locales', { keyPath: 'code' });
      // What of the notes and marks has changed since the site was last
      // told, and how far this device has read the site's (core/sync.js):
      // a row per item, and '#state'. Never exported: it is about this
      // device. Added in v10.
      if (!d.objectStoreNames.contains('sync')) d.createObjectStore('sync', { keyPath: 'key' });
    };
    req.onblocked = () => reject(new Error('Another window of this app is open with an older version of its storage. Close the other windows and reload.'));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(storageError(req.error));
  });
  db.onversionchange = () => { db.close(); store.lost(); onLost?.('A newer version of this app opened in another window.'); };
  db.onclose = () => store.closed(db);
  return db;
}

/** Delete everything this app has stored. The caller reloads afterwards. */
export function resetStore({ name = DB_NAME } = {}) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(name);
    req.onsuccess = () => resolve();
    req.onblocked = () => reject(new Error('Storage is in use by another window of this app. Close the other windows and try again.'));
    req.onerror = () => reject(req.error);
  });
}

/**
 * A storage failure a reader can act on. The browser's own wording for a full
 * quota names neither the app nor the remedy, so it is replaced; everything
 * else is passed through as it came.
 */
export function storageError(err) {
  if (err?.name === 'QuotaExceededError') {
    return new Error('There is no room left for this. Remove a translation you no longer read, or free space on this device, and try again.');
  }
  return err ?? new Error('storage failed');
}

class TranslationStore {
  /** @type {IDBDatabase | null} */
  #db = null;
  /** @type {Promise<IDBDatabase> | null} */
  #opening = null;
  #open;
  #gone = false;

  /** @param {() => Promise<IDBDatabase>} open */
  constructor(open) {
    this.#open = open;
  }

  /** The first connection, made before the store is handed out. */
  async ready() {
    await this.#connection();
  }

  /** Called when the system closes this connection: the next use opens another. */
  closed(db) {
    if (this.#db === db) this.#db = null;
  }

  /** A newer version of the app has the database: nothing here can reopen it. */
  lost() {
    this.#gone = true;
    this.#db = null;
  }

  async #connection() {
    if (this.#db) return this.#db;
    if (this.#gone) throw new Error('A newer version of this app opened in another window. Reload to use it.');
    this.#opening ??= this.#open().then((db) => { this.#db = db; return db; }).finally(() => { this.#opening = null; });
    return this.#opening;
  }

  /** Installed translations, without the chapter text. */
  async list() {
    const all = await request((await this.#tx('translations')).objectStore('translations').getAll());
    return all.map(({ identify, version, info, bytes, installedAt, stats, diagnostics, source, overlays }) => (
      { identify, version, info, bytes, installedAt, stats: stats ?? null, diagnostics: diagnostics ?? null, source: source ?? null, overlays: overlays ?? {} }));
  }

  async getMeta(identify) {
    const meta = await request((await this.#tx('translations')).objectStore('translations').get(identify));
    if (!meta) throw new Error(`translation ${identify} is not installed`);
    return meta;
  }

  /**
   * A chapter's verses, or null when the translation lacks the chapter.
   *
   * The text comes back plain — Strong's numbers taken out — unless `markup`
   * is asked for. Only the reading surface and the source view show the
   * markup; a card, a search result, a verse read aloud or copied must not,
   * and a default that has to be remembered at every one of those is a
   * default that gets forgotten.
   *
   * @param {{ markup?: boolean }} [options]
   * @returns {Promise<Record<string, object> | null>}
   */
  async getChapter(identify, book, chapter, { markup = false } = {}) {
    const rec = await request((await this.#tx('chapters')).objectStore('chapters').get([identify, book, chapter]));
    if (!rec) return null;
    return markup ? rec.verses : plainVerses(rec.verses);
  }

  /**
   * Replace (or create) a translation atomically. What the parse learned about
   * the file — its totals, and where it departs from the canon — is kept with
   * it, so the reader can be shown why a chapter is short long after the
   * install that found out.
   * `source` marks where the file came from when it was not the catalog — the
   * name of the format it was imported from. The library reads it to tell a
   * translation the reader brought themselves from one that has merely been
   * dropped from the catalog, which are different situations and were shown as
   * the same one.
   *
   * @param {{ meta: object, chapters: {book:number,chapter:number,verses:object}[], stats?: object, diagnostics?: object[] }} parsed
   * @param {{ bytes: number, source?: string|null, overlays?: object }} info
   */
  async install(parsed, { bytes, source = null, overlays = {} }) {
    const { identify } = parsed.meta;
    const found = parsed.diagnostics ?? [];
    const tx = (await this.#tx(['translations', 'chapters'], 'readwrite'));
    const chapters = tx.objectStore('chapters');
    // Array keys sort after numbers, so [identify, []] is greater than every
    // [identify, book, chapter]; the range covers exactly this translation.
    chapters.delete(IDBKeyRange.bound([identify], [identify, []]));
    for (const c of parsed.chapters) chapters.put({ identify, book: c.book, chapter: c.chapter, verses: c.verses });
    tx.objectStore('translations').put({
      ...parsed.meta,
      bytes,
      installedAt: new Date().toISOString(),
      stats: parsed.stats ?? null,
      source,
      // What was laid over the master when it was installed (core/overlay.js),
      // by kind: its version, whether it is a draft, and what it could not apply.
      overlays,
      // A translation missing most of the canon produces thousands of these;
      // the count is what a reader needs, the list is what a report needs.
      //
      // The counts are kept *by kind*, because "50 differences" told a reader
      // nothing they could act on: a missing book and a chapter one verse short
      // are not the same news, and the list is capped, so the breakdown cannot
      // be recovered from it afterwards.
      diagnostics: {
        total: found.length,
        missing: found.filter((d) => d.type === 'missing-book').length,
        short: found.filter((d) => d.type === 'versification').length,
        extra: found.filter((d) => d.type === 'extra-chapter').length,
        // Faults in the file itself, by kind, and first in the list: the cap
        // must not be what hides them.
        faults: faultsOf(found),
        items: [...found.filter((d) => FAULTS.includes(d.type)), ...found.filter((d) => !FAULTS.includes(d.type))].slice(0, DIAGNOSTIC_LIMIT),
      },
    });
    await done(tx);
  }

  /** A lexicon this device has already fetched, or null. */
  async getLexicon(id) {
    const row = await request((await this.#tx('lexicon')).objectStore('lexicon').get(id));
    return row?.entries ?? null;
  }

  async putLexicon(id, entries, meta = {}) {
    const tx = (await this.#tx('lexicon', 'readwrite'));
    tx.objectStore('lexicon').put({ id, entries, ...meta, fetchedAt: new Date().toISOString() });
    await done(tx);
  }

  /** What is held, for the settings page: which lexicons, and how big. */
  async lexicons() {
    const all = await request((await this.#tx('lexicon')).objectStore('lexicon').getAll());
    return all.map(({ id, entries, bytes, fetchedAt }) => (
      { id, count: Object.keys(entries ?? {}).length, bytes: bytes ?? 0, fetchedAt }));
  }

  /**
   * A source's translation list, kept so the Library opens on it at once and
   * works without a connection; refreshed when the reader asks. Kept in the
   * catalog store beside the catalog, under `source:<id>`.
   */
  async sourceList(id) {
    const row = await request((await this.#tx('catalog')).objectStore('catalog').get(`source:${id}`));
    return row ? { rows: row.rows, fetchedAt: row.fetchedAt } : null;
  }

  async putSourceList(id, rows) {
    const tx = (await this.#tx('catalog', 'readwrite'));
    tx.objectStore('catalog').put({ id: `source:${id}`, rows, fetchedAt: new Date().toISOString() });
    await done(tx);
  }

  /** Every downloaded guide file: { path, sha, lang, topic, entries, modified, fetchedAt }. */
  async guideFiles() {
    return request((await this.#tx('guide')).objectStore('guide').getAll());
  }

  /** Put these guide files and take those paths away, in one transaction. */
  async changeGuideFiles({ put = [], remove = [] } = {}) {
    const tx = (await this.#tx('guide', 'readwrite'));
    const files = tx.objectStore('guide');
    for (const row of put) files.put(row);
    for (const path of remove) files.delete(path);
    await done(tx);
  }

  /** Every interface language kept here: { code, name, english, forms, review, version, strings, fetchedAt }. */
  async locales() {
    return request((await this.#tx('locales')).objectStore('locales').getAll());
  }

  async putLocale(record) {
    const tx = (await this.#tx('locales', 'readwrite'));
    tx.objectStore('locales').put(record);
    await done(tx);
  }

  async clearGuideFiles() {
    const tx = (await this.#tx('guide', 'readwrite'));
    tx.objectStore('guide').clear();
    await done(tx);
  }

  async removeLexicon(id) {
    const tx = (await this.#tx('lexicon', 'readwrite'));
    tx.objectStore('lexicon').delete(id);
    await done(tx);
  }

  async remove(identify) {
    const tx = (await this.#tx(['translations', 'chapters', 'lemmas'], 'readwrite'));
    tx.objectStore('chapters').delete(IDBKeyRange.bound([identify], [identify, []]));
    tx.objectStore('translations').delete(identify);
    tx.objectStore('lemmas').delete(identify);
    await done(tx);
  }

  // --- study data ------------------------------------------------------------

  /** Every study data set on this device, without its data. */
  async studySets() {
    return request((await this.#tx('study')).objectStore('study').getAll());
  }

  /**
   * Keep a study data set, replacing one with the same id, in one
   * transaction: a failed import leaves the previous copy as it was.
   *
   * @param {object} meta what the set is: { id, type, name, source, licence, count, … }
   * @param {Record<string, unknown>} parts its data by part
   */
  async putStudySet(meta, parts) {
    const tx = (await this.#tx(['study', 'studyrows'], 'readwrite'));
    tx.objectStore('studyrows').delete(IDBKeyRange.bound([meta.id], [meta.id, []]));
    tx.objectStore('study').put(meta);
    for (const [part, data] of Object.entries(parts)) tx.objectStore('studyrows').put({ id: meta.id, part, data });
    await done(tx);
  }

  /** One part of a set's data, or null. */
  async studyPart(id, part) {
    return (await request((await this.#tx('studyrows')).objectStore('studyrows').get([id, part])))?.data ?? null;
  }

  async removeStudySet(id) {
    const tx = (await this.#tx(['study', 'studyrows'], 'readwrite'));
    tx.objectStore('studyrows').delete(IDBKeyRange.bound([id], [id, []]));
    tx.objectStore('study').delete(id);
    await done(tx);
  }

  /** A translation's gathered Strong's numbers, or null: { identify, stamp, index }. */
  async getLemmas(identify) {
    return (await request((await this.#tx('lemmas')).objectStore('lemmas').get(identify))) ?? null;
  }

  /** `stamp` says which install of the translation the index was built from. */
  async putLemmas(identify, stamp, index) {
    const tx = (await this.#tx('lemmas', 'readwrite'));
    tx.objectStore('lemmas').put({ identify, stamp, index });
    await done(tx);
  }

  /** @returns {Promise<{ raw: unknown, fetchedAt: string } | null>} */
  async getCatalog() {
    const rec = await request((await this.#tx('catalog')).objectStore('catalog').get('current'));
    return rec ? { raw: rec.raw, fetchedAt: rec.fetchedAt } : null;
  }

  /** What the catalog repository has to lay over its translations, as last fetched: { strongs, refs } raw indexes. */
  async getOverlayIndex() {
    const rec = await request((await this.#tx('catalog')).objectStore('catalog').get('overlays'));
    return rec ? rec.raw : null;
  }

  async putOverlayIndex(raw) {
    const tx = (await this.#tx('catalog', 'readwrite'));
    tx.objectStore('catalog').put({ id: 'overlays', raw, fetchedAt: new Date().toISOString() });
    await done(tx);
  }

  async putCatalog(raw, fetchedAt = new Date().toISOString()) {
    const tx = (await this.#tx('catalog', 'readwrite'));
    tx.objectStore('catalog').put({ id: 'current', raw, fetchedAt });
    await done(tx);
  }

  /**
   * Walk the chapters of a translation. Used by search, which reads far more
   * than it keeps: a cursor avoids holding the whole translation in memory.
   *
   * A search limited to a few books opens one cursor per book rather than
   * reading the whole translation and discarding most of it — the key is
   * `[identify, book, chapter]`, so each book is one contiguous range.
   *
   * @param {(record: {book:number,chapter:number,verses:object}) => void} visit
   * @param {{ books?: number[] | null, while?: () => boolean }} [options]
   *   `while` is asked between records; returning false stops the scan, which
   *   is how a newer query abandons an older one mid-translation.
   */
  async scanChapters(identify, visit, { books = null, while: carryOn = null } = {}) {
    const ranges = books?.length
      ? [...books].sort((a, b) => a - b).map((book) => IDBKeyRange.bound([identify, book], [identify, book, []]))
      : [IDBKeyRange.bound([identify], [identify, []])];
    for (const range of ranges) {
      if (carryOn && !carryOn()) return;
      await this.#scanRange(range, visit, carryOn);
    }
  }

  /**
   * A range of chapters, a page at a time: each `getAll` returns up to
   * SCAN_PAGE records, and the next page starts after the last key read.
   *
   * It was a cursor, one round trip a chapter — 1.35 s to read one Bible's
   * 1,189 chapters for a search, nearly all of it waiting on the database,
   * not matching text. A page keeps what the cursor was for: memory holds a
   * page, not a translation, and a newer search can stop this one between
   * pages. The key is the record's own [identify, book, chapter].
   */
  async #scanRange(range, visit, carryOn) {
    let lower = range.lower;
    let lowerOpen = range.lowerOpen;
    for (;;) {
      if (carryOn && !carryOn()) return;
      const page = IDBKeyRange.bound(lower, range.upper, lowerOpen, range.upperOpen);
      const records = await request((await this.#tx('chapters')).objectStore('chapters').getAll(page, SCAN_PAGE));
      for (const record of records) {
        if (carryOn && !carryOn()) return;
        visit(record);
      }
      if (records.length < SCAN_PAGE) return;
      const last = records[records.length - 1];
      lower = [last.identify, last.book, last.chapter];
      lowerOpen = true;
    }
  }

  /** Notes and bookmarks: small records, read whole and filtered by the caller. */
  async annotations() {
    const [notes, marks] = await Promise.all([
      request((await this.#tx('notes')).objectStore('notes').getAll()),
      request((await this.#tx('marks')).objectStore('marks').getAll()),
    ]);
    return { notes, marks };
  }

  // Every write of a note or a mark by the reader also writes its sync row,
  // in the same transaction, as changed now and not yet told to the site:
  // there is no way to change one that the other devices do not hear of.

  async putAnnotation(kind, record) {
    const tx = (await this.#tx([kind, 'sync'], 'readwrite'));
    tx.objectStore(kind).put(record);
    tx.objectStore('sync').put(changedRow(kind, record.id, false));
    await done(tx);
  }

  async deleteAnnotation(kind, id) {
    const tx = (await this.#tx([kind, 'sync'], 'readwrite'));
    tx.objectStore(kind).delete(id);
    tx.objectStore('sync').put(changedRow(kind, id, true));
    await done(tx);
  }

  /**
   * Delete some records of one kind and write others, all or nothing: one
   * transaction, so a write that fails (the quota, a closed connection) leaves
   * the old records where they were rather than half of each.
   *
   * @param {'notes'|'marks'} kind
   * @param {{ remove?: string[], put?: object[] }} change
   */
  async replaceAnnotations(kind, { remove = [], put = [] }) {
    const tx = (await this.#tx([kind, 'sync'], 'readwrite'));
    const os = tx.objectStore(kind);
    const rows = tx.objectStore('sync');
    for (const id of remove) { os.delete(id); rows.put(changedRow(kind, id, true)); }
    for (const record of put) { os.put(record); rows.put(changedRow(kind, record.id, false)); }
    await done(tx);
  }

  /** Bulk replace used by import; existing records with the same id are overwritten. */
  async mergeAnnotations({ notes = [], marks = [] }) {
    const tx = (await this.#tx(['notes', 'marks', 'sync'], 'readwrite'));
    for (const note of notes) { tx.objectStore('notes').put(note); tx.objectStore('sync').put(changedRow('notes', note.id, false)); }
    for (const mark of marks) { tx.objectStore('marks').put(mark); tx.objectStore('sync').put(changedRow('marks', mark.id, false)); }
    await done(tx);
  }

  // ---- sync (core/sync.js, services/sync.js) --------------------------------

  /** Every sync row, and the device's place in the site's changes (null before the first sync). */
  async syncRows() {
    const all = await request((await this.#tx('sync')).objectStore('sync').getAll());
    return { rows: all.filter((r) => r.key !== SYNC_STATE), state: all.find((r) => r.key === SYNC_STATE) ?? null };
  }

  /** @param {{ user: number, rev: number, at: number | null }} state */
  async putSyncState(state) {
    const tx = (await this.#tx('sync', 'readwrite'));
    tx.objectStore('sync').put({ key: SYNC_STATE, ...state });
    await done(tx);
  }

  /** The rows replaced by these, and the place set: a member's first sync on this device. */
  async resetSync(rows, state) {
    const tx = (await this.#tx('sync', 'readwrite'));
    const os = tx.objectStore('sync');
    os.clear();
    for (const row of rows) os.put(row);
    os.put({ key: SYNC_STATE, ...state });
    await done(tx);
  }

  /**
   * What the site sent, written: the items and their rows in one
   * transaction, as told (not dirty), so a failure leaves neither. The
   * settings have no store here (services/settings.js keeps them): only
   * their row is written, and the caller sets them.
   * @param {{ put: { kind: string, record: { id: string }, changed: number }[], remove: { kind: string, id: string, changed: number }[] }} change
   */
  async applySynced({ put = [], remove = [] }) {
    const tx = (await this.#tx(['notes', 'marks', 'records', 'sync'], 'readwrite'));
    const rows = tx.objectStore('sync');
    for (const { kind, record, changed } of put) {
      if (kind !== 'settings') tx.objectStore(kind).put(record);
      rows.put({ key: `${kind}:${record.id}`, kind, id: record.id, changed, deleted: false, dirty: false });
    }
    for (const { kind, id, changed } of remove) {
      if (kind !== 'settings') tx.objectStore(kind).delete(id);
      rows.put({ key: `${kind}:${id}`, kind, id, changed, deleted: true, dirty: false });
    }
    await done(tx);
  }

  /**
   * The site has these changes: their rows are no longer dirty, unless the
   * item was changed again while they were on their way.
   * @param {{ kind: string, id: string, changed: number }[]} sent
   */
  async settleSynced(sent) {
    const tx = (await this.#tx('sync', 'readwrite'));
    const os = tx.objectStore('sync');
    await Promise.all(sent.map(async ({ kind, id, changed }) => {
      const row = await request(os.get(`${kind}:${id}`));
      if (row && row.dirty && row.changed === changed) os.put({ ...row, dirty: false });
    }));
    await done(tx);
  }

  /** @returns {Promise<object|null>} raw settings; validation belongs to the caller */
  async getSettings() {
    const rec = await request((await this.#tx('settings')).objectStore('settings').get('current'));
    if (!rec) return null;
    const { id, ...settings } = rec;
    return settings;
  }

  async putSettings(settings) {
    const tx = (await this.#tx('settings', 'readwrite'));
    tx.objectStore('settings').put({ id: 'current', ...settings });
    await done(tx);
  }

  /**
   * Feature records: whatever a feature keeps that is too large or too much its
   * own shape for settings — plan progress, board cards, ink strokes.
   * @returns {Promise<Record<string, unknown>>} every record, by key
   */
  async records() {
    const all = await request((await this.#tx('records')).objectStore('records').getAll());
    return Object.fromEntries(all.map(({ id, value }) => [id, value]));
  }

  // A record that is the reader's own work (core/sync.js, SYNCED_RECORDS)
  // is written with its sync row, as a note is.

  async putRecord(id, value) {
    const synced = SYNCED_RECORDS.includes(id);
    const tx = (await this.#tx(synced ? ['records', 'sync'] : 'records', 'readwrite'));
    tx.objectStore('records').put({ id, value });
    if (synced) tx.objectStore('sync').put(changedRow('records', id, false));
    await done(tx);
  }

  async deleteRecord(id) {
    const synced = SYNCED_RECORDS.includes(id);
    const tx = (await this.#tx(synced ? ['records', 'sync'] : 'records', 'readwrite'));
    tx.objectStore('records').delete(id);
    if (synced) tx.objectStore('sync').put(changedRow('records', id, true));
    await done(tx);
  }

  /** An item kept elsewhere than a store of its own (the settings) has changed, or been deleted. */
  async touchSync(kind, id, deleted = false) {
    const tx = (await this.#tx('sync', 'readwrite'));
    tx.objectStore('sync').put(changedRow(kind, id, deleted));
    await done(tx);
  }

  /**
   * A transaction on a live connection. A connection that is closing (the
   * system took it away while the app was in the background, before its close
   * event arrived) is set aside and the transaction is made on a new one:
   * once, since a second failure is not that.
   */
  async #tx(names, mode = 'readonly') {
    const db = await this.#connection();
    try {
      return db.transaction(names, mode);
    } catch (err) {
      if (err?.name !== 'InvalidStateError') throw err;
      this.closed(db);
      return (await this.#connection()).transaction(names, mode);
    }
  }
}

/** Storage usage and persistence state for the whole origin. */
export async function storageStatus() {
  if (!navigator.storage?.estimate) return { usage: null, quota: null, persisted: null };
  const [{ usage, quota }, persisted] = await Promise.all([
    navigator.storage.estimate(),
    navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve(null),
  ]);
  return { usage, quota, persisted };
}

/**
 * Ask the browser not to evict stored data under pressure. Browsers may grant
 * silently, prompt, or refuse; the result is reported, never assumed.
 */
export async function requestPersistence() {
  if (!navigator.storage?.persist) return false;
  return navigator.storage.persist();
}

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(storageError(tx.error));
    tx.onabort = () => reject(storageError(tx.error ?? new Error('The write was abandoned before it finished.')));
  });
}
