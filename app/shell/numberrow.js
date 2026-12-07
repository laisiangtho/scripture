/**
 * A number the reader can drag, step or type: a stepper either side of a
 * slider, with the value always visible and editable.
 *
 * Phase 1's control, kept because it covers every way of asking for a number —
 * a sweep with the pointer, a nudge with a button, an exact value typed in —
 * and because the same row is wanted in two places: the text panel over the
 * status bar, and the settings page.
 */

import { h } from './dom.js';

/**
 * `onCommit`, where it is given, separates dragging from stopping: `onChange`
 * runs on every step of a drag and `onCommit` once at the end. A caller that
 * rebuilds anything in response to a change needs this — rebuilding on the
 * first step replaces the slider under the pointer, and the drag dies with it,
 * which is why a slider can end up behaving like a button.
 *
 * @param {{ label: string, spec: { min:number, max:number, step:number },
 *           unit?: string, decimals?: number,
 *           value: () => number, onChange: (value: number) => void,
 *           onCommit?: (value: number) => void }} p
 */
export function numberRow({ label, spec, unit = '', decimals = 0, value, onChange, onCommit = null }) {
  const clamp = (next) => Math.min(Math.max(Number(Number(next).toFixed(3)), spec.min), spec.max);
  // A spec with stops is walked stop by stop: the slider runs over their
  // places, the steppers go to the next one, and a typed value stays as typed.
  const stops = Array.isArray(spec.stops) && spec.stops.length > 1 ? spec.stops : null;
  const placeOf = (n) => stops.reduce((best, s, i) => (Math.abs(s - n) < Math.abs(stops[best] - n) ? i : best), 0);
  const nextStop = (n, delta) => {
    if (delta > 0) return stops.find((s) => s > n + 1e-9) ?? stops[stops.length - 1];
    return [...stops].reverse().find((s) => s < n - 1e-9) ?? stops[0];
  };

  /**
   * What the control is showing. It is held here rather than read back from the
   * caller because the caller may not have been told yet — a drag reports every
   * step but is written down once — and because the two halves of this control
   * are one number: a slider whose figure does not move, or a figure whose
   * slider does not move, is two controls disagreeing in public.
   */
  let held = clamp(value());
  const show = (next, except = null) => {
    held = next;
    if (except !== slider) slider.value = String(stops ? placeOf(next) : next);
    if (except !== readout) readout.value = decimals ? next.toFixed(decimals) : String(Math.round(next));
  };
  const whole = (n) => (spec.step >= 1 ? Math.round(n / spec.step) * spec.step : n);
  const set = (next, except = null) => { const n = clamp(whole(Number(next))); show(n, except); onChange(n); };
  const done = (next, except = null) => { const n = clamp(whole(Number(next))); show(n, except); (onCommit ?? onChange)(n); };

  // Typing is committed on `change` — Enter or leaving the field — and not on
  // every keystroke, because clamping a half-typed "10" of "108" to the minimum
  // takes the number away mid-word.
  const readout = h('input', {
    type: 'number', min: spec.min, max: spec.max, step: spec.step, 'aria-label': label,
    onchange: (e) => done(e.target.value),
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
  });
  const fromSlider = (v) => (stops ? stops[Math.round(Number(v))] : v);
  const slider = h('input', {
    type: 'range', 'aria-label': label,
    ...(stops ? { min: 0, max: stops.length - 1, step: 1 } : { min: spec.min, max: spec.max, step: spec.step }),
    oninput: (e) => set(fromSlider(e.target.value), slider),
    // A range input fires `change` when the pointer is let go.
    onchange: (e) => done(fromSlider(e.target.value), slider),
  });
  // Said as the size, not as the place on the slider.
  if (stops) {
    const say = () => slider.setAttribute('aria-valuetext', `${Math.round(held)}${unit ? ` ${unit}` : ''}`);
    slider.addEventListener('input', say);
    queueMicrotask(say);
  }
  // The sprite has no minus glyph, so the steppers are set in type; the letter
  // sizes double as the hint for what they change.
  const stepper = (delta) => h('button', {
    class: `rp-step rp-a${delta > 0 ? '' : ' small'}`,
    'aria-label': `${label} ${delta > 0 ? '+' : '−'}`,
    title: `${label} ${delta > 0 ? '+' : '−'}`,
    onclick: () => done(stops ? nextStop(held, delta) : held + delta * spec.step),
  }, delta > 0 ? 'A' : 'a');

  const element = h('div', { class: 'rp-row' },
    h('span', { class: 'rp-l' }, label),
    h('div', { class: 'rp-ctl' },
      stepper(-1), slider, stepper(1),
      h('span', { class: 'rp-num' }, readout, unit ? h('i', {}, unit) : null)));

  show(held);
  return { element, update: (next = value()) => show(clamp(next)) };
}
