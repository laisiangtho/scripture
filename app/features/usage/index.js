/**
 * The day's count of use, for the Workspace's Overview
 * (worker/routes/usage.js): once a day this device says what it did since it
 * last said, as plain numbers, with nothing that names it or the reader.
 *
 *   chapters   how many chapters were opened
 *   reading    the translations they were read in
 *   downloads  the translations downloaded
 *   lang       the interface language
 *
 * Kept on the device under the record `usage` until sent; sent on the first
 * start of a day (and on coming back to the app on a new day), then begun
 * again. A site that is not there, or a send that fails, keeps the counts
 * for the next day: the reader is never told, and never waits.
 */
import { currentLocale } from '../../shell/i18n.js';

const KEY = 'usage';
/** How long a count waits before it is written to the device. */
const WRITE_DELAY = 3000;
const LIST_MAX = 20;

/** Today on this device, 2026-12-08. */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default {
  id: 'usage',
  setup(ctx) {
    const { account, records, state, library, shell, store } = ctx;
    if (!account) return;
    // A browser driven by a script (the tests) is not a reader.
    if (globalThis.navigator?.webdriver) return;

    const fresh = () => ({ sent: null, chapters: 0, reading: [], downloads: [] });
    let counts = { ...fresh(), ...(records.get(KEY, null) ?? {}) };
    let timer = null;
    const keep = () => {
      clearTimeout(timer);
      timer = setTimeout(() => records.save(KEY, counts).catch((err) => console.warn('usage: not kept:', err)), WRITE_DELAY);
    };
    // Only a name the site takes (worker/routes/usage.js): a translation of
    // one's own, imported under another kind of name, is read but not named.
    const named = (id) => typeof id === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(id);
    const add = (list, id) => (named(id) && !list.includes(id) && list.length < LIST_MAX ? [...list, id] : list);

    // A chapter opened: another one read, in its translation.
    let where = null;
    state.subscribe((value) => {
      const here = `${value.book}.${value.chapter}`;
      if (where === null) { where = here; return; }
      if (here === where || !value.translation) return;
      where = here;
      counts = { ...counts, chapters: counts.chapters + 1, reading: add(counts.reading, value.translation) };
      keep();
    });

    // A translation that is here now and was not before: downloaded.
    let held = null;
    const look = async () => {
      const now = new Set((await store.list()).map((row) => row.identify));
      if (held) for (const id of now) if (!held.has(id)) counts = { ...counts, downloads: add(counts.downloads, id) };
      held = now;
      keep();
    };
    look().catch(() => {});
    library.on('change', () => { look().catch(() => {}); });

    let sending = false;
    async function send() {
      if (sending || counts.sent === today() || !account.available) return;
      sending = true;
      const sent = counts;
      try {
        await account.ping({
          chapters: sent.chapters,
          reading: (sent.reading.length ? sent.reading : [state.get().translation]).filter(named).slice(0, LIST_MAX),
          downloads: sent.downloads.filter(named).slice(0, LIST_MAX),
          lang: currentLocale(),
        });
        counts = { ...fresh(), sent: today(), chapters: counts.chapters - sent.chapters, reading: [], downloads: [] };
        await records.save(KEY, counts);
      } catch (err) {
        console.warn('usage: the day\'s count was not sent:', err);
      } finally {
        sending = false;
      }
    }
    // Once the site has answered whether it is there.
    account.onChange(() => { send(); });
    shell.whenReady(() => { if (account.available) send(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') send(); });
  },
};
