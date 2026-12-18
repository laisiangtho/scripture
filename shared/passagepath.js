/**
 * A passage as a readable address, shared by the website's Worker and the
 * app: `/john/3/16`, `/john/3/16-18`, `/john/3`, `/1-samuel/17`,
 * `/song-of-solomon/2`. The book is its English name in lower case with
 * hyphens for spaces, the one spelling every reader of the address can read
 * whatever language the app is in; what is read back is more forgiving: any
 * of the canon's abbreviations (`/gen/1`, `/jn/3/16`), the book's number
 * (`/43/3/16`), "psalms" for "psalm", and `3:16` for `3/16`.
 *
 * The site's own addresses (/api, /link, /contact, /account, …) are never a
 * book's name, so the two cannot be confused.
 *
 * Standard library only; the books are given, so the Worker and the app each
 * pass the canon they already have.
 */

/** "1 Samuel" → "1-samuel". */
export function slugOf(name) {
  return String(name ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

const PATH = /^\/([a-z0-9-]+)(?:\/(\d{1,3})(?:[/:](\d{1,3})(?:-(\d{1,3}))?)?)?\/?$/i;

/**
 * @param {{ id: number, name: string, abbr?: string[], chapters: number, verses?: number[] }[]} books
 */
export function createPassagePaths(books) {
  if (!Array.isArray(books) || !books.length) throw new Error('passagepath: no books given');
  const byId = new Map();
  const bySlug = new Map();
  for (const book of books) {
    if (!Number.isInteger(book.id) || !book.name || !Number.isInteger(book.chapters)) {
      throw new Error(`passagepath: a book needs an id, a name and its chapters (got ${JSON.stringify(book).slice(0, 80)})`);
    }
    byId.set(book.id, book);
  }
  // The English name first, so an abbreviation never takes a name's place.
  for (const book of books) bySlug.set(slugOf(book.name), book);
  for (const book of books) {
    for (const alias of [...(book.abbr ?? []), `${book.name}s`, String(book.id)]) {
      const key = slugOf(alias);
      if (key && !bySlug.has(key)) bySlug.set(key, book);
    }
  }

  return {
    /** Every book's own address part, in canon order: for the app links a phone opens. */
    slugs: books.map((book) => slugOf(book.name)),

    /** The address of a passage: `/john/3/16-18`. */
    pathOf({ book, chapter, verse = null, to = null }) {
      const found = byId.get(book);
      if (!found) throw new Error(`passagepath: no book ${book}`);
      if (!chapter) return `/${slugOf(found.name)}`;
      const tail = verse ? `/${verse}${to && to > verse ? `-${to}` : ''}` : '';
      return `/${slugOf(found.name)}/${chapter}${tail}`;
    },

    /**
     * The passage an address names, or null when it is not one. A chapter
     * past the book's end is its last; a verse past the chapter's end is
     * its last, where the canon knows the count.
     * @returns {{ book: number, chapter: number, verse: number|null, to: number|null } | null}
     */
    read(pathname) {
      let path;
      try { path = decodeURIComponent(String(pathname ?? '')); } catch { return null; }
      const m = PATH.exec(path);
      if (!m) return null;
      const found = bySlug.get(m[1].toLowerCase());
      if (!found) return null;
      const chapter = Math.min(Math.max(Number(m[2] ?? 1), 1), found.chapters);
      const last = found.verses?.[chapter - 1] ?? Infinity;
      const verse = m[3] ? Math.min(Math.max(Number(m[3]), 1), last) : null;
      const to = verse && m[4] && Number(m[4]) > verse ? Math.min(Number(m[4]), last) : null;
      return { book: found.id, chapter, verse, to: to && to > verse ? to : null };
    },
  };
}
