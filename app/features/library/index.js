/**
 * Library: browse the catalog, make translations available offline, update
 * and remove them, and check the remote catalog for changes.
 */

import { describe, FORMATS, sniff, slug } from '../../core/formats/index.js';
import { isBrowserBible } from '../../core/formats/browserbible.js';
import { isStepLexicon } from '../../core/lexicon.js';
import { contentOfStats, featuresOf } from '../../core/content.js';
import { OVERLAY_KINDS } from '../../core/overlay.js';
import { sniffStudy } from '../../core/studydata.js';
import { classify, otherEdition, readMetadata } from '../../core/formats/pack.js';
import { aboutText, lossOf, optionsFor, WRITERS } from '../../core/formats/write.js';
import { twoLetter } from '../../core/langcode.js';
import { normalName, onDevice } from '../../core/sources.js';
import { fromKeyboard, pointOf } from '../../shell/passagemenu.js';
import { createSources } from '../../services/sources.js';
import { pickFile, saveText } from '../../services/transfer.js';
import { gzipText, makeDeflatedZip, openZip } from '../../services/zip.js';
import { fill, formatBytes, h, keepPlace } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { strongsLine } from '../../shell/trinfo.js';
import { openMenu } from '../../shell/menu.js';
import { currentLocale, L, when } from '../../shell/i18n.js';
import { requestPersistence, storageStatus } from '../../services/store.js';

/** Where Translations can take a translation from, in the order they are offered; All is the listed ones together. */
const SOURCE_IDS = Object.freeze(['all', 'catalog', 'getbible', 'ebible', 'url', 'file']);
const SOURCE_ICON = Object.freeze({ all: 'globe', catalog: 'library', getbible: 'db', ebible: 'book', url: 'link', file: 'files' });
/** The listed sources All brings together, in the order a translation is taken from when several have it. */
const LISTED = Object.freeze(['catalog', 'getbible', 'ebible']);
/**
 * A language's name as the browser knows it, in a language given by code:
 * nameOf('my', 'en') is "Burmese", nameOf('my', 'my') is "မြန်မာ". Null
 * where the browser has no name of its own for it.
 */
function nameOf(key, inLanguage) {
  if (!/^[a-z]{2,3}$/.test(key)) return null;
  try {
    const name = new Intl.DisplayNames([inLanguage], { type: 'language', fallback: 'none' }).of(key);
    return name && name !== key ? name : null;
  } catch {
    return null;
  }
}
/** A language's key: its two-letter code where it has one, so eBible.org's `mya` and the catalog's `my` are one. */
const languageKeyOf = (code, name) => twoLetter(code ?? '') ?? (String(code || name || '').trim().toLowerCase() || '?');
/**
 * About how many rows of a long list are drawn at a time. eBible.org lists
 * over a thousand translations; the list is drawn a batch of whole languages
 * at a time, the next as the reader scrolls near the end, so every language
 * is reachable by scrolling and each heading counts all of its own.
 */
const LIST_STEP = 150;
/** The feature record: which source Translations was last on. */
const KEY = 'library';


/** The feature record holding the export dialog's last answers. */
const EXPORT_KEY = 'library.export';

/**
 * Where each kind of study data can be had, as its publisher gives it out.
 * "Get" downloads the file and imports it as if it had been chosen; where a
 * site will not let a web page download from it, the reader is told so and
 * pointed at the page to save the file from.
 */
const STUDY_SOURCES = Object.freeze([
  {
    id: 'openbible', type: 'crossrefs', name: 'OpenBible.info cross-references', licence: 'CC BY 4.0',
    url: 'https://a.openbible.info/data/cross-references.zip', page: 'https://www.openbible.info/labs/cross-references/',
  },
  {
    id: 'nave', type: 'topics', name: 'Nave’s Topical Bible (1896)', licence: 'public domain',
    url: 'https://ccel.org/ccel/n/nave/bible.xml', page: 'https://ccel.org/ccel/nave/bible',
  },
  {
    id: 'easton', type: 'dictionary', name: 'Easton’s Bible Dictionary (1897)', licence: 'public domain',
    url: 'https://ccel.org/ccel/e/easton/ebd2.xml', page: 'https://ccel.org/ccel/easton/ebd2',
  },
]);
const STUDY_TYPES = Object.freeze(['crossrefs', 'topics', 'dictionary']);
const STUDY_ICON = Object.freeze({ crossrefs: 'link', topics: 'tag', dictionary: 'book-open' });
/** How many translations a button's menu lists before "All translations". */
const MENU_MAX = 8;

export default {
  id: 'library',
  setup(ctx) {
    const { annotations, category, library, records, registry, shell, state } = ctx;
    const progress = new Map(); // identify -> text
    // The page repaints itself while it is open; an import can be started from
    // the command palette with the page shut, and then there is nothing to
    // repaint and nothing that needs to be.
    let repaint = () => {};
    const saved = records.get(KEY, null);
    const sources = createSources({ store: ctx.store, platform: ctx.platform, config: ctx.config });
    /** The open Library's way to show one source, for commands run from elsewhere. */
    let openSource = null;
    /** Set while the Library is open: shows what is on this device, where a file just added now is. */
    let showHome = null;
    /** The page the Library opens on next, when something asked for one while it was shut. */
    let pendingPage = null;
    /** Show the Study data page — open, or the next time the Library opens. */
    let studyGo = null;
    const showStudy = () => {
      if (studyGo) studyGo();
      else pendingPage = 'study';
      ctx.shell.openDoc('library');
    };

    async function check() {
      try {
        const { changed } = await library.checkForUpdates({ force: true });
        shell.notify(L(changed ? 'lib.catalogChanged' : 'lib.catalogSame'));
      } catch (err) {
        shell.notify(L('lib.catalogFailed', { why: err.message }), 'error');
      }
    }

    /**
     * Ask the browser to keep what is stored when space runs short. It may
     * agree, refuse, or ask the reader; whichever it does is reported.
     */
    async function keep() {
      const granted = await requestPersistence();
      shell.notify(L(granted ? 'lib.kept' : 'lib.notKept'), granted ? 'ok' : 'info');
    }

    /**
     * Lay an overlay over a translation, or take one off: the translation is
     * installed again from its file with the kinds asked for. A draft is
     * explained before it is added; nothing is added without the press.
     */
    async function setOverlay(row, kind, on) {
      const offered = row.overlays?.[kind];
      const name = row.entry?.name ?? row.identify;
      const what = L(`lib.ov.${kind}`);
      if (on && offered?.review) {
        const sure = await shell.confirm({ title: L('lib.ov.addDraft', { what }), body: L(`lib.ov.${kind}DraftHint`), confirm: L('lib.ov.add', { what }) });
        if (!sure) return;
      }
      const has = OVERLAY_KINDS.filter((one) => row.held?.overlays?.[one]);
      const kinds = on ? [...new Set([...has, kind])] : has.filter((one) => one !== kind);
      await act(row.identify, 'install', { overlays: kinds, said: L(on ? 'msg.ovAdded' : 'msg.ovRemoved', { what, name }) });
      // Numbers asked for and not shown would look like nothing happened.
      if (on && kind === 'strongs' && row.held && state.get().strongsMode !== 'numbers' && (await library.status()).find((one) => one.identify === row.identify)?.held?.overlays?.strongs) state.set({ strongsMode: 'numbers' });
    }

    async function act(identify, action, { overlays = null, said = null } = {}) {
      // The reader knows the translation by its name, not by the file it is in.
      const name = library.catalog?.get(identify)?.name ?? identify;
      progress.set(identify, L(action === 'remove' ? 'lib.removing' : 'lib.starting'));
      try {
        if (action === 'remove') {
          await library.remove(identify);
          shell.notify(L('lib.removed', { name }));
        } else {
          const result = await library.install(identify, overlays ? { overlays } : {});
          // Only what a reader can act on: a catalog that disagrees with the
          // file. How the file differs from the canon belongs with the
          // translation itself, not in a message that disappears.
          const notes = result.versionMismatch
            ? L('lib.versionMismatch', { catalog: result.versionMismatch.catalog, file: result.versionMismatch.file })
            : '';
          // What the repository can lay over it and a reader has to ask for
          // (a draft) is offered here, once it is installed, and not taken.
          const offered = library.overlaysFor(identify);
          const more = OVERLAY_KINDS.filter((kind) => offered[kind]?.review && !result.overlays?.[kind]);
          shell.notify(said ?? (notes ? L('lib.installedNoted', { name, notes }) : L('lib.installed', { name })), 'ok', {
            actions: [
              { label: L('lib.readIt'), icon: 'book-open', run: () => shell.readTranslation(identify) },
              ...(overlays ? [] : more.map((kind) => ({
                label: L('lib.ov.addDraft', { what: L(`lib.ov.${kind}`) }), icon: 'plus',
                run: async () => setOverlay((await library.status()).find((row) => row.identify === identify), kind, true),
              }))),
            ],
          });
          // A verse an overlay was not made for keeps the master's text: said, with how many.
          const refused = Object.values(result.overlays ?? {}).reduce((n, one) => n + one.refused, 0);
          if (refused) shell.notify(L('msg.ovRefused', { n: refused, name }));
        }
      } catch (err) {
        shell.notify(`${name}: ${err.message}`, 'error');
      } finally {
        progress.delete(identify);
      }
    }

    /**
     * Bring in a translation the catalog does not carry.
     *
     * The question in the middle — *what is this file?* — is the only part of
     * this worth arguing about, so: it is asked because a file's extension is a
     * poor witness (`.xml` is three formats and `.txt` is any of them), the
     * answer is already filled in from the file's own contents, and getting it
     * wrong costs a press. It is not a gate, it collects nothing, and a reader
     * who accepts every default never types a character.
     *
     * The other three answers exist because most formats cannot carry them. A
     * USFM file knows it is Genesis and has no idea what translation it belongs
     * to; a spreadsheet of verses knows neither.
     */
    async function importFile(given = null) {
      const file = given ?? await pickFile({
        accept: '.zip,.json,.usfm,.sfm,.usfx,.usx,.osis,.xml,.zef,.csv,.tsv,.txt,text/*,application/zip',
      });
      if (!file) return;
      if (/\.zip$/i.test(file.name) || isZip(file.bytes)) { await importArchive(file); return; }
      if (isLexicon(file.text)) { await importLexicon(file); return; }
      if (sniffStudy(file.text)) { await importStudyFile(file, file.studyType ?? null); return; }

      const guesses = sniff(file.text, file.name);
      if (!guesses.length) {
        shell.notify(L('imp.unknown', { file: file.name }), 'error');
        return;
      }
      const best = guesses[0].id;
      const found = describe(file.text, best, file.name);
      /** The format the boxes were last filled for. */
      let describedAs = best;

      const answers = await shell.form({
        title: L('imp.title'),
        lede: L('imp.lede', { file: file.name, size: formatBytes(file.size) }),
        confirm: L('imp.do'),
        fields: [
          {
            id: 'format',
            label: L('imp.format'),
            hint: L('imp.formatHint'),
            type: 'choice',
            value: best,
            options: FORMATS.map((format) => ({
              id: format.id,
              label: L(`imp.fmt.${format.id}`),
              sub: confidenceOf(guesses, format.id),
            })),
          },
          { id: 'name', label: L('imp.name'), value: found.name, placeholder: L('imp.namePh') },
          { id: 'identify', label: L('imp.identify'), hint: L('imp.identifyHint'), value: found.identify },
          { id: 'language', label: L('imp.language'), hint: L('imp.languageHint'), value: found.language },
        ],
        // Choosing a different format re-reads the file for what that format
        // says about itself, so the boxes agree with the answer above them.
        // Only then: this runs after every answer, and re-reading on a
        // keystroke put the file's guess back over what was being typed —
        // the boxes looked disabled.
        onChange: (values, set) => {
          if (values.format === describedAs) return;
          describedAs = values.format;
          const again = describe(file.text, values.format, file.name);
          set('name', again.name);
          set('identify', again.identify);
          set('language', again.language);
        },
      });
      if (!answers) return;

      const identify = slug(answers.identify || answers.name || file.name);
      progress.set(identify, L('lib.starting'));
      repaint();
      try {
        const result = await library.importTranslation({
          text: file.text,
          format: answers.format,
          identify,
          info: { name: answers.name, language: answers.language, source: file.name },
        });
        const notes = [
          `${L('lbl.books', { n: result.stats.books })}, ${L('lbl.verses', { n: result.stats.verses })}`,
          strongsLine(result.stats),
          result.diagnostics.length ? L('lbl.differs', { n: result.diagnostics.length }) : '',
          result.report?.notes ? L('imp.notesDropped', { n: result.report.notes }) : '',
          result.report?.skipped ? L('imp.skipped', { n: result.report.skipped }) : '',
        ].filter(Boolean).join(' · ');
        shell.notify(L('imp.done', { name: answers.name || identify, notes }), 'ok', { actions: [{ label: L('lib.readIt'), icon: 'book-open', run: () => shell.readTranslation(identify) }] });
        showHome?.();
      } catch (err) {
        shell.notify(`${file.name}: ${err.message}`, 'error');
      } finally {
        progress.delete(identify);
        repaint();
      }
    }

    /** A lexicon file: STEPBible's TBESH/TBESG, or this app's own JSON lexicon. */
    function isLexicon(text) {
      if (isStepLexicon(text)) return true;
      if (!/^\s*\{/.test(text ?? '')) return false;
      return /"kind"\s*:\s*"lexicon"/.test(String(text).slice(0, 400));
    }

    async function importLexicon(file) {
      if (!ctx.lexicons) throw new Error(L('lex.unavailable'));
      try {
        const lex = await ctx.lexicons.adopt(file.text, file.name);
        shell.notify(L('lex.adopted', {
          name: lex.name, n: Object.keys(lex.entries).length, testament: L(lex.testament === 'H' ? 'lex.hebrew' : 'lex.greek'),
        }), 'ok');
      } catch (err) {
        shell.notify(`${file.name}: ${err.message}`, 'error');
      }
    }

    /**
     * Study data: cross-references, a topical index, a dictionary
     * (core/studydata.js). A ThML reference work can be read either as a
     * dictionary or as a topical index, so the reader is asked which, with
     * the work's own title to go on; the other formats say what they are.
     */
    async function importStudyFile(file, studyType = null) {
      if (!ctx.study) { shell.notify(L('sd.unavailable'), 'error'); return; }
      const found = sniffStudy(file.text);
      let type = studyType ?? found?.type ?? null;
      if (!type && found?.format === 'thml') {
        const title = /<DC\.Title>([\s\S]*?)<\/DC\.Title>/.exec(file.text)?.[1]?.replace(/<[^>]+>/g, '').trim() ?? file.name;
        const answers = await shell.form({
          title: L('sd.readAs'),
          lede: L('sd.readAsLede', { file: title }),
          confirm: L('imp.do'),
          fields: [{
            id: 'type', label: L('sd.readAsField'), type: 'choice',
            value: /topic/i.test(title) ? 'topics' : 'dictionary',
            options: ['dictionary', 'topics'].map((id) => ({ id, label: L(`sd.type.${id}`), sub: L(`sd.typeHint.${id}`) })),
          }],
        });
        if (!answers) return;
        type = answers.type;
      }
      progress.set(`study:${file.name}`, L('lib.converting'));
      shell.notify(L('sd.importing', { name: file.name }), 'info', { about: `study:${file.name}` });
      try {
        const meta = await ctx.study.importFile({ text: file.text, name: file.name, studyType: type });
        shell.notify(L('sd.imported', { name: meta.name, n: meta.count, kind: L(`sd.type.${meta.type}`) }), 'ok', {
          about: `study:${file.name}`,
          actions: meta.type === 'crossrefs' ? [] : [{
            label: L('sd.show'), icon: meta.type === 'topics' ? 'tag' : 'book-open',
            run: () => ctx.registry.verbs().find((verb) => verb.word === (meta.type === 'topics' ? 'topic' : 'define'))?.run(''),
          }],
        });
        showStudy?.();
      } catch (err) {
        shell.notify(`${file.name}: ${err.message}`, 'error', { about: `study:${file.name}` });
      } finally {
        progress.delete(`study:${file.name}`);
        repaint?.();
      }
    }

    /**
     * A published bundle, as a zip.
     *
     * This is how a translation actually arrives — `engkjvcpb_usfx.zip` from
     * eBible.org is the scripture, the translation's own book names, its
     * metadata and its copyright notice, in one download. Taking the whole
     * archive means the import knows what the translation is called and what it
     * calls Genesis, instead of asking a reader who would have to go and look.
     */
    async function importArchive(file) {
      let files;
      let entries;
      try {
        ({ files, entries } = await readArchive(file.bytes, file.name));
      } catch (err) {
        shell.notify(`${file.name}: ${err.message}`, 'error');
        return;
      }

      // OpenBible.info's cross-references come as a zip of one text file.
      const study = classify(files).scripture.length ? null : files.find((f) => sniffStudy(f.text));
      if (study) { await importStudyFile({ ...study, size: study.text.length }, file.studyType ?? null); return; }

      // A download from eBible.org that is not the data: say which one is.
      const other = classify(files).scripture.length ? null : otherEdition(files, file.name);
      if (other) {
        shell.notify(L(`imp.edition.${other.kind}`, { file: file.name, instead: other.instead }), 'error');
        return;
      }

      const found = packDescribe(files, file.name);
      const answers = await shell.form({
        title: L('imp.packTitle'),
        lede: L('imp.packLede', {
          file: file.name,
          size: formatBytes(file.size),
          n: entries.length,
          what: found.summary,
        }),
        confirm: L('imp.do'),
        fields: [
          { id: 'name', label: L('imp.name'), value: found.name, placeholder: L('imp.namePh') },
          { id: 'identify', label: L('imp.identify'), hint: L('imp.identifyHint'), value: found.identify },
          { id: 'language', label: L('imp.language'), hint: L('imp.languageHint'), value: found.language },
        ],
      });
      if (!answers) return;

      const identify = slug(answers.identify || answers.name || file.name);
      progress.set(identify, L('lib.starting'));
      repaint();
      try {
        const result = await library.importPack({
          files,
          identify,
          info: { name: answers.name, language: answers.language, source: file.name },
        });
        const report = result.report ?? {};
        const notes = [
          `${L('lbl.books', { n: result.stats.books })}, ${L('lbl.verses', { n: result.stats.verses })}`,
          strongsLine(result.stats),
          report.named ? L('imp.withNames', { n: report.named }) : '',
          result.diagnostics.length ? L('lbl.differs', { n: result.diagnostics.length }) : '',
        ].filter(Boolean).join(' · ');
        shell.notify(L('imp.done', { name: answers.name || identify, notes }), 'ok', { actions: [{ label: L('lib.readIt'), icon: 'book-open', run: () => shell.readTranslation(identify) }] });
        showHome?.();
      } catch (err) {
        shell.notify(`${file.name}: ${err.message}`, 'error');
      } finally {
        progress.delete(identify);
        repaint();
      }
    }

    /**
     * The text files in a zip, as the pack importer takes them. Only text: a
     * bundle carries fonts and signatures too, and inflating a 4 MB font to
     * look at it would be work for nothing.
     */
    async function readArchive(bytes, name) {
      const entries = openZip(bytes);
      const wanted = entries.filter((entry) => entry.size > 0 && entry.size < 80 * 1024 * 1024
        && !/\.(?:ttf|otf|woff2?|png|jpe?g|gif|pdf|zip|epub|mobi)$/i.test(entry.name));
      const files = [];
      for (const entry of wanted) {
        // browserBible's search indexes are derived from the pages beside
        // them and can run to tens of megabytes; their names are enough to
        // say they were there.
        if (/(^|\/)index(lemma)?\//.test(entry.name)) { files.push({ name: entry.name, text: '' }); continue; }
        try {
          files.push({ name: entry.name.split('/').pop(), text: await entry.text() });
        } catch {
          // One unreadable member is not a reason to refuse the archive; the
          // assembler reports what it did not use.
        }
      }
      if (!files.length) throw new Error(L('imp.emptyZip', { file: name }));
      return { files, entries };
    }

    /** The texts of a downloaded zip, for a source that already said what it holds. */
    const archiveTexts = async (bytes, name) => (await readArchive(bytes, name)).files;

    /**
     * What is in this archive, for the dialog — read from the bundle's own
     * metadata where it has any, so the reader confirms rather than types.
     */
    function packDescribe(files, archiveName) {
      if (isBrowserBible(files)) {
        let meta = {};
        try { meta = JSON.parse(files.find((f) => f.name.split('/').pop() === 'info.json').text); } catch { /* the import says what is wrong */ }
        const pages = files.filter((f) => /^[A-Z0-9]{2}\d{1,3}\.html$/.test(f.name.split('/').pop())).length;
        return {
          name: meta.name || meta.nameEnglish || '',
          identify: slug(meta.abbr || meta.id || archiveName),
          language: meta.lang || '',
          summary: L('imp.packBrowserBible', { n: pages, indexes: files.some((f) => /(^|\/)index(lemma)?\//.test(f.name)) ? L('imp.packIndexes') : '' }),
        };
      }
      // The same question the assembler asks, asked the same way: this was
      // counting the copyright notice as a scripture file.
      const { meta, names, scripture } = classify(files);
      const declared = meta ? readMetadata(meta.text) : {};
      const kind = scripture.length ? sniff(scripture[0].text, scripture[0].name)[0].id : null;
      return {
        name: declared.name ?? '',
        identify: slug(declared.identify || declared.shortname || archiveName),
        language: declared.language ?? '',
        summary: scripture.length
          ? L('imp.packFound', {
            n: scripture.length,
            format: kind ? L(`imp.fmt.${kind}`) : '?',
            named: names ? L('imp.packNames') : '',
          })
          : L('imp.packNothing'),
      };
    }

    /** A zip begins "PK\u0003\u0004", whatever it has been renamed to. */
    const isZip = (bytes) => bytes?.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b
      && bytes[2] === 0x03 && bytes[3] === 0x04;

    /**
     * Write a translation out, in a format somebody else's software reads.
     *
     * This is the other half of the import, and it is the same machinery run
     * backwards: `core/formats/write.js` emits, and the reader chooses what and
     * how much. The scope exists because "convert my Bible" is rarely the
     * question — it is usually one book for a lesson, or the New Testament for
     * a phone app that cannot hold more.
     *
     * What a format cannot carry is stated before the button, not after the
     * download: a converter that implies a round trip through this app is
     * lossless would be lying.
     */
    async function exportTranslation(identify) {
      const held = (await ctx.store.list()).find((row) => row.identify === identify);
      if (!held) { shell.notify(L('exp.notHeld'), 'error'); return; }
      const name = held.info?.name ?? identify;
      const notes = annotations.allNotes().filter((note) => String(note.text ?? '').trim());
      const saved = exportPrefs();

      // What the translation carries, asked of the worker while the dialog is
      // already open: until it answers, every chip is offered.
      let has = null;
      let setLater = null;
      let latest = null;
      library.probe(identify).then((found) => {
        has = found;
        if (setLater && latest) setLater('live', summary(latest));
      }).catch(() => { /* the chips stay offered; the export itself reports any fault */ });

      const writerOf = (values) => WRITERS.find((w) => w.id === values.format);
      const applies = (values, option) => optionsFor(values.format).includes(option);
      /** How many files the answers produce before any packaging. */
      const fileCount = (values) => {
        const books = booksFor(values, []);
        const count = books ? books.length : category.books.length;
        return writerOf(values)?.single ? 1 : count;
      };
      const carries = (option) => option === 'notes' ? notes.length > 0 : !has || has[option];

      /** What the answers so far add up to, in one line. */
      const summary = (values) => {
        latest = values;
        const books = booksFor(values, []);
        const list = books ?? category.books.map((book) => book.id);
        const chapters = list.reduce((n, id) => n + (category.hasBook(id) ? category.book(id).chapters : 0), 0);
        if (!list.length) return L('exp.summaryNone', { what: String(values.book ?? '').trim() });
        const files = fileCount(values);
        const packed = values.pack === 'zip'
          ? L('exp.filesMany', { n: files + 1 })
          : L('exp.oneFile');
        const all = category.books.reduce((n, book) => n + book.chapters, 0);
        const bytes = estimate(held.bytes ?? 0, values, chapters / all);
        return [
          L('exp.summary', { books: list.length, chapters, files: packed }),
          bytes ? L('exp.about', { size: formatBytes(bytes) }) : '',
          ...lossOf(values.format).map((id) => L(`exp.loss.${id}`)),
        ].filter(Boolean).join(' ');
      };

      const formatNow = saved.format;
      const mine = (format) => saved.formats[format] ?? {};
      const answers = await shell.form({
        title: L('exp.title', { name }),
        confirm: L('exp.do'),
        fields: [
          {
            type: 'group',
            fields: [
              {
                id: 'format',
                label: L('exp.format'),
                type: 'select',
                value: formatNow,
                options: WRITERS.map((writer) => ({ id: writer.id, label: L(`src.fmt.${writer.id}`) })),
              },
              {
                id: 'pack',
                label: L('exp.package'),
                type: 'select',
                value: mine(formatNow).pack ?? 'file',
                options: [
                  { id: 'file', label: L('exp.pack.file'), show: (v) => fileCount(v) === 1 },
                  { id: 'gzip', label: L('exp.pack.gzip'), show: (v) => fileCount(v) === 1 },
                  { id: 'zip', label: L('exp.pack.zip') },
                ],
              },
            ],
          },
          {
            id: 'scope',
            label: L('exp.scope'),
            type: 'choice',
            value: 'all',
            options: [
              { id: 'all', label: L('exp.all') },
              ...category.testaments.map((t) => ({ id: `t${t.id}`, label: t.name })),
            ],
            // Naming books is the same question, answered more precisely, so
            // it belongs on the same line rather than under a choice that
            // exists only to point at it.
            free: { id: 'book', label: L('exp.book'), placeholder: L('exp.bookPlaceholder') },
          },
          {
            id: 'include',
            label: L('exp.include'),
            type: 'chips',
            value: mine(formatNow).include ?? ['strongs', 'headings', 'references'],
            options: ['strongs', 'headings', 'references', 'notes'].map((option) => ({
              id: option,
              label: L(`exp.inc.${option}`),
              show: (v) => applies(v, option) && carries(option),
            })),
          },
          {
            type: 'group',
            fields: [
              {
                id: 'output',
                label: L('exp.output'),
                type: 'select',
                value: mine(formatNow).output ?? 'readable',
                show: (v) => applies(v, 'compact'),
                options: [
                  { id: 'readable', label: L('exp.out.readable') },
                  { id: 'compact', label: L('exp.out.compact') },
                ],
              },
              {
                id: 'names',
                label: L('exp.names'),
                type: 'select',
                value: mine(formatNow).names ?? 'own',
                show: (v) => applies(v, 'names'),
                options: [
                  { id: 'own', label: L('exp.names.own') },
                  { id: 'english', label: L('exp.names.english') },
                ],
              },
            ],
          },
          { id: 'live', type: 'note', value: '' },
        ],
        // The live line is written on open and after every answer, so nobody
        // presses Export to find out what Export would do.
        onChange: (values, set) => { setLater = set; set('live', summary(values)); },
      });
      if (!answers) return;

      const wanted = booksFor(answers, []);
      if (wanted && !wanted.length) { shell.notify(L('exp.noBooks', { what: answers.book }), 'error'); return; }
      await rememberExport(answers);

      // Only what this format has a use for goes to the writer, and only what
      // the reader could see: a chip hidden for this translation is not an
      // answer, whatever it was left at last time.
      const options = {};
      for (const option of optionsFor(answers.format)) {
        if (option === 'compact') options.compact = answers.output === 'compact';
        else if (option === 'names') options.names = answers.names;
        else options[option] = carries(option) ? answers.include.includes(option) : option !== 'notes';
      }
      if (options.notes) options.noteLabel = L('exp.noteLabel');

      progress.set(identify, L('exp.working'));
      repaint();
      try {
        const { files } = await library.exportTranslation({
          identify, format: answers.format, books: wanted, options,
          notes: options.notes ? notes.map(({ book, chapter, verse, to, text, created }) => ({ book, chapter, verse, to, text, created })) : [],
        });
        if (!files.length) { shell.notify(L('exp.nothing'), 'error'); return; }
        const stem = `${identify}-${answers.format}`;
        let out;
        if (answers.pack === 'zip' || files.length > 1) {
          const about = aboutText(await ctx.store.getMeta(identify), {
            format: L(`src.fmt.${answers.format}`), generated: new Date().toISOString().slice(0, 10),
          });
          out = { name: `${stem}.zip`, blob: await makeDeflatedZip([...files, { name: 'ABOUT.txt', text: about }]) };
        } else if (answers.pack === 'gzip') {
          out = { name: `${files[0].name}.gz`, blob: await gzipText(files[0].text) };
        } else {
          out = { name: files[0].name, blob: new Blob([files[0].text], { type: 'text/plain;charset=utf-8' }) };
        }
        saveText(out.name, out.blob);
        shell.notify(files.length === 1
          ? L('exp.done', { name: out.name, size: formatBytes(out.blob.size) })
          : L('exp.doneMany', { n: files.length, name: out.name, size: formatBytes(out.blob.size) }), 'ok');
      } catch (err) {
        shell.notify(`${name}: ${err.message}`, 'error');
      } finally {
        progress.delete(identify);
        repaint();
      }
    }

    /**
     * The export choices last made, per format, so a reader who always wants
     * compact JSON without Strong's numbers says so once. Kept as a feature
     * record, so it travels in the settings export. Anything unrecognised is
     * dropped rather than trusted: the record may come from a newer build.
     */
    function exportPrefs() {
      const raw = records.get(EXPORT_KEY, null);
      const formats = {};
      const ids = new Set(WRITERS.map((w) => w.id));
      for (const [format, prefs] of Object.entries(raw?.formats ?? {})) {
        if (!ids.has(format) || !prefs || typeof prefs !== 'object') continue;
        formats[format] = {
          ...(['file', 'gzip', 'zip'].includes(prefs.pack) ? { pack: prefs.pack } : {}),
          ...(['readable', 'compact'].includes(prefs.output) ? { output: prefs.output } : {}),
          ...(['own', 'english'].includes(prefs.names) ? { names: prefs.names } : {}),
          ...(Array.isArray(prefs.include)
            ? { include: prefs.include.filter((id) => ['strongs', 'headings', 'references', 'notes'].includes(id)) }
            : {}),
        };
      }
      return { format: ids.has(raw?.format) ? raw.format : 'native', formats };
    }

    function rememberExport(answers) {
      const prefs = exportPrefs();
      prefs.format = answers.format;
      prefs.formats[answers.format] = {
        pack: answers.pack, output: answers.output, names: answers.names, include: [...answers.include],
      };
      return records.save(EXPORT_KEY, prefs);
    }

    /**
     * Roughly how big the download will be, from the size of the stored copy.
     * Said as "about": the ratios are measured on full Bibles and a single
     * short book strays from them, which the notice after the save corrects.
     */
    function estimate(storedBytes, values, share) {
      if (!storedBytes) return 0;
      const RATIO = { native: 1, usfm: 0.8, usx: 1.6, osis: 1.4, zefania: 1.2, csv: 0.85, markdown: 0.85 };
      let bytes = storedBytes * share * (RATIO[values.format] ?? 1);
      if (values.output === 'compact' && optionsFor(values.format).includes('compact')) bytes *= 0.85;
      if (values.pack !== 'file') bytes *= 0.3;
      return Math.max(1024, Math.round(bytes));
    }

    /**
     * Which books an answer means. A typed name wins over the chosen scope,
     * because somebody who typed "Psalms" has been more specific than the
     * segment above it.
     */
    function booksFor(answers, held) {
      const typed = String(answers.book ?? '').trim();
      if (typed) {
        const found = typed.split(/[,;]+/).map((part) => lookupBook(part.trim())).filter(Boolean);
        return found.length ? [...new Set(found)] : [];
      }
      if (answers.scope === 'all') return null;
      const [kind, id] = [answers.scope[0], Number(answers.scope.slice(1))];
      const inScope = category.books
        .filter((book) => (kind === 't' ? book.testament === id : book.section === id))
        .map((book) => book.id);
      return held.length ? inScope.filter((book) => held.includes(book)) : inScope;
    }

    /**
     * A book by whatever the reader called it.
     *
     * Exact first, then prefix — because the canon calls book 19 "Psalm" and
     * almost everybody types "Psalms", and refusing that is being right in a
     * way that helps nobody.
     */
    function lookupBook(text) {
      if (!text) return null;
      const found = shell.readPassage(text);
      if (found?.book) return found.book;
      const wanted = text.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!wanted) return null;
      const names = (book) => [book.name, book.shortname, ...book.abbr]
        .map((one) => String(one).toLowerCase().replace(/[^a-z0-9]/g, ''));
      return category.books.find((book) => names(book).includes(wanted))?.id
        ?? category.books.find((book) => names(book).some((one) => one.startsWith(wanted) || wanted.startsWith(one)))?.id
        ?? null;
    }

    /** "BHS · Biblia hebraica", from what is stored, for a row with no catalog entry. */
    function ownTitle(row) {
      const info = row.held?.info;
      if (!info?.name) return row.identify;
      const short = info.shortname && info.shortname.toLowerCase() !== info.name.toLowerCase() ? info.shortname : '';
      return short ? `${short} · ${info.name}` : info.name;
    }

    /** What a stored translation was imported from, named. */
    const formatName = (id) => (FORMATS.some((f) => f.id === id) ? L(`imp.fmt.${id}`) : L('lib.offline'));

    /** How sure the sniff was about one format, in words. */
    function confidenceOf(guesses, id) {
      const found = guesses.find((g) => g.id === id);
      if (!found) return L('imp.no');
      if (found.confidence >= 0.8) return L('imp.likely');
      return found.confidence >= 0.5 ? L('imp.maybe') : L('imp.possible');
    }

    /**
     * The languages this device asks for, most wanted first, as two-letter
     * codes: what the reader is most likely to want to read.
     */
    const wanted = new Set((typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language])
      .filter(Boolean).map((tag) => twoLetter(tag)).filter(Boolean));
    /**
     * Is this one of the reader's own languages?
     *
     * Both sides go through the same mapping, which they did not before: the
     * catalog names a language by its 639-3 code (`nob`, `fin`) and a browser
     * asks for 639-1 (`nb`, `fi`), so this compared two codes that can never be
     * equal and nobody's language was ever recognised. A reader in Oslo was
     * shown sixty translations in alphabetical order with the Norwegian ones
     * somewhere in the middle and no mark on them.
     */
    const suggested = (row) => {
      const code = twoLetter(row.entry?.language.name ?? row.entry?.language.text
        ?? row.held?.info?.language?.iso?.['639-1'] ?? row.held?.info?.language?.name ?? row.language?.code ?? '');
      return Boolean(code) && wanted.has(code);
    };

    // A reader with nothing installed cannot read anything, so the first run
    // opens here rather than on an empty workspace — unless another feature has
    // taken the first screen, in which case this list is one press away from it
    // and does not need to open over it.
    ctx.shell.whenReady(async () => {
      if (ctx.shell.firstRunClaimed) return;
      const installed = await ctx.store.list();
      if (installed.length) return;
      ctx.shell.openDoc('library');
    });

    registry.command({ id: 'library.check', title: L('cmd.checkUpdates'), icon: 'sync', run: check });
    registry.command({
      id: 'library.import',
      title: L('imp.cmd'),
      icon: 'enter',
      run: () => importFile().catch((err) => shell.notify(err.message, 'error')),
    });
    registry.command({
      id: 'library.open', title: L('doc.library'), icon: 'library', ribbon: true, opens: 'library', run: () => ctx.shell.openDoc('library'),
      // The translations to read, one press away; then the Library itself.
      menu: async () => {
        const installed = (await ctx.store.list()).sort((a, b) => (a.info.shortname ?? a.identify).localeCompare(b.info.shortname ?? b.identify));
        const reading = ctx.state.get().translation;
        return [
          ...(installed.length ? [{ kind: 'label', title: L('lib.menuRead') }] : []),
          ...installed.slice(0, MENU_MAX).map((t) => ({
            id: t.identify, title: t.info.name || t.identify, sub: t.info.shortname || t.identify, icon: t.identify === reading ? 'check' : 'book',
            active: t.identify === reading, run: () => ctx.shell.readTranslation(t.identify),
          })),
          { id: 'open', title: L(installed.length > MENU_MAX ? 'lib.menuAll' : 'lib.menuGet'), icon: 'download', run: () => ctx.shell.openDoc('library') },
        ];
      },
    });
    registry.command({ id: 'library.study', title: L('sd.cmd'), icon: 'dir', run: () => showStudy() });

    registry.doc({
      id: 'library',
      title: L('doc.library'),
      icon: 'library',
      mount(el) {
        let disposed = false;
        const run = () => render().catch((err) => shell.notify(err.message, 'error'));
        repaint = run;
        /**
         * Two pages in one tab. "On this device" is the home: only what is
         * here, so it stays short and calm. "Translations" is the studio for
         * bringing translations in, one source at a time. The home is where
         * the Library opens whenever something is here; with nothing here,
         * there is nothing to show but where to get it.
         */
        let page = pendingPage;
        pendingPage = null;
        let source = SOURCE_IDS.includes(saved?.source) ? saved.source : 'all';
        let query = '';
        /**
         * A language picked from the field's list, shown in the field as a
         * chip: { key, label }. The list of languages opens when the field is
         * pressed, under it, or over the keyboard on a phone.
         */
        let lang = null;
        let langOpen = false;
        let langHi = -1;
        /** @type {'yours' | 'most'} */
        let langOrder = saved?.langOrder === 'most' ? 'most' : 'yours';
        /** The languages of what the page lists now, by key: { key, label, native, n }; null where it lists none. */
        let langsNow = null;
        /** The keys the list shows, in order, for the arrow keys. */
        let langFlat = [];
        /** How many translations the words typed match, for the list's foot. */
        let wordsMatch = 0;
        /** How far down a long source list is drawn, for which list and search. */
        let drawn = { key: '', rows: LIST_STEP };
        /** @type {IntersectionObserver | null} */
        let moreWatch = null;
        /** What each row drawn stands for, by its element: for the menu a secondary press opens. */
        const drawnRows = new WeakMap();
        /** A source's list once read, by id: { rows, fetchedAt } or { error }. */
        const lists = new Map();

        const filter = h('input', {
          type: 'search', spellcheck: 'false', autocomplete: 'off',
          placeholder: L('lib.filter'), 'aria-label': L('lib.filter'),
          oninput: (e) => { query = e.currentTarget.value; langHi = query.trim() ? 0 : -1; if (langsNow) langOpen = true; run(); },
          onfocus: () => { if (!onPhone()) openLangs(); },
          // Leaving the field (Tab, a press elsewhere) closes the list.
          onblur: () => setTimeout(() => { if (!onPhone() && document.activeElement !== filter && !langPanel.contains(document.activeElement)) closeLangs(); }, 150),
          // On a phone the field opens the sheet and its field takes the
          // keyboard, in the same press (iOS gives a keyboard only then).
          onpointerdown: (e) => { if (onPhone() && langsNow) e.preventDefault(); },
          onclick: () => { if (!onPhone()) { openLangs(); return; } if (!langsNow) return; openLangs(); sheetInput.value = query; sheetInput.focus(); },
          onkeydown: (e) => langKey(e),
        });
        const chipSlot = h('span', { class: 'lib-lang-slot' });
        // A press anywhere in the list keeps the field's focus, so the list
        // stays open; only its rows and switches act.
        const langPanel = h('div', {
          class: 'lib-langs', hidden: true, role: 'listbox', 'aria-label': L('lib.langs.label'),
          onpointerdown: (e) => { if (!onPhone() && !e.target.closest('input')) e.preventDefault(); },
        });
        const langDim = h('div', { class: 'lib-langs-dim', hidden: true, onclick: () => closeLangs() });
        /** A phone's sheet carries its own field: the page's is under the sheet. */
        const sheetInput = h('input', {
          type: 'search', spellcheck: 'false', autocomplete: 'off', enterkeyhint: 'search',
          placeholder: L('lib.filterAll'), 'aria-label': L('lib.filterAll'),
          oninput: (e) => { query = e.currentTarget.value; filter.value = query; langHi = query.trim() ? 0 : -1; run(); },
          onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); if (langHi >= 0 && langFlat[langHi]) pickLang(langFlat[langHi]); else closeLangs(); } },
        });
        const onPhone = () => document.body.dataset.phone !== undefined;
        // The sheet's head stays put while the list under it is redrawn, so
        // its field keeps the keyboard as the reader types.
        const sheetHead = h('div', { class: 'lib-langs-sheethead' },
          h('span', { class: 'lib-langs-grab', 'aria-hidden': 'true' }),
          h('div', { class: 'lib-langs-sheetrow' },
            h('div', { class: 'field' }, icon('search'), sheetInput),
            h('button', { type: 'button', class: 'lib-langs-cancel', onclick: () => closeLangs() }, L('lib.langs.done'))));
        const langBody = h('div', { class: 'lib-langs-body' });
        langPanel.append(sheetHead, langBody);
        /*
         * The Cards page's shape: one band of tools across the top and the work
         * under it, with no title and no standing paragraph — the tab already
         * says where this is, and a line of storage and catalog facts read once
         * is a line read past every time after. What is worth knowing sits in
         * the band's readout, and its detail in that readout's tooltip.
         *
         * The band is sticky inside the leaf rather than a scroller of its own,
         * so the leaf stays this page's one scrolling box and keeps its place
         * across repaints and tab changes like every other document.
         */
        const tabs = h('div', { class: 'lib-seg', role: 'tablist', 'aria-label': L('doc.library') });
        const rail = h('div', { class: 'lib-srcs', role: 'tablist', 'aria-label': L('lib.sources') });
        const find = h('div', { class: 'field lib-find' }, icon('search'), chipSlot, filter);
        const readout = h('span', { class: 'lib-readout' });
        const acts = h('div', { class: 'lib-bar-acts' });
        const bar = h('div', { class: 'lib-bar' },
          tabs, h('span', { class: 'lib-bar-sep' }), rail, find, h('span', { class: 'spacer' }), readout, acts, langPanel, langDim);
        const body = h('div', { class: 'library-body' });
        const studio = h('div', { class: 'lib-page' }, body);

        /** A tool of the band: an icon, and what it does as its title. */
        const action = (glyph, label, onclick, extra = '') => h('button', {
          class: `cd-tool lib-act${extra ? ` ${extra}` : ''}`, title: label, 'aria-label': label, onclick,
        }, icon(glyph));

        const section = h('section', { class: 'doc library' }, bar, studio);
        el.replaceChildren(section);

        // A secondary press on a row: what its buttons and menu offer, at the pointer.
        section.addEventListener('contextmenu', (event) => {
          if (event.shiftKey) return;
          const li = event.target instanceof Element ? event.target.closest('.library-item') : null;
          const what = li ? drawnRows.get(li) : null;
          if (!what) return;
          event.preventDefault();
          const at = pointOf(event, li);
          const read = (identify) => ({
            id: 'read', title: L('lib.read'), icon: 'book-open',
            run: () => { shell.workspace.setPaneTranslation(0, identify); const { book, chapter } = state.get(); shell.openChapter(book, chapter); },
          });
          if (what.kind === 'study') {
            if (what.set) { studyMenu(li, what.src, what.set, at); return; }
            openMenu(li, [
              { kind: 'head', title: what.src.name },
              { id: 'get', title: L('sd.get'), icon: 'download', run: () => getStudy(what.src) },
              { id: 'page', title: L('sd.page'), icon: 'link', run: () => openPage(what.src.page) },
            ], { at, label: what.src.name });
            return;
          }
          const { row } = what;
          if (what.kind === 'translation' && row.held) {
            rowMenu(li, row, { at, focus: fromKeyboard(event), lead: [read(row.identify), { kind: 'sep' }] });
            return;
          }
          const name = row.entry?.name ?? row.name ?? row.identify;
          openMenu(li, [
            { kind: 'head', title: name },
            what.kind === 'translation'
              ? { id: 'get', title: L('lib.install'), icon: 'download', run: () => act(row.identify, 'install') }
              : what.exact ? read(row.identify) : { id: 'get', title: L('lib.get'), icon: 'download', run: () => installFrom(row) },
            row.page ? { id: 'page', title: L('sd.page'), icon: 'link', run: () => openPage(row.page) } : null,
          ].filter(Boolean), { at, label: name });
        });

        const remember = () => records.save(KEY, { source, langOrder }).catch(() => { /* a remembered choice is not worth a toast */ });
        const go = (next) => {
          page = next;
          query = '';
          filter.value = '';
          lang = null;
          langOpen = false;
          run();
        };
        // The language picked stays when the source changes: Burmese from
        // every source, then from eBible.org alone, is one question narrowed.
        const pick = (next) => {
          source = next;
          query = '';
          filter.value = '';
          remember();
          run();
        };

        // --- The field's list of languages -------------------------------------

        function openLangs() {
          if (!langsNow || langOpen) return;
          langOpen = true;
          langHi = query.trim() ? 0 : -1;
          paintLangs();
        }
        function closeLangs() {
          if (!langOpen) return;
          langOpen = false;
          if (onPhone() && !langPanel.hidden) {
            // The sheet goes down before it goes.
            langPanel.classList.add('is-closing');
            langDim.classList.add('is-closing');
            sheetInput.blur();
            setTimeout(() => { langPanel.classList.remove('is-closing'); langDim.classList.remove('is-closing'); paintLangs(); }, 220);
            return;
          }
          paintLangs();
        }
        function pickLang(key) {
          const found = langsNow?.get(key);
          if (!found) return;
          lang = { key, label: found.label };
          query = '';
          filter.value = '';
          langOpen = false;
          langHi = -1;
          run();
          // On a phone the keyboard goes with the sheet: what is left to do is read the rows.
          if (onPhone()) { sheetInput.blur(); filter.blur(); }
        }
        function clearLang() {
          lang = null;
          run();
          filter.focus();
        }
        function langKey(e) {
          if (e.key === 'Backspace' && !filter.value && lang) { e.preventDefault(); clearLang(); return; }
          if (e.key === 'Escape' && langOpen) { e.preventDefault(); e.stopPropagation(); closeLangs(); return; }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!langsNow) return;
            e.preventDefault();
            if (!langOpen) { openLangs(); return; }
            if (!langFlat.length) return;
            const step = e.key === 'ArrowDown' ? 1 : -1;
            langHi = langHi < 0 ? (step > 0 ? 0 : langFlat.length - 1) : (langHi + step + langFlat.length) % langFlat.length;
            paintLangs();
            langPanel.querySelector('.lib-lang.is-hi')?.scrollIntoView({ block: 'nearest' });
            return;
          }
          if (e.key === 'Enter' && langOpen) {
            e.preventDefault();
            if (langHi >= 0 && langFlat[langHi]) pickLang(langFlat[langHi]);
            else closeLangs();
          }
        }
        // A press anywhere else closes the list.
        const outside = (e) => { if (langOpen && !onPhone() && !find.contains(e.target) && !langPanel.contains(e.target)) closeLangs(); };
        document.addEventListener('pointerdown', outside, true);

        /**
         * The languages of a set of rows, counted. Each knows the names it
         * can be found by: the source's, the language's own (the browser's
         * name for it in itself, עברית for Hebrew, before a source's
         * spelling), its English name and its name in the app's language, so
         * "burmese", "myanmar" and "မြန်မာ" all find one language.
         */
        function countLanguages(items) {
          const out = new Map();
          for (const it of items) {
            const had = out.get(it.key);
            if (had) { had.n += 1; had.native ??= it.native ?? null; continue; }
            out.set(it.key, { key: it.key, label: it.label, native: it.native ?? null, n: 1 });
          }
          for (const l of out.values()) {
            // A browser without the language's own data answers in English:
            // that is not its own name, and the source's stays.
            const own = nameOf(l.key, l.key);
            if (own && own !== l.label && own !== nameOf(l.key, 'en')) l.native = own;
            if (l.native === l.label) l.native = null;
            l.names = [l.label, l.native, l.key, nameOf(l.key, 'en'), nameOf(l.key, currentLocale())]
              .filter(Boolean).map((x) => x.toLowerCase());
          }
          return out;
        }
        const isMine = (key) => wanted.has(key) || wanted.has(twoLetter(key) ?? '');

        function paintLangs() {
          fill(chipSlot, lang ? h('span', { class: 'lib-lang-chip', dataset: { lang: lang.key } },
            h('span', {}, lang.label),
            h('button', { type: 'button', class: 'lib-lang-x', title: L('lib.langs.clear'), 'aria-label': L('lib.langs.clear'), onclick: clearLang }, icon('x'))) : null);
          filter.placeholder = lang ? '' : (langsNow ? L('lib.filterAll') : L('lib.filter'));
          find.classList.toggle('is-open', langOpen && Boolean(langsNow));
          if (langPanel.classList.contains('is-closing')) return;
          if (!langOpen || !langsNow) { langPanel.hidden = true; langDim.hidden = true; langFlat = []; return; }
          const phone = onPhone();
          langPanel.hidden = false;
          langDim.hidden = !phone;
          if (phone) { langPanel.style.left = ''; langPanel.style.top = ''; langPanel.style.width = ''; } else placePanel();

          const q = query.trim().toLowerCase();
          const all = [...langsNow.values()];
          const byLabel = (a, b) => a.label.localeCompare(b.label);
          const byCount = (a, b) => b.n - a.n || byLabel(a, b);
          const most = Math.max(1, ...all.map((x) => x.n));
          const order = [];
          const option = (l, chip = false) => {
            order.push(l.key);
            return h('button', {
              type: 'button', role: 'option', class: `lib-lang${chip ? ' is-chip' : ''}`,
              dataset: { key: l.key }, 'aria-selected': String(lang?.key === l.key),
              onpointerdown: (e) => e.preventDefault(),
              onclick: () => pickLang(l.key),
            }, h('span', { class: 'lib-lang-t' }, l.label),
            l.native && !chip ? h('span', { class: 'lib-lang-nat' }, l.native) : null,
            langOrder === 'most' && !q && !chip ? h('span', { class: 'lib-lang-bar', style: { width: `${Math.max(3, Math.round(48 * l.n / most))}px` } }) : null,
            h('span', { class: 'lib-lang-n' }, String(l.n)));
          };

          const parts = [];
          const letters = [];
          if (q) {
            const hit = (l) => l.names;
            const found = all.filter((l) => hit(l).some((x) => x.includes(q)))
              .sort((a, b) => Number(!hit(a).some((x) => x.startsWith(q))) - Number(!hit(b).some((x) => x.startsWith(q))) || byCount(a, b));
            parts.push(found.length ? h('div', { class: 'lib-langs-list' }, found.slice(0, 60).map((l) => option(l)))
              : h('p', { class: 'lib-langs-none' }, L('lib.langs.none', { query: query.trim() })));
            if (wordsMatch) {
              parts.push(h('button', {
                type: 'button', class: 'lib-langs-show', onpointerdown: (e) => e.preventDefault(), onclick: () => closeLangs(),
              }, L('lib.langs.show', { n: wordsMatch }), icon('arrow-right')));
            }
          } else {
            const mine = all.filter((l) => isMine(l.key)).sort(byCount);
            if (mine.length) parts.push(h('div', { class: 'lib-langs-mine' }, mine.map((l) => option(l, true))));
            const rest = langOrder === 'most' ? [...all].sort(byCount) : all.filter((l) => !isMine(l.key)).sort(byLabel);
            if (mine.length && rest.length) parts.push(h('p', { class: 'lib-langs-sub' }, L(langOrder === 'most' ? 'lib.langs.byCount' : 'lib.langs.all', { n: all.length })));
            const list = [];
            let letter = '';
            for (const l of rest) {
              const first = l.label.replace(/^[^\p{L}]+/u, '').charAt(0).toLocaleUpperCase() || '#';
              if (langOrder === 'yours' && first !== letter) {
                letter = first;
                letters.push(first);
                list.push(h('span', { class: 'lib-langs-letter', dataset: { letter: first } }, first));
              }
              list.push(option(l));
            }
            parts.push(h('div', { class: 'lib-langs-list' }, list));
          }
          langFlat = order;
          for (const el of parts.flatMap((part) => [...(part.querySelectorAll?.('.lib-lang') ?? [])])) {
            el.classList.toggle('is-hi', el.dataset.key === langFlat[langHi]);
          }

          const sw = (id, label) => h('button', {
            type: 'button', class: 'lib-langs-o', 'aria-pressed': String(langOrder === id),
            onpointerdown: (e) => e.preventDefault(),
            onclick: () => { langOrder = id; remember(); paintLangs(); scroller.scrollTop = 0; },
          }, label);
          const head = h('div', { class: 'lib-langs-head' },
            h('span', { class: 'lib-langs-title' }, q ? L('lib.langs.matching') : L('lib.langs.label')),
            q ? null : h('span', { class: 'lib-langs-order', role: 'group', 'aria-label': L('lib.langs.order') },
              sw('yours', L('lib.langs.orderYours')), sw('most', L('lib.langs.orderMost'))));
          const scroller = h('div', { class: 'lib-langs-scroll' }, ...parts);
          const index = phone && letters.length > 8 ? h('div', { class: 'lib-langs-index', 'aria-hidden': 'true' },
            letters.map((l) => h('button', {
              type: 'button', tabindex: '-1',
              onpointerdown: (e) => { e.preventDefault(); jump(l); },
              onpointerenter: (e) => { if (e.buttons) jump(l); },
            }, l))) : null;
          function jump(l) {
            const at = scroller.querySelector(`.lib-langs-letter[data-letter="${CSS.escape(l)}"]`);
            if (at) scroller.scrollTop = at.offsetTop - scroller.offsetTop;
          }
          const keepTop = langBody.querySelector('.lib-langs-scroll')?.scrollTop ?? 0;
          fill(langBody, head, scroller, index, phone ? null : h('div', { class: 'lib-langs-foot' }, L('lib.langs.keys')));
          scroller.scrollTop = keepTop;
        }

        /** Under the field, as wide as it is or a little wider, inside the band. */
        function placePanel() {
          const fr = find.getBoundingClientRect();
          const br = bar.getBoundingClientRect();
          // The field's own width where it is wide enough to hold a row; a
          // narrow field gets a list a little wider, still on its left edge.
          const width = Math.min(br.width - 16, fr.width >= 300 ? fr.width : 360);
          const left = Math.max(8, Math.min(fr.left - br.left, br.width - width - 8));
          langPanel.style.left = `${Math.round(left)}px`;
          langPanel.style.width = `${Math.round(width)}px`;
          langPanel.style.top = `${Math.round(fr.bottom - br.top + 4)}px`;
        }

        async function render() {
          const [rows, storage, sets] = await Promise.all([library.status(), storageStatus(), ctx.study ? ctx.study.list() : []]);
          if (disposed) return;
          const here = rows.filter((row) => row.held);
          page ??= here.length ? 'home' : 'more';
          studio.dataset.page = page;
          bar.dataset.page = page;

          // The band is part of what scrolls, and its tools are redrawn before
          // the list: the place is taken before any of it changes, or a page
          // briefly shorter (Safari's engine has no scroll anchoring to undo
          // that) keeps the clamped position.
          keepPlace(section, () => {
            fill(tabs,
              tab('home', 'book', L('lib.tab.home'), here.length),
              tab('more', 'download', L('lib.tab.more'), null),
              ctx.study ? tab('study', 'study', L('lib.tab.study'), sets.length) : null);

            langsNow = null;
            if (page === 'home') paintHome(here, storage);
            else if (page === 'study') paintStudy(sets);
            else paintMore(rows, here);
            paintLangs();
            fitBar();
          });
        }

        /**
         * Fit the band to its width by measuring it, as the Cards band fits its
         * tools: a container query cannot know how long a source's name is in
         * Burmese, and a band that is merely allowed to shrink lets one thing
         * slide under another — the filter was covering "From a web address".
         */
        function fitBar() {
          // Measuring unwraps the band for a moment; at the foot of the list
          // that shorter page pulls the scroll up, and it stays up. So the
          // place is held around it.
          keepPlace(section, () => {
            bar.classList.remove('is-tight', 'is-wrapped');
            const over = () => bar.scrollWidth > bar.clientWidth + 1;
            if (!over()) return;
            bar.classList.add('is-tight');
            if (over()) bar.classList.add('is-wrapped');
          });
        }
        const sized = new ResizeObserver(() => fitBar());
        sized.observe(bar);

        /** The readout: a few words, with the rest in its tooltip. */
        function say(text, detail = '') {
          readout.textContent = text;
          readout.title = detail;
          readout.hidden = !text;
        }

        /**
         * The browser may clear what is stored here unless asked not to. Only
         * then is there a tool for it, and it is the one tool in the band with
         * a colour: it is the one that is a warning.
         */
        function keepTool(storage) {
          return storage.persisted === false
            ? action('alert', `${L('lib.notPersistent')} — ${L('lib.keep')}`, () => keep().then(run), 'is-warn')
            : null;
        }

        function tab(id, glyph, label, count) {
          return h('button', {
            class: 'lib-tab', role: 'tab', dataset: { page: id }, 'aria-selected': String(page === id),
            // Its label is hidden in a narrow band; its name must not be.
            title: label, 'aria-label': count === null ? label : `${label} (${count})`,
            onclick: () => go(id),
          }, icon(glyph), h('span', {}, label), count === null ? null : h('span', { class: 'lib-tab-n' }, String(count)));
        }

        // --- On this device ----------------------------------------------------

        function paintHome(here, storage) {
          find.hidden = !here.length;
          say(here.length ? `${formatBytes(storage.usage)}` : '', L('lib.storageUsed', { size: formatBytes(storage.usage) }));
          fill(acts,
            keepTool(storage),
            action('plus', L('imp.cmd'), () => importFile().catch((err) => shell.notify(err.message, 'error'))),
            action('link', L('lib.fromUrl'), () => { page = 'more'; pick('url'); }),
            action('sync', L('cmd.checkUpdates'), check));
          fill(rail);
          const shown = here.filter(matchesHeld);
          const updates = here.filter((row) => row.state === 'update').length;
          keepPlace(body, () => fill(body,
            !here.length
              ? h('div', { class: 'lib-empty' },
                h('span', { class: 'lib-empty-mark' }, icon('library')),
                h('p', { class: 'lib-empty-t' }, L('lib.emptyHome')),
                h('button', { class: 'btn primary', onclick: () => go('more') }, icon('download'), L('lib.getMore')))
              : [
                updates ? h('p', { class: 'lib-banner' }, icon('sync'), L('lib.updatesWaiting', { n: updates })) : null,
                shown.length ? groups(shown, (row) => homeItem(row)) : h('p', { class: 'empty-hint' }, L('lib.noHits', { query: query.trim() })),
              ]));
        }

        function matchesHeld(row) {
          const q = query.trim().toLowerCase();
          if (!q) return true;
          const info = row.held?.info ?? {};
          return [row.identify, info.name, info.shortname, info.language?.text, row.entry?.name]
            .filter(Boolean).join(' ').toLowerCase().includes(q);
        }

        function homeItem(row) {
          const info = row.held.info ?? {};
          const busy = progress.get(row.identify);
          const origin = row.state === 'local' ? formatName(row.held?.source) : null;
          return rowOf({ kind: 'translation', row }, h('li', { class: `library-item state-${row.state}`, dataset: { identify: row.identify } },
            mark(info.shortname || row.identify, row.identify),
            h('div', { class: 'library-meta' },
              h('strong', {}, row.entry ? `${row.entry.shortname} · ${row.entry.name}` : ownTitle(row)),
              h('span', { class: 'muted' }, [info.language?.text, row.held ? held(row.held) : null].filter(Boolean).join(' · ')),
              hasLine(row.held?.stats ? contentOfStats(row.held.stats, row.entry?.content) : row.entry?.content),
              faultsBadge(row.held ? row.held.diagnostics?.faults : row.entry?.content?.faults),
              overlayLine(row),
              row.state === 'local' ? h('span', { class: 'badge' }, L('lib.yours')) : null,
              origin && row.held?.source !== 'native' ? h('span', { class: 'badge badge-src' }, origin) : null,
              row.state === 'unlisted' ? h('span', { class: 'badge' }, L('lib.unlisted')) : null,
              row.state === 'update' ? h('span', { class: 'badge badge-hint' }, `v${row.installedVersion} → v${row.entry.version}`) : null),
            h('div', { class: 'library-actions' }, busy
              ? h('span', { class: 'muted' }, busy)
              : [
                row.state === 'update'
                  ? h('button', { class: 'btn soft', 'aria-label': `${L('lib.update')}: ${row.entry ? row.entry.name : ownTitle(row)}`, dataset: { place: `install:${row.identify}`, short: L('lib.update') }, onclick: () => act(row.identify, 'install') }, icon('sync'), h('span', { class: 'btn-t' }, L('lib.update')))
                  : null,
                h('button', {
                  class: 'lib-act', title: L('lib.read'), 'aria-label': L('lib.read'),
                  onclick: () => { shell.workspace.setPaneTranslation(0, row.identify); const { book, chapter } = state.get(); shell.openChapter(book, chapter); },
                }, icon('book-open')),
                h('button', {
                  class: 'lib-act', title: L('lib.more'), 'aria-label': L('lib.more'), 'aria-haspopup': 'menu',
                  dataset: { place: `menu:${row.identify}` },
                  onclick: (e) => rowMenu(e.currentTarget, row),
                }, icon('more')),
              ])));
        }

        function rowOf(what, el) {
          drawnRows.set(el, what);
          return el;
        }

        /**
         * What a translation carries, as a row of quiet labels — both
         * testaments, Strong's numbers, cross-references, headings — each
         * with its count in its tooltip. Only what is there is named; a
         * translation the catalog has no figures for shows none.
         */
        function hasLine(content) {
          const found = featuresOf(content);
          if (!found.length) return null;
          const n = (value) => new Intl.NumberFormat(currentLocale()).format(value);
          return h('span', { class: 'lib-has', 'aria-label': L('lib.has.label') },
            found.map(({ id, n: count }) => h('span', {
              class: `lib-has-i is-${id}`, dataset: { has: id }, title: L(`lib.has.${id}Hint`, { n: n(count) }),
            }, L(`lib.has.${id}`))));
        }

        /**
         * What the repository can lay over a translation, said on its row:
         * a draft that is on says it is a draft; one that could be added
         * is a press on a translation already here, and a plain note on
         * one that is not (it is offered once the translation is installed).
         */
        function overlayLine(row) {
          const out = [];
          for (const kind of OVERLAY_KINDS) {
            const offered = row.overlays?.[kind];
            const has = row.held?.overlays?.[kind];
            const what = L(`lib.ov.${kind}`);
            if (has) {
              if (has.review) out.push(h('span', { class: 'badge badge-draft', title: L(`lib.ov.${kind}DraftHint`), dataset: { overlay: kind } }, L('lib.ov.isDraft', { what })));
            } else if (offered && row.held) {
              out.push(h('button', {
                class: 'badge badge-add', dataset: { overlay: kind, add: kind },
                onclick: (event) => { event.stopPropagation(); setOverlay(row, kind, true).catch((err) => shell.notify(err.message, 'error')); },
              }, icon('plus'), L(offered.review ? 'lib.ov.addDraft' : 'lib.ov.add', { what })));
            } else if (offered?.review) {
              out.push(h('span', { class: 'badge badge-src', dataset: { overlay: kind } }, L('lib.ov.availableDraft', { what })));
            }
          }
          return out.length ? out : null;
        }

        /**
         * Faults in a translation's file that the app reads past, said before
         * it is downloaded and after: a press says which, in words.
         */
        function faultsBadge(faults) {
          const kinds = Object.entries(faults ?? {});
          if (!kinds.length) return null;
          const said = `${L('lib.faults.what')} ${kinds.map(([kind, n]) => L(`lib.faults.${kind}`, { n })).join('; ')}.`;
          return h('button', {
            class: 'badge badge-warn', title: said, dataset: { faults: kinds.map(([kind]) => kind).join(' ') },
            onclick: (event) => { event.stopPropagation(); shell.notify(said); },
          }, icon('alert'), L('lib.faults'));
        }

        /**
         * A translation as a small book: its short name on the cover, a spine
         * down the left. Solid once it is on this device, an outline until
         * then; the one being read carries the red ribbon, as the app's own
         * mark does. Its colour is its own (from its identifier), the same
         * wherever it is listed. It is a picture, not a button.
         */
        function mark(text, key = text) {
          const letters = [...String(text).replace(/[^\p{L}\p{N}]/gu, '')].slice(0, 3).join('') || '·';
          const hue = [...String(key)].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 9973, 7) % 8;
          const reading = key === state.get().translation;
          return h('span', { class: `lib-mark lib-book${reading ? ' is-reading' : ''}`, dataset: { hue: String(hue) }, 'aria-hidden': 'true' },
            h('span', { class: 'lib-book-t' }, letters));
        }

        /** Rows by language, the reader's own languages first. */
        function groups(rows, draw) {
          return drawGroups(byLanguage(rows), draw);
        }

        /** Rows by language, the reader's own languages first: [[language, rows], …]. */
        function byLanguage(rows) {
          const by = new Map();
          for (const row of rows) {
            const lang = row.held?.info?.language?.text ?? row.entry?.language.text ?? row.language?.name ?? L('lib.unlistedGroup');
            if (!by.has(lang)) by.set(lang, []);
            by.get(lang).push(row);
          }
          const mine = (list) => (list.some(suggested) ? 0 : 1);
          return [...by.entries()].sort(([a, x], [b, y]) => mine(x) - mine(y) || a.localeCompare(b));
        }

        function drawGroups(entries, draw) {
          return entries.map(([lang, list]) => h('div', { class: 'library-group' },
            h('h2', {}, lang, h('span', { class: 'lib-group-n' }, String(list.length))),
            h('ul', { class: 'library-list' }, list.map(draw))));
        }

        // --- Study data ----------------------------------------------------------

        /**
         * What the reading can draw on besides translations: cross-references,
         * topical indexes and dictionaries, each kind with what is here and
         * where more is to be had. Lexicons keep their place in Settings →
         * Study, where they have always been; a lexicon file brought here is
         * still recognised and goes there.
         */
        /**
         * One row for each thing, never two: a publisher's edition is a row
         * whether or not it is here (Get when it is not; what it holds, and a
         * menu with Get again, its page and Remove, when it is), and a set
         * brought from a file of one's own is a row of its own.
         */
        function paintStudy(sets) {
          find.hidden = true;
          say(sets.length ? L('sd.held', { n: sets.length }) : '');
          fill(rail);
          fill(acts, action('plus', L('sd.import'), () => importFile().catch((err) => shell.notify(err.message, 'error'))));
          keepPlace(body, () => fill(body,
            ...STUDY_TYPES.map((type) => {
              const mine = sets.filter((set) => set.type === type);
              const offered = STUDY_SOURCES.filter((src) => src.type === type);
              const taken = new Set();
              const rows = offered.map((src) => {
                const set = mine.find((one) => !taken.has(one.id) && isFrom(one, src)) ?? null;
                if (set) taken.add(set.id);
                return studyRow(type, src, set);
              });
              for (const set of mine) if (!taken.has(set.id)) rows.push(studyRow(type, null, set));
              return h('div', { class: 'library-group sd-group', dataset: { type } },
                h('h2', {}, L(`sd.type.${type}`), h('span', { class: 'lib-group-n' }, String(mine.length))),
                h('p', { class: 'sd-what' }, L(`sd.typeHint.${type}`)),
                h('ul', { class: 'library-list' }, rows));
            })));
        }

        /** Is a set here this publisher's edition? By its name: "Easton's Bible Dictionary" is Easton's. */
        function isFrom(set, src) {
          const key = (text) => String(text ?? '').toLowerCase().replace(/[’']/g, '').split(/[(\-—]/)[0].replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
          const a = key(set.name);
          const b = key(src.name);
          return Boolean(a && b) && (a.startsWith(b.slice(0, 14)) || b.startsWith(a.slice(0, 14)));
        }

        function studyRow(type, src, set) {
          const id = src?.id ?? set.id;
          const busy = src ? progress.get(`study:${src.id}`) : null;
          const name = set?.name ?? src.name;
          const credit = set ? [set.source, set.licence].filter(Boolean).join(' · ') : '';
          return rowOf({ kind: 'study', src, set }, h('li', {
            class: `library-item sd-row${set ? ' state-installed sd-item' : ' sd-source'}`,
            dataset: { ...(set ? { study: set.id } : {}), ...(src ? { source: src.id } : {}) },
          },
          h('span', { class: 'lib-mark', 'aria-hidden': 'true' }, icon(STUDY_ICON[type])),
          h('div', { class: 'library-meta' },
            h('strong', {}, name),
            set
              ? h('span', { class: 'muted' }, [L(`sd.count.${set.type}`, { n: set.count }), formatBytes(set.bytes), when.date(set.installedAt)].join(' · '))
              : h('span', { class: 'muted' }, [src.licence, new URL(src.url).host].join(' · ')),
            credit ? h('span', { class: 'muted sd-credit', title: credit }, credit) : null),
          h('div', { class: 'library-actions' }, busy
            ? h('span', { class: 'muted' }, busy)
            : set
              ? h('button', {
                class: 'lib-act', title: L('lib.more'), 'aria-label': `${L('lib.more')}: ${name}`, 'aria-haspopup': 'menu', dataset: { place: `sd:${id}` },
                onclick: (e) => studyMenu(e.currentTarget, src, set),
              }, icon('more'))
              : h('button', {
                class: 'btn primary', 'aria-label': `${L('lib.get')}: ${name}`, dataset: { get: src.id, short: L('lib.get') }, onclick: () => getStudy(src),
              }, icon('download'), h('span', { class: 'btn-t' }, L('sd.get'))))));
        }

        function studyMenu(anchor, src, set, at = null) {
          openMenu(anchor, [
            src ? { id: 'again', title: L('sd.getAgain'), icon: 'sync', run: () => getStudy(src) } : null,
            src ? { id: 'page', title: L('sd.page'), icon: 'link', run: () => openPage(src.page) } : null,
            src ? { kind: 'sep' } : null,
            {
              id: 'remove', title: L('sd.remove'), icon: 'trash',
              run: async () => {
                const sure = await shell.confirm({ title: L('sd.removeTitle', { name: set.name }), body: L('sd.removeBody'), confirm: L('sd.remove'), danger: true });
                if (!sure) return;
                await ctx.study.remove(set.id);
                shell.notify(L('sd.removed', { name: set.name }), 'ok');
              },
            },
          ].filter(Boolean), at ? { at, label: set.name } : {});
        }

        function openPage(url) {
          const open = ctx.platform?.capabilities?.openExternal;
          if (typeof open === 'function') Promise.resolve(open(url)).catch((err) => shell.notify(err.message, 'error'));
          else window.open(url, '_blank', 'noopener');
        }

        /**
         * The publisher's file, or the copy in the catalog repository. The
         * desktop app goes to the publisher first; a web page to the copy,
         * since a publisher's site seldom allows a page to read from it. Each
         * falls back on the other, and only when both fail is the reader told
         * — about the publisher's, which is the one the reader can act on.
         */
        async function getStudy(src) {
          progress.set(`study:${src.id}`, L('lib.downloading'));
          run();
          const hosted = ctx.config.repoFileUrl.replace('{path}', `study/${src.id}.json`);
          const order = sources.viaApp ? [src.url, hosted] : [hosted, src.url];
          try {
            let got = null;
            let from = null;
            const failed = new Map();
            for (const url of order) {
              try {
                got = await sources.download(url, src.name);
                from = url;
                break;
              } catch (err) {
                failed.set(url, err);
              }
            }
            progress.delete(`study:${src.id}`);
            if (!got) { notFetched(failed.get(src.url) ?? failed.get(hosted), src.name, src.page); return; }
            const name = decodeURIComponent(new URL(from).pathname.split('/').pop());
            await importFile({ name, size: got.bytes.byteLength, bytes: got.bytes, text: got.text(), studyType: src.type });
          } finally {
            progress.delete(`study:${src.id}`);
            run();
          }
        }

        // --- Translations ----------------------------------------------------------

        function paintMore(rows, here) {
          const heldRows = here.map((row) => row.held);
          fill(rail, ...SOURCE_IDS.map((id) => h('button', {
            class: 'lib-src', role: 'tab', dataset: { source: id }, 'aria-selected': String(source === id),
            title: `${L(`lib.src.${id}`)} — ${sourceCount(id, rows)}`, 'aria-label': L(`lib.src.${id}`),
            onclick: () => pick(id),
          }, icon(SOURCE_ICON[id]), h('span', { class: 'lib-src-t' }, L(`lib.src.${id}`)))));

          const listing = source !== 'url' && source !== 'file';
          find.hidden = !listing;
          if (!listing) {
            say('');
            fill(acts);
            if (source === 'url') paintUrl(); else paintFile();
            return;
          }

          if (source === 'catalog') {
            const catalog = library.catalog;
            const bundled = library.origin === 'bundled';
            say(bundled ? L('lib.bundledShort') : L('lib.catalogShort', { version: catalog.version }),
              bundled ? L('lib.bundled') : L('lib.catalog', { version: catalog.version, updated: when.date(catalog.updated), checked: when.dateTime(library.fetchedAt) }));
            // A list bundled with the build may be out of date; checking it is
            // then the thing to do, and the tool says so by its colour.
            fill(acts, action('sync', bundled ? L('lib.checkNow') : L('cmd.checkUpdates'), () => check().then(run), bundled ? 'primary' : ''));
          } else if (source === 'all') {
            const counted = LISTED.reduce((n, id) => n + (id === 'catalog' ? rows.filter((row) => row.entry).length : lists.get(id)?.rows?.length ?? 0), 0);
            say(L('lib.count', { n: counted }), L('lib.allHint'));
            fill(acts, action('sync', L('lib.refreshList'), () => { loadList('getbible', true); loadList('ebible', true); }));
          } else {
            const got = lists.get(source);
            say(got?.rows ? L('lib.count', { n: got.rows.length }) : '', got?.rows ? L('lib.listed', { n: got.rows.length, when: when.date(got.fetchedAt) }) : '');
            fill(acts, action('sync', L('lib.refreshList'), () => loadList(source, true)));
          }

          // What this view lists, as one kind of item whatever the source.
          const notes = [];
          let items;
          if (source === 'all') {
            for (const id of LISTED) {
              if (id === 'catalog') continue;
              const got = lists.get(id);
              if (!lists.has(id)) loadList(id, false);
              if (!got) notes.push(h('p', { class: 'lib-loading' }, L('lib.loadingList', { source: L(`lib.src.${id}`) })));
              else if (got.error) {
                notes.push(h('p', { class: 'lib-loading is-error' }, icon('alert'), ` ${got.error} `,
                  h('button', { class: 'btn-link', type: 'button', onclick: () => loadList(id, true) }, L('lib.tryAgain'))));
              }
            }
            items = together(rows);
          } else if (source === 'catalog') {
            items = rows.filter((row) => row.entry).map(catalogThing);
          } else {
            const got = lists.get(source);
            if (!got) {
              langsNow = null;
              fill(body, h('p', { class: 'lib-loading' }, L('lib.loadingList', { source: L(`lib.src.${source}`) })));
              loadList(source, false);
              return;
            }
            if (got.error) {
              langsNow = null;
              fill(body, h('div', { class: 'lib-empty' },
                h('span', { class: 'lib-empty-mark' }, icon('alert')),
                h('p', { class: 'lib-empty-t' }, got.error),
                h('button', { class: 'btn', onclick: () => loadList(source, true) }, icon('sync'), L('lib.tryAgain'))));
              return;
            }
            items = got.rows.map((row) => sourceThing(source, row));
          }
          langsNow = countLanguages(items);
          // A language picked here and not listed by this source is still the
          // reader's question: the list says there is none, rather than
          // quietly dropping the chip.
          const inLanguage = lang ? items.filter((it) => it.key === lang.key) : items;
          const matching = inLanguage.filter(matchesThing);
          wordsMatch = matching.length;
          const entries = byKey(matching);
          // Whole languages, until the batch is full; a new list or search starts again.
          const key = `${source}\n${lang?.key ?? ''}\n${query.trim()}`;
          if (drawn.key !== key) drawn = { key, rows: LIST_STEP };
          let take = 0;
          for (let n = 0; take < entries.length && n < drawn.rows; take += 1) n += entries[take][1].length;
          const left = entries.slice(take);
          const leftRows = left.reduce((n, [, list]) => n + list.length, 0);
          const next = left.length ? h('button', {
            class: 'btn soft lib-more', type: 'button',
            onclick: () => { drawn.rows += LIST_STEP; run(); },
          }, L('lib.moreLanguages', { n: left.length, rows: leftRows })) : null;
          const tagged = source === 'all';
          const draw = (it) => (it.src === 'catalog' ? catalogItem(it.row, tagged ? it : null) : sourceItem(it.row, heldRows, tagged ? it : null));
          const empty = lang && !query.trim()
            ? L('lib.noneInLanguage', { language: lang.label, source: L(`lib.src.${source}`) })
            : L('lib.noHits', { query: query.trim() });
          keepPlace(body, () => fill(body,
            ...notes,
            lang && matching.length ? h('p', { class: 'lib-lang-sum' }, L('lib.inLanguage', { n: matching.length, language: lang.label })) : null,
            matching.length
              ? entries.slice(0, take).map(([, list]) => h('div', { class: 'library-group', dataset: { lang: list[0].key } },
                h('h2', {}, list[0].label, h('span', { class: 'lib-group-n' }, String(list.length))),
                h('ul', { class: 'library-list' }, list.map(draw))))
              : h('p', { class: 'empty-hint' }, empty),
            next));
          // The next batch comes as the reader nears the end; the button is there for keyboards and readers.
          moreWatch?.disconnect();
          moreWatch = null;
          if (next && typeof IntersectionObserver === 'function') {
            moreWatch = new IntersectionObserver((seen) => {
              if (!seen.some((e) => e.isIntersecting)) return;
              moreWatch?.disconnect();
              moreWatch = null;
              next.click();
            }, { rootMargin: '600px 0px' });
            moreWatch.observe(next);
          }
        }

        /** A catalog row as a listed thing. */
        function catalogThing(row) {
          const e = row.entry;
          return { src: 'catalog', key: languageKeyOf(e.language.name, e.language.text), label: e.language.text || e.language.name, native: null, name: e.name, short: e.shortname, id: row.identify, row, also: [] };
        }
        /** A getBible or eBible.org row as a listed thing. */
        function sourceThing(src, row) {
          return { src, key: languageKeyOf(row.language.code, row.language.name), label: row.language.name || row.language.code, native: row.language.native ?? null, name: row.name, short: row.shortname, id: row.id, row, also: [] };
        }

        /**
         * Every listed source together. A translation more than one source
         * has is listed once, from the first that has it (the catalog, then
         * getBible, then eBible.org), with the others named on it; the
         * language takes the catalog's name for it where the catalog has one.
         */
        function together(rows) {
          const things = [
            ...rows.filter((row) => row.entry).map(catalogThing),
            ...['getbible', 'ebible'].flatMap((id) => (lists.get(id)?.rows ?? []).map((row) => sourceThing(id, row))),
          ];
          const named = new Map();
          for (const it of things) if (!named.has(it.key)) named.set(it.key, it.label);
          const first = new Map();
          const out = [];
          for (const it of things) {
            it.label = named.get(it.key);
            const same = `${it.key}\n${normalName(it.name)}`;
            const had = first.get(same);
            if (had) { if (!had.also.includes(it.src) && had.src !== it.src) had.also.push(it.src); continue; }
            first.set(same, it);
            out.push(it);
          }
          return out;
        }

        /** Things by language, the reader's own first, then by name: [[key, things], …]. */
        function byKey(things) {
          const by = new Map();
          for (const it of things) {
            if (!by.has(it.key)) by.set(it.key, []);
            by.get(it.key).push(it);
          }
          return [...by.entries()].sort(([a, x], [b, y]) => Number(!isMine(a)) - Number(!isMine(b)) || x[0].label.localeCompare(y[0].label));
        }

        function matchesThing(it) {
          const q = query.trim().toLowerCase();
          if (!q) return true;
          // Names and languages only: "Bible Society of Myanmar" publishes in Hakha and Kachin too.
          return [it.id, it.name, it.short, it.label, it.native, it.key]
            .filter(Boolean).join(' ').toLowerCase().includes(q);
        }

        /** In All: where a row comes from, and which other sources have it too. */
        function fromLine(it) {
          if (!it) return null;
          return [
            h('span', { class: `badge lib-from is-${it.src}` }, L(`lib.src.${it.src}`)),
            it.also.length ? h('span', { class: 'lib-also' }, L('lib.alsoOn', { names: it.also.map((id) => L(`lib.src.${id}`)).join(', ') })) : null,
          ];
        }

        function sourceCount(id, rows) {
          if (id === 'catalog') return L('lib.count', { n: rows.filter((row) => row.entry).length });
          if (id === 'url') return L('lib.src.urlSub');
          if (id === 'file') return L('lib.src.fileSub');
          const got = lists.get(id);
          return got?.rows ? L('lib.count', { n: got.rows.length }) : L('lib.src.notRead');
        }

        async function loadList(id, refresh) {
          lists.set(id, lists.get(id)?.rows ? lists.get(id) : null);
          if (refresh && source === id) fill(body, h('p', { class: 'lib-loading' }, L('lib.loadingList', { source: L(`lib.src.${id}`) })));
          try {
            lists.set(id, await sources.list(id, { refresh }));
          } catch (err) {
            lists.set(id, { error: err.message });
          }
          if (!disposed && page === 'more' && (source === id || source === 'all')) run();
        }

        function catalogItem(row, it = null) {
          const e = row.entry;
          const busy = progress.get(row.identify);
          const here = Boolean(row.held);
          return rowOf({ kind: 'translation', row }, h('li', { class: `library-item state-${row.state}`, dataset: { identify: row.identify } },
            mark(e.shortname, row.identify),
            h('div', { class: 'library-meta' },
              h('strong', {}, `${e.shortname} · ${e.name}`),
              h('span', { class: 'muted' }, [e.year, e.publisher].filter(Boolean).join(' · ')),
              fromLine(it),
              hasLine(e.content),
              faultsBadge(row.held ? row.held.diagnostics?.faults : e.content?.faults),
              overlayLine(row),
              here && row.state !== 'update' ? h('span', { class: 'badge badge-ok' }, icon('check'), L('lib.onDevice')) : null,
              row.state === 'update' ? h('span', { class: 'badge badge-hint' }, `v${row.installedVersion} → v${e.version}`) : null,
              !here && suggested(row) ? h('span', { class: 'badge badge-hint' }, L('lib.suggested')) : null),
            h('div', { class: 'library-actions' }, busy
              ? h('span', { class: 'muted' }, busy)
              : !here
                ? h('button', { class: 'btn soft', 'aria-label': `${L('lib.install')}: ${e.name}`, dataset: { place: `install:${row.identify}`, short: L('lib.get') }, onclick: () => act(row.identify, 'install') }, icon('download'), h('span', { class: 'btn-t' }, L('lib.install')))
                : row.state === 'update'
                  ? h('button', { class: 'btn soft', 'aria-label': `${L('lib.update')}: ${e.name}`, dataset: { place: `install:${row.identify}`, short: L('lib.update') }, onclick: () => act(row.identify, 'install') }, icon('sync'), h('span', { class: 'btn-t' }, L('lib.update')))
                  : h('button', { class: 'lib-act', title: L('lib.more'), 'aria-label': L('lib.more'), 'aria-haspopup': 'menu', onclick: (ev) => rowMenu(ev.currentTarget, row) }, icon('more')))));
        }

        function sourceItem(row, heldRows, it = null) {
          const found = onDevice(row, heldRows);
          const busy = progress.get(row.identify);
          return rowOf({ kind: 'source', row, exact: found.exact }, h('li', { class: `library-item src-item${found.exact ? ' state-installed' : ''}`, dataset: { identify: row.identify } },
            mark(row.shortname, row.identify),
            h('div', { class: 'library-meta' },
              h('strong', {}, row.name),
              h('span', { class: 'muted' }, [row.shortname, row.language.code, row.year, row.license].filter(Boolean).join(' · ')),
              fromLine(it),
              found.exact ? h('span', { class: 'badge badge-ok' }, icon('check'), L('lib.onDevice')) : null,
              found.same ? h('span', { class: 'badge badge-hint', title: L('lib.sameAsHint') }, L('lib.sameAs', { name: found.same.info?.shortname || found.same.identify })) : null),
            h('div', { class: 'library-actions' }, busy
              ? h('span', { class: 'muted' }, busy)
              : found.exact
                ? null
                : h('button', { class: 'btn soft', 'aria-label': `${L('lib.get')}: ${row.name}`, dataset: { short: L('lib.get') }, onclick: () => installFrom(row) }, icon('download'), h('span', { class: 'btn-t' }, L('lib.get'))))));
        }

        function paintUrl() {
          const input = h('input', {
            type: 'url', inputmode: 'url', spellcheck: 'false', placeholder: 'https://…', 'aria-label': L('lib.urlLabel'),
            onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); fetchUrl(input.value); } },
          });
          fill(body, h('div', { class: 'lib-panel' },
            h('p', { class: 'muted' }, L('lib.urlHint')),
            h('div', { class: 'lib-url' }, h('div', { class: 'field' }, icon('link'), input),
              h('button', { class: 'btn primary', onclick: () => fetchUrl(input.value) }, icon('download'), L('lib.urlGo'))),
            sources.viaApp ? null : h('p', { class: 'lib-web-note' }, icon('alert'), L('lib.webLimit'))));
          input.focus();
        }

        function paintFile() {
          fill(body, h('div', { class: 'lib-panel' },
            h('p', { class: 'muted' }, L('lib.fileHint')),
            h('button', { class: 'btn primary', onclick: () => importFile().catch((err) => shell.notify(err.message, 'error')) }, icon('plus'), L('lib.fileGo'))));
        }

        async function fetchUrl(value) {
          const url = String(value ?? '').trim();
          if (!url) return;
          let parsed;
          try { parsed = new URL(url); } catch { shell.notify(L('lib.urlBad', { url }), 'error'); return; }
          const name = decodeURIComponent(parsed.pathname.split('/').pop() || parsed.host);
          shell.notify(L('lib.urlFetching', { name }));
          try {
            const got = await sources.download(parsed.href, name);
            await importFile({ name, size: got.bytes.byteLength, bytes: got.bytes, text: got.text() });
          } catch (err) {
            notFetched(err, name, parsed.href);
          }
        }

        /**
         * A download that failed, said as what happened, with what does work:
         * the page to save the file from, and adding the saved file.
         */
        function notFetched(err, name, page) {
          const said = err?.code ? L(`dl.${err.code}`, { name, host: err.host ?? '', status: err.status ?? '' }) : `${name}: ${err?.message ?? err}`;
          const open = ctx.platform?.capabilities?.openExternal;
          shell.notify(said, 'error', {
            actions: [
              page && typeof open === 'function' ? { label: L('dl.openPage'), icon: 'link', run: () => Promise.resolve(open(page)).catch((e) => shell.notify(e.message, 'error')) } : null,
              { label: L('dl.addFile'), icon: 'plus', run: () => importFile().catch((e) => shell.notify(e.message, 'error')) },
            ].filter(Boolean),
          });
        }

        /** A translation from getBible or eBible.org, straight in: the source already said what it is. */
        async function installFrom(row) {
          progress.set(row.identify, L('lib.downloading'));
          run();
          try {
            const got = await sources.download(row.url, row.name);
            progress.set(row.identify, L('lib.converting'));
            run();
            const info = { name: row.name, language: row.language.code, source: row.source };
            const result = row.kind === 'zip'
              ? await library.importPack({ files: await archiveTexts(got.bytes, row.name), identify: row.identify, info })
              : await library.importTranslation({ text: got.text(), format: 'getbible', identify: row.identify, info });
            shell.notify(L('lib.gotFrom', {
              name: row.name, source: L(`lib.src.${row.source}`),
              notes: [`${L('lbl.books', { n: result.stats.books })}, ${L('lbl.verses', { n: result.stats.verses })}`, strongsLine(result.stats)]
                .filter(Boolean).join(' · '),
            }), 'ok', { actions: [{ label: L('lib.readIt'), icon: 'book-open', run: () => shell.readTranslation(row.identify) }] });
          } catch (err) {
            if (err?.code) notFetched(err, row.name, row.page ?? null);
            else shell.notify(`${row.name}: ${err.message}`, 'error');
          } finally {
            progress.delete(row.identify);
            run();
          }
        }

        /**
         * This used to read "65 books · 50 differences", which raises two
         * questions and answers neither: is a book missing, and different how?
         * Both are knowable, so both are said.
         */
        function held(record) {
          const all = category.books.length;
          const diag = record.diagnostics ?? {};
          const books = record.stats
            ? (record.stats.books === all ? L('lbl.books', { n: all }) : L('lbl.ofBooks', { n: record.stats.books, all }))
            : null;
          return [
            record.bytes ? formatBytes(record.bytes) : null,
            books,
            diag.missing && !record.stats ? L('lbl.booksMissing', { n: diag.missing }) : null,
            diag.short ? L('lbl.chaptersShort', { n: diag.short }) : null,
            diag.extra ? L('lbl.chaptersExtra', { n: diag.extra }) : null,
            !diag.missing && !diag.short && !diag.extra && diag.total && !Object.keys(diag.faults ?? {}).length
              ? L('lbl.differs', { n: diag.total }) : null,
          ].filter(Boolean).join(' · ');
        }

        openSource = (id) => { page = 'more'; pick(id); };
        showHome = () => go('home');
        studyGo = () => go('study');
        const offStudy = ctx.study?.on('change', run);
        const offChange = library.on('change', run);
        const offProgress = library.on('progress', ({ detail }) => {
          const phase = { download: L('lib.downloading'), overlay: L('lib.downloading'), convert: L('lib.converting'), validate: L('lib.validating'), write: L('lib.saving') }[detail.phase];
          progress.set(detail.identify, detail.received ? `${phase} ${formatBytes(detail.received)}` : `${phase}…`);
          run();
        });
        run();
        return () => { disposed = true; repaint = () => {}; openSource = null; showHome = null; studyGo = null; sized.disconnect(); moreWatch?.disconnect(); document.removeEventListener('pointerdown', outside, true); offChange(); offProgress(); offStudy?.(); };
      },
    });

    /** Everything that can be done to one translation that is on this device. */
    /** A translation's menu; `lead` goes first (Read, from a secondary press), `at` places it at the pointer. */
    function rowMenu(anchor, row, { lead = [], at = null, focus = false } = {}) {
      const name = row.entry?.name ?? row.held?.info?.name ?? row.identify;
      openMenu(anchor, [
        ...lead,
        {
          id: 'export',
          title: L('exp.cmd'),
          icon: 'share',
          run: () => exportTranslation(row.identify).catch((err) => shell.notify(err.message, 'error')),
        },
        {
          id: 'info',
          title: L('lib.about', { name }),
          icon: 'info',
          run: () => shell.openTranslationInfo(anchor, row.held),
        },
        ...(row.held && registry.hasCommand('report.open') ? [{
          id: 'report',
          title: L('lib.report', { name }),
          icon: 'inspector',
          run: () => { state.set({ reportFor: row.identify }); shell.openDoc('report'); },
        }] : []),
        ...(row.state === 'update' ? [{
          id: 'update', title: L('lib.update'), icon: 'sync', run: () => act(row.identify, 'install'),
        }] : []),
        ...(row.held ? OVERLAY_KINDS.filter((kind) => row.held.overlays?.[kind] || row.overlays?.[kind]).map((kind) => {
          const on = Boolean(row.held.overlays?.[kind]);
          const what = L(`lib.ov.${kind}`);
          return {
            id: `overlay-${kind}`, icon: on ? 'x' : 'plus',
            title: on ? L('lib.ov.remove', { what }) : L(row.overlays[kind].review ? 'lib.ov.addDraft' : 'lib.ov.add', { what }),
            run: () => setOverlay(row, kind, !on).catch((err) => shell.notify(err.message, 'error')),
          };
        }) : []),
        {
          id: 'remove',
          title: L('lib.remove'),
          icon: 'trash',
          run: () => act(row.identify, 'remove'),
        },
      ], at ? { at, focus, label: name } : {});
    }
  },
};
