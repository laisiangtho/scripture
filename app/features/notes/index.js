/**
 * Notes: one per chapter plus any number per verse, kept against the passage
 * rather than a translation, so a note written in one shows up in all of them.
 */

import { h } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { L } from '../../shell/i18n.js';
import { verseLabelOf } from '../../core/annotations.js';
import { later } from '../../shell/later.js';

const SAVE_DELAY_MS = 600;

export default {
  id: 'notes',
  setup(ctx) {
    const { annotations, registry, shell, state } = ctx;

    registry.verseAction({
      id: 'notes.add',
      title: L('cmd.note'),
      icon: 'note',
      isOn: (p) => annotations.forChapter(p.book, p.chapter).notes.some((n) => n.verse === p.verse),
      run: (p) => {
        shell.selectPane('right', 'notes');
        state.set({ noteFor: p.verse, noteTo: p.to ?? null });
      },
    });

    registry.command({
      id: 'notes.chapter',
      title: L('cmd.chapterNote'),
      icon: 'edit',
      run: () => { shell.selectPane('right', 'notes'); state.set({ noteFor: null, noteTo: null }); },
    });

    registry.pane({
      id: 'notes',
      side: 'right',
      order: 10,
      icon: 'edit',
      title: L('pane.notes'),
      mount(el) {
        const editor = h('textarea', { class: 'note-editor', dir: 'auto', placeholder: L('ph.note') });
        const target = h('div', { class: 'note-target' });
        const list = h('div', { class: 'stack' });
        el.append(h('div', { class: 'notes-pane stack' }, target, editor, list));

        let editing = null; // the note being edited, or null for a new one
        const saves = later(SAVE_DELAY_MS);
        const saveNow = () => save().catch((err) => shell.notify(err.message, 'error'));
        let lastKey = '';

        function passage() {
          const { book, chapter, noteFor = null, noteTo = null } = state.get();
          return { book, chapter, verse: noteFor, to: noteFor === null ? null : noteTo };
        }

        function label(p) {
          const book = shell.workspace.bookName(p.book);
          if (p.verse === null) return `${book} ${p.chapter}`;
          return `${book} ${p.chapter}:${verseLabelOf(p, (n) => shell.workspace.number(n))}`;
        }

        async function save() {
          const p = passage();
          const text = editor.value.trim();
          if (!text) {
            if (editing) await annotations.deleteNote(editing.id);
            editing = null;
            return;
          }
          editing = await annotations.saveNote({ id: editing?.id, ...p, text });
        }

        function paint() {
          const p = passage();
          const key = `${p.book}.${p.chapter}.${p.verse}.${p.to ?? ''}`;
          const { notes } = annotations.forChapter(p.book, p.chapter);
          const mine = notes.find((n) => n.verse === p.verse && (n.to ?? null) === (p.to ?? null)
            && (!editing || n.id === editing.id));

          target.replaceChildren(
            h('span', { class: 'plan-label' }, L('lbl.noteFor')),
            h('div', { class: 'note-target-row' },
              h('strong', {}, label(p)),
              p.verse !== null
                ? h('button', { class: 'btn', onclick: () => state.set({ noteFor: null, noteTo: null }) }, L('cmd.chapterNote'))
                : null));

          // Only reset the text when the target changed; typing must survive repaints.
          if (key !== lastKey) {
            editing = mine ?? null;
            editor.value = mine?.text ?? '';
            lastKey = key;
          }
          // Words quoted from the reading (shell/versemenu.js): at the end of
          // what the note already says, or as its start, with room to write.
          const { noteQuote = null } = state.get();
          if (noteQuote) {
            const had = editor.value.trimEnd();
            if (!had.includes(noteQuote)) {
              editor.value = had ? `${had}\n\n${noteQuote}\n` : `${noteQuote}\n\n`;
              saves.schedule('note', saveNow);
            }
            queueMicrotask(() => state.set({ noteQuote: null }));
            requestAnimationFrame(() => { editor.focus(); editor.setSelectionRange(editor.value.length, editor.value.length); });
          }

          list.replaceChildren(...notes.filter((n) => n.id !== editing?.id).map((note) => h('div', { class: 'card' },
            h('h4', {}, note.verse === null
              ? L('lbl.chapterNote')
              : `${L('lbl.verse')} ${verseLabelOf(note, (n) => shell.workspace.number(n))}`),
            h('p', { class: 'note-text' }, note.text),
            h('div', { class: 'note-actions' },
              h('button', { class: 'btn', onclick: () => { state.set({ noteFor: note.verse, noteTo: note.to ?? null }); } }, L('cmd.edit')),
              h('button', { class: 'btn', onclick: () => annotations.deleteNote(note.id) }, L('cmd.delete'))))));
        }

        editor.addEventListener('input', () => {
          saves.schedule('note', saveNow);
        });
        editor.addEventListener('blur', () => saves.flush());

        const offState = state.subscribe(paint);
        const offNotes = annotations.on('change', paint);
        paint();
        // What was typed just before the pane closed is saved, not dropped.
        return () => { saves.dispose(); offState(); offNotes(); };
      },
    });
  },
};
