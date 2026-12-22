/**
 * Platform services for the Tauri builds (desktop and mobile), backed by the
 * shell's commands (targets/tauri/src-tauri/src/commands.rs).
 *
 * The page reaches the shell through `window.__TAURI__` (tauri.conf.json:
 * app.withGlobalTauri), so no npm package of Tauri's is bundled into the app.
 * Only the commands granted in src-tauri/capabilities/ can be called.
 *
 * `window.__LAI_NATIVE__` is set by the shell before any script runs
 * (src-tauri/src/lib.rs): the system, and how the window's buttons are
 * arranged, which the top band needs before it lays itself out.
 */
import { createReader } from './reader.js';
import { installSpeech } from './speech.js';

export function createPlatform() {
  const tauri = window.__TAURI__;
  const native = window.__LAI_NATIVE__;
  if (!tauri?.core?.invoke) throw new Error('tauri platform: window.__TAURI__ is missing — app.withGlobalTauri is off, or the page is not running in the app');
  if (!native) throw new Error('tauri platform: window.__LAI_NATIVE__ is missing — the shell\'s start-up script did not run');
  const { invoke } = tauri.core;
  const mobile = native.os === 'android' || native.os === 'ios';

  // Android's webview has no speechSynthesis; the system's own speech stands in.
  if (native.os === 'android') installSpeech(invoke);

  const capabilities = {
    saveFile: ({ defaultName, content }) => invoke('save_file', { defaultName, content }),
    openExternal: (url) => invoke('open_external', { url }),
    appInfo: () => invoke('app_info'),
    // Downloads from the app's own process, which no site's rules for web
    // pages apply to: eBible.org, and any address the reader types.
    fetchBytes: async (url) => unpackBytes(await invoke('fetch_bytes', { url })),
    /**
     * Links the system opened the app with: an app link on a phone
     * (https://laisiangtho.com/john/3/16), `laisiangtho://…` on the desktop.
     * The shell keeps them until asked (src/links.rs, take_links) and says
     * when there are more (`lai-links`); those that came before the page
     * was ready are handed over at once.
     */
    onLinks: (handle) => {
      const take = () => invoke('take_links').then((urls) => { if (urls.length) handle(urls); }).catch(() => {});
      tauri.event?.listen?.('lai-links', take);
      take();
    },
  };

  // The site's API, asked by the shell (commands.rs, site_request): the app
  // is not a page of the site, so the request is the shell's own, with the
  // app's name and its session token. Answered as fetch answers, so the
  // account service reads it the same way (app/services/account.js). A
  // request that could not be made at all is fetch's TypeError.
  capabilities.siteFetch = async (url, init = {}) => {
    let answer;
    try {
      answer = await invoke('site_request', { url, method: init.method ?? 'GET', token: init.token ?? null, body: init.body ?? null });
    } catch (err) {
      throw new TypeError(String(err?.message ?? err));
    }
    return new Response(answer.body, { status: answer.status, headers: { 'content-type': 'application/json' } });
  };
  // iOS: the website in Apple's sign-in sheet over the app (plugins/web-sheet).
  // open() resolves when the sheet closes, however it closed.
  if (native.os === 'ios') {
    capabilities.signInSheet = Object.freeze({
      open: (url) => invoke('plugin:lai-web-sheet|open', { url, callbackScheme: 'laisiangtho' }),
      close: () => invoke('plugin:lai-web-sheet|close'),
    });
  }

  // Reading aloud by the phone's own player: on with the screen off, on the
  // lock screen, from headphones and a car (plugins/speech).
  if (mobile) capabilities.reader = createReader(invoke, tauri.core.Channel);

  // A phone's webview opens no print dialog.
  if (mobile) capabilities.print = false;

  // The earlier Lai Siangtho's files, on the phones it ran on
  // (src-tauri/src/legacy.rs, features/bringover).
  if (mobile) {
    capabilities.legacy = Object.freeze({
      list: () => invoke('legacy_list'),
      read: async (name) => new Uint8Array(await invoke('legacy_read', { name })),
    });
  }

  // Not a store's build (the Mac App Store's): the store keeps that current.
  if (!mobile && !native.store) {
    // { current, latest, url, newer, install }: install is whether this copy
    // can replace itself (not a .deb or .rpm; see src-tauri/src/update.rs).
    capabilities.checkUpdate = () => invoke('check_update');
    capabilities.installUpdate = () => invoke('install_update');
  }

  if (native.frame === 'buttons' || native.frame === 'inset') {
    const win = tauri.window.getCurrentWindow();
    capabilities.windowControls = Object.freeze({
      // The buttons are the app's own only where the shell drew none.
      buttons: native.frame === 'buttons',
      minimize: () => win.minimize(),
      toggleMaximize: () => win.toggleMaximize(),
      close: () => win.close(),
      startDragging: () => win.startDragging(),
      isMaximized: () => win.isMaximized(),
      onResized: (fn) => win.onResized(fn),
    });
  }

  if (native.os === 'android') {
    capabilities.backButton = Object.freeze({
      /** fn() → true when the page went back a step; false leaves the app. */
      handle: (fn) => tauri.app.onBackButtonPress(() => {
        if (!fn()) invoke('exit_app');
      }),
    });
  }

  return Object.freeze({
    id: mobile ? 'mobile' : 'desktop',
    os: native.os,
    /** 'inset' (macOS traffic lights), 'buttons' (drawn by the app), or null. */
    frame: native.frame,
    capabilities: Object.freeze(capabilities),
  });
}

/**
 * fetch_bytes answers with one buffer: a u32 (big-endian) giving the length of
 * the content type, the type in UTF-8, then the body.
 *
 * How the bytes arrive depends on how the shell reaches the page: over its own
 * protocol they are an ArrayBuffer; when it falls back to posting a message,
 * the same bytes can arrive as a typed array or a list of numbers. All of
 * these are the download; anything else is not.
 *
 * @param {ArrayBuffer | ArrayBufferView | number[]} answer
 * @returns {{ bytes: Uint8Array, type: string }}
 */
export function unpackBytes(answer) {
  const all = answer instanceof ArrayBuffer ? new Uint8Array(answer)
    : ArrayBuffer.isView(answer) ? new Uint8Array(answer.buffer, answer.byteOffset, answer.byteLength)
      : Array.isArray(answer) && answer.every((n) => Number.isInteger(n) && n >= 0 && n < 256) ? Uint8Array.from(answer)
        : null;
  if (!all || all.byteLength < 4) {
    throw new Error(`fetch-bytes: the shell answered with something that is not a download (${answer === null ? 'null' : Array.isArray(answer) ? 'a list' : typeof answer})`);
  }
  const length = new DataView(all.buffer, all.byteOffset, all.byteLength).getUint32(0);
  if (4 + length > all.byteLength) throw new Error('fetch-bytes: the answer is cut short');
  const type = new TextDecoder().decode(all.subarray(4, 4 + length));
  return { bytes: all.subarray(4 + length), type };
}
