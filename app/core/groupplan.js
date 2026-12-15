/**
 * A reading group's plan: a rule, as a reader's own plan is (core/plans.js),
 * so the day's passage is worked out from the canon and the date every time.
 *
 *   { kind: 'ready', id, start }
 *       one of the app's plans (PLANS), from `start`.
 *   { kind: 'own', books, perDay, rest, start }
 *       the chapters of `books` in the order given, `perDay` a reading day
 *       (0.5: a chapter over two days), no reading on the weekdays in `rest`
 *       (0 Sunday … 6 Saturday).
 *
 * The site keeps a plan as it is given, once `checkPlan` passes it
 * (worker/routes/groups.js); the app works out the day. Pure.
 */
import { chapterKey, dayNumber, planById, planChapters, PLANS } from './plans.js';

export const PER_DAY = Object.freeze([0.5, 1, 2, 3]);
/** A plan of the reader's own takes this many books at most. */
export const BOOKS_MOST = 30;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Null when the plan is one this build reads, otherwise what is wrong with it.
 * @param {unknown} plan
 * @returns {string | null}
 */
export function checkPlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return 'plan must be an object';
  const p = /** @type {Record<string, unknown>} */ (plan);
  if (typeof p.start !== 'string' || !ISO_DATE.test(p.start) || Number.isNaN(dayNumber(p.start))) return 'plan.start must be a date, YYYY-MM-DD';
  if (p.kind === 'ready') {
    if (!planById(p.id)) return `plan.id must be one of ${PLANS.map((d) => d.id).join(', ')}`;
    return Object.keys(p).every((k) => ['kind', 'id', 'start'].includes(k)) ? null : 'a ready plan has kind, id and start only';
  }
  if (p.kind === 'own') {
    if (!Array.isArray(p.books) || !p.books.length || p.books.length > BOOKS_MOST) return `plan.books must list 1 to ${BOOKS_MOST} books`;
    if (!p.books.every((b) => Number.isInteger(b) && b >= 1 && b <= 66)) return 'plan.books are book numbers, 1 to 66';
    if (new Set(p.books).size !== p.books.length) return 'plan.books lists a book twice';
    if (!PER_DAY.includes(/** @type {number} */ (p.perDay))) return `plan.perDay must be one of ${PER_DAY.join(', ')}`;
    if (!Array.isArray(p.rest) || !p.rest.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) || new Set(p.rest).size !== p.rest.length) return 'plan.rest lists weekdays, 0 (Sunday) to 6';
    if (p.rest.length > 5) return 'plan.rest leaves at least two reading days a week';
    return Object.keys(p).every((k) => ['kind', 'books', 'perDay', 'rest', 'start'].includes(k)) ? null : 'a plan of your own has kind, books, perDay, rest and start only';
  }
  return 'plan.kind must be ready or own';
}

/** The weekday of an ISO date, 0 Sunday … 6 Saturday. */
const weekday = (iso) => (dayNumber(iso) + 4) % 7;

/**
 * Where a plan stands on a day.
 * @param {object} plan  A plan `checkPlan` passed.
 * @param {{ books: { id: number, chapters: number }[] }} category
 * @param {string} today  YYYY-MM-DD
 * @returns {{ day: number, days: number, keys: string[], rest: boolean, before: boolean, finished: boolean, total: number }}
 *   day: the reading day it is (1-based; 0 before the start); days: how many
 *   reading days the plan has; keys: the day's chapters; rest: a day off.
 */
export function planDay(plan, category, today) {
  const keys = plan.kind === 'ready'
    ? planChapters(category, planById(plan.id))
    : plan.books.flatMap((id) => {
      const book = category.books.find((b) => b.id === id);
      return book ? Array.from({ length: book.chapters }, (_, i) => chapterKey(id, i + 1)) : [];
    });
  const total = keys.length;
  const from = dayNumber(plan.start);
  const to = dayNumber(today);
  if (to < from) return { day: 0, days: daysOf(plan, total), keys: [], rest: false, before: true, finished: false, total };
  if (plan.kind === 'ready') {
    const def = planById(plan.id);
    const d = to - from;
    const upTo = (n) => Math.floor(Math.min(n, def.days) * total / def.days);
    return { day: d + 1, days: def.days, keys: d < def.days ? keys.slice(upTo(d), upTo(d + 1)) : [], rest: false, before: false, finished: d >= def.days, total };
  }
  const rest = new Set(plan.rest);
  // Reading days before today: whole weeks, then the days left over.
  const span = to - from;
  const readWeek = 7 - rest.size;
  let before = Math.floor(span / 7) * readWeek;
  for (let i = Math.floor(span / 7) * 7; i < span; i += 1) if (!rest.has((weekday(plan.start) + i) % 7)) before += 1;
  const days = daysOf(plan, total);
  if (rest.has(weekday(today))) return { day: before, days, keys: [], rest: true, before: false, finished: before >= days, total };
  const d = before;
  const slice = plan.perDay < 1
    ? (d < days ? [keys[Math.floor(d * plan.perDay)]] : [])
    : keys.slice(d * plan.perDay, (d + 1) * plan.perDay);
  return { day: d + 1, days, keys: slice, rest: false, before: false, finished: d >= days, total };
}

/** How many reading days a plan takes. */
function daysOf(plan, total) {
  if (plan.kind === 'ready') return planById(plan.id).days;
  return Math.ceil(total / plan.perDay);
}

/**
 * The last day of a plan, as a date: the reading days counted forward from
 * the start, rest days skipped.
 * @returns {string} YYYY-MM-DD
 */
export function planEnd(plan, category) {
  const { days } = planDay(plan, category, plan.start);
  if (plan.kind === 'ready') return isoOf(dayNumber(plan.start) + days - 1);
  const rest = new Set(plan.rest);
  let n = dayNumber(plan.start);
  let left = days;
  for (;;) {
    if (!rest.has((n + 4) % 7)) { left -= 1; if (left === 0) return isoOf(n); }
    n += 1;
  }
}

/** A day number back to YYYY-MM-DD. */
export function isoOf(n) {
  return new Date(n * 864e5).toISOString().slice(0, 10);
}
