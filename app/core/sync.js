/**
 * Keeping a reader's notes, bookmarks and highlights the same on every device
 * they sign in on: the rules, with nothing of the network or the database in
 * them (services/sync.js does the fetching and the writing; docs/sync.md).
 *
 * Every item that has been changed on this device since syncing began, or
 * learned from the site, has a row:
 *
 *   { key, kind, id, changed, deleted, dirty }
 *
 *   kind     'notes' or 'marks': the store the item is in
 *   changed  when it was last changed, in milliseconds
 *   deleted  the item is gone; the row stays, so the other devices are told
 *   dirty    the site has not been told of this change yet
 *
 * Of two changes to one item the later is kept, here as on the site.
 */

export const KINDS = Object.freeze(['notes', 'marks']);
/** Items sent to the site at once (worker/routes/sync.js, PUSH_MAX). */
export const PUSH_MAX = 100;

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
 * @param {{ notes: object[], marks: object[] }} held
 * @param {Map<string, Row>} rows  as they were
 * @returns {Row[]}
 */
export function seed(held, rows) {
  const out = [];
  for (const kind of KINDS) {
    for (const record of held[kind]) {
      const key = keyOf(kind, record.id);
      const was = rows.get(key);
      out.push({ key, kind, id: record.id, changed: was && !was.deleted ? was.changed : ageOf(record), deleted: false, dirty: true });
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
 * The next items to send: the oldest changes first, at most PUSH_MAX. A row
 * that says an item is here when it is not (a write that failed half way) is
 * sent as gone.
 * @param {Row[]} rows @param {{ notes: Map<string, object>, marks: Map<string, object> }} held
 * @returns {{ kind: string, id: string, changed: number, deleted: boolean, body: object | null }[]}
 */
export function outgoing(rows, held) {
  return rows.filter((row) => row.dirty && KINDS.includes(row.kind))
    .sort((a, b) => a.changed - b.changed)
    .slice(0, PUSH_MAX)
    .map((row) => {
      const record = row.deleted ? null : held[row.kind].get(row.id) ?? null;
      return { kind: row.kind, id: row.id, changed: row.changed, deleted: record === null, body: record };
    });
}

/**
 * @typedef {{ key: string, kind: string, id: string, changed: number, deleted: boolean, dirty: boolean }} Row
 * @typedef {{ kind: string, id: string, changed: number, deleted: boolean, body: object | null, rev: number }} Item
 */
