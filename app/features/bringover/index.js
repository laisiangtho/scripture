/**
 * Bringing over what the earlier Lai Siangtho kept, once, on the phones it
 * ran on: its translations, highlights, notes, bookmarks and the place its
 * reader was at (services/bringover.js, core/legacy.js). A store update
 * keeps the earlier app's folder, and its translation files are the
 * catalog's own, so the reader downloads nothing again and does nothing at
 * all: a card says what came over.
 *
 * Runs by itself only where the platform can read that folder
 * (`capabilities.legacy`, the iOS and Android apps) and only until it has
 * run once; what it found is kept under the record `bringover`. Settings ›
 * Storage has it again by hand where the earlier app's folder was found: a
 * translation that failed the first time, a phone that was offline for a
 * catalog it needed. The earlier app's files are left where they are, for
 * one more version, as a copy should anything not come over; a later
 * version removes them.
 */
import { BRINGOVER, bringOver } from '../../services/bringover.js';
import { h } from '../../shell/dom.js';
import { L, when as dates } from '../../shell/i18n.js';

export default {
  id: 'bringover',
  setup(ctx) {
    const legacy = ctx.platform.capabilities.legacy;
    if (!legacy) return;
    const { shell, library, annotations, records, category, store, state } = ctx;
    let running = false;

    /** One run, with its card. @param {boolean} byHand  asked for: the card is shown whatever is found */
    async function run(byHand) {
      if (running) return;
      running = true;
      let card = byHand ? dialog() : null;
      try {
        const done = await bringOver({
          legacy, library, annotations, records, category, store, state,
          begin: () => { card ??= dialog(); },
          progress: (step) => card?.progress(step.kind === 'marks'
            ? L('bring.marks')
            : L('bring.progress', { n: step.n, total: step.total, name: library.catalog?.get(step.identify)?.name ?? step.identify })),
        });
        card?.done(done);
      } catch (err) {
        card?.close();
        shell.notify(L('bring.failed', { why: err.message }), 'error');
      } finally {
        running = false;
      }
    }

    if (!records.get(BRINGOVER, null)) shell.whenReady(() => { run(false); });

    // Again, by hand, where there is something of the earlier app's to read.
    ctx.registry.setting({
      id: 'bringover.again',
      section: 'storage',
      order: 30,
      build: (ui) => {
        const record = records.get(BRINGOVER, null);
        if (!record?.found) return [];
        const at = Date.parse(record.at ?? '');
        const b = record.brought;
        const what = b ? [
          b.translations ? L('bring.nTranslations', { n: b.translations }) : null,
          b.marks ? L('bring.nMarks', { n: b.marks }) : null,
          b.notes ? L('bring.nNotes', { n: b.notes }) : null,
        ].filter(Boolean).join(', ') : '';
        return [ui.action({
          name: L('set.bring'),
          hint: [L('set.bringHint'), Number.isFinite(at) ? L('set.bringLast', { when: dates.dateTime(at), what: what || L('set.bringNone') }) : null].filter(Boolean).join(' '),
          label: L('set.bringNow'),
          onClick: () => { run(true); },
        })];
      },
    });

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
        close() { el.remove(); },
        progress(text) { status.textContent = text; },
        done({ brought, failed, held }) {
          const { translations = 0, marks = 0, notes = 0 } = brought ?? {};
          const parts = [
            translations ? L('bring.nTranslations', { n: translations }) : null,
            marks ? L('bring.nMarks', { n: marks }) : null,
            notes ? L('bring.nNotes', { n: notes }) : null,
          ].filter(Boolean);
          status.textContent = parts.length ? L('bring.came', { what: parts.join(', ') }) : held ? L('bring.alreadyHere') : L('bring.nothing');
          if (failed.length) box.insertBefore(h('p', { class: 'bring-failed' }, L('bring.some', { list: failed.join('; ') })), close);
          close.hidden = false;
          close.focus();
        },
      };
    }
  },
};
