/**
 * The app's count of its own use, for the Workspace's Overview
 * (worker/routes/usage.js), as plain numbers with nothing that names the
 * device or the reader, and never what was read, searched or written.
 *
 * Once a day, what this device did since it last said:
 *
 *   chapters   how many chapters were opened, and books: which books
 *   reading    the translations they were read in
 *   downloads  the translations downloaded
 *   lang       the interface language
 *   first      true until the first count is sent
 *   days       days the app was used of the last seven
 *   minutes    minutes it was in front
 *   features   times search, read aloud, parallel, a note, a bookmark,
 *              ink and a verse card were used (services/used.js)
 *   fetches    downloads from getBible, eBible.org or an address, and how
 *              each ended
 *   errors     errors the app met
 *
 * And while the app is in front, once a minute (the site's usage.pulse), a
 * pulse: what is in front
 * (body[data-view]) and the sitting, a random id made when the app starts,
 * held in memory only and gone when it closes.
 *
 * Kept on the device under the record `usage` until sent; sent on the first
 * start of a day (and on coming back to the app on a new day), then begun
 * again. Later the same day, what came since is sent again as a top-up
 * (`again`), at most once an hour, as the app is put away or at a pulse: it
 * adds to the day's chapters, minutes, features and the rest, without
 * counting the device again, so a day's numbers show that day. A
 * translation or book already said that day is not said again. A site that
 * is not there, or a send that fails, keeps the counts for the next try. Nothing is sent while Settings › Send usage counts is
 * off, and what was gathered is dropped when it is turned off; nor while
 * the site's owners turned counting off, nor from a signed-in admin's or
 * owner's device unless the site counts those (worker/lib/settings.js).
 */
import { currentLocale } from '../../shell/i18n.js';
import { counting, USED } from '../../services/used.js';

const KEY = 'usage';
/** How long a count waits before it is written to the device. */
const WRITE_DELAY = 3000;
const LIST_MAX = 20;
const BOOKS_MAX = 100;
/** The longest a minute's share of time in front can be, whatever the pulse. */
const GATHER_MOST = 240000;
const FEATURES = ['search', 'speech', 'parallel', 'note', 'mark', 'ink', 'card', 'menu'];
/** The least time between a day's top-ups. */
const TOP_UP_EVERY = 3600000;

/** A day on this device, 2026-12-08. @param {Date} [d] */
const dayOf = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Days back from today, as dayOf has them. */
const daysBack = (n) => dayOf(new Date(Date.now() - n * 86400000));

/** A random id for the sitting: 16 letters and digits. */
function sittingId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
}

export default {
  id: 'usage',
  setup(ctx) {
    const { account, records, state, library, shell, store } = ctx;
    if (!account) return;
    // A browser driven by a script (the tests) is not a reader.
    if (globalThis.navigator?.webdriver) return;

    const fresh = () => ({ chapters: 0, reading: [], downloads: [], books: [], seconds: 0, features: {}, fetches: {}, errors: 0 });
    const kept = records.get(KEY, null) ?? {};
    // A device that sent before the record had `everSent` has sent.
    let counts = { ...fresh(), sent: null, everSent: Boolean(kept.sent), days: [], ...kept };
    let timer = null;
    const keep = () => {
      clearTimeout(timer);
      timer = setTimeout(() => records.save(KEY, counts).catch((err) => console.warn('usage: not kept:', err)), WRITE_DELAY);
    };
    // Only a name the site takes (worker/routes/usage.js): a translation of
    // one's own, imported under another kind of name, is read but not named.
    const named = (id) => typeof id === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(id);
    const add = (list, id, most = LIST_MAX) => (!list.includes(id) && list.length < most ? [...list, id] : list);
    const bump = (map, key, by = 1) => ({ ...map, [key]: (map[key] ?? 0) + by });

    // Today is a day the app was used; only the last seven are kept.
    const markDay = () => {
      const week = new Set(Array.from({ length: 7 }, (_, i) => daysBack(i)));
      const days = [...new Set([...(counts.days ?? []), dayOf()])].filter((d) => week.has(d));
      if (days.join() !== (counts.days ?? []).join()) { counts = { ...counts, days }; keep(); }
    };
    markDay();

    // A chapter opened: another one read, in its translation and its book.
    let where = null;
    state.subscribe((value) => {
      const here = `${value.book}.${value.chapter}`;
      if (where === null) { where = here; return; }
      if (here === where || !value.translation) return;
      where = here;
      counts = {
        ...counts,
        chapters: counts.chapters + 1,
        reading: named(value.translation) ? add(counts.reading, value.translation) : counts.reading,
        books: Number.isInteger(value.book) ? add(counts.books, value.book, BOOKS_MAX) : counts.books,
        features: value.parallel?.length ? bump(counts.features, 'parallel') : counts.features,
      };
      keep();
    });

    // A translation that is here now and was not before: downloaded.
    let held = null;
    const look = async () => {
      const now = new Set((await store.list()).map((row) => row.identify));
      if (held) for (const id of now) if (!held.has(id) && named(id)) counts = { ...counts, downloads: add(counts.downloads, id) };
      held = now;
      keep();
    };
    look().catch(() => {});
    library.on('change', () => { look().catch(() => {}); });

    // A feature used, or a download from a source (services/used.js).
    window.addEventListener(USED, (e) => {
      const { name, key } = e.detail ?? {};
      if (name === 'feature' && FEATURES.includes(key)) counts = { ...counts, features: bump(counts.features, key) };
      else if (name === 'fetch' && typeof key === 'string') counts = { ...counts, fetches: bump(counts.fetches, key) };
      else return;
      keep();
    });
    // An error the app did not handle.
    const error = () => { counts = { ...counts, errors: counts.errors + 1 }; keep(); };
    window.addEventListener('error', error);
    window.addEventListener('unhandledrejection', error);

    // Time in front, gathered as the app is put away and at each pulse.
    let since = document.visibilityState === 'visible' ? Date.now() : null;
    const gather = () => {
      if (since === null) return;
      const now = Date.now();
      counts = { ...counts, seconds: counts.seconds + Math.min(now - since, GATHER_MOST) / 1000 };
      since = document.visibilityState === 'visible' ? now : null;
      keep();
    };

    /**
     * Whether this device counts now: the reader's switch, the site's
     * (an owner may turn counting off), and not the device of a signed-in
     * admin or owner unless the site counts those too.
     */
    const sends = () => {
      if (!counting() || !account.available) return false;
      const set = account.usage;
      if (set.counting === 'off') return false;
      if (account.member?.test || account.member?.acting) return false; // testing is not reading
      return !(set.staff !== 'counted' && ['admin', 'owner'].includes(account.member?.role));
    };
    const pulses = () => sends() && account.usage.live !== 'off';

    /** Whether anything came in that a top-up would add. */
    const pending = (c) => c.chapters > 0 || c.seconds >= 60 || c.errors > 0 || c.downloads.length > 0 || c.books.length > 0
      || c.reading.length > 0 || Object.keys(c.features).length > 0 || Object.keys(c.fetches).length > 0;

    let sending = false;
    /**
     * The day's count on its first send of a day; after that, a top-up of
     * what came since, once an hour at most.
     */
    async function send() {
      if (!sends() || sending || !account.available) return;
      const today = dayOf();
      const again = counts.sent === today;
      if (again && (!pending(counts) || Date.now() - (counts.toppedAt ?? 0) < TOP_UP_EVERY)) return;
      sending = true;
      gather();
      const sent = counts;
      const seen = sent.seen?.day === today ? sent.seen : { day: today, reading: [], books: [] };
      const read = again || sent.reading.length ? sent.reading : [state.get().translation];
      const reading = read.filter(named).filter((id) => !seen.reading.includes(id)).slice(0, LIST_MAX);
      const books = sent.books.filter((b) => !seen.books.includes(b)).slice(0, BOOKS_MAX);
      const downloads = sent.downloads.filter(named).slice(0, LIST_MAX);
      const minutes = Math.min(1440, Math.floor(sent.seconds / 60));
      try {
        await account.ping({
          chapters: sent.chapters, reading, downloads, books, lang: currentLocale(), minutes,
          features: sent.features, fetches: sent.fetches, errors: sent.errors,
          ...(again ? { again: true } : { first: !sent.everSent, days: Math.max(1, (sent.days ?? []).length) }),
        });
        // What came in while sending stays for the next send; so do the seconds short of a minute.
        const less = (a, b) => Object.fromEntries(Object.entries(a).map(([k, n]) => [k, n - (b[k] ?? 0)]).filter(([, n]) => n > 0));
        counts = {
          ...fresh(), sent: today, everSent: true, days: counts.days, toppedAt: Date.now(),
          seen: { day: today, reading: [...seen.reading, ...reading], books: [...seen.books, ...books] },
          chapters: counts.chapters - sent.chapters,
          seconds: Math.max(0, counts.seconds - minutes * 60),
          reading: counts.reading.filter((id) => !sent.reading.includes(id)),
          books: counts.books.filter((id) => !sent.books.includes(id)),
          downloads: counts.downloads.filter((id) => !sent.downloads.includes(id)),
          features: less(counts.features, sent.features),
          fetches: less(counts.fetches, sent.fetches),
          errors: counts.errors - sent.errors,
        };
        await records.save(KEY, counts);
      } catch (err) {
        console.warn(again ? 'usage: the day\'s top-up was not sent:' : 'usage: the day\'s count was not sent:', err);
      } finally {
        sending = false;
      }
    }

    // The pulse: once a minute while in front, the first as the app comes up.
    const sitting = sittingId();
    let beat = null;
    let warned = '';
    async function pulse() {
      if (!pulses() || document.visibilityState !== 'visible') return;
      gather();
      const view = (document.body.dataset.view || 'reading').replace(/[^a-z0-9:._-]/gi, '').slice(0, 40) || 'reading';
      try {
        await account.pulse({ view, sitting });
        warned = '';
        send();
      } catch (err) {
        // Said once, not every minute, until a pulse goes through again.
        if (err.message !== warned) console.warn('usage: the pulse was not sent:', err);
        warned = err.message;
      }
    }
    const period = () => Math.max(30, Number(account.usage.pulse) || 60) * 1000;
    let every = 0;
    const beating = (on) => {
      clearInterval(beat);
      every = period();
      beat = on && pulses() ? setInterval(pulse, every) : null;
      if (beat) pulse();
    };

    // Turned off: nothing more is sent, and what was gathered goes.
    window.addEventListener(`${USED}:choice`, (e) => {
      if (e.detail) { beating(document.visibilityState === 'visible'); send(); return; }
      beating(false);
      counts = { ...fresh(), sent: counts.sent, everSent: counts.everSent, days: counts.days, toppedAt: counts.toppedAt, seen: counts.seen };
      records.save(KEY, counts).catch((err) => console.warn('usage: not kept:', err));
    });

    // Once the site has answered whether it is there.
    // The site answered, or someone signed in or out: what is sent, and how often, may differ.
    account.onChange(() => {
      send();
      const want = pulses() && document.visibilityState === 'visible';
      if (want !== Boolean(beat) || (beat && every !== period())) beating(want);
    });
    shell.whenReady(() => { if (account.available) { send(); beating(document.visibilityState === 'visible'); } });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        since = Date.now();
        markDay();
        send();
        if (account.available) beating(true);
      } else {
        // Put away: what came since goes now, if the last top-up was an hour ago.
        gather();
        beating(false);
        send();
      }
    });
  },
};
