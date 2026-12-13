/**
 * The player for reading aloud: there only while a chapter is being read,
 * gone when it stops.
 *
 * On a desktop it floats at the foot of the reading, over the middle of the
 * text being read: the verse, a verse back, play or pause, a verse on, the
 * speed, what happens at the end of the chapter ("Then Genesis 2"), the sleep
 * timer and stop. "Then…" and the moon open the options beside it.
 *
 * On a phone the strip over the tab bar (the chapters and the second
 * translation) stays as it is, and the player stands in one of two places,
 * kept per device so they can be compared: in the top bar, where the
 * chapter's name is (a ring that pauses, and the verse, which opens the rest
 * in a sheet), or above the strip. Everything the player can do is in the
 * sheet.
 *
 * The player draws what `paint(view)` is given (features/speech/index.js
 * works it out once) and hands every press back as an action; it holds no
 * state of its own beyond what is open.
 */

import { rateLabel, RATES, SLEEPS } from '../../core/speechplan.js';
import { fill, h } from '../../shell/dom.js';
import { icon } from '../../shell/icons.js';
import { L } from '../../shell/i18n.js';

/**
 * @param {{ shell: any, actions: Record<string, Function> }} options
 */
export function createPlayer({ shell, actions }) {
  let view = null;
  let options = null;
  let sheetOpen = false;
  let watching = null;

  const iconBtn = (name, label, run, cls = '') => h('button', { type: 'button', class: `ra-b${cls ? ` ${cls}` : ''}`, 'aria-label': label, title: label, onclick: run }, icon(name));
  const phone = () => shell.phone?.on === true;

  // ---- the desktop's player, and the phone's above the strip ---------------

  const bar = h('div', { class: 'ra-progress', 'aria-hidden': 'true' }, h('i'));
  const ref = h('b', { class: 'ra-ref' });
  const sub = h('span', { class: 'ra-sub' });
  const play = iconBtn('pause', L('sp.pause'), () => actions.toggle(), 'ra-play');
  const speed = h('button', { type: 'button', class: 'ra-speed', title: L('sp.speed'), onclick: () => cycleRate() });
  const thenBtn = h('button', { type: 'button', class: 'ra-then', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: (e) => openOptions(e.currentTarget) },
    icon('arrow-right'), h('span'), icon('chev'));
  const moon = h('button', { type: 'button', class: 'ra-moon', 'aria-label': L('sp.sleep'), title: L('sp.sleep'), onclick: (e) => openOptions(e.currentTarget) }, icon('moon'), h('span'));
  const what = h('button', { type: 'button', class: 'ra-what', 'aria-label': L('sp.more'), onclick: () => openSheet() }, ref, sub);
  const ringFloat = ringButton();
  const desk = h('div', { class: 'ra-player', role: 'region', 'aria-label': L('sp.title'), hidden: true },
    bar,
    h('div', { class: 'ra-row' },
      ringFloat.el, what,
      iconBtn('skip-back', L('sp.prev'), () => actions.prev(), 'ra-prev'), play, iconBtn('skip-fwd', L('sp.next'), () => actions.next(), 'ra-next'),
      h('span', { class: 'ra-sep', 'aria-hidden': 'true' }),
      speed, thenBtn, moon,
      h('span', { class: 'ra-sep', 'aria-hidden': 'true' }),
      iconBtn('x', L('cmd.stopReading'), () => actions.stop(), 'ra-stop'),
      iconBtn('chev', L('sp.more'), () => openSheet(), 'ra-open')));
  document.body.append(desk);

  // ---- the phone's top bar: a ring that pauses, the verse that opens the rest

  const ringTop = ringButton();
  const topRef = h('span', { class: 'ra-pill-ref' });
  const pill = h('div', { class: 'ra-pill ph-glass', role: 'region', 'aria-label': L('sp.title') },
    ringTop.el,
    h('button', { type: 'button', class: 'ra-pill-what', 'aria-label': L('sp.more'), onclick: () => openSheet() }, topRef, icon('chev')));

  function ringButton() {
    const glyph = h('span', { class: 'ra-ring-glyph' });
    const el = h('button', { type: 'button', class: 'ra-ring', onclick: () => actions.toggle() }, glyph);
    return {
      el,
      paint(v) {
        el.style.setProperty('--ra-p', `${Math.round(v.progress * 1000) / 10}%`);
        const label = L(v.mode === 'playing' ? 'sp.pause' : 'sp.play');
        el.setAttribute('aria-label', label);
        el.title = label;
        fill(glyph, icon(v.mode === 'playing' ? 'pause' : 'play'));
      },
    };
  }

  // ---- the options: on a desktop beside the player, on a phone in the sheet

  /**
   * The options. What moves with every verse (the verse, the bar, play or
   * pause) is changed in place; the rest is drawn again only when one of its
   * choices changes, so nothing is swapped out from under a finger or the
   * pointer while a chapter is being read.
   */
  function optionsPanel({ full }) {
    const box = h('div', { class: `ra-options-body${full ? ' is-full' : ''}` });
    const headRef = h('b');
    const headSub = h('span');
    const prog = h('i');
    const big = h('button', { type: 'button', class: 'ra-big', onclick: () => actions.toggle() });
    const rest = h('div', { class: 'ra-options-rest' });
    if (full) {
      box.append(
        h('div', { class: 'ra-sheet-head' }, headRef, headSub),
        h('div', { class: 'ra-progress', 'aria-hidden': 'true' }, prog),
        h('div', { class: 'ra-transport' },
          iconBtn('skip-back', L('sp.prev'), () => actions.prev()), big, iconBtn('skip-fwd', L('sp.next'), () => actions.next())));
    }
    box.append(rest);
    let drawn = '';
    const paintPanel = () => {
      if (!view) return;
      if (full) {
        headRef.textContent = view.ref;
        headSub.textContent = `${view.translation} · ${view.verseOf}`;
        prog.style.width = `${view.progress * 100}%`;
        const label = L(view.mode === 'playing' ? 'sp.pause' : 'sp.play');
        if (big.getAttribute('aria-label') !== label) { big.setAttribute('aria-label', label); fill(big, icon(view.mode === 'playing' ? 'pause' : 'play')); }
      }
      const key = JSON.stringify([view.end, view.rate, view.sleep, view.left, view.chapterRef, view.nextRef, view.voice, view.place]);
      if (key === drawn) return;
      drawn = key;
      const row = (value, label, sub2) => h('button', {
        type: 'button', class: `ra-choice${view.end === value ? ' is-on' : ''}`, role: 'menuitemradio', 'aria-checked': String(view.end === value),
        onclick: () => actions.end(value),
      }, icon('check'), h('span', {}, h('b', {}, label), h('span', {}, sub2)));
      const chips = (list, current, label, run) => h('div', { class: 'ra-chips', role: 'group' }, list.map((value) => h('button', {
        type: 'button', class: 'ra-chip', 'aria-pressed': String(current === value), onclick: () => run(value),
      }, label(value))));
      fill(rest,
        h('span', { class: 'ra-label' }, L('sp.end')),
        h('div', { class: 'ra-choices', role: 'menu' },
          row('stop', L('sp.end.stop'), L('sp.end.stopSub', { ref: view.chapterRef })),
          row('next', L('sp.end.next'), view.nextRef ? L('sp.end.nextSub', { ref: view.nextRef }) : L('sp.then.last')),
          row('again', L('sp.end.again'), L('sp.end.againSub', { ref: view.chapterRef }))),
        h('span', { class: 'ra-label' }, L('sp.sleep')),
        chips(SLEEPS, view.sleep, (k) => (k === 'off' ? L('sp.sleep.off') : k === 'end' ? L('sp.sleep.end') : L('sp.sleep.min', { n: k })), (k) => actions.sleep(k)),
        view.left ? h('span', { class: 'ra-left' }, view.left) : null,
        h('span', { class: 'ra-label' }, L('sp.speed')),
        chips(RATES, view.rate, rateLabel, (r) => actions.rate(r)),
        h('div', { class: 'ra-foot' },
          h('button', { type: 'button', class: 'ra-voice', onclick: () => { close(); actions.voice(); } },
            icon('voice'), h('span', {}, view.voice || L('sp.voice')), icon('chev')),
          full ? h('button', { type: 'button', class: 'ra-stopbig', onclick: () => { close(); actions.stop(); } }, icon('stop'), L('cmd.stopReading')) : null),
        // In the top bar the player stands where the chapter's name was, and
        // pressing it opens this: so the way to another chapter is here too.
        full && view.place === 'top' && shell.phone?.openBooks
          ? h('button', { type: 'button', class: 'ra-goto', onclick: () => { close(); setTimeout(() => shell.phone.openBooks(), 350); } }, icon('book-open'), L('sp.goTo'))
          : null);
    };
    return { el: box, paint: paintPanel };
  }

  const pop = h('div', { class: 'popover ra-options', role: 'dialog', 'aria-label': L('sp.options'), hidden: true });
  document.body.append(pop);
  let popFrom = null;
  function openOptions(from) {
    if (phone()) { openSheet(); return; }
    if (!pop.hidden && popFrom === from) { close(); return; }
    popFrom?.setAttribute('aria-expanded', 'false');
    popFrom = from;
    from.setAttribute('aria-expanded', 'true');
    options = optionsPanel({ full: false });
    fill(pop, options.el);
    options.paint();
    pop.hidden = false;
    const r = from.getBoundingClientRect();
    const w = pop.offsetWidth;
    pop.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8))}px`;
    pop.style.top = `${Math.max(8, desk.getBoundingClientRect().top - pop.offsetHeight - 8)}px`;
  }
  function close() {
    if (!pop.hidden) {
      pop.hidden = true;
      popFrom?.setAttribute('aria-expanded', 'false');
      popFrom = null;
      if (!sheetOpen) options = null;
    }
    if (sheetOpen) shell.phone?.closeSheet();
  }
  document.addEventListener('pointerdown', (e) => {
    if (pop.hidden || pop.contains(e.target) || popFrom?.contains(e.target)) return;
    close();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) close(); });

  function openSheet() {
    if (!phone()) { openOptions(thenBtn); return; }
    options = optionsPanel({ full: true });
    sheetOpen = true;
    shell.phone.openSheet(L('sp.title'), [options.el], { closed: () => { sheetOpen = false; options = null; } });
    options.paint();
  }

  function cycleRate() {
    const i = RATES.indexOf(view?.rate ?? 1);
    actions.rate(RATES[(i + 1) % RATES.length]);
  }

  // ---- where it stands ------------------------------------------------------

  /** Over the middle of the text being read, at its foot. */
  function place() {
    if (desk.hidden || phone()) { desk.style.left = ''; desk.style.bottom = ''; return; }
    const leaf = document.querySelector('.leaf[data-role="primary"]');
    if (!leaf) return;
    const r = leaf.getBoundingClientRect();
    desk.style.left = `${r.left + r.width / 2}px`;
    desk.style.bottom = `${Math.max(12, window.innerHeight - r.bottom + 16)}px`;
    if (watching !== leaf) {
      resize.disconnect();
      resize.observe(leaf);
      watching = leaf;
    }
  }
  const resize = new ResizeObserver(() => place());
  window.addEventListener('resize', () => place());

  return {
    /** @param {null | Record<string, any>} next what to show; null when nothing is being read */
    paint(next) {
      view = next;
      const on = view !== null;
      document.body.classList.toggle('is-reading-aloud', on);
      if (!on) {
        desk.hidden = true;
        close();
        shell.phone?.nowPlaying?.(null);
        return;
      }
      const strip = phone() && view.place === 'strip';
      const top = phone() && view.place === 'top';
      desk.hidden = top;
      desk.classList.toggle('is-strip', strip);
      shell.phone?.nowPlaying?.(top ? pill : null);

      bar.firstChild.style.width = `${view.progress * 100}%`;
      ref.textContent = view.ref;
      sub.textContent = strip ? [view.then, view.left].filter(Boolean).join(' · ') : [view.translation, view.voice, view.verseOf].filter(Boolean).join(' · ');
      fill(play, icon(view.mode === 'playing' ? 'pause' : 'play'));
      play.setAttribute('aria-label', L(view.mode === 'playing' ? 'sp.pause' : 'sp.play'));
      play.title = play.getAttribute('aria-label');
      speed.textContent = rateLabel(view.rate);
      speed.setAttribute('aria-label', `${L('sp.speed')}: ${rateLabel(view.rate)}`);
      thenBtn.querySelector('span').textContent = view.then;
      thenBtn.setAttribute('aria-label', `${L('sp.end')}: ${view.then}`);
      moon.classList.toggle('is-on', view.sleep !== 'off');
      moon.querySelector('span').textContent = view.sleep === 'off' ? '' : view.sleep === 'end' ? L('sp.sleep.endShort') : L('sp.sleep.minShort', { n: view.minutesLeft });
      ringFloat.paint(view);
      ringTop.paint(view);
      topRef.textContent = view.ref;
      options?.paint();
      place();
    },
  };
}
