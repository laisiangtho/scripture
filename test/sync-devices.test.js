/**
 * Two devices and the real Worker: the app's own notes service, account
 * service and sync engine on each, a store in memory that keeps the sync
 * rows as services/store.js does, and the site's routes against the real
 * schema. What a reader would see on each device after each has synced.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAccount } from '../app/services/account.js';
import { createAnnotations } from '../app/services/annotations.js';
import { createSync } from '../app/services/sync.js';
import { incoming, keyOf, outgoing, seed } from '../app/core/sync.js';
import worker from '../worker/index.js';
import { memberFor } from '../worker/routes/auth.js';
import { startSession } from '../worker/lib/session.js';
import { d1 } from './d1.js';
import { category } from './helpers.js';

const SITE = 'https://beta.laisiangtho.com';
const files = { fetch: async () => new Response('page') };

/** A clock every device and the test share, so "later" is said, not waited for. */
let clock = Date.now() - 3_600_000;
const tick = (ms = 1000) => { clock += ms; return clock; };

/** services/store.js's notes, marks and sync rows, in memory. */
function memoryStore() {
  const data = { notes: new Map(), marks: new Map() };
  const rows = new Map();
  let state = null;
  const changed = (kind, id, deleted) => rows.set(keyOf(kind, id), { key: keyOf(kind, id), kind, id, changed: clock, deleted, dirty: true });
  return {
    annotations: async () => ({ notes: [...data.notes.values()], marks: [...data.marks.values()] }),
    putAnnotation: async (kind, record) => { data[kind].set(record.id, record); changed(kind, record.id, false); },
    deleteAnnotation: async (kind, id) => { data[kind].delete(id); changed(kind, id, true); },
    replaceAnnotations: async (kind, { remove = [], put = [] }) => {
      for (const id of remove) { data[kind].delete(id); changed(kind, id, true); }
      for (const record of put) { data[kind].set(record.id, record); changed(kind, record.id, false); }
    },
    mergeAnnotations: async ({ notes = [], marks = [] }) => {
      for (const n of notes) { data.notes.set(n.id, n); changed('notes', n.id, false); }
      for (const m of marks) { data.marks.set(m.id, m); changed('marks', m.id, false); }
    },
    syncRows: async () => ({ rows: [...rows.values()].map((r) => ({ ...r })), state: state && { ...state } }),
    putSyncState: async (next) => { state = { key: '#state', ...next }; },
    resetSync: async (list, next) => { rows.clear(); for (const r of list) rows.set(r.key, { ...r }); state = { key: '#state', ...next }; },
    applySynced: async ({ put = [], remove = [] }) => {
      for (const { kind, record, changed: at } of put) { data[kind].set(record.id, record); rows.set(keyOf(kind, record.id), { key: keyOf(kind, record.id), kind, id: record.id, changed: at, deleted: false, dirty: false }); }
      for (const { kind, id, changed: at } of remove) { data[kind].delete(id); rows.set(keyOf(kind, id), { key: keyOf(kind, id), kind, id, changed: at, deleted: true, dirty: false }); }
    },
    settleSynced: async (sent) => {
      for (const { kind, id, changed: at } of sent) { const r = rows.get(keyOf(kind, id)); if (r && r.dirty && r.changed === at) r.dirty = false; }
    },
    rows,
  };
}

async function world() {
  const env = { APP: d1(), ASSETS: files, ENV_NAME: 'beta' };
  const cookies = {};
  const ids = {};
  for (const who of ['ana', 'ben']) {
    ids[who] = await memberFor(env, 'google', { id: `g-${who}`, name: who, email: `${who}@example.com`, avatar: null }, null);
    cookies[who] = (await startSession(env, ids[who])).split(';')[0];
  }
  /** A device: nobody signed in until `signIn`. */
  async function device() {
    let cookie = null;
    let online = true;
    const store = memoryStore();
    const annotations = await createAnnotations({ store, category });
    const account = createAccount({
      apiBase: SITE,
      fetch: async (url, init = {}) => {
        if (!online) throw new TypeError('Failed to fetch');
        return worker.fetch(new Request(url, { ...init, headers: { ...init.headers, origin: SITE, ...(cookie ? { cookie } : {}) } }), env);
      },
    });
    // The engine's own timers never fire here: every run is asked for.
    const sync = createSync({ store, annotations, account, now: () => clock, timers: { set: () => 1, clear: () => {} } });
    return {
      store, annotations, account, sync,
      /** Signs in and waits for the run that follows. */
      async signIn(who) { cookie = cookies[who]; await account.refresh(); await sync.run(); },
      async signOut() { cookie = null; await account.refresh(); },
      network(on) { online = on; },
      notes: () => annotations.allNotes().map((n) => n.text).sort(),
      marks: () => annotations.allMarks().map((m) => `${m.id}${m.colour ? `:${m.colour}` : ''}`).sort(),
    };
  }
  const onSite = (who) => env.APP.raw.prepare('SELECT kind, id, deleted FROM sync_items WHERE user_id = ? ORDER BY rev').all(ids[who]).map((r) => `${r.kind}:${r.id}${r.deleted ? ' gone' : ''}`);
  return { env, ids, device, onSite };
}

const john = { book: 43, chapter: 3 };

test('two devices with notes of their own become one set when the member signs in on both', async () => {
  const { device, onSite } = await world();
  const phone = await device();
  const tablet = await device();
  tick(); await phone.annotations.saveNote({ ...john, verse: 16, text: 'from the phone' });
  tick(); await phone.annotations.markWith(43, 3, 16, 'yellow');
  tick(); await tablet.annotations.saveNote({ ...john, verse: 17, text: 'from the tablet' });

  await phone.signIn('ana');
  assert.equal(phone.sync.state.status, 'idle');
  assert.equal(onSite('ana').length, 2);
  await tablet.signIn('ana');
  assert.deepEqual(tablet.notes(), ['from the phone', 'from the tablet']);
  assert.deepEqual(tablet.marks(), ['43.3.16:yellow']);
  // The phone hears of the tablet's at its next run.
  assert.deepEqual(phone.notes(), ['from the phone']);
  await phone.sync.run();
  assert.deepEqual(phone.notes(), ['from the phone', 'from the tablet']);
  assert.equal(phone.sync.state.at, clock);
  // Nothing is left to send, and a run with nothing new changes nothing.
  assert.equal([...phone.store.rows.values()].filter((r) => r.dirty).length, 0);
  const before = onSite('ana');
  await phone.sync.run(); await tablet.sync.run();
  assert.deepEqual(onSite('ana'), before);
});

test('one note edited on both: the later edit is on both, whichever syncs first', async () => {
  const { device } = await world();
  const phone = await device();
  const tablet = await device();
  tick(); const note = await phone.annotations.saveNote({ ...john, verse: 16, text: 'first' });
  await phone.signIn('ana'); await tablet.signIn('ana');
  assert.deepEqual(tablet.notes(), ['first']);

  tick(); await tablet.annotations.saveNote({ ...note, text: 'the tablet, earlier' });
  tick(); await phone.annotations.saveNote({ ...note, text: 'the phone, later' });
  // The later one reaches the site first; the earlier arrives after and loses.
  await phone.sync.run(); await tablet.sync.run();
  assert.deepEqual(tablet.notes(), ['the phone, later']);
  await phone.sync.run();
  assert.deepEqual(phone.notes(), ['the phone, later']);

  // And the other way about: the earlier one first.
  tick(); await phone.annotations.saveNote({ ...note, text: 'phone, earlier' });
  tick(); await tablet.annotations.saveNote({ ...note, text: 'tablet, later' });
  await phone.sync.run(); await tablet.sync.run(); await phone.sync.run();
  assert.deepEqual([phone.notes(), tablet.notes()], [['tablet, later'], ['tablet, later']]);
});

test('deleted on one device, gone from the other; a colour changed on one is the colour on both', async () => {
  const { device, onSite } = await world();
  const phone = await device();
  const tablet = await device();
  tick(); const note = await phone.annotations.saveNote({ ...john, verse: 16, text: 'to be deleted' });
  tick(); await phone.annotations.markWith(43, 3, 16, 'yellow');
  tick(); await phone.annotations.markWith(43, 3, 18, null);
  await phone.signIn('ana'); await tablet.signIn('ana');
  assert.deepEqual(tablet.marks(), ['43.3.16:yellow', '43.3.18']);

  tick(); await tablet.annotations.deleteNote(note.id);
  tick(); await tablet.annotations.markWith(43, 3, 16, 'green');
  tick(); await tablet.annotations.toggleMark(43, 3, 18);
  await tablet.sync.run(); await phone.sync.run();
  assert.deepEqual(phone.notes(), []);
  assert.deepEqual(phone.marks(), ['43.3.16:green']);
  assert.ok(onSite('ana').includes(`notes:${note.id} gone`));

  // A device that had been away, with an older edit of the deleted note, does not bring it back.
  const old = await device();
  clock -= 60_000;
  await old.annotations.saveNote({ ...note, text: 'an old edit' });
  clock += 60_000;
  await old.signIn('ana');
  assert.deepEqual(old.notes(), []);
});

test('without the network the changes wait, are counted, and go when it is back', async () => {
  const { device, onSite } = await world();
  const phone = await device();
  await phone.signIn('ana');
  phone.network(false);
  tick(); await phone.annotations.saveNote({ ...john, verse: 1, text: 'written on a plane' });
  tick(); await phone.annotations.markWith(43, 3, 1, 'blue');
  await phone.sync.run();
  assert.equal(phone.sync.state.status, 'failed');
  assert.equal(phone.sync.state.waiting, 2);
  assert.deepEqual(onSite('ana'), []);
  phone.network(true);
  await phone.sync.run();
  assert.deepEqual([phone.sync.state.status, phone.sync.state.waiting, phone.sync.state.error], ['idle', 0, null]);
  assert.equal(onSite('ana').length, 2);
});

test('signed out, nothing is sent; what was written meanwhile goes at the next sign-in', async () => {
  const { device, onSite } = await world();
  const phone = await device();
  await phone.signIn('ana');
  await phone.signOut();
  assert.equal(phone.sync.state.status, 'off');
  tick(); await phone.annotations.saveNote({ ...john, verse: 2, text: 'while signed out' });
  await phone.sync.run();
  assert.deepEqual(onSite('ana'), []);
  assert.deepEqual(phone.notes(), ['while signed out'], 'signing out keeps what is on the device');
  await phone.signIn('ana');
  assert.equal(onSite('ana').length, 1);
});

test('another member on the same device: the device’s notes join theirs, and its old deletions are not theirs', async () => {
  const { device, onSite } = await world();
  const bens = await device();
  tick(); await bens.annotations.markWith(43, 3, 16, 'red');
  await bens.signIn('ben');

  const shared = await device();
  tick(); await shared.annotations.markWith(43, 3, 16, 'yellow');
  tick(); await shared.annotations.saveNote({ ...john, verse: 5, text: 'on the shared tablet' });
  await shared.signIn('ana');
  tick(); await shared.annotations.toggleMark(43, 3, 16);
  await shared.sync.run();
  assert.ok(onSite('ana').includes('marks:43.3.16 gone'));

  // Ben signs in on it, later: his red mark is not deleted by what Ana deleted.
  await shared.signOut();
  tick();
  await shared.signIn('ben');
  assert.deepEqual(shared.marks(), ['43.3.16:red']);
  assert.deepEqual(shared.notes(), ['on the shared tablet']);
  assert.deepEqual(onSite('ben'), ['marks:43.3.16', expectNote(onSite('ben'))]);
  await bens.sync.run();
  assert.deepEqual(bens.notes(), ['on the shared tablet']);
});
const expectNote = (list) => list.find((x) => x.startsWith('notes:'));

test('an owner signed in as a test account: the device’s notes are not handed to it', async () => {
  const { env, ids, device, onSite } = await world();
  const phone = await device();
  tick(); await phone.annotations.saveNote({ ...john, verse: 16, text: 'the owner’s own' });
  await phone.signIn('ana');
  assert.equal(onSite('ana').length, 1);
  // Ana's session now acts as Ben (worker/routes/members.js does this for a test account).
  env.APP.raw.prepare('UPDATE sessions SET user_id = ?, acting_from = ? WHERE user_id = ?').run(ids.ben, ids.ana, ids.ana);
  await phone.account.refresh();
  assert.ok(phone.account.member.acting, 'the site says who is acting');
  tick(); await phone.annotations.saveNote({ ...john, verse: 17, text: 'written while acting' });
  await phone.sync.run();
  assert.equal(phone.sync.state.status, 'off');
  assert.deepEqual(onSite('ben'), []);
});

test('an item this build cannot read is left out, and the rest arrive', async () => {
  const { env, ids, device } = await world();
  const insert = env.APP.raw.prepare('INSERT INTO sync_items (user_id, kind, id, body, changed_at, deleted, rev) VALUES (?, ?, ?, ?, ?, 0, ?)');
  insert.run(ids.ana, 'notes', 'n-new', JSON.stringify({ id: 'n-new', book: 99, chapter: 1, text: 'a book this build has not' }), clock, 1);
  insert.run(ids.ana, 'notes', 'n-ok', JSON.stringify({ id: 'n-ok', book: 43, chapter: 3, verse: 16, text: 'fine', created: '2026-12-01T00:00:00.000Z', updated: '2026-12-01T00:00:00.000Z' }), clock, 2);
  const phone = await device();
  await phone.signIn('ana');
  assert.deepEqual(phone.notes(), ['fine']);
  assert.equal(phone.sync.state.status, 'idle');
});

// ---- the rules by themselves (app/core/sync.js) -------------------------------

test('rules: a first run sends everything held and forgets old deletions', () => {
  const rows = new Map([
    ['notes:a', { key: 'notes:a', kind: 'notes', id: 'a', changed: 500, deleted: false, dirty: false }],
    ['marks:1.1.1', { key: 'marks:1.1.1', kind: 'marks', id: '1.1.1', changed: 900, deleted: true, dirty: true }],
  ]);
  const out = seed({ notes: [{ id: 'a', updated: '2026-01-01T00:00:00.000Z' }, { id: 'b', created: '2026-02-01T00:00:00.000Z' }, { id: 'c' }], marks: [] }, rows);
  assert.deepEqual(out.map((r) => [r.key, r.changed, r.dirty, r.deleted]), [
    ['notes:a', 500, true, false],
    ['notes:b', Date.parse('2026-02-01T00:00:00.000Z'), true, false],
    ['notes:c', 1, true, false],
  ]);
});

test('rules: what the site sends is taken when newer, left when older, and the site’s on a tie', () => {
  const row = (changed, dirty, deleted = false) => ({ key: 'notes:a', kind: 'notes', id: 'a', changed, deleted, dirty });
  const item = (changed, deleted = false) => ({ kind: 'notes', id: 'a', changed, deleted, body: deleted ? null : { id: 'a' }, rev: 1 });
  const taken = (it, r) => { const c = incoming([it], new Map(r ? [['notes:a', r]] : [])); return c.put.length ? 'put' : c.remove.length ? 'remove' : 'left'; };
  assert.equal(taken(item(10), null), 'put');
  assert.equal(taken(item(10), row(5, true)), 'put');
  assert.equal(taken(item(10), row(20, true)), 'left');
  assert.equal(taken(item(10), row(10, false)), 'left', 'the very change this device already has');
  assert.equal(taken(item(10), row(10, true)), 'put', 'the same moment on both: the site’s');
  assert.equal(taken(item(10, true), row(5, false)), 'remove');
  assert.equal(taken(item(10, true), row(10, false)), 'remove', 'told gone at the moment it was last written');
  assert.deepEqual(incoming([{ kind: 'settings', id: 'x', changed: 1, deleted: false, body: {}, rev: 1 }], new Map()), { put: [], remove: [] });
});

test('rules: what is sent is the oldest changes first, a hundred at a time, a missing item as gone', () => {
  const rows = Array.from({ length: 130 }, (_, i) => ({ key: `notes:n${i}`, kind: 'notes', id: `n${i}`, changed: 1000 - i, deleted: false, dirty: i !== 0 }));
  const held = { notes: new Map(rows.slice(2).map((r) => [r.id, { id: r.id }])), marks: new Map() };
  const out = outgoing(rows, held);
  assert.equal(out.length, 100);
  assert.equal(out[0].id, 'n129');
  assert.ok(!out.some((i) => i.id === 'n0'), 'not dirty, not sent');
  assert.deepEqual(outgoing([rows[1]], held), [{ kind: 'notes', id: 'n1', changed: 999, deleted: true, body: null }]);
});
