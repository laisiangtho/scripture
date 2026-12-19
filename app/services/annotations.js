/**
 * Notes and bookmarks, held in memory and written through to IndexedDB.
 *
 * The set is small (hundreds of records), so it is loaded once at startup and
 * kept in maps: the reading surface asks "does this verse carry anything?" for
 * every verse it draws, and that has to be free.
 */

import { comparePassage, coversVerse, newNoteId, parseBookmark, parseNote, passageId, verseRange } from '../core/annotations.js';
import { used } from './used.js';

export async function createAnnotations({ store, category }) {
  const notes = new Map();
  const marks = new Map();
  const events = new EventTarget();

  const loaded = await store.annotations();
  for (const raw of loaded.notes) {
    const note = parseNote(raw, { source: 'stored note', category });
    notes.set(note.id, note);
  }
  for (const raw of loaded.marks) {
    const mark = parseBookmark(raw, { source: 'stored bookmark', category });
    marks.set(mark.id, mark);
  }

  const emit = () => events.dispatchEvent(new CustomEvent('change'));

  return {
    /** Everything for one chapter, in canonical order. */
    forChapter(book, chapter) {
      const here = (list) => list.filter((a) => a.book === book && a.chapter === chapter).sort(comparePassage);
      return { notes: here([...notes.values()]), marks: here([...marks.values()]) };
    },
    /**
     * Quick lookups while a chapter is drawn. A run of verses is expanded, so
     * every verse it covers is tinted; a note's dot stays on the verse the note
     * starts at, where the reader put it.
     */
    chapterIndex(book, chapter) {
      const index = { notes: new Map(), marks: new Map() };
      for (const note of notes.values()) {
        if (note.book !== book || note.chapter !== chapter) continue;
        const key = note.verse ?? 0;
        index.notes.set(key, (index.notes.get(key) ?? 0) + 1);
      }
      for (const mark of marks.values()) {
        if (mark.book !== book || mark.chapter !== chapter) continue;
        for (const verse of verseRange(mark)) index.marks.set(verse, mark);
      }
      return index;
    },
    allNotes: () => [...notes.values()].sort(comparePassage),
    allMarks: () => [...marks.values()].sort(comparePassage),
    getNote: (id) => notes.get(id),
    /** Is this verse inside any bookmark — its own, or a run that covers it? */
    isMarked(book, chapter, verse) {
      if (marks.has(passageId(book, chapter, verse))) return true;
      for (const mark of marks.values()) {
        if (mark.book === book && mark.chapter === chapter && coversVerse(mark, verse)) return true;
      }
      return false;
    },
    /** The bookmark covering a verse, if there is one. */
    markAt(book, chapter, verse) {
      for (const mark of marks.values()) {
        if (mark.book === book && mark.chapter === chapter && coversVerse(mark, verse)) return mark;
      }
      return null;
    },

    async saveNote({ id, book, chapter, verse = null, to = null, text }) {
      const existing = id ? notes.get(id) : null;
      const note = parseNote({
        id: id ?? newNoteId(),
        book, chapter, verse, to, text,
        created: existing?.created,
        updated: new Date().toISOString(),
      }, { source: 'note', category });
      notes.set(note.id, note);
      await store.putAnnotation('notes', note);
      if (!existing) used('feature', 'note');
      emit();
      return note;
    },

    async deleteNote(id) {
      if (!notes.delete(id)) return;
      await store.deleteAnnotation('notes', id);
      emit();
    },

    /**
     * Bookmark a verse or a run of them, or take the bookmark away.
     *
     * A run that is pressed while any of its verses is already bookmarked
     * clears those bookmarks rather than adding another on top: pressing the
     * same control twice puts the reader back where they started, which a
     * second overlapping record would not.
     *
     * @returns {boolean} whether the passage is bookmarked afterwards
     */
    async toggleMark(book, chapter, verse, colour = null, to = null) {
      const covering = [...marks.values()].filter((m) => m.book === book && m.chapter === chapter
        && verseRange({ verse, to }).some((v) => coversVerse(m, v)));
      if (covering.length) {
        for (const mark of covering) {
          marks.delete(mark.id);
          await store.deleteAnnotation('marks', mark.id);
        }
        emit();
        return false;
      }
      const mark = parseBookmark({ book, chapter, verse, to, colour }, { source: 'bookmark', category });
      marks.set(mark.id, mark);
      await store.putAnnotation('marks', mark);
      used('feature', 'mark');
      emit();
      return true;
    },

    /**
     * Bookmark a passage in a colour (null: no colour), in place of any
     * bookmark already over it: a verse carries one mark, so choosing
     * another colour changes it rather than adding a second.
     */
    async markWith(book, chapter, verse, colour, to = null) {
      const mark = parseBookmark({ book, chapter, verse, to, colour }, { source: 'bookmark', category });
      await this.unmark(book, chapter, verse, to, { quiet: true });
      marks.set(mark.id, mark);
      await store.putAnnotation('marks', mark);
      used('feature', 'mark');
      emit();
      return mark;
    },

    /** Remove the bookmarks over a passage; whether there were any. */
    async unmark(book, chapter, verse, to = null, { quiet = false } = {}) {
      const covering = [...marks.values()].filter((m) => m.book === book && m.chapter === chapter
        && verseRange({ verse, to }).some((v) => coversVerse(m, v)));
      for (const mark of covering) {
        marks.delete(mark.id);
        await store.deleteAnnotation('marks', mark.id);
      }
      if (covering.length && !quiet) emit();
      return covering.length > 0;
    },

    /**
     * Replace every note of one chapter — what source mode saves. Notes that
     * vanished from the text are deleted, the rest are written as given.
     *
     * Every note is checked before anything is touched, and the deletes and
     * writes go to the store in one transaction; memory changes only once the
     * store has them. A failure on the way leaves the chapter's notes as they
     * were, rather than deleted with their replacements unwritten.
     */
    async replaceChapterNotes(book, chapter, incoming) {
      const existing = [...notes.values()].filter((n) => n.book === book && n.chapter === chapter);
      const now = new Date().toISOString();
      const written = incoming.filter(({ text }) => text.trim()).map(({ verse, text }) => {
        const keep = existing.find((n) => n.verse === (verse ?? null));
        return parseNote({
          id: keep?.id ?? newNoteId(), book, chapter, verse: verse ?? null, text,
          created: keep?.created, updated: now,
        }, { source: 'source mode', category });
      });
      const kept = new Set(written.map((n) => n.id));
      const removed = existing.filter((n) => !kept.has(n.id)).map((n) => n.id);
      await store.replaceAnnotations('notes', { remove: removed, put: written });
      for (const id of removed) notes.delete(id);
      for (const note of written) notes.set(note.id, note);
      emit();
    },

    /** For the settings export. */
    toJSON: () => ({ notes: [...notes.values()], marks: [...marks.values()] }),

    /** Import: records replace those with the same id, nothing is dropped. */
    async merge({ notes: incomingNotes = [], marks: incomingMarks = [] }) {
      const checkedNotes = incomingNotes.map((raw) => parseNote(raw, { source: 'imported note', category }));
      const checkedMarks = incomingMarks.map((raw) => parseBookmark(raw, { source: 'imported bookmark', category }));
      for (const note of checkedNotes) notes.set(note.id, note);
      for (const mark of checkedMarks) marks.set(mark.id, mark);
      await store.mergeAnnotations({ notes: checkedNotes, marks: checkedMarks });
      emit();
      return { notes: checkedNotes.length, marks: checkedMarks.length };
    },

    /**
     * What the site sent of the reader's own, from their other devices
     * (services/sync.js): written and removed as told, the store and memory
     * together. An item this build cannot read (a newer app's) is left out
     * and counted, not a failure of the rest. Says 'synced', not 'change',
     * with what changed: nothing here is the reader's doing on this device.
     * @param {{ put: { kind: 'notes'|'marks', record: object, changed: number }[], remove: { kind: 'notes'|'marks', id: string, changed: number }[] }} change
     * @returns {Promise<{ written: number, removed: number, unread: number }>}
     */
    async applyRemote({ put = [], remove = [] }) {
      const checked = [];
      let unread = 0;
      for (const { kind, record, changed } of put) {
        try {
          const parsed = kind === 'notes'
            ? parseNote(record, { source: 'synced note', category })
            : parseBookmark(record, { source: 'synced bookmark', category });
          // A mark's id is its passage: one that says another is not kept under it.
          if (parsed.id !== record.id) throw new Error('id');
          checked.push({ kind, record: parsed, changed });
        } catch {
          unread += 1;
        }
      }
      if (!checked.length && !remove.length) return { written: 0, removed: 0, unread };
      await store.applySynced({ put: checked, remove });
      for (const { kind, record } of checked) (kind === 'notes' ? notes : marks).set(record.id, record);
      let removed = 0;
      for (const { kind, id } of remove) if ((kind === 'notes' ? notes : marks).delete(id)) removed += 1;
      events.dispatchEvent(new CustomEvent('synced'));
      emit();
      return { written: checked.length, removed, unread };
    },

    /** As the store holds them, by id, for what is sent to the site. */
    held: () => ({ notes, marks }),

    on: (type, fn) => { events.addEventListener(type, fn); return () => events.removeEventListener(type, fn); },
  };
}
