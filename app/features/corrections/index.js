/**
 * Corrections to a translation's text (docs/corrections.md; the site's side:
 * worker/routes/corrections.js).
 *
 *   verse action `corrections.suggest`
 *                    in a verse's menu, for a signed-in member while the
 *                    site takes corrections: what is wrong, the verse as it
 *                    should read (its words now, to change), and where it is
 *                    right. Sent to the Workspace; Account lists what the
 *                    member sent and the answer.
 *
 * A correction never changes the text in the app. One accepted is kept for
 * the translation's source and reaches readers with the next published
 * update of its file; the dialog says so before anything is sent.
 *
 * The verse is the one in the translation being read (the first pane's).
 */
import { L } from '../../shell/i18n.js';

const KINDS = ['spelling', 'word', 'missing', 'extra', 'punctuation', 'verse', 'other'];

export default {
  id: 'corrections',
  setup(ctx) {
    const { account, registry, shell, state, store } = ctx;
    if (!account) return;
    let registered = false;

    const may = () => Boolean(account.member) && account.correctionsOpen;

    function register() {
      if (registered || !account.available) return;
      registered = true;
      registry.verseAction({ id: 'corrections.suggest', title: L('cor.suggest'), icon: 'edit', when: () => may(), run: (here) => suggest(here) });
    }
    account.onChange(register);
    register();

    async function suggest(here) {
      const identify = state.get().translation;
      if (!identify) { shell.notify(L('cor.noTranslation'), 'error'); return; }
      const verses = await store.getChapter(identify, here.book, here.chapter).catch(() => null);
      const now = String(verses?.[String(here.verse)]?.text ?? Object.entries(verses ?? {}).find(([k]) => parseInt(k, 10) === here.verse)?.[1]?.text ?? '').trim();
      const all = await store.list().catch(() => []);
      const record = all.find((t) => t.identify === identify);
      const name = record?.info?.shortname ?? record?.shortname ?? identify;
      const lang = record?.info?.language?.code ?? undefined;
      const dir = record?.info?.language?.textdirection ?? undefined;
      const ref = shell.workspace.refLabel(here.book, here.chapter, here.verse, null);
      const answer = await shell.form({
        title: L('cor.title', { ref, name }),
        lede: L('cor.lede'),
        confirm: L('cor.send'),
        fields: [
          { id: 'kind', label: L('cor.kind'), type: 'select', value: 'spelling', options: KINDS.map((k) => ({ id: k, label: L(`cor.kind.${k}`) })) },
          { id: 'suggested', label: L('cor.shouldRead'), hint: L('cor.shouldReadHint'), type: 'lines', value: now, dir, lang },
          { id: 'note', label: L('cor.where'), hint: L('cor.whereHint'), placeholder: L('cor.wherePh') },
        ],
      });
      if (!answer) return;
      const suggested = answer.suggested.trim();
      if (!suggested) { shell.notify(L('cor.writeIt'), 'error'); return; }
      if (suggested === now) { shell.notify(L('cor.unchanged'), 'error'); return; }
      try {
        await account.corrections.suggest({
          translation: identify, book: here.book, chapter: here.chapter, verse: here.verse,
          original: now, suggested, kind: answer.kind, ...(answer.note.trim() ? { note: answer.note.trim() } : {}),
        });
        shell.notify(L('cor.thanks'));
      } catch (err) {
        shell.notify(err.message, 'error');
      }
    }
  },
};
