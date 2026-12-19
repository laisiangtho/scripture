/**
 * Keeping a reader's own material the same on every device they sign in on:
 * notes; marks (bookmarks and highlights); the records features keep, each
 * whole; and the settings that are the reader's. The rules, with nothing of the network or the database in
 * them (services/sync.js does the fetching and the writing; docs/sync.md).
 *
 * Every item that has been changed on this device since syncing began, or
 * learned from the site, has a row:
 *
 *   { key, kind, id, changed, deleted, dirty }
 *
 *   kind     'notes', 'marks' or 'records': the store the item is in; or
 *            'settings', whose one item is SETTINGS_ID
 *   changed  when it was last changed, in milliseconds
 *   deleted  the item is gone; the row stays, so the other devices are told
 *   dirty    the site has not been told of this change yet
 *
 * Of two changes to one item the later is kept, here as on the site.
 */

export const KINDS = Object.freeze(['notes', 'marks', 'records', 'settings']);
/** Items sent to the site at once (worker/routes/sync.js, PUSH_MAX). */
export const PUSH_MAX = 100;
/** The longest an item's JSON may be, as the site takes it (worker/routes/sync.js, BODY_MAX). */
export const BODY_MAX = Object.freeze({ notes: 64_000, marks: 1_000, records: 1_000_000, settings: 8_000 });
/** The bodies of one sending together: under the site's POST_MAX, with room for the rest of the request. */
export const SEND_MAX = 1_500_000;

/**
 * The feature records that are the reader's own work, by key: a reading plan
 * and the log of chapters read, memory verses, study projects, the board,
 * card templates, ink, and what the guide was taught. Each syncs whole: of
 * two devices' changes to one, the later replaces the other. The rest of the
 * records are about the device (which panes are open, voices it has, what it
 * has been offered) and stay on it.
 */
export const SYNCED_RECORDS = Object.freeze(['plan', 'reading', 'memory', 'projects', 'board', 'cards', 'ink', 'guide']);

/**
 * The settings that are the reader's taste in reading, and go with them:
 * how the text is set and marked. Not the sizes, which suit a screen; not
 * the place being read or the translation, which another device may be
 * reading elsewhere or not have; not the interface's language, which takes
 * a restart; not the arrangement of panes and bars.
 */
export const SYNCED_SETTINGS = Object.freeze(['theme', 'accent', 'layout', 'readingFont', 'highlight', 'markNames', 'strongsMode', 'interlinear', 'headings', 'xrefs']);
/** The id of the one settings item. */
export const SETTINGS_ID = 'reader';

/** The synced settings out of all of them. @param {Record<string, unknown>} settings */
export function readerSettings(settings) {
  return Object.fromEntries(SYNCED_SETTINGS.filter((key) => key in settings).map((key) => [key, settings[key]]));
}

/** @param {string} kind @param {string} id */
export const keyOf = (kind, id) => `${kind}:${id}`;

/**
 * When an item that has no row was last changed, from what it says of
 * itself: a note's `updated`, else `created`; 1 for one that says neither,
 * so anything dated wins over it.
 * @param {{ updated?: string, created?: string }} record
 */
export function ageOf(record) {
  const at = Date.parse(record.updated ?? record.created ?? '');
  return Number.isFinite(at) && at > 0 ? at : 1;
}

/**
 * The rows a device starts with when a member first syncs on it (or another
 * member signs in on it): every item it holds, to be sent. What it had
 * deleted before is forgotten: a deletion made for one account is not
 * another's.
 *
 * Of the device's and the account's the later is kept. When an item was
 * changed is its row's time, for one changed since this store kept rows; a
 * note's own `updated` otherwise; and for a record from before that, which
 * says nothing of when, time 1, so where the account already has one the
 * account's is kept and the device takes it. The settings go as time 1 too,
 * and not at all while they are still as the app came: a new device does
 * not replace the account's with defaults.
 * @param {{ notes: Map<string, object>, marks: Map<string, object>, records: Map<string, object>, settings: Map<string, object> }} held
 * @param {Map<string, Row>} rows  as they were
 * @param {{ settingsUntouched?: boolean }} [options]
 * @returns {Row[]}
 */
export function seed(held, rows, { settingsUntouched = false } = {}) {
  const out = [];
  for (const kind of KINDS) {
    if (kind === 'settings' && settingsUntouched) continue;
    for (const record of held[kind].values()) {
      const key = keyOf(kind, record.id);
      const was = rows.get(key);
      out.push({ key, kind, id: record.id, changed: was && !was.deleted && kind !== 'settings' ? was.changed : ageOf(record), deleted: false, dirty: true });
    }
  }
  return out;
}

/**
 * What to do with the items the site sent: those newer than what is here are
 * written or removed; the rest are left. An item changed at the very same
 * moment on both sides is the site's, so every device ends with the same.
 * @param {Item[]} items @param {Map<string, Row>} rows
 * @returns {{ put: { kind: string, record: object, changed: number }[], remove: { kind: string, id: string, changed: number }[] }}
 */
export function incoming(items, rows) {
  const put = [];
  const remove = [];
  for (const item of items) {
    if (!KINDS.includes(item.kind)) continue;
    const row = rows.get(keyOf(item.kind, item.id));
    if (row && (row.changed > item.changed || (row.changed === item.changed && !row.dirty && row.deleted === item.deleted))) continue;
    if (item.deleted) remove.push({ kind: item.kind, id: item.id, changed: item.changed });
    else if (item.body && typeof item.body === 'object') put.push({ kind: item.kind, record: item.body, changed: item.changed });
  }
  return { put, remove };
}

/**
 * The next items to send: the oldest changes first, at most PUSH_MAX and
 * SEND_MAX characters together. A row that says an item is here when it is
 * not (a write that failed half way) is sent as gone. An item longer than
 * the site takes of its kind is not sent, and is named in `tooLarge`: the
 * rest go without it.
 * @param {Row[]} rows
 * @param {{ notes: Map<string, object>, marks: Map<string, object>, records: Map<string, object>, settings: Map<string, object> }} held
 * @returns {{ items: { kind: string, id: string, changed: number, deleted: boolean, body: object | null }[], tooLarge: { kind: string, id: string, size: number }[] }}
 */
export function outgoing(rows, held) {
  const items = [];
  const tooLarge = [];
  let size = 0;
  for (const row of rows.filter((r) => r.dirty && KINDS.includes(r.kind)).sort((a, b) => a.changed - b.changed)) {
    const record = row.deleted ? null : held[row.kind].get(row.id) ?? null;
    const length = record === null ? 0 : JSON.stringify(record).length;
    if (length > BODY_MAX[row.kind]) { tooLarge.push({ kind: row.kind, id: row.id, size: length }); continue; }
    if (items.length && (items.length === PUSH_MAX || size + length > SEND_MAX)) continue;
    size += length;
    items.push({ kind: row.kind, id: row.id, changed: row.changed, deleted: record === null, body: record });
  }
  return { items, tooLarge };
}

/**
 * @typedef {{ key: string, kind: string, id: string, changed: number, deleted: boolean, dirty: boolean }} Row
 * @typedef {{ kind: string, id: string, changed: number, deleted: boolean, body: object | null, rev: number }} Item
 */
