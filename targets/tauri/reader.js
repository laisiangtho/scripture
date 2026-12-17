/**
 * The phone's own player for reading aloud (Android and iOS), through the
 * lai-speech plugin (targets/tauri/plugins/speech): it reads whole chapters
 * with the screen off, shows them on the lock screen, and answers
 * headphones and a car. The speech feature drives it
 * (app/features/speech/native.js).
 *
 *   read    { chapters, book, chapter, at, voice, lang, rate, end, stopAt,
 *             stopAtChapterEnd, onEvent }  replaces what it holds and reads
 *   queue   { chapters }                    adds chapters, or art for one held
 *   control { action, at }                  pause, resume, stop, next,
 *                                           previous, or verse (at: its index)
 *   tune    { rate?, end?, stopAt?, stopAtChapterEnd? }
 *
 * Events come back on the channel given to read.
 *
 * @param {(cmd: string, args?: object) => Promise<any>} invoke
 * @param {new () => { onmessage: (m: any) => void }} Channel window.__TAURI__.core.Channel
 */
export function createReader(invoke, Channel) {
  if (typeof Channel !== 'function') throw new Error('reader: window.__TAURI__.core.Channel is missing');
  return Object.freeze({
    read(args, onEvent) {
      const channel = new Channel();
      channel.onmessage = onEvent;
      return invoke('plugin:lai-speech|read', { ...args, onEvent: channel });
    },
    queue: (chapters) => invoke('plugin:lai-speech|queue', { chapters }),
    control: (action, at = -1) => invoke('plugin:lai-speech|control', { action, at }),
    tune: (settings) => invoke('plugin:lai-speech|tune', settings),
  });
}
