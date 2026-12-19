/**
 * A signed-in reader's own material, kept the same on every device: notes,
 * bookmarks and highlights, the records features keep, and the reader's
 * settings (core/sync.js has the rules and says which, worker/routes/sync.js
 * the site's side, docs/sync.md the whole).
 *
 * One run: read what the site has that this device has not seen, write what
 * is newer than what is here; send what has changed here since the site was
 * last told; read once more, so the place in the site's changes is past this
 * device's own. A member's first run on a device sends everything the device
 * holds, so the two sets become one, as an import does.
 *
 * Runs when a member is there at the start, when one signs in, a few seconds
 * after anything of the reader's is changed, when the app comes back to the
 * front, and
 * when the network comes back. One at a time: a run asked for while another
 * is going follows it.
 *
 * Nothing is sent for a reader who is not signed in; their changes are still
 * recorded (services/store.js), so they are sent if they sign in later.
 */
import { SETTINGS_ID, SYNCED_RECORDS, incoming, outgoing, seed } from '../core/sync.js';

/** After a change, how long before it is sent: a note being typed is sent once. */
const AFTER_CHANGE = 3000;
/** Coming back to the front asks the site at most this often. */
const FRONT_EVERY = 60_000;
/** After a failure, when it is tried again without being asked. */
const RETRY = [15_000, 60_000, 300_000];

/**
 * @param {{
 *   store: import('./store.js').Store,
 *   annotations: Awaited<ReturnType<typeof import('./annotations.js').createAnnotations>>,
 *   account: ReturnType<typeof import('./account.js').createAccount>,
 *   records: Awaited<ReturnType<typeof import('./records.js').createRecords>>,
 *   settings: {
 *     held(): Record<string, unknown>,                 the reader's settings as they are (core/sync.js, readerSettings)
 *     untouched(): boolean,                            still as the app came
 *     read(values: unknown): Record<string, unknown> | null,   what the site sent, checked; null if this build cannot read it
 *     apply(values: Record<string, unknown>): void,
 *     onChange(fn: () => void): void,                  the reader changed one of them
 *   },
 *   now?: () => number,
 *   timers?: { set: typeof setTimeout, clear: typeof clearTimeout },
 * }} deps
 */
export function createSync({ store, annotations, account, records, settings, now = Date.now, timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t) } }) {
  /** @type {{ status: 'off'|'idle'|'syncing'|'failed', at: number|null, error: string|null, waiting: number, tooLarge: { kind: string, id: string, size: number }[] }} */
  let state = { status: 'off', at: null, error: null, waiting: 0, tooLarge: [] };
  const listeners = new Set();
  let running = null;
  let again = false;
  let timer = null;
  let failures = 0;
  let lastFront = 0;
  /** A write that comes from the site is not a change to send. */
  let applying = false;
  /** The member last synced for in this session. */
  let seen = null;

  /**
   * The member whose own this device's notes are: the one signed in, but not
   * a test account an owner is signed in as for a look (docs/accounts.md),
   * which would be handed the owner's notes and hand back its own.
   */
  const who = () => (account.member && !account.member.acting ? account.member : null);

  const tell = (next) => {
    state = { ...state, ...next };
    for (const fn of listeners) fn(state);
  };
  const later = (ms) => {
    if (timer) timers.clear(timer);
    timer = timers.set(() => { timer = null; run().catch(() => {}); }, ms);
  };

  /** Items too long for the site to take, as last found: said on the Account page, the rest sent without them. */
  let tooLarge = [];

  /** Everything of the reader's this device holds, by kind and id, as it is sent. */
  const held = () => ({
    ...annotations.held(),
    records: new Map(SYNCED_RECORDS.filter((key) => records.get(key, null) !== null).map((key) => [key, { id: key, value: records.get(key) }])),
    settings: new Map([[SETTINGS_ID, { id: SETTINGS_ID, values: settings.held() }]]),
  });

  /**
   * What the site sent, as this build reads it: a note or mark it cannot
   * read (a newer app's), a record it does not sync, settings it cannot
   * check are left out, and the rest arrive.
   * @param {ReturnType<typeof incoming>} change
   */
  function readable({ put, remove }) {
    const out = [];
    for (const item of put) {
      if (item.kind === 'notes' || item.kind === 'marks') {
        const record = annotations.readRemote(item.kind, item.record);
        if (record) out.push({ ...item, record });
      } else if (item.kind === 'records') {
        if (SYNCED_RECORDS.includes(item.record.id) && 'value' in item.record) out.push({ ...item, record: { id: item.record.id, value: item.record.value } });
      } else if (item.kind === 'settings' && item.record.id === SETTINGS_ID) {
        const values = settings.read(item.record.values);
        if (values) out.push({ ...item, record: { id: SETTINGS_ID, values } });
      }
    }
    return { put: out, remove: remove.filter((r) => r.kind !== 'settings' && (r.kind !== 'records' || SYNCED_RECORDS.includes(r.id))) };
  }

  /** One page after another of what the site has past `rev`; the rev reached. */
  async function pull(user, rev) {
    for (;;) {
      const page = await account.sync.pull(rev);
      if (who()?.id !== user) throw new Error('signed out');
      const { rows } = await store.syncRows();
      const change = readable(incoming(page.items, new Map(rows.map((r) => [r.key, r]))));
      if (change.put.length || change.remove.length) {
        applying = true;
        try {
          // The store first, all of it or none; then memory, then the screen.
          await store.applySynced(change);
          annotations.adoptRemote(change);
          records.adoptRemote(change);
          const set = change.put.find((p) => p.kind === 'settings');
          if (set) settings.apply(set.record.values);
        } finally {
          applying = false;
        }
      }
      rev = page.rev;
      await store.putSyncState({ user, rev, at: state.at });
      if (!page.more) return rev;
    }
  }

  /** What has changed here, sent a list at a time; whether anything was. */
  async function push(user) {
    let sent = false;
    for (;;) {
      const { rows } = await store.syncRows();
      const { items, tooLarge: over } = outgoing(rows, held());
      tooLarge = over;
      if (!items.length) return sent;
      await account.sync.push(items);
      if (who()?.id !== user) throw new Error('signed out');
      await store.settleSynced(items);
      sent = true;
    }
  }

  async function once() {
    const member = who();
    if (!member) { tell({ status: 'off', error: null, waiting: 0, tooLarge: [] }); return; }
    seen = member.id;
    tell({ status: 'syncing', error: null });
    let { rows, state: place } = await store.syncRows();
    if (!place || place.user !== member.id) {
      // This member's first run here: everything held is theirs to send.
      place = { user: member.id, rev: 0, at: null };
      await store.resetSync(seed(held(), new Map(rows.map((r) => [r.key, r])), { settingsUntouched: settings.untouched() }), place);
    }
    let rev = await pull(member.id, place.rev);
    if (await push(member.id)) rev = await pull(member.id, rev);
    const at = now();
    await store.putSyncState({ user: member.id, rev, at });
    failures = 0;
    tell({ status: 'idle', at, error: null, waiting: 0, tooLarge });
  }

  /**
   * Sync now. Resolves when it has, or has failed (the reason is in the
   * state, and it is tried again by itself); never rejects for the network.
   */
  function run() {
    if (running) { again = true; return running; }
    if (timer) { timers.clear(timer); timer = null; }
    running = (async () => {
      try {
        await once();
      } catch (err) {
        // No site, a site that does not sync yet (an older Worker), or signed
        // out on the way: nothing to try again for.
        if (err?.code === 'unavailable' || err?.code === 'not_found' || !who()) {
          tell({ status: 'off', error: null });
        } else {
          failures += 1;
          const { rows } = await store.syncRows().catch(() => ({ rows: [] }));
          tell({ status: 'failed', error: String(err?.message ?? err), waiting: rows.filter((r) => r.dirty).length });
          later(RETRY[Math.min(failures, RETRY.length) - 1]);
        }
      } finally {
        running = null;
        if (again) { again = false; later(0); }
      }
    })();
    return running;
  }

  // Every change is recorded where it is written (services/store.js); these
  // only say when to send. The settings have no store of their own there, so
  // their change is recorded from here, signed in or not.
  annotations.on('change', () => {
    if (applying || !who()) return;
    later(AFTER_CHANGE);
  });
  records.on('change', ({ detail }) => {
    if (applying || detail?.remote || !who()) return;
    if (detail?.key === null || SYNCED_RECORDS.includes(detail?.key)) later(AFTER_CHANGE);
  });
  settings.onChange(() => {
    if (applying) return;
    store.touchSync('settings', SETTINGS_ID).then(() => { if (who()) later(AFTER_CHANGE); }).catch(() => {});
  });
  // The account says who is there after every look at the site, not only
  // when it changes: a run for a member newly there, otherwise as coming
  // back to the front is.
  account.onChange(() => {
    const member = who();
    if (!member) {
      seen = null;
      if (timer) { timers.clear(timer); timer = null; }
      tell({ status: 'off', at: null, error: null, waiting: 0, tooLarge: [] });
    } else if (member.id !== seen) {
      run().catch(() => {});
    }
  });

  return {
    get state() { return state; },
    /** @param {(state: typeof state) => void} fn */
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    run,
    /** The app is in front again, or the network is back. */
    wake() {
      if (!who() || running) return;
      if (state.status !== 'failed' && now() - lastFront < FRONT_EVERY) return;
      lastFront = now();
      run().catch(() => {});
    },
  };
}
