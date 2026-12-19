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
import { createRecords } from '../app/services/records.js';
import { createSync } from '../app/services/sync.js';
import { BODY_MAX, SYNCED_RECORDS, incoming, keyOf, outgoing, readerSettings, seed } from '../app/core/sync.js';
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

/** services/store.js's notes, marks, records and sync rows, in memory. */
function memoryStore() {
  const data = { notes: new Map(), marks: new Map(), records: new Map() };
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
    records: async () => Object.fromEntries([...data.records.values()].map(({ id, value }) => [id, value])),
    putRecord: async (id, value) => { data.records.set(id, { id, value }); if (SYNCED_RECORDS.includes(id)) changed('records', id, false); },
    deleteRecord: async (id) => { data.records.delete(id); if (SYNCED_RECORDS.includes(id)) changed('records', id, true); },
    touchSync: async (kind, id, deleted = false) => { changed(kind, id, deleted); },
    syncRows: async () => ({ rows: [...rows.values()].map((r) => ({ ...r })), state: state && { ...state } }),
    putSyncState: async (next) => { state = { key: '#state', ...next }; },
    resetSync: async (list, next) => { rows.clear(); for (const r of list) rows.set(r.key, { ...r }); state = { key: '#state', ...next }; },
    applySynced: async ({ put = [], remove = [] }) => {
      for (const { kind, record, changed: at } of put) { if (kind !== 'settings') data[kind].set(record.id, record); rows.set(keyOf(kind, record.id), { key: keyOf(kind, record.id), kind, id: record.id, changed: at, deleted: false, dirty: false }); }
      for (const { kind, id, changed: at } of remove) { if (kind !== 'settings') data[kind].delete(id); rows.set(keyOf(kind, id), { key: keyOf(kind, id), kind, id, changed: at, deleted: true, dirty: false }); }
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
    const records = await createRecords({ store });
    // The reader's settings, as boot.js hands them to the engine.
    const DEFAULTS = { theme: 'system', markNames: {} };
    let values = { ...DEFAULTS };
    const heard = [];
    const settings = {
      held: () => readerSettings(values),
      untouched: () => JSON.stringify(values) === JSON.stringify(DEFAULTS),
      read: (sent) => (sent && typeof sent === 'object' && ['system', 'dark', 'light'].includes(sent.theme ?? 'system') ? readerSettings(sent) : null),
      apply: (sent) => { values = { ...values, ...sent }; },
      onChange: (fn) => heard.push(fn),
      /** The reader changes one. */
      set: async (change) => { values = { ...values, ...change }; for (const fn of heard) fn(); await new Promise((r) => setImmediate(r)); },
      get values() { return values; },
    };
    const account = createAccount({
      apiBase: SITE,
      fetch: async (url, init = {}) => {
        if (!online) throw new TypeError('Failed to fetch');
        return worker.fetch(new Request(url, { ...init, headers: { ...init.headers, origin: SITE, ...(cookie ? { cookie } : {}) } }), env);
      },
    });
    // The engine's own timers never fire here: every run is asked for.
    const sync = createSync({ store, annotations, records, settings, account, now: () => clock, timers: { set: () => 1, clear: () => {} } });
    return {
      store, annotations, records, settings, account, sync,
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

test('a reading plan, memory verses and the rest: the record made on one device is on the other, the later one whole', async () => {
  const { device, onSite } = await world();
  const phone = await device();
  const tablet = await device();
  tick(); await phone.records.save('plan', { id: 'year', start: '2026-12-01', read: { 1: true } });
  tick(); await phone.records.save('memory', { cards: [{ ref: '43.3.16' }] });
  tick(); await phone.records.save('library', { source: 'all' });
  await phone.signIn('ana'); await tablet.signIn('ana');
  assert.deepEqual(tablet.records.get('plan').read, { 1: true });
  assert.deepEqual(tablet.records.get('memory'), { cards: [{ ref: '43.3.16' }] });
  assert.equal(tablet.records.get('library', null), null, 'what is about the device stays on it');
  assert.deepEqual(onSite('ana'), ['records:plan', 'records:memory']);

  // A feature that keeps a copy is told, and told it came from elsewhere.
  const heard = [];
  phone.records.on('change', ({ detail }) => heard.push(detail));
  tick(); await tablet.records.save('plan', { id: 'year', start: '2026-12-01', read: { 1: true, 2: true } });
  await tablet.sync.run(); await phone.sync.run();
  assert.deepEqual(phone.records.get('plan').read, { 1: true, 2: true });
  assert.deepEqual(heard, [{ key: 'plan', remote: true }]);

  // Both change the same record before syncing: the later whole record is the one on both.
  tick(); await phone.records.save('plan', { id: 'year', start: '2026-12-01', read: { 1: true, 2: true, 3: true } });
  tick(); await tablet.records.save('plan', { id: 'year', start: '2026-12-01', read: { 1: true, 2: true, 9: true } });
  await phone.sync.run(); await tablet.sync.run(); await phone.sync.run();
  assert.deepEqual(phone.records.get('plan').read, { 1: true, 2: true, 9: true });
  assert.deepEqual(tablet.records.get('plan').read, { 1: true, 2: true, 9: true });

  // Stopped on one, gone from the other.
  tick(); await tablet.records.save('plan', null);
  await tablet.sync.run(); await phone.sync.run();
  assert.equal(phone.records.get('plan', null), null);
});

test('a record on both devices before either signs in: the later one is on both; with no times to go by, the account’s', async () => {
  const { device } = await world();
  const phone = await device();
  const tablet = await device();
  tick(); await phone.records.save('projects', { projects: ['the phone’s, earlier'] });
  tick(); await tablet.records.save('projects', { projects: ['the tablet’s, later'] });
  await phone.signIn('ana'); await tablet.signIn('ana'); await phone.sync.run();
  assert.deepEqual(phone.records.get('projects'), { projects: ['the tablet’s, later'] });
  assert.deepEqual(tablet.records.get('projects'), { projects: ['the tablet’s, later'] });

  // Records written before the app kept times (an older build): no row says when.
  const old = await device();
  const older = await device();
  await old.records.save('board', { cards: ['first to sign in'] });
  await older.records.save('board', { cards: ['second to sign in'] });
  old.store.rows.clear(); older.store.rows.clear();
  await old.signIn('ben'); await older.signIn('ben');
  assert.deepEqual(older.records.get('board'), { cards: ['first to sign in'] });
});

test('the reader’s settings go with them; a new device does not bring the account back to defaults', async () => {
  const { device, onSite } = await world();
  const phone = await device();
  await phone.settings.set({ theme: 'dark', markNames: { yellow: 'Promises' } });
  await phone.signIn('ana');
  assert.deepEqual(onSite('ana'), ['settings:reader']);
  const tablet = await device();
  await tablet.signIn('ana');
  assert.deepEqual(tablet.settings.values, { theme: 'dark', markNames: { yellow: 'Promises' } });
  await phone.sync.run();
  assert.equal(phone.settings.values.theme, 'dark', 'not put back by the new device');

  tick(); await tablet.settings.set({ theme: 'light' });
  await tablet.sync.run(); await phone.sync.run();
  assert.equal(phone.settings.values.theme, 'light');
  assert.deepEqual(phone.settings.values.markNames, { yellow: 'Promises' });
  // What this build cannot check is left, and the run is not a failure.
  tick(); await tablet.settings.set({ theme: 'sepia' });
  await tablet.sync.run(); await phone.sync.run();
  assert.equal(phone.settings.values.theme, 'light');
  assert.equal(phone.sync.state.status, 'idle');
});

test('a record too large for the site is said, and everything else goes', async () => {
  const { device, onSite } = await world();
  const phone = await device();
  await phone.signIn('ana');
  tick(); await phone.records.save('ink', { '43.3': 'x'.repeat(BODY_MAX.records) });
  tick(); await phone.annotations.saveNote({ ...john, verse: 3, text: 'still sent' });
  await phone.sync.run();
  assert.equal(phone.sync.state.status, 'idle');
  assert.deepEqual(phone.sync.state.tooLarge.map((i) => `${i.kind}:${i.id}`), ['records:ink']);
  assert.equal(onSite('ana').length, 1);
  // Made smaller, it goes, and is no longer said.
  tick(); await phone.records.save('ink', { '43.3': 'a few strokes' });
  await phone.sync.run();
  assert.deepEqual(phone.sync.state.tooLarge, []);
  assert.equal(onSite('ana').length, 2);
});

// ---- the rules by themselves (app/core/sync.js) -------------------------------

test('rules: a first run sends everything held and forgets old deletions', () => {
  const rows = new Map([
    ['notes:a', { key: 'notes:a', kind: 'notes', id: 'a', changed: 500, deleted: false, dirty: false }],
    ['marks:1.1.1', { key: 'marks:1.1.1', kind: 'marks', id: '1.1.1', changed: 900, deleted: true, dirty: true }],
  ]);
  const byId = (list) => new Map(list.map((r) => [r.id, r]));
  const held = {
    notes: byId([{ id: 'a', updated: '2026-01-01T00:00:00.000Z' }, { id: 'b', created: '2026-02-01T00:00:00.000Z' }, { id: 'c' }]),
    marks: new Map(), records: byId([{ id: 'plan', value: {} }]), settings: byId([{ id: 'reader', values: { theme: 'dark' } }]),
  };
  const out = seed(held, rows);
  assert.deepEqual(out.map((r) => [r.key, r.changed, r.dirty, r.deleted]), [
    ['notes:a', 500, true, false],
    ['notes:b', Date.parse('2026-02-01T00:00:00.000Z'), true, false],
    ['notes:c', 1, true, false],
    ['records:plan', 1, true, false],
    ['settings:reader', 1, true, false],
  ]);
  assert.ok(!seed(held, rows, { settingsUntouched: true }).some((r) => r.kind === 'settings'), 'settings as the app came are not sent');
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
  assert.deepEqual(incoming([{ kind: 'translations', id: 'x', changed: 1, deleted: false, body: {}, rev: 1 }], new Map()), { put: [], remove: [] });
});

test('rules: what is sent is the oldest changes first, a hundred at a time, a missing item as gone', () => {
  const rows = Array.from({ length: 130 }, (_, i) => ({ key: `notes:n${i}`, kind: 'notes', id: `n${i}`, changed: 1000 - i, deleted: false, dirty: i !== 0 }));
  const held = { notes: new Map(rows.slice(2).map((r) => [r.id, { id: r.id }])), marks: new Map(), records: new Map(), settings: new Map() };
  const out = outgoing(rows, held).items;
  assert.equal(out.length, 100);
  assert.equal(out[0].id, 'n129');
  assert.ok(!out.some((i) => i.id === 'n0'), 'not dirty, not sent');
  assert.deepEqual(outgoing([rows[1]], held).items, [{ kind: 'notes', id: 'n1', changed: 999, deleted: true, body: null }]);
  // Records as large as they come go a few at a time; one over the size is named and left.
  const big = (id, n, changed) => [{ key: `records:${id}`, kind: 'records', id, changed, deleted: false, dirty: true }, { id, value: 'x'.repeat(n) }];
  const three = [big('ink', 800_000, 1), big('board', 800_000, 2), big('projects', BODY_MAX.records + 1, 3), big('plan', 10, 4)];
  const sent = outgoing(three.map(([row]) => row), { notes: new Map(), marks: new Map(), settings: new Map(), records: new Map(three.map(([, record]) => [record.id, record])) });
  assert.deepEqual(sent.items.map((i) => i.id), ['ink', 'plan'], 'the second large one waits for the next sending');
  assert.deepEqual(sent.tooLarge.map((i) => i.id), ['projects']);
});
