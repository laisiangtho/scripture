/**
 * Bringing over what the earlier Lai Siangtho kept, once, on the phones it
 * ran on: its translations, highlights, notes and bookmarks
 * (core/legacy.js). A store update keeps the earlier app's folder, and its
 * translation files are the catalog's own, so the reader downloads nothing
 * again and does nothing at all: a card says what came over.
 *
 * Runs only where the platform can read that folder
 * (`capabilities.legacy`, the iOS and Android apps) and only until it has
 * run once; what it found is kept under the record `bringover`. A
 * translation already here is not touched. The earlier app's files are left
 * where they are, for one more version, as a copy should anything not come
 * over; a later version removes them.
 */
import { bookmarksFromLegacy, legacyTranslations, marksFromLegacy, readHive } from '../../core/legacy.js';
import { h } from '../../shell/dom.js';
import { L } from '../../shell/i18n.js';

const KEY = 'bringover';
const MARKS = 'user_marks_v3.json';
const BOOKMARKS = 'bible-bookmark.hive';

export default {
  id: 'bringover',
  setup(ctx) {
    const legacy = ctx.platform.capabilities.legacy;
    if (!legacy || ctx.records.get(KEY, null)) return;
    const { shell, library, annotations, records, category, store } = ctx;
    shell.whenReady(() => {
      run().catch((err) => shell.notify(L('bring.failed', { why: err.message }), 'error'));
    });

    async function run() {
      const listed = await legacy.list();
      const files = listed.files ?? [];
      const translations = legacyTranslations(files, (id) => Boolean(library.catalog?.get(id)));
      const has = (name) => files.some((f) => f.name === name);
      if (!listed.found || (!translations.length && !has(MARKS) && !has(BOOKMARKS))) {
        await records.save(KEY, { at: new Date().toISOString(), found: listed.found, brought: null });
        return;
      }

      const card = dialog();
      const held = new Set((await store.list()).map((row) => row.identify));
      const brought = [];
      const failed = [];
      const todo = translations.filter((t) => !held.has(t.identify));
      for (const [i, t] of todo.entries()) {
        card.progress(L('bring.progress', { n: i + 1, total: todo.length, name: library.catalog.get(t.identify)?.name ?? t.identify }));
        try {
          await library.installHeld(t.identify, await legacy.read(t.name));
          brought.push(t.identify);
        } catch (err) {
          failed.push(`${t.identify}: ${err.message}`);
        }
      }

      // Marks are added where this app has none at the same place: a
      // bookmark made since the update is the reader's newer word.
      const at = new Date().toISOString();
      const existing = annotations.toJSON();
      const markIds = new Set(existing.marks.map((m) => m.id));
      const noteIds = new Set(existing.notes.map((n) => n.id));
      let marks = [];
      let notes = [];
      if (has(MARKS)) {
        card.progress(L('bring.marks'));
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

      const result = { translations: brought.length, marks: marks.length, notes: notes.length };
      await records.save(KEY, { at, found: true, brought: { ...result, identifies: brought }, failed });
      card.done(result, failed, translations.length);
    }

    /** One card over the app, from the work to what came of it. */
    function dialog() {
      const status = h('p', { class: 'bring-status', role: 'status' }, L('bring.working'));
      const close = h('button', { type: 'button', class: 'signin-go', hidden: true }, L('bring.start'));
      const box = h('div', { class: 'signin-box bring-box' },
        h('h2', { id: 'bring-title' }, L('bring.title')),
        status, close);
      const el = h('div', { class: 'signin-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'bring-title' }, box);
      close.addEventListener('click', () => el.remove());
      document.body.append(el);
      return {
        progress(text) { status.textContent = text; },
        done({ translations, marks, notes }, failed, found) {
          const parts = [
            translations ? L('bring.nTranslations', { n: translations }) : null,
            marks ? L('bring.nMarks', { n: marks }) : null,
            notes ? L('bring.nNotes', { n: notes }) : null,
          ].filter(Boolean);
          status.textContent = parts.length ? L('bring.came', { what: parts.join(', ') }) : found ? L('bring.alreadyHere') : L('bring.nothing');
          if (failed.length) box.insertBefore(h('p', { class: 'bring-failed' }, L('bring.some', { list: failed.join('; ') })), close);
          close.hidden = false;
          close.focus();
        },
      };
    }
  },
};
