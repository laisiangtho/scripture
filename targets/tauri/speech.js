/**
 * `speechSynthesis` for a webview that has none (Android's), backed by the
 * system's own speech through the lai-speech plugin
 * (targets/tauri/plugins/speech).
 *
 * Only the part of the Web Speech API the app uses (app/features/speech):
 * getVoices, the voiceschanged event, speak, cancel, pause, resume, and an
 * utterance's text, lang, voice, rate, pitch, onend and onerror. With it in
 * place, read aloud is the same code on every system.
 *
 * Android's engine cannot pause in the middle of a sentence, so pausing stops
 * the verse being read and resuming reads that verse again from its start.
 */

/**
 * @param {(cmd: string, args?: object) => Promise<any>} invoke
 */
export function installSpeech(invoke) {
  if ('speechSynthesis' in window) return; // a webview that speaks needs no stand-in

  /** @type {SpeechSynthesisVoice[]} */
  let voices = [];
  let current = null; // the utterance being read
  let paused = null; // the utterance stopped by pause(), read again by resume()
  const listeners = new Set();

  const synth = {
    /** The system's speech rather than the webview's (app/features/speech/nowplaying.js). */
    native: true,
    get speaking() { return current !== null; },
    get paused() { return paused !== null; },
    get pending() { return false; },
    onvoiceschanged: null,
    getVoices: () => voices.slice(),
    addEventListener(type, fn) { if (type === 'voiceschanged') listeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'voiceschanged') listeners.delete(fn); },

    speak(utterance) {
      paused = null;
      current = utterance;
      invoke('plugin:lai-speech|speak', {
        text: String(utterance.text ?? ''),
        lang: utterance.voice?.lang || utterance.lang || null,
        voice: utterance.voice?.name ?? null,
        rate: Number(utterance.rate ?? 1),
        pitch: Number(utterance.pitch ?? 1),
      }).then(({ done }) => {
        if (current !== utterance) return; // replaced or cancelled: no end of its own
        current = null;
        if (done) utterance.onend?.({ type: 'end', utterance });
      }, (err) => {
        if (current !== utterance) return;
        current = null;
        utterance.onerror?.({ type: 'error', utterance, error: String(err?.message ?? err) });
      });
    },

    cancel() {
      current = null;
      paused = null;
      return invoke('plugin:lai-speech|stop').catch((err) => console.error('speech:', err));
    },

    pause() {
      if (!current) return;
      paused = current;
      current = null;
      invoke('plugin:lai-speech|stop').catch((err) => console.error('speech:', err));
    },

    resume() {
      if (!paused) return;
      const again = paused;
      synth.speak(again);
    },
  };

  class Utterance {
    constructor(text = '') {
      this.text = text;
      this.lang = '';
      this.voice = null;
      this.rate = 1;
      this.pitch = 1;
      this.volume = 1;
      this.onend = null;
      this.onerror = null;
    }
  }

  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: false });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance, configurable: false });

  // The engine starts on its own time; the voices arrive when it has, as they
  // do in a browser, and the feature listens for that.
  invoke('plugin:lai-speech|voices').then(({ voices: list }) => {
    voices = list.map((v) => Object.freeze({
      name: v.name,
      voiceURI: v.name,
      lang: v.lang,
      localService: v.local,
      default: v.isDefault,
    }));
    const event = { type: 'voiceschanged' };
    synth.onvoiceschanged?.(event);
    for (const fn of listeners) fn(event);
  }, (err) => console.error('speech: no voices —', err));
}
