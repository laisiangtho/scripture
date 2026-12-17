/**
 * Reading aloud, through the device's own voices.
 *
 * Nothing is assumed: the command is offered whatever happens, but says plainly
 * why it cannot read — no speech engine, no language on the translation, or no
 * installed voice for that language. A voice is matched on the language rather
 * than on the exact tag, so "ar" serves ar-SA and ar-EG, and a file that names
 * its language "mya" is matched against a voice that calls itself "my-MM"
 * (`core/langcode.js` is what makes those the same language).
 *
 * **A voice may also be chosen across languages.** Reading the King James in a
 * Norwegian voice sounds odd, and it is also the only way some people can be
 * read to at all: a language with no voice of its own is read by whichever
 * voice comes closest, and which one that is belongs to the person listening.
 * It is not a setting, because a setting is a question asked of everybody; it
 * is the last row of the voice list, which is a question asked only of somebody
 * already looking at voices. Once chosen it is remembered against the
 * translation rather than the language, so an odd pairing stays where it was
 * wanted, and the status bar names the voice that is speaking so that nobody
 * has to wonder why their Bible has an accent.
 *
 * One controller owns the state, so every entry point — ribbon, verse bar,
 * command palette — drives the same playback.
 */

import { languageName, sameLanguage, toTag } from '../../core/langcode.js';
import {
  chooseVoice, forgetVoice, isCrossed, parseVoiceMemory, rememberVoice, voicesForLanguage,
} from '../../core/voices.js';
import { afterChapter, chapterStep, parsePrefs, SLEEPS } from '../../core/speechplan.js';
import { fill, h } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { L } from '../../shell/i18n.js';
import { used } from '../../services/used.js';
import { createNativeReading, base64 } from './native.js';
import { chapterPng, createNowPlaying } from './nowplaying.js';
import { createPlayer } from './player.js';

const KEY = 'voices';
/** Speed, what happens at the end of a chapter, where the phone's player stands (core/speechplan.js). */
const PREFS = 'speech';
/** The engine's rate at "1×": a little under the voice's own, which reads Scripture too fast. */
const RATE = 0.95;

export default {
  id: 'speech',
  setup(ctx) {
    const { category, records, registry, shell, state, store } = ctx;

    const speech = { mode: 'idle', book: null, chapter: null, verses: null, numbers: [], at: 0, lang: '', voice: null, intro: null };
    /** Each utterance's number: what a cancelled one reports afterwards is not news. */
    let said = 0;
    /** The sleep timer: off, at the end of the chapter, or minutes; `until` for minutes. */
    const sleep = { kind: /** @type {string|number} */ ('off'), until: 0, timer: 0 };
    let wake = null;
    const prefs = () => parsePrefs(records.get(PREFS, null));
    const setPrefs = async (change) => { await records.save(PREFS, { ...prefs(), ...change }); paint(); };
    let voices = [];
    const fail = (err) => shell.notify(err.message, 'error');

    /**
     * The phone's own player (the Android and iOS apps; native.js), which
     * reads with the screen off: chapters are handed to it, and the page
     * follows what it reports. Null in a browser and on the desktop, where
     * the page reads verse by verse itself.
     */
    const reader = ctx.platform?.capabilities?.reader ?? null;
    const phone = reader && createNativeReading({
      reader,
      category,
      text: (book, chapter) => load(book, chapter, null),
      describe: (book, chapter) => ({
        album: shell.workspace.bookName(book),
        artist: shell.workspace.primaryName(),
        intro: L('sp.announce', { book: shell.workspace.bookName(book), n: shell.workspace.number(chapter) }),
        title: (verse) => `${shell.workspace.bookName(book)} ${shell.workspace.number(chapter)}:${shell.workspace.number(verse)}`,
      }),
      art: async (book, chapter, text) => {
        const png = await chapterPng({
          bookName: shell.workspace.bookName(book), chapter, chapters: category.book(book).chapters,
          chapterNumber: shell.workspace.number(chapter), translation: shell.workspace.primaryName(), lengths: text.numbers,
        });
        return png ? base64(png) : '';
      },
      on: {
        // A verse begun, perhaps in a chapter the page has not turned to yet
        // (the player went on, or a button outside the app moved it).
        verse: ({ book, chapter, at, text }) => {
          const moved = book !== speech.book || chapter !== speech.chapter;
          Object.assign(speech, { mode: 'playing', book, chapter, verses: text.verses, numbers: text.numbers, at, intro: null });
          if (moved) {
            const here = state.get();
            if (here.book !== book || here.chapter !== chapter) state.set({ book, chapter });
          }
          markSpoken(text.numbers[at] ?? null);
          paint();
        },
        state: (now, why) => {
          if (now === 'playing' || now === 'paused') {
            if (speech.mode !== 'idle') { speech.mode = now; paint(); }
            return;
          }
          if (speech.mode === 'idle') return;
          // Past the chapters it was given while the page was asleep: on from here.
          if (why === 'window') {
            const on = afterChapter('next', 'off', category, speech.book, speech.chapter);
            if (on.do === 'go') { speakFrom(on.book, on.chapter, null).catch(fail); return; }
            why = 'last';
          }
          phone.forget();
          reset();
          if (why === 'sleep' || why === 'last' || why === 'ended') shell.notify(L(why === 'sleep' ? 'sp.slept' : why === 'last' ? 'sp.last' : 'msg.ended'));
        },
        error: () => { phone.forget(); reset(); shell.notify(L('err.speech'), 'error'); },
      },
    });

    const available = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
    const memory = () => parseVoiceMemory(records.get(KEY, null));

    function loadVoices() {
      try {
        voices = available() ? (window.speechSynthesis.getVoices() ?? []) : [];
      } catch {
        voices = [];
      }
    }

    /**
     * The language of the text on screen, as a tag a voice can be matched
     * against, plus the name to say it by.
     *
     * `info.language.code` is the tag — two letters where the language has
     * them. `info.language.name` is the 639-3 code and reads as gibberish to a
     * reader, so `text` is what any message uses.
     */
    async function subject() {
      const { translation } = state.get();
      if (!translation) return { identify: '', tag: '', name: '' };
      const meta = await store.getMeta(translation);
      // A language's text may list its other names ("Tedim, Zolai, Chin"):
      // a message names it once, by the first, beside the translation's name,
      // so it is plain which text it is about.
      const named = String(meta.info.language.text || meta.info.language.code).split(',')[0].trim();
      return {
        identify: translation,
        tag: toTag(meta.info.language.code),
        name: named,
        translation: meta.info.shortname || meta.info.name || translation,
      };
    }

    /**
     * Why the text on screen cannot be read aloud here, kept ready: the
     * command's state is asked for synchronously (the ribbon, the phone's
     * chapter menu), and the answer needs the translation's language. Worked
     * out again when the translation, the voices or a chosen voice change.
     */
    let readiness = '';
    let readinessFor = null;
    async function recheck() {
      try {
        readiness = await blocker();
      } catch {
        readiness = '';
      }
      shell.refreshCommands?.();
    }

    const voicesFor = (tag) => voicesForLanguage(voices, tag);
    const voiceFor = (about) => chooseVoice(memory(), about, voices);

    /** Why reading aloud is unavailable, in words; empty when it is available. */
    async function blocker(at = null) {
      if (!available()) return L('err.noSpeech');
      const about = at ?? await subject();
      if (!about.tag) return L('hint.noLang');
      if (!voiceFor(about)) return L('hint.noVoice', { lang: about.name, tr: about.translation });
      return '';
    }

    /**
     * The verse being read, lit in the reading and kept in view. The chapter
     * may not be drawn yet (the page has just turned to it), so a verse not
     * found is looked for again over the next frames.
     */
    function markSpoken(verse, tries = 40) {
      for (const node of document.querySelectorAll('.verse.is-spoken')) node.classList.remove('is-spoken');
      if (verse === null) return;
      const node = document.querySelector(`.leaf[data-role="primary"] .vblock[data-verse="${verse}"] .verse`);
      if (!node) {
        if (tries > 0) requestAnimationFrame(() => { if (speech.mode !== 'idle' && speech.numbers[speech.at] === verse) markSpoken(verse, tries - 1); });
        return;
      }
      node.classList.add('is-spoken');
      try {
        node.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch {
        // Scrolling must never break the chain of utterances that calls this.
      }
      // On a phone a scroll down puts the bars away; this one is the reading
      // moving on by itself, and the player is in those bars.
      if (shell.phone?.on) {
        shell.phone.showBar();
        setTimeout(() => { if (speech.mode !== 'idle') shell.phone.showBar(); }, 450);
      }
    }

    /** The chapter's verses, ready to be read from `verse` (its first when null). */
    async function load(book, chapter, verse) {
      const { translation } = state.get();
      const verses = await store.getChapter(translation, book, chapter);
      if (!verses) return null;
      const numbers = Object.keys(verses).map(Number).sort((a, b) => a - b);
      const index = verse ? numbers.indexOf(verse) : 0;
      return { verses, numbers, at: index < 0 ? 0 : index };
    }

    async function speakFrom(book, chapter, verse) {
      const about = await subject();
      const why = await blocker(about);
      if (why) { shell.notify(why, 'error'); return; }
      const text = await load(book, chapter, verse);
      if (!text) { shell.notify(L('ch.noText', { tr: shell.workspace.primaryName() }), 'error'); return; }
      const voice = voiceFor(about);
      silence();
      Object.assign(speech, { mode: 'playing', book, chapter, ...text, lang: about.tag, voice, intro: null });
      // A voice from another language is a choice somebody made, and saying
      // which voice is speaking is how they can tell it apart from a fault.
      if (voice && !sameLanguage(voice.lang, about.tag)) {
        shell.notify(L('msg.readingIn', { voice: voice.name, lang: about.name }));
      }
      if (phone) {
        try {
          await phone.start({
            book, chapter, at: speech.at, voice: voice?.voiceURI || voice?.name || '', lang: voice?.lang || about.tag,
            rate: RATE * prefs().rate, end: prefs().end, ...sleepFor(sleep.kind),
          });
        } catch (err) {
          phone.forget();
          reset();
          throw err;
        }
        markSpoken(speech.numbers[speech.at]);
        paint();
        return;
      }
      keepAwake(true);
      speakCurrent();
    }

    /** The engine quiet, without the utterance it was on reporting back. */
    function silence() {
      said += 1;
      // The phone's player shares the engine on Android: cancelling it here would cut the reading.
      if (available() && !phone) window.speechSynthesis.cancel();
    }

    function utter(text, then) {
      const mine = ++said;
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = RATE * prefs().rate;
      // The voice's own tag, not the text's: an engine handed "en" and a
      // Norwegian voice may resolve the language and drop the voice.
      utterance.lang = speech.voice?.lang || speech.lang || '';
      // The language alone lets the engine choose; the voice refines it when accepted.
      if (speech.voice) {
        try { utterance.voice = speech.voice; } catch { /* rejected: the language default stands */ }
      }
      utterance.onend = () => { if (mine === said && speech.mode === 'playing') then(); };
      // An online voice on a desktop is a media player of its own (nowplaying.js).
      if (speech.voice && speech.voice.localService === false && !navigator.userAgentData?.mobile && !/Android|iPhone|iPad/.test(navigator.userAgent)) {
        utterance.onstart = () => { if (mine === said) nowPlaying.reclaim(); };
      }
      utterance.onerror = (e) => {
        // Cancelled by a skip or a stop: not a fault.
        if (mine !== said || e.error === 'interrupted' || e.error === 'canceled') return;
        stop();
        shell.notify(L('err.speech'), 'error');
      };
      window.speechSynthesis.speak(utterance);
    }

    function speakCurrent() {
      if (speech.mode !== 'playing') return;
      if (speech.intro) {
        const line = speech.intro;
        speech.intro = null;
        paint();
        utter(line, speakCurrent);
        return;
      }
      if (speech.at >= speech.numbers.length) { chapterEnded().catch((err) => { stop(); shell.notify(err.message, 'error'); }); return; }
      const number = speech.numbers[speech.at];
      markSpoken(number);
      // The ring advances a verse at a time; nothing polls.
      paint();
      utter(speech.verses[number].text, () => { speech.at++; speakCurrent(); });
    }

    /** The last verse read: stop, or on to the next chapter (or this one again). */
    async function chapterEnded() {
      const next = afterChapter(prefs().end, sleep.kind, category, speech.book, speech.chapter);
      if (next.do === 'stop') {
        stop();
        shell.notify(L(next.why === 'sleep' ? 'sp.slept' : next.why === 'last' ? 'sp.last' : 'msg.ended'));
        return;
      }
      const text = await load(next.book, next.chapter, null);
      if (!text) { stop(); shell.notify(L('ch.noText', { tr: shell.workspace.primaryName() }), 'error'); return; }
      // Taken as the place being read before the page turns to it, so the
      // turn is not mistaken for the reader going somewhere else.
      Object.assign(speech, { book: next.book, chapter: next.chapter, ...text });
      const here = state.get();
      if (here.book !== next.book || here.chapter !== next.chapter) state.set({ book: next.book, chapter: next.chapter });
      // A new chapter is said before it is read, so a listener who is not
      // looking knows where the reading has got to.
      if (next.book !== here.book || next.chapter !== here.chapter) {
        speech.intro = L('sp.announce', { book: shell.workspace.bookName(next.book), n: shell.workspace.number(next.chapter) });
      }
      speakCurrent();
    }

    /** A verse on or back, from its start. */
    function skip(by) {
      if (speech.mode === 'idle') return;
      const at = Math.max(0, Math.min(speech.numbers.length - 1, speech.at + by));
      if (phone) { phone.control('verse', at).catch(fail); return; }
      silence();
      speech.at = at;
      speech.intro = null;
      if (speech.mode === 'paused') { speech.mode = 'playing'; keepAwake(true); }
      speakCurrent();
    }

    /**
     * A chapter on or back, from its first verse: the buttons of headphones,
     * a car or the lock screen (`chapterStep` says where previous goes).
     */
    async function stepChapter(by) {
      if (speech.mode === 'idle') return;
      if (phone) { await phone.control(by > 0 ? 'next' : 'previous'); return; }
      const from = { book: speech.book, chapter: speech.chapter };
      const to = chapterStep(category, from.book, from.chapter, speech.at, by);
      if (!to) return;
      const text = await load(to.book, to.chapter, null);
      if (!text) { stop(); shell.notify(L('ch.noText', { tr: shell.workspace.primaryName() }), 'error'); return; }
      silence();
      // Taken as the place being read before the page turns, as at a chapter's end.
      Object.assign(speech, { book: to.book, chapter: to.chapter, ...text, intro: null });
      const here = state.get();
      if (here.book !== to.book || here.chapter !== to.chapter) state.set({ book: to.book, chapter: to.chapter });
      if (to.book !== from.book || to.chapter !== from.chapter) {
        speech.intro = L('sp.announce', { book: shell.workspace.bookName(to.book), n: shell.workspace.number(to.chapter) });
      }
      if (speech.mode === 'paused') { speech.mode = 'playing'; keepAwake(true); }
      speakCurrent();
    }

    /** Stopped by the reader: the phone's player told to stop too. */
    function stop() {
      if (phone && speech.mode !== 'idle') {
        phone.control('stop').catch(() => { /* already stopped */ });
        phone.forget();
      }
      reset();
    }

    /** Nothing being read: the state, the lit verse and the player cleared. */
    function reset() {
      Object.assign(speech, { mode: 'idle', book: null, chapter: null, verses: null, numbers: [], at: 0, voice: null, intro: null });
      silence();
      setSleep('off', { quiet: true });
      keepAwake(false);
      markSpoken(null);
      paint();
    }

    async function toggle() {
      if (phone && speech.mode !== 'idle') {
        // The player says when it has paused or carried on (`state`).
        await phone.control(speech.mode === 'playing' ? 'pause' : 'resume');
        return;
      }
      if (speech.mode === 'playing') {
        // Pausing an engine mid-sentence is not dependable everywhere (Android
        // drops it), so a pause ends the verse and a resume says it again.
        speech.mode = 'paused';
        silence();
        keepAwake(false);
        paint();
        return;
      }
      if (speech.mode === 'paused') {
        speech.mode = 'playing';
        keepAwake(true);
        speakCurrent();
        return;
      }
      const { book, chapter } = state.get();
      used('feature', 'speech');
      await speakFrom(book, chapter, null);
    }

    /** A new speed, heard from the verse being read. */
    async function setRate(rate) {
      await setPrefs({ rate });
      if (phone && speech.mode !== 'idle') { await phone.tune({ rate: RATE * rate }); return; }
      if (speech.mode === 'playing') { silence(); speakCurrent(); }
    }

    /** @param {string|number} kind one of SLEEPS */
    function setSleep(kind, { quiet = false } = {}) {
      if (!SLEEPS.includes(kind)) throw new Error(`speech: sleep is one of ${SLEEPS.join(', ')}`);
      clearTimeout(sleep.timer);
      Object.assign(sleep, { kind, until: typeof kind === 'number' ? Date.now() + kind * 60000 : 0, timer: 0 });
      if (phone && speech.mode !== 'idle') phone.tune(sleepFor(kind)).catch(fail);
      if (typeof kind === 'number') {
        sleep.timer = setTimeout(() => {
          if (speech.mode === 'idle') return;
          stop();
          shell.notify(L('sp.slept'));
        }, kind * 60000);
      }
      if (!quiet) paint();
    }

    /** The sleep timer as the phone's player keeps it: a time to stop at, or the chapter's end. */
    function sleepFor(kind) {
      return { stopAt: typeof kind === 'number' ? Date.now() + kind * 60000 : 0, stopAtChapterEnd: kind === 'end' };
    }

    /** The screen kept on while reading: a phone that locks stops the voice. The phone's player needs none. */
    async function keepAwake(on) {
      if (phone) return;
      try {
        if (on && !wake && navigator.wakeLock) {
          wake = await navigator.wakeLock.request('screen');
          wake.addEventListener('release', () => { wake = null; });
        } else if (!on && wake) {
          await wake.release();
          wake = null;
        }
      } catch {
        // Refused (a page in the background, a browser without it): reading goes on regardless.
        wake = null;
      }
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && speech.mode === 'playing') keepAwake(true);
    });

    // ---- the player -----------------------------------------------------------

    const player = createPlayer({
      shell,
      actions: {
        toggle: () => toggle().catch((err) => shell.notify(err.message, 'error')),
        prev: () => skip(-1),
        next: () => skip(1),
        stop,
        rate: (r) => setRate(r).catch((err) => shell.notify(err.message, 'error')),
        end: (e) => setPrefs({ end: e }).then(() => (phone && speech.mode !== 'idle' ? phone.tune({ end: e }) : null)).catch((err) => shell.notify(err.message, 'error')),
        sleep: (k) => setSleep(k),
        voice: () => pickVoice().catch((err) => shell.notify(err.message, 'error')),
      },
    });

    const nowPlaying = createNowPlaying({
      play: () => { if (speech.mode === 'paused') toggle().catch(fail); },
      pause: () => { if (speech.mode === 'playing') toggle().catch(fail); },
      stop,
      chapter: (by) => stepChapter(by).catch(fail),
      verse: (at) => skip(at - speech.at),
    }, { off: Boolean(phone) });

    /** What the player shows, worked out once for every place it is drawn. */
    function view() {
      if (speech.mode === 'idle') return null;
      const p = prefs();
      const ref = (b, c, v) => `${shell.workspace.bookName(b)} ${shell.workspace.number(c)}${v ? `:${shell.workspace.number(v)}` : ''}`;
      const after = afterChapter(p.end, 'off', category, speech.book, speech.chapter);
      const then = after.do === 'stop'
        ? L(after.why === 'last' ? 'sp.then.last' : 'sp.then.stop')
        : p.end === 'again' ? L('sp.then.again', { ref: ref(speech.book, speech.chapter) }) : L('sp.then.next', { ref: ref(after.book, after.chapter) });
      const left = sleep.kind === 'end' ? L('sp.sleepEnd') : typeof sleep.kind === 'number' ? L('sp.sleepLeft', { n: Math.max(1, Math.ceil((sleep.until - Date.now()) / 60000)) }) : '';
      const verse = speech.numbers[Math.min(speech.at, speech.numbers.length - 1)];
      return {
        mode: speech.mode,
        ref: ref(speech.book, speech.chapter, verse),
        chapterRef: ref(speech.book, speech.chapter),
        nextRef: (() => { const n = afterChapter('next', 'off', category, speech.book, speech.chapter); return n.do === 'go' ? ref(n.book, n.chapter) : ''; })(),
        progress: speech.numbers.length ? Math.min(1, (speech.at + (speech.mode === 'playing' ? 0.5 : 0)) / speech.numbers.length) : 0,
        verseOf: L('sp.verseOf', { at: verse ?? '', of: speech.numbers.length }),
        translation: shell.workspace.primaryName(),
        voice: speech.voice?.name ?? '',
        then, left, rate: p.rate, end: p.end, sleep: sleep.kind, place: p.player,
        minutesLeft: typeof sleep.kind === 'number' ? Math.max(1, Math.ceil((sleep.until - Date.now()) / 60000)) : 0,
      };
    }

    function paint() {
      shell.refreshCommands?.();
      const now = view();
      player.paint(now);
      nowPlaying.update(now && {
        mode: now.mode, title: now.ref, translation: now.translation,
        book: speech.book, chapter: speech.chapter,
        bookName: shell.workspace.bookName(speech.book), chapterNumber: shell.workspace.number(speech.chapter),
        chapters: category.book(speech.book).chapters, lengths: speech.numbers.map((n) => [...String(speech.verses[n]?.text ?? '')].length),
        at: Math.min(speech.at, speech.numbers.length - 1), rate: now.rate,
      });
    }
    // The minutes left on the sleep timer, and the player kept where the reading is.
    setInterval(() => { if (speech.mode !== 'idle' && typeof sleep.kind === 'number') paint(); }, 30000);

    /** One row of the picker. */
    const voiceRow = (voice, current) => ({
      title: voice.name,
      sub: `${voice.lang}${voice.localService ? '' : ` · ${L('val.online')}`}`,
      icon: voice === current ? 'check' : 'voice',
      voice,
    });

    async function keepVoice(about, voice) {
      const own = sameLanguage(voice.lang, about.tag);
      await records.save(KEY, rememberVoice(memory(), about, voice));
      recheck();
      shell.notify(own
        ? L('msg.state', { what: L('cmd.voice'), value: voice.name })
        : L('msg.voiceCrossed', { voice: voice.name, lang: about.name }));
    }

    /**
     * The voice list: this language's voices, and a way out of that.
     *
     * The last row is the whole feature. It is not hidden behind a setting or a
     * gesture, because a power-user feature nobody can find twice is a feature
     * that was not built — and it is not on the settings page either, because a
     * reader who has never wondered about this should never be asked.
     */
    async function pickVoice({ all = false } = {}) {
      const about = await subject();
      if (!available()) { shell.notify(L('err.noSpeech'), 'error'); return; }
      if (!about.tag) { shell.notify(L('hint.noLang'), 'error'); return; }
      if (!voices.length) { shell.notify(L('err.noVoices'), 'error'); return; }

      const current = voiceFor(about);
      const own = voicesFor(about.tag);
      const list = all || !own.length ? voices : own;
      const crossed = isCrossed(memory(), about.identify);

      const items = list.map((v) => voiceRow(v, current));
      if (!all && own.length) {
        items.push({
          title: L('cmd.anyLanguage'),
          sub: L('cmd.anyLanguageHint', { lang: about.name }),
          icon: 'library',
          more: true,
        });
      }
      if (crossed) {
        items.unshift({
          title: L('cmd.ownLanguage', { lang: about.name }),
          sub: L('cmd.ownLanguageHint'),
          icon: 'undo',
          clear: true,
        });
      }

      shell.pick({
        placeholder: all ? L('cmd.voiceAny') : L('cmd.voice'),
        items,
        onPick: async (item) => {
          if (item.more) { await pickVoice({ all: true }); return; }
          if (item.clear) {
            await records.save(KEY, forgetVoice(memory(), about.identify));
            recheck();
            shell.notify(L('msg.state', { what: L('cmd.voice'), value: about.name }));
            return;
          }
          await keepVoice(about, item.voice);
        },
      });
    }

    /**
     * What the ribbon button should look like right now.
     *
     * Reading aloud is the one command whose state is a process rather than a
     * switch, and a button that looks the same idle, speaking and paused is a
     * button that has to be pressed to find out. So it answers with the glyph for
     * what pressing it would do next, what that is in words, and how far
     * through the chapter the voice has got — which the rail draws as a ring.
     */
    function buttonState() {
      // Not ready (no voice for this language on this device): said in the
      // tooltip and the phone's menu, and `fix` names where to see the voices.
      if (speech.mode === 'idle') {
        return readiness
          ? { on: false, icon: 'audio', title: L('cmd.read'), unready: readiness, fix: 'speech.voices' }
          : { on: false, icon: 'audio', title: L('cmd.read') };
      }
      const through = speech.numbers.length ? speech.at / speech.numbers.length : 0;
      return {
        on: true,
        icon: speech.mode === 'playing' ? 'pause' : 'play',
        title: speech.mode === 'playing'
          ? L('cmd.readPause', { at: speech.numbers[Math.min(speech.at, speech.numbers.length - 1)] ?? '', of: speech.numbers.length })
          : L('cmd.readResume'),
        progress: through,
      };
    }

    registry.command({
      id: 'speech.toggle',
      title: L('cmd.read'),
      icon: 'audio',
      ribbon: true,
      needsChapter: true,
      state: buttonState,
      run: () => toggle().catch((err) => shell.notify(err.message, 'error')),
      // What the button would do, and what it cannot: stop, or choose the voice.
      menu: () => {
        const fail = (err) => shell.notify(err.message, 'error');
        const now = buttonState();
        return [
          { id: 'toggle', title: now.title, icon: now.icon, run: () => toggle().catch(fail) },
          ...(speech.mode === 'idle' ? [] : [{ id: 'stop', title: L('cmd.stopReading'), icon: 'stop', run: stop }]),
          { id: 'voice', title: L('cmd.voice'), icon: 'voice', run: () => pickVoice().catch(fail) },
        ];
      },
    });
    registry.command({ id: 'speech.stop', title: L('cmd.stopReading'), icon: 'stop', run: stop });
    registry.command({
      id: 'speech.voice',
      title: L('cmd.voice'),
      // Not the same glyph as reading aloud. Two buttons that look identical
      // and do different things are one button that sometimes does the wrong
      // thing — and on a rail two centimetres wide there is nothing else to
      // tell them apart by.
      icon: 'voice',
      run: () => pickVoice().catch((err) => shell.notify(err.message, 'error')),
    });

    /**
     * Every voice this device has, shown only when somebody asks.
     *
     * A list of voices is the sort of thing that reads as generous and behaves
     * as a tax: on a desktop with the cloud voices installed it is well over a
     * hundred rows, each one a name nobody recognises, and building it into the
     * Settings page would mean building it on every visit to a page nobody came
     * to for voices. So the row states the count — which is the answer most of
     * the time — and the list exists only while it is open.
     *
     * It is grouped by language, marked where it is the language on screen, and
     * every row can be heard: a voice is a sound, and a list of names is a poor
     * way to choose one. Nothing is fetched and nothing is kept.
     */
    function voicesDoc(el) {
      loadVoices();
      const wrap = h('div', { class: 'vx' });
      el.append(h('section', { class: 'doc vx-doc' }, wrap));

      let filter = '';
      let only = '';
      let sample = null;
      let about = { identify: '', tag: '', name: '' };

      const stop = () => {
        if (!available()) return;
        try { window.speechSynthesis.cancel(); } catch { /* nothing to cancel */ }
        sample = null;
      };

      /** Say one line in this voice, so the reader hears what they are picking. */
      function tryOut(voice) {
        if (!available()) return;
        stop();
        const line = new SpeechSynthesisUtterance(L('vx.sample'));
        line.voice = voice;
        line.lang = voice.lang;
        line.rate = RATE;
        line.onend = () => { if (sample === voice.voiceURI) { sample = null; paintList(); } };
        sample = voice.voiceURI;
        window.speechSynthesis.speak(line);
        paintList();
      }

      // The head is drawn once, so typing in the filter keeps its place and
      // focus; only the list under it is drawn again.
      const lede = h('p', { class: 'muted' });
      const note = h('div', { class: 'vx-note', hidden: true });
      const search = h('input', {
        type: 'search', spellcheck: 'false', autocomplete: 'off',
        placeholder: L('vx.filter'), 'aria-label': L('vx.filter'),
        oninput: (e) => { filter = e.currentTarget.value; paintList(); },
      });
      const pickLang = h('select', { class: 'vx-lang', 'aria-label': L('vx.language'), onchange: (e) => { only = e.currentTarget.value; paintList(); } });
      const stopBtn = h('button', { class: 'btn', hidden: true, onclick: () => { stop(); paintList(); } }, icon('stop'), L('vx.stop'));
      const list = h('div', { class: 'vx-groups' });
      fill(wrap,
        h('header', { class: 'doc-head' }, h('h1', { class: 'inline-title' }, L('vx.title')), lede, note),
        h('div', { class: 'vx-tools' }, h('label', { class: 'field vx-search' }, icon('search'), search), pickLang, stopBtn),
        list);

      const groupsOf = (all) => {
        const groups = new Map();
        for (const voice of all) {
          const key = toTag(voice.lang);
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(voice);
        }
        const mine = (code) => (about.tag && sameLanguage(code, about.tag) ? 0 : 1);
        // The language on screen first: it is the one the reader is here about.
        return [...groups.entries()].sort(([a], [b]) => mine(a) - mine(b) || (languageName(a) || a).localeCompare(languageName(b) || b));
      };

      /** Everything that depends on the voices and the text on screen, but not on the filter. */
      function paintHead() {
        const all = groupsOf(voices);
        lede.textContent = available() ? L('vx.lede', { n: voices.length, langs: all.length }) : L('err.noSpeech');
        if (only && !all.some(([code]) => code === only)) only = '';
        fill(pickLang,
          h('option', { value: '', selected: only === '' }, L('vx.allLanguages', { n: voices.length })),
          all.map(([code, list]) => h('option', { value: code, selected: only === code },
            `${languageName(code) || code} (${list.length})${about.tag && sameLanguage(code, about.tag) ? ` · ${L('vx.onScreen')}` : ''}`)));
        // The text on screen has no voice of its own: say so here, and how it
        // can still be read (a voice in another language, chosen for it).
        const none = available() && about.tag && voices.length && !voicesFor(about.tag).length;
        note.hidden = !none;
        if (none) {
          fill(note,
            h('p', {}, L('hint.noVoice', { lang: about.name, tr: about.translation })),
            h('button', { class: 'btn', onclick: () => pickVoice({ all: true }).catch((err) => shell.notify(err.message, 'error')) }, icon('voice'), L('cmd.voiceAny')));
        }
      }

      function paintList() {
        const q = filter.trim().toLowerCase();
        const using = about.identify ? voiceFor(about) : null;
        const hits = voices.filter((v) => (!only || toTag(v.lang) === only)
          && (!q || `${v.name} ${v.lang} ${languageName(v.lang)}`.toLowerCase().includes(q)));
        const order = groupsOf(hits);
        stopBtn.hidden = !sample;
        fill(list, order.length
          ? order.map(([code, group]) => h('section', { class: 'vx-group' },
            h('h2', {},
              languageName(code) || code,
              h('span', { class: 'vx-n' }, String(group.length)),
              about.tag && sameLanguage(code, about.tag) ? h('span', { class: 'badge badge-hint' }, L('vx.onScreen')) : null),
            h('ul', { class: 'vx-list' }, group.map((voice) => h('li', {
              class: `vx-item${sample === voice.voiceURI ? ' is-playing' : ''}`,
            },
              h('button', {
                class: 'vx-try', title: L('vx.try'), 'aria-label': `${L('vx.try')}: ${voice.name}`,
                onclick: () => (sample === voice.voiceURI ? (stop(), paintList()) : tryOut(voice)),
              }, icon(sample === voice.voiceURI ? 'stop' : 'play')),
              h('span', { class: 'vx-name' }, voice.name),
              h('span', { class: 'vx-badges' },
                using && using.voiceURI === voice.voiceURI ? h('span', { class: 'badge badge-hint' }, L('vx.inUse', { tr: shell.workspace.primaryName() })) : null,
                voice.default ? h('span', { class: 'badge badge-hint' }, L('vx.default')) : null,
                voice.localService ? h('span', { class: 'badge badge-ok' }, L('vx.offline')) : h('span', { class: 'badge' }, L('val.online'))),
              h('span', { class: 'vx-tag' }, voice.lang))))))
          : h('p', { class: 'empty-hint' }, voices.length ? L('vx.noHits', { query: filter.trim() || languageName(only) || only }) : L('err.noVoices')));
      }

      const paint = () => { paintHead(); paintList(); };
      subject().then((found) => { about = found; paint(); }).catch(() => paint());
      paint();
      const refresh = () => { loadVoices(); paint(); };
      try { window.speechSynthesis?.addEventListener('voiceschanged', refresh); } catch { /* older engine */ }
      return () => {
        stop();
        try { window.speechSynthesis?.removeEventListener('voiceschanged', refresh); } catch { /* as above */ }
      };
    }

    registry.doc({ id: 'voices', title: L('vx.title'), icon: 'waveform', mount: voicesDoc });

    registry.setting({
      id: 'speech.voices',
      section: 'reading',
      order: 60,
      build: (ui) => {
        loadVoices();
        return ui.action({
          name: L('vx.title'),
          hint: available() ? L('vx.settingHint') : L('err.noSpeech'),
          value: available() ? String(voices.length) : '—',
          label: L('cmd.open'),
          glyph: 'waveform',
          disabled: !available(),
          onClick: () => shell.openDoc('voices'),
        });
      },
    });

    registry.setting({
      id: 'speech.player',
      section: 'reading',
      order: 61,
      build: (ui) => ui.choice({
        name: L('sp.player'),
        hint: L('sp.playerHint'),
        options: [['top', L('sp.player.top')], ['strip', L('sp.player.strip')]],
        value: prefs().player,
        onChange: (value) => setPrefs({ player: value }).catch((err) => shell.notify(err.message, 'error')),
      }),
    });

    registry.command({
      id: 'speech.voices',
      title: L('vx.title'),
      icon: 'waveform',
      opens: 'voices',
      run: () => shell.openDoc('voices'),
    });

    registry.verseAction({
      id: 'speech.fromVerse',
      title: L('cmd.readFrom'),
      icon: 'audio',
      run: (p) => speakFrom(p.book, p.chapter, p.verse).catch((err) => shell.notify(err.message, 'error')),
    });

    if (available()) {
      loadVoices();
      // Voices arrive asynchronously and differ per device and browser.
      const refresh = () => { loadVoices(); recheck(); };
      try {
        window.speechSynthesis.addEventListener('voiceschanged', refresh);
      } catch {
        window.speechSynthesis.onvoiceschanged = refresh;
      }
    }
    recheck();

    // Reading stops when the reader goes to another passage; a chapter drawn
    // again (a font, a layout) gets its lit verse back.
    state.subscribe((value) => {
      if (value.translation !== readinessFor) { readinessFor = value.translation; recheck(); }
      if (speech.mode === 'idle') return;
      if (value.book !== speech.book || value.chapter !== speech.chapter) { stop(); return; }
      requestAnimationFrame(() => { if (speech.mode !== 'idle') markSpoken(speech.numbers[Math.min(speech.at, speech.numbers.length - 1)]); });
    });

    // Leaving the page mid-utterance would otherwise keep the engine talking.
    window.addEventListener('pagehide', () => { if (speech.mode !== 'idle') stop(); });
  },
};
