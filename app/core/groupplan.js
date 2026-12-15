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
 *   { kind: 'list', readings, start, every?, rest? }
 *       readings of any size, in the order given, one each `every` reading
 *       days (1 when not given): a chapter { book, chapter }, chapters
 *       { book, chapter, toChapter }, or verses { book, chapter, verse, toVerse }.
 *
 * The site keeps a plan as it is given, once `checkPlan` passes it
 * (worker/routes/groups.js); the app works out the day. Pure.
 */
import { chapterKey, dayNumber, planById, planChapters, PLANS } from './plans.js';

export const PER_DAY = Object.freeze([0.5, 1, 2, 3]);
/** A plan of the reader's own takes this many books at most. */
export const BOOKS_MOST = 30;
/** A list of readings holds this many at most. */
export const READINGS_MOST = 400;
/** One reading each this many reading days, at most. */
export const EVERY_MOST = 7;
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
  if (p.kind === 'list') {
    if (!Array.isArray(p.readings) || !p.readings.length || p.readings.length > READINGS_MOST) return `plan.readings must list 1 to ${READINGS_MOST} readings`;
    for (const [i, r] of p.readings.entries()) {
      const wrong = checkReading(r);
      if (wrong) return `plan.readings[${i}]: ${wrong}`;
    }
    if (p.every !== undefined && !(Number.isInteger(p.every) && p.every >= 1 && p.every <= EVERY_MOST)) return `plan.every is a whole number from 1 to ${EVERY_MOST}`;
    if (p.rest !== undefined && (!Array.isArray(p.rest) || !p.rest.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) || new Set(p.rest).size !== p.rest.length || p.rest.length > 5)) return 'plan.rest lists up to five weekdays, 0 (Sunday) to 6';
    return Object.keys(p).every((k) => ['kind', 'readings', 'start', 'every', 'rest'].includes(k)) ? null : 'a list of readings has kind, readings, start, every and rest only';
  }
  return 'plan.kind must be ready, own or list';
}

/**
 * Null when a reading is one passage this build reads, otherwise what is wrong.
 * @param {unknown} r
 */
export function checkReading(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'a reading is an object';
  const whole = (n, least, most) => Number.isInteger(n) && n >= least && n <= most;
  if (!whole(r.book, 1, 66) || !whole(r.chapter, 1, 150)) return 'book and chapter are whole numbers';
  if (r.toChapter !== undefined && !whole(r.toChapter, r.chapter + 1, 150)) return 'toChapter comes after chapter';
  if (r.verse !== undefined || r.toVerse !== undefined) {
    if (r.toChapter !== undefined) return 'verses are of one chapter';
    if (!whole(r.verse, 1, 200) || !whole(r.toVerse ?? r.verse, r.verse, 200)) return 'verse and toVerse are whole numbers, toVerse not before verse';
  }
  return Object.keys(r).every((k) => ['book', 'chapter', 'toChapter', 'verse', 'toVerse'].includes(k)) ? null : 'a reading has book, chapter, toChapter, verse and toVerse only';
}

/** The chapters a reading covers, as chapter keys. */
export function readingKeys(r) {
  const last = r.toChapter ?? r.chapter;
  return Array.from({ length: last - r.chapter + 1 }, (_, i) => chapterKey(r.book, r.chapter + i));
}

/** The weekday of an ISO date, 0 Sunday … 6 Saturday. */
const weekday = (iso) => (dayNumber(iso) + 4) % 7;

/** Reading days from `start` up to (not counting) `today`, rest days left out. */
function readingDaysBefore(start, today, rest) {
  const span = dayNumber(today) - dayNumber(start);
  let n = Math.floor(span / 7) * (7 - rest.size);
  for (let i = Math.floor(span / 7) * 7; i < span; i += 1) if (!rest.has((weekday(start) + i) % 7)) n += 1;
  return n;
}

/**
 * The date each reading of a list falls on, from its start.
 * @returns {string[]} YYYY-MM-DD, one a reading
 */
export function readingDates(plan) {
  const rest = new Set(plan.rest ?? []);
  const every = plan.every ?? 1;
  const out = [];
  let n = dayNumber(plan.start);
  let readingDay = 0;
  while (out.length < plan.readings.length) {
    if (!rest.has((n + 4) % 7)) {
      if (readingDay % every === 0) out.push(isoOf(n));
      readingDay += 1;
    }
    n += 1;
  }
  return out;
}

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
  const keys = plan.kind === 'list' ? [] : plan.kind === 'ready'
    ? planChapters(category, planById(plan.id))
    : plan.books.flatMap((id) => {
      const book = category.books.find((b) => b.id === id);
      return book ? Array.from({ length: book.chapters }, (_, i) => chapterKey(id, i + 1)) : [];
    });
  const total = keys.length;
  const from = dayNumber(plan.start);
  const to = dayNumber(today);
  if (to < from) return { day: 0, days: daysOf(plan, total), keys: [], rest: false, before: true, finished: false, total, reading: null, index: -1 };
  if (plan.kind === 'ready') {
    const def = planById(plan.id);
    const d = to - from;
    const upTo = (n) => Math.floor(Math.min(n, def.days) * total / def.days);
    return { day: d + 1, days: def.days, keys: d < def.days ? keys.slice(upTo(d), upTo(d + 1)) : [], rest: false, before: false, finished: d >= def.days, total };
  }
  if (plan.kind === 'list') {
    const every = plan.every ?? 1;
    const off = new Set(plan.rest ?? []);
    const days = plan.readings.length * every;
    const done = readingDaysBefore(plan.start, today, off);
    if (off.has(weekday(today))) return { day: done, days, keys: [], rest: true, before: false, finished: done >= days, total, reading: null, index: -1 };
    const index = Math.floor(done / every);
    const reading = plan.readings[index] ?? null;
    return { day: done + 1, days, keys: reading ? readingKeys(reading) : [], rest: false, before: false, finished: !reading, total: plan.readings.length, reading, index: reading ? index : -1 };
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
  if (plan.kind === 'list') return plan.readings.length * (plan.every ?? 1);
  if (plan.kind === 'ready') return planById(plan.id).days;
  return Math.ceil(total / plan.perDay);
}

/**
 * The last day of a plan, as a date: the reading days counted forward from
 * the start, rest days skipped.
 * @returns {string} YYYY-MM-DD
 */
export function planEnd(plan, category) {
  if (plan.kind === 'list') {
    const dates = readingDates(plan);
    const every = plan.every ?? 1;
    if (every === 1) return dates.at(-1);
  }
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
