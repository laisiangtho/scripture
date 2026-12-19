/**
 * The ink layer: freehand marking straight over the reading surface.
 *
 * Strokes belong to the chapter, not the translation, and are pinned to the
 * text they were drawn over: each stroke keeps the verse under where it
 * began, and its points as distances from that verse's corner (from the
 * start of the text column across, from the top of the verse down), in the
 * text size it was drawn at. Drawn again, it is put back on that verse,
 * wherever the verse now is: in a wider or narrower window, with a sidebar
 * opened, after the text has finished loading, on another device. A stroke
 * kept as plain canvas pixels (as this layer once did) moved off its text the
 * moment the column was centred differently; one of those is pinned the first
 * time it is drawn.
 */

import { chapterKey } from '../../core/plans.js';
import { h } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { L } from '../../shell/i18n.js';
import { used } from '../../services/used.js';
import { COLOURS as MARK_COLOURS } from '../../core/annotations.js';

const KEY = 'ink';
/**
 * Ink takes the highlight colours (core/annotations.js), by name, so a stroke
 * is drawn in the theme's own shade of it: the yellow that reads on a dark
 * page is not the one that reads on a light one. Strokes drawn before keep
 * the colour they were drawn in.
 */
const COLOURS = MARK_COLOURS;
const inkOf = (colour) => (COLOURS.includes(colour)
  ? getComputedStyle(document.body).getPropertyValue(`--c-${colour}`).trim() || colour
  : colour);
const ERASE_RADIUS = 12;

export default {
  id: 'ink',
  setup(ctx) {
    const { records, registry, shell, state } = ctx;

    const tool = { colour: 'blue', size: 2.5, erase: false };
    let mounted = null; // { canvas, bar, key, scroll, strokes, moved }

    const all = () => {
      const held = records.get(KEY, null);
      return held && typeof held === 'object' ? held : {};
    };
    const strokesOf = (key) => {
      const list = all()[key];
      return Array.isArray(list) ? list.map((s) => ({ ...s, points: [...s.points] })) : [];
    };
    const saveStrokes = (key, list) => records.save(KEY, { ...all(), [key]: list });
    // Drawn on another of the reader's devices (services/sync.js): the
    // layer over this chapter holds the old strokes, so it is put up again.
    records.on('change', ({ detail }) => {
      if (!detail?.remote || detail.key !== KEY || !mounted) return;
      unmount();
      sync();
    });

    registry.command({
      id: 'ink.toggle',
      title: L('cmd.ink'),
      icon: 'pen',
      // The band, not the ribbon: ink is drawn over a chapter, so the button
      // belongs with the other things that act on what is being read, where it
      // greys out on a document tab instead of sitting there dead.
      bar: true,
      needsChapter: true,
      state: () => state.get().ink === true,
      run: () => {
        const on = !state.get().ink;
        state.set({ ink: on });
        if (on) used('feature', 'ink');
        if (!on) unmount();
        else sync();
        shell.notify(L('msg.state', { what: L('cmd.ink'), value: L(on ? 'val.on' : 'val.off') }), 'info', { about: 'ink' });
      },
    });

    function unmount() {
      mounted?.moved?.disconnect();
      mounted?.canvas.remove();
      mounted?.bar.remove();
      mounted = null;
    }

    /** The text column, the text size, and each verse's top, as the canvas sees them. */
    function layout(scroll, canvas) {
      const box = canvas.getBoundingClientRect();
      const column = (scroll.querySelector('.note') ?? scroll).getBoundingClientRect();
      const text = scroll.querySelector('.chapter') ?? scroll;
      const verses = [...scroll.querySelectorAll('.vblock[data-verse]')].map((el) => ({
        verse: el.dataset.verse,
        top: el.getBoundingClientRect().top - box.top,
      }));
      return { left: column.left - box.left, size: parseFloat(getComputedStyle(text).fontSize) || 16, verses };
    }

    /** The verse a point at height y (canvas pixels) sits in: the last one starting above it. */
    function verseAt(at, y) {
      let found = at.verses[0] ?? null;
      for (const v of at.verses) { if (v.top <= y) found = v; else break; }
      return found;
    }

    /**
     * A stroke's points in canvas pixels, now. A pinned stroke is put on its
     * verse, scaled with the text size; one without a verse (kept before
     * strokes were pinned) is read the old way, by the canvas width it was
     * drawn on.
     */
    function place(stroke, at, width) {
      if (stroke.verse !== undefined) {
        const v = at.verses.find((x) => x.verse === String(stroke.verse));
        if (!v) return null; // the verse is not in this chapter as shown: not drawn
        const k = at.size / (stroke.fs || at.size);
        return { k, points: stroke.points.map(([x, y]) => [at.left + x * k, v.top + y * k]) };
      }
      const k = width / (stroke.width || width);
      return { k, points: stroke.points.map(([x, y]) => [x * k, y * k]) };
    }

    /** A stroke in canvas pixels, pinned to the verse under its first point. */
    function pin(stroke, points, at) {
      const v = verseAt(at, points[0][1]);
      if (!v) return null;
      return {
        colour: stroke.colour, size: stroke.size, verse: v.verse, fs: at.size,
        points: points.map(([x, y]) => [Math.round((x - at.left) * 10) / 10, Math.round((y - v.top) * 10) / 10]),
      };
    }

    /** Attach to the primary reading surface, or give up plainly. */
    function sync() {
      if (!state.get().ink) { unmount(); return; }
      const scroll = document.querySelector('.leaf[data-role="primary"] .leaf-scroll');
      const key = chapterKey(state.get().book, state.get().chapter);
      if (!scroll) { unmount(); return; }
      if (mounted && mounted.canvas.isConnected && mounted.scroll === scroll && mounted.key === key) return;
      unmount();
      if (!scroll.querySelector('.vblock[data-verse]')) return; // the chapter is not drawn yet; the watcher comes back

      const canvas = h('canvas', { class: 'ink-layer' });
      scroll.style.position = 'relative';
      scroll.append(canvas);
      const context = canvas.getContext('2d');
      if (!context) { canvas.remove(); shell.notify(L('err.noCanvas', { what: L('cmd.ink') }), 'error'); return; }

      const strokes = strokesOf(key);
      const bar = buildBar();
      scroll.parentElement.append(bar);
      let at = null;
      let migrated = false;

      /**
       * The canvas made the size of the page under it (it grows as the
       * chapter finishes drawing), at the screen's own pixel density so a
       * line is as sharp as the text; then every stroke put back on its verse.
       */
      const size = () => {
        const width = scroll.clientWidth;
        const height = Math.max(scroll.scrollHeight, scroll.clientHeight);
        if (!width || !height) return false;
        const dpr = window.devicePixelRatio || 1;
        if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
          canvas.width = Math.round(width * dpr);
          canvas.height = Math.round(height * dpr);
          Object.assign(canvas.style, { width: `${width}px`, height: `${height}px` });
        }
        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        return true;
      };
      const redraw = () => {
        if (!size()) return;
        at = layout(scroll, canvas);
        context.clearRect(0, 0, canvas.width, canvas.height);
        const width = scroll.clientWidth;
        for (let i = 0; i < strokes.length; i += 1) {
          const stroke = strokes[i];
          const shown = place(stroke, at, width);
          if (!shown) continue;
          // A stroke kept before strokes were pinned is pinned now, where it is drawn.
          if (stroke.verse === undefined && shown.points.length) {
            const pinned = pin(stroke, shown.points, at);
            if (pinned) { strokes[i] = pinned; migrated = true; }
          }
          context.strokeStyle = inkOf(stroke.colour);
          context.lineWidth = stroke.size * shown.k;
          context.lineCap = 'round';
          context.lineJoin = 'round';
          context.beginPath();
          shown.points.forEach(([x, y], n) => (n ? context.lineTo(x, y) : context.moveTo(x, y)));
          context.stroke();
        }
        if (drawing) {
          context.strokeStyle = inkOf(drawing.colour);
          context.lineWidth = drawing.size;
          context.lineCap = 'round';
          context.lineJoin = 'round';
          context.beginPath();
          drawing.points.forEach(([x, y], n) => (n ? context.lineTo(x, y) : context.moveTo(x, y)));
          context.stroke();
        }
        if (migrated) { migrated = false; commit(); }
      };

      const commit = () => saveStrokes(key, strokes).catch((err) => shell.notify(err.message, 'error'));
      const point = (e) => {
        const rect = canvas.getBoundingClientRect();
        return [e.clientX - rect.left, e.clientY - rect.top];
      };

      /** The stroke being drawn, in canvas pixels until it is finished and pinned. */
      let drawing = null;
      canvas.addEventListener('pointerdown', (e) => {
        canvas.setPointerCapture(e.pointerId);
        const p = point(e);
        if (tool.erase) {
          at = layout(scroll, canvas);
          const hit = strokes.findIndex((s) => place(s, at, scroll.clientWidth)?.points.some(([x, y]) => Math.hypot(x - p[0], y - p[1]) < ERASE_RADIUS));
          if (hit >= 0) { strokes.splice(hit, 1); redraw(); commit(); }
          return;
        }
        drawing = { colour: tool.colour, size: tool.size, points: [p] };
        redraw();
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!drawing) return;
        drawing.points.push(point(e));
        redraw();
      });
      const end = () => {
        if (!drawing) return;
        const done = pin(drawing, drawing.points, layout(scroll, canvas));
        drawing = null;
        if (done) strokes.push(done);
        redraw();
        commit();
      };
      canvas.addEventListener('pointerup', end);
      canvas.addEventListener('pointercancel', end);

      // The text moves under the canvas when the column is resized, the text
      // size changes or the chapter finishes drawing: the strokes go with it.
      const moved = new ResizeObserver(() => requestAnimationFrame(redraw));
      moved.observe(scroll);
      const column = scroll.querySelector('.note');
      if (column) moved.observe(column);
      mounted = { canvas, bar, key, scroll, strokes, moved };
      redraw();

      function buildBar() {
        const names = state.get().markNames ?? {};
        const swatches = COLOURS.map((colour) => h('button', {
          title: `${L('cmd.inkColour')}: ${names[colour] || L(`mob.colour.${colour}`)}`,
          onclick: () => { tool.colour = colour; tool.erase = false; paintBar(); },
          dataset: { colour },
        }, h('span', { class: 'swatch', style: { background: `var(--c-${colour})` } })));
        const erase = h('button', { title: L('cmd.erase'), onclick: () => { tool.erase = !tool.erase; paintBar(); } }, icon('eraser'));
        const undo = h('button', { title: L('cmd.undo'), onclick: () => { strokes.pop(); redraw(); commit(); } }, icon('undo'));
        const clear = h('button', {
          title: L('cmd.clear'),
          onclick: () => { strokes.length = 0; redraw(); commit(); shell.notify(L('msg.cleared', { what: L('cmd.ink') })); },
        }, icon('trash'));
        const done = h('button', { title: L('cmd.done'), onclick: () => { state.set({ ink: false }); unmount(); } }, icon('check'));
        const element = h('div', { class: 'ink-bar' }, ...swatches, erase, undo, clear, done);

        function paintBar() {
          for (const button of swatches) button.classList.toggle('is-on', !tool.erase && button.dataset.colour === tool.colour);
          erase.classList.toggle('is-on', tool.erase);
        }
        paintBar();
        return element;
      }
    }

    // The reading surface is rebuilt on every paint — and asynchronously, since
    // the chapter is read from storage — so the layer follows the surface
    // instead of a single frame: whatever replaces it, the ink comes back.
    const watcher = new MutationObserver(() => { if (state.get().ink) sync(); });
    const watch = () => {
      const host = document.getElementById('panes');
      if (host) watcher.observe(host, { childList: true, subtree: true });
    };
    state.subscribe(() => { watch(); requestAnimationFrame(sync); });
    watch();
  },
};
