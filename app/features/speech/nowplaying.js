/**
 * Reading aloud as the system's "now playing": the lock screen's player and
 * its art, the media keys of a keyboard, and the buttons of headphones, a car
 * or a watch, through the Media Session API.
 *
 * Next and previous from outside move a chapter at a time (the reading's
 * tracks); the seek buttons move a verse. The app's own player keeps its
 * verse buttons.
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
 * @param {{
 *   play(): void, pause(): void, stop(): void,
 *   chapter(by: 1 | -1): void, verse(by: 1 | -1): void,
 * }} actions
 */
export function createNowPlaying(actions) {
  const session = typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession : null;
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

  // ---- art ---------------------------------------------------------------------

  /** The app's mark, loaded once for the art. */
  let mark = null;
  const markReady = new Promise((resolve) => {
    if (typeof Image === 'undefined') { resolve(); return; }
    const img = new Image();
    img.onload = () => { mark = img; resolve(); };
    img.onerror = () => resolve();
    img.src = './icons/icon.svg';
  });
  /** The chapter whose art is being drawn, and the art drawn, for which chapter. */
  let artKey = '';
  let artUrl = '';
  let artOf = '';

  /**
   * A square for the chapter: the mark, the chapter's number, the book's name.
   * @returns {Promise<string>} a blob: address, or '' where it cannot be drawn
   */
  async function drawArt(bookName, number) {
    await markReady;
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const g = canvas.getContext('2d');
    if (!g) return '';
    const ground = g.createLinearGradient(0, 0, 0, size);
    ground.addColorStop(0, '#34323b');
    ground.addColorStop(1, '#141318');
    g.fillStyle = ground;
    g.fillRect(0, 0, size, size);
    if (mark) g.drawImage(mark, (size - 132) / 2, 58, 132, 132);
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#ffffff';
    g.font = '700 148px system-ui, -apple-system, "Segoe UI", sans-serif';
    g.fillText(number, size / 2, 356, size - 64);
    g.fillStyle = 'rgba(255,255,255,.78)';
    g.font = '600 42px system-ui, -apple-system, "Segoe UI", sans-serif';
    g.fillText(bookName, size / 2, 432, size - 64);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return blob ? URL.createObjectURL(blob) : '';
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
    on('seekbackward', () => actions.verse(-1));
    on('seekforward', () => actions.verse(1));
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
   * }} now null when reading has stopped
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
      return;
    }
    carry(now.mode === 'playing');
    if (!session) return;
    session.playbackState = now.mode === 'playing' ? 'playing' : 'paused';
    const key = `${now.book}.${now.chapter}`;
    if (artKey !== key) {
      artKey = key;
      // The chapter's art follows when drawn; the words go up at once.
      drawArt(now.bookName, now.chapterNumber).then((url) => {
        if (artKey !== key) { if (url) URL.revokeObjectURL(url); return; }
        if (artUrl) URL.revokeObjectURL(artUrl);
        artUrl = url;
        artOf = key;
        if (current) setMetadata();
      }).catch(() => {});
    }
    setMetadata();
  }

  return { update };
}
