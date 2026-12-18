/**
 * Reading aloud as the system's "now playing": the lock screen's player and
 * its art, the media keys of a keyboard, and the buttons of headphones, a car
 * or a watch, through the Media Session API.
 *
 * Next and previous from outside move a chapter at a time (the reading's
 * tracks); the app's own player keeps its verse buttons. No seek buttons are
 * offered: a phone shows them in place of next and previous, as "10 seconds"
 * back and on, which a voice reading verses has no use for.
 *
 * **The bar is the chapter.** The system draws a progress bar from a
 * position and a length in seconds. A voice has neither, so both are worked
 * out from the chapter's letters and how fast this voice has been reading
 * them (`pace`), set again at every verse; dragging the bar goes to the verse
 * at that point.
 *
 * **The art** is the chapter's own (core/chapterart.js), drawn as SVG and
 * handed over as a PNG. Chromium on Linux shows no art in the desktop's
 * controls at all, and Firefox takes art only from a web address, so there
 * the app's icon stands in.
 *
 * **The carrier.** Browsers hand their media controls only to a page that is
 * playing audio, and a voice from `speechSynthesis` is not audio to them. So
 * while the voice reads, a near-silent sound made here (no file) loops on an
 * audio element, and the session belongs to it. Where reading is done by the
 * system's own speech in place of the webview's (the Android app, whose
 * stand-in marks itself `native`), the carrier is not played: the system
 * player is the app's own there.
 *
 * Nothing here changes what is read. Without the API, or with the carrier
 * refused, reading goes on as before and only the outside controls are
 * missing.
 */

import { chapterArt } from '../../core/chapterart.js';

/** Seconds of carrier: long enough for every engine to count it as media. */
const CARRIER_SECONDS = 6;
const CARRIER_RATE = 8000;

/**
 * A WAV of near-silence: the quietest step either side of zero, so no engine
 * takes it for a silent (muted) track, and nobody can hear it.
 * @returns {Blob}
 */
export function carrierWav(seconds = CARRIER_SECONDS, rate = CARRIER_RATE) {
  const samples = seconds * rate;
  const bytes = new ArrayBuffer(44 + samples * 2);
  const v = new DataView(bytes);
  const text = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); v.setUint32(4, 36 + samples * 2, true); text(8, 'WAVE');
  text(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) v.setInt16(44 + i * 2, i % 2 ? 1 : -1, true);
  return new Blob([bytes], { type: 'audio/wav' });
}

/**
 * The chapter's picture (core/chapterart.js) as a PNG.
 * @param {{ bookName: string, chapter: number, chapters: number, chapterNumber: string, translation: string, lengths?: number[] }} now
 * @returns {Promise<Blob | null>}
 */
export async function chapterPng(now, size = 512) {
  const svg = chapterArt({
    bookName: now.bookName, chapter: now.chapter, chapters: now.chapters, verses: now.lengths?.length ?? 0,
    number: now.chapterNumber, translation: now.translation, size,
  });
  const img = new Image();
  const loaded = new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('the art did not draw')); });
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await loaded;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.drawImage(img, 0, 0, size, size);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

/**
 * @param {{
 *   play(): void, pause(): void, stop(): void,
 *   chapter(by: 1 | -1): void, verse(at: number): void,
 * }} actions
 * @param {{ off?: boolean }} [options]
 */
export function createNowPlaying(actions, { off = false } = {}) {
  // Off where the phone's own player is the system's "now playing" (native.js).
  const session = !off && typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession : null;
  const native = Boolean(typeof window !== 'undefined' && /** @type {any} */ (window.speechSynthesis)?.native);

  /** @type {HTMLAudioElement | null} */
  let carrier = null;
  let carrierUrl = '';
  function carry(on) {
    if (native || !session) return;
    if (on) {
      if (!carrier) {
        carrierUrl = URL.createObjectURL(carrierWav());
        carrier = new Audio(carrierUrl);
        carrier.loop = true;
        carrier.setAttribute('playsinline', '');
        carrier.dataset.role = 'speech-carrier';
        carrier.hidden = true;
        document.body.append(carrier);
      }
      if (carrier.paused) {
        // Refused (no press to start it): the lock screen is without its
        // player, and the reading itself is unaffected.
        carrier.play().catch(() => {});
      }
    } else if (carrier && !carrier.paused) {
      carrier.pause();
    }
  }

  /**
   * The controls taken back after a voice has begun a verse. A desktop
   * Chrome plays its online voices ("Google …") through a speech extension
   * of its own, whose sound is a media session too; the system's controls
   * follow whichever session last began to play, so each verse took them
   * from the reading (a "chrome-extension://" player with dead buttons).
   * Started again, the carrier is the last to begin. A desktop browser lets
   * both play at once, so the voice is not interrupted; a phone's is not
   * touched, nor a voice of the device's own.
   */
  let reclaimTimer = 0;
  function reclaim() {
    if (native || !session || !carrier || carrier.paused) return;
    clearTimeout(reclaimTimer);
    const again = () => {
      if (!carrier || carrier.paused) return;
      carrier.pause();
      carrier.play().catch(() => {});
    };
    again();
    // The engine's sound can begin a moment after it reports the verse begun.
    reclaimTimer = setTimeout(again, 400);
  }

  // ---- art ---------------------------------------------------------------------

  /** The chapter whose art is being drawn, and the art drawn, for which chapter. */
  let artKey = '';
  let artUrl = '';
  let artOf = '';

  /** The chapter's picture, as a blob: address, or '' where it cannot be drawn. */
  async function drawArt(now) {
    const blob = await chapterPng(now);
    return blob ? URL.createObjectURL(blob) : '';
  }

  // ---- the bar -------------------------------------------------------------------

  /** Letters a second, as this voice has been reading: a first guess, then measured. */
  let pace = 14;
  /** The verse being read and when it began, for measuring. */
  let reading = null;
  /** Where each verse starts in the chapter, in letters, and the chapter's length. */
  let starts = [];
  let total = 0;
  let lengthsOf = '';

  function measure(now) {
    const key = `${now.book}.${now.chapter}`;
    if (lengthsOf !== key) {
      lengthsOf = key;
      starts = [];
      total = 0;
      for (const n of now.lengths) { starts.push(total); total += n; }
      reading = null;
    }
    // The same verse painted again (a button, a timer): nothing has moved.
    if (reading && now.mode === 'playing' && reading.key === key && reading.at === now.at && reading.rate === now.rate) return;
    const t = performance.now();
    // A verse read through to the next, at the same speed: how long it took.
    if (reading && now.mode === 'playing' && reading.key === key && now.at === reading.at + 1 && reading.rate === now.rate) {
      const seconds = (t - reading.since) / 1000;
      const letters = now.lengths[reading.at];
      if (seconds > 0.3 && letters > 8) pace = Math.min(40, Math.max(4, pace * 0.6 + (letters / seconds) * 0.4));
    }
    if (reading?.rate && reading.rate !== now.rate) pace *= now.rate / reading.rate;
    reading = now.mode === 'playing' ? { key, at: now.at, since: t, rate: now.rate } : null;
  }

  function position(now) {
    if (!session?.setPositionState || !total) return;
    const duration = Math.max(1, total / pace);
    const at = Math.min(duration, (starts[now.at] ?? total) / pace);
    try {
      session.setPositionState({ duration, playbackRate: 1, position: at });
    } catch {
      // Out of range by a rounding: the bar is left as it was.
    }
  }

  // ---- the session ---------------------------------------------------------------

  if (session) {
    const on = (action, run) => {
      try {
        session.setActionHandler(action, run);
      } catch {
        // An action this browser does not have.
      }
    };
    on('play', () => actions.play());
    on('pause', () => actions.pause());
    on('stop', () => actions.stop());
    on('previoustrack', () => actions.chapter(-1));
    on('nexttrack', () => actions.chapter(1));
    // The bar dragged: the verse at that point of the chapter.
    on('seekto', (details) => {
      if (!total || typeof details?.seekTime !== 'number') return;
      const letter = details.seekTime * pace;
      let at = 0;
      while (at + 1 < starts.length && starts[at + 1] <= letter) at += 1;
      actions.verse(at);
    });
  }

  /** What the session last showed, so a verse that changes nothing sets nothing. */
  let shown = '';
  let current = null;

  function setMetadata() {
    const art = artOf === `${current.book}.${current.chapter}` ? artUrl : '';
    const said = `${current.title}|${current.translation}|${art}`;
    if (said === shown) return;
    shown = said;
    const artwork = [
      ...(art ? [{ src: art, sizes: '512x512', type: 'image/png' }] : []),
      { src: new URL('./icons/icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' },
    ];
    try {
      session.metadata = new MediaMetadata({ title: current.title, artist: current.translation, album: 'Lai Siangtho', artwork });
    } catch {
      // A browser with the session but not this constructor: the buttons work without the words.
    }
  }

  /**
   * @param {null | {
   *   mode: 'playing' | 'paused', title: string, translation: string,
   *   book: number, chapter: number, bookName: string, chapterNumber: string,
   *   chapters: number, lengths: number[], at: number, rate: number,
   * }} now null when reading has stopped; `lengths` are the verses' letters,
   *   `at` the index of the one being read
   */
  function update(now) {
    current = now;
    if (!now) {
      carry(false);
      if (session) {
        session.metadata = null;
        session.playbackState = 'none';
      }
      shown = '';
      reading = null;
      return;
    }
    carry(now.mode === 'playing');
    if (!session) return;
    session.playbackState = now.mode === 'playing' ? 'playing' : 'paused';
    measure(now);
    position(now);
    const key = `${now.book}.${now.chapter}`;
    if (artKey !== key) {
      artKey = key;
      // The chapter's art follows when drawn; the words go up at once.
      drawArt(now).then((url) => {
        if (artKey !== key) { if (url) URL.revokeObjectURL(url); return; }
        if (artUrl) URL.revokeObjectURL(artUrl);
        artUrl = url;
        artOf = key;
        if (current) setMetadata();
      }).catch(() => {});
    }
    setMetadata();
  }

  return { update, reclaim };
}
