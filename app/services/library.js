/**
 * Library: catalog state, update checks, install / update / remove.
 *
 * Catalog precedence: stored remote catalog → bundled seed. The bundled seed is
 * reported as such (origin: 'bundled') so the UI can say it may be outdated.
 *
 * Events (EventTarget): 'change' after catalog or installed set changes,
 * 'progress' with { identify, phase, received }.
 */

import { compareCatalogs, parseCatalog, translationStatus } from '../core/catalog.js';
import { OVERLAY_KINDS, parseOverlayIndex } from '../core/overlay.js';
import { requestPersistence } from './store.js';

const HOUR = 3_600_000;

/**
 * @param {{ store: any, categoryRaw: unknown, config: any }} deps
 */
export function createLibrary({ store, categoryRaw, config }) {
  const events = new EventTarget();
  let catalog = null;
  let origin = null; // 'stored' | 'bundled'
  let fetchedAt = null;
  /** What the repository has to lay over its translations: kind → identify → index row. */
  let overlays = Object.fromEntries(OVERLAY_KINDS.map((kind) => [kind, new Map()]));
  let worker = null;
  let nextId = 1;
  const pending = new Map();

  async function load() {
    const stored = await store.getCatalog();
    if (stored) {
      catalog = parseCatalog(stored.raw, { source: 'stored book.json' });
      origin = 'stored';
      fetchedAt = stored.fetchedAt;
    } else {
      const raw = await fetchJson(config.bundledCatalogUrl, 'bundled book.json');
      catalog = parseCatalog(raw, { source: 'bundled book.json' });
      origin = 'bundled';
      fetchedAt = null;
    }
    const held = await store.getOverlayIndex();
    if (held) overlays = readOverlayIndexes(held);
  }

  const readOverlayIndexes = (raw) => Object.fromEntries(OVERLAY_KINDS.map((kind) => [kind, parseOverlayIndex(raw[kind], kind)]));
  const fileUrl = (path) => config.repoFileUrl.replace('{path}', path);

  /**
   * The overlay indexes, fetched with the catalog. They are part of what
   * the repository publishes, so a failure here is a failure of the check,
   * said by whoever asked for it; what was fetched before stays in use.
   */
  async function fetchOverlayIndexes() {
    const raw = Object.fromEntries(await Promise.all(OVERLAY_KINDS.map(async (kind) => (
      [kind, await fetchJson(fileUrl(`${kind}/index.json`), `${kind}/index.json`, { cache: 'no-cache' })]))));
    const read = readOverlayIndexes(raw);
    await store.putOverlayIndex(raw);
    overlays = read;
  }

  /** What can be laid over a translation: { strongs, refs }, each an index row or null. */
  function overlaysFor(identify) {
    return Object.fromEntries(OVERLAY_KINDS.map((kind) => [kind, overlays[kind].get(identify) ?? null]));
  }

  /**
   * @param {{ force?: boolean }} [options] force ignores updateCheckHours
   * @returns {Promise<{ checked: boolean, changed: boolean }>}
   */
  async function checkForUpdates({ force = false } = {}) {
    if (!force) {
      const fresh = config.updateCheckHours === 0 || (fetchedAt && Date.now() - Date.parse(fetchedAt) < config.updateCheckHours * HOUR);
      if (fresh) {
        // A device that fetched its catalog before there were overlays has
        // none on record: they are asked for now, not a day from now.
        if (config.updateCheckHours !== 0 && !(await store.getOverlayIndex())) { await fetchOverlayIndexes(); emit('change'); }
        return { checked: false, changed: false };
      }
    }
    const raw = await fetchJson(config.catalogUrl, 'remote book.json', { cache: 'no-cache' });
    const remote = parseCatalog(raw, { source: 'remote book.json', requireRemoteShape: true });
    const relation = compareCatalogs(origin === 'stored' ? catalog : null, remote);
    const now = new Date().toISOString();
    if (relation === 'older') {
      throw new Error(`remote book.json (version ${remote.version}) is older than the stored catalog (version ${catalog.version})`);
    }
    await store.putCatalog(raw, now); // also refreshes fetchedAt when unchanged
    catalog = remote;
    origin = 'stored';
    fetchedAt = now;
    emit('change');
    await fetchOverlayIndexes();
    emit('change');
    return { checked: true, changed: relation === 'newer' };
  }

  /**
   * Each row also says what can be laid over it (`overlays`), and a
   * translation whose overlay has a newer version in the repository is an
   * update like one whose file has.
   */
  async function status() {
    return translationStatus(catalog, await store.list()).map((row) => {
      const offered = row.entry ? overlaysFor(row.identify) : Object.fromEntries(OVERLAY_KINDS.map((kind) => [kind, null]));
      const stale = row.held && OVERLAY_KINDS.some((kind) => row.held.overlays?.[kind] && offered[kind] && offered[kind].version > row.held.overlays[kind].version);
      return { ...row, overlays: offered, state: row.state === 'installed' && stale ? 'update' : row.state };
    });
  }

  /**
   * @param {string} identify
   * @param {{ overlays?: string[] }} [options]  the kinds to lay over it. Left
   *        out: what it already has, and whatever else is offered that is not
   *        a draft. A draft (`review`) is only ever added by being asked for.
   */
  async function install(identify, { overlays: wanted = null } = {}) {
    const entry = catalog.get(identify);
    if (!entry) throw new Error(`${identify} is not in the catalog`);
    const list = await store.list();
    const firstInstall = list.length === 0;
    const held = list.find((row) => row.identify === identify)?.overlays ?? {};
    const offered = overlaysFor(identify);
    const kinds = wanted ?? OVERLAY_KINDS.filter((kind) => offered[kind] && (held[kind] || !offered[kind].review));
    for (const kind of kinds) if (!offered[kind]) throw new Error(`${identify}: nothing of the kind "${kind}" is published for it`);
    const url = config.translationUrl.replace('{identify}', encodeURIComponent(identify));
    const laid = Object.fromEntries(kinds.map((kind) => [kind, fileUrl(`${kind}/${encodeURIComponent(identify)}.json`)]));
    const result = await call({ type: 'install', identify, url, overlays: laid, category: categoryRaw }, identify);
    // Not fatal (the file is valid), but reported: the catalog and the file disagree,
    // so "update available" will keep showing until the catalog is corrected.
    result.versionMismatch = result.version !== entry.version ? { catalog: entry.version, file: result.version } : null;
    if (firstInstall) await requestPersistence();
    emit('change');
    return result;
  }

  /**
   * A catalog translation from a file already on the device, as the catalog
   * publishes it (features/bringover): no download, no overlays. The
   * catalog is still the gate, and a version older than the catalog's shows
   * as an update, as after any install.
   *
   * @param {string} identify
   * @param {Uint8Array} bytes
   */
  async function installHeld(identify, bytes) {
    const entry = catalog.get(identify);
    if (!entry) throw new Error(`${identify} is not in the catalog`);
    const firstInstall = (await store.list()).length === 0;
    const result = await call({ type: 'held', identify, bytes, category: categoryRaw }, identify);
    if (firstInstall) await requestPersistence();
    emit('change');
    return result;
  }

  /**
   * Install a translation the reader supplied, rather than one the catalog
   * named.
   *
   * The catalog is deliberately the only gate on `install`, and this does not
   * weaken it: it is a second door with its own key, and what comes through it
   * is marked as having done so. Nothing else in the app is told to trust it
   * more than a catalog translation, or less.
   *
   * @param {{ text: string, format: string, identify: string, info?: object,
   *           dialect?: string, delimiter?: string }} job
   */
  async function importTranslation({ text, format, identify, info = {}, dialect, delimiter }) {
    const id = String(identify ?? '').trim();
    if (!/^[a-z0-9][a-z0-9._-]{1,31}$/i.test(id)) {
      throw new Error(`"${identify}" cannot be a translation name — letters, digits, dots and dashes, 2 to 32 of them`);
    }
    const already = (await store.list()).some((row) => row.identify === id);
    const firstInstall = (await store.list()).length === 0;
    const result = await call({
      type: 'import', identify: id, text, format, info, dialect, delimiter, category: categoryRaw,
    }, id);
    if (firstInstall) await requestPersistence();
    emit('change');
    return { ...result, replaced: already };
  }

  /**
   * A translation as it is published: a folder of files rather than one file.
   * The caller has unpacked the archive; this is the same door as `import`,
   * with more than one thing coming through it.
   *
   * @param {{ files: {name:string,text:string}[], identify: string, info?: object }} job
   */
  async function importPack({ files, identify, info = {} }) {
    const id = String(identify ?? '').trim();
    if (!/^[a-z0-9][a-z0-9._-]{1,31}$/i.test(id)) {
      throw new Error(`"${identify}" cannot be a translation name — letters, digits, dots and dashes, 2 to 32 of them`);
    }
    const firstInstall = (await store.list()).length === 0;
    const result = await call({ type: 'pack', identify: id, files, info, category: categoryRaw }, id);
    if (firstInstall) await requestPersistence();
    emit('change');
    return result;
  }

  /**
   * Write a translation out in another format.
   *
   * @param {{ identify: string, format: string, books?: number[] }} job
   * @returns {Promise<{ files: { name: string, text: string }[], count: number }>}
   */
  async function exportTranslation({ identify, format, books = null, options = {}, notes = [] }) {
    return call({ type: 'export', identify, format, books, options, notes, category: categoryRaw }, identify);
  }

  /**
   * Study data from a file (core/studydata.js), read and kept in the worker.
   * `studyType` decides how a ThML reference work is read, when the reader
   * said; otherwise the file's own shape does.
   *
   * @returns {Promise<{ meta: object }>}
   */
  async function importStudy({ text, name, studyType = null }) {
    const result = await call({ type: 'study', text, name, studyType, category: categoryRaw }, `study:${name}`);
    emit('study');
    return result;
  }

  /** @returns {Promise<{ strongs: boolean, headings: boolean, references: boolean }>} */
  async function probe(identify) {
    return (await call({ type: 'probe', identify, category: categoryRaw }, identify)).has;
  }

  async function remove(identify) {
    await store.remove(identify);
    emit('change');
  }

  function call(message, identify) {
    worker ??= createWorker();
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, identify });
      worker.postMessage({ id, ...message });
    });
  }

  function createWorker() {
    const w = new Worker(new URL('../workers/library.worker.js', import.meta.url), { type: 'module' });
    w.addEventListener('message', ({ data }) => {
      const job = pending.get(data.id);
      if (!job) return;
      if (data.type === 'progress') { emit('progress', { identify: job.identify, phase: data.phase, received: data.received }); return; }
      pending.delete(data.id);
      if (data.type === 'done') job.resolve(data);
      else job.reject(new Error(data.message));
    });
    w.addEventListener('error', (e) => {
      for (const job of pending.values()) job.reject(new Error(`library worker failed: ${e.message}`));
      pending.clear();
      worker = null;
    });
    return w;
  }

  function emit(type, detail) {
    events.dispatchEvent(new CustomEvent(type, { detail }));
  }

  return {
    load,
    checkForUpdates,
    status,
    install,
    installHeld,
    importTranslation,
    importPack,
    importStudy,
    exportTranslation,
    probe,
    remove,
    overlaysFor,
    get catalog() { return catalog; },
    get origin() { return origin; },
    get fetchedAt() { return fetchedAt; },
    on: (type, fn) => { events.addEventListener(type, fn); return () => events.removeEventListener(type, fn); },
  };
}

export async function fetchJson(url, label, init) {
  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw new Error(`${label}: network error (${err.message})`);
  }
  if (!res.ok) throw new Error(`${label}: HTTP ${res.status} for ${url}`);
  try {
    return await res.json();
  } catch (err) {
    throw new Error(`${label}: invalid JSON (${err.message})`);
  }
}
