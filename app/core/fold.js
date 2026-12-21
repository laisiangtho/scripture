/**
 * A screen that folds: what its two halves are and how the device is held.
 * Pure: the page's side (app/shell/fold.js) reads the device and applies this.
 *
 * A fold is described by the screen's segments, the parts either side of it,
 * as the Viewport Segments API gives them: rectangles in CSS pixels of the
 * viewport. Two segments side by side are a book (the fold runs top to
 * bottom); two one above the other with the device half closed are a device
 * standing on a table (the fold runs side to side). One segment, or none, is
 * a screen like any other.
 */

/** How a folding screen is held, as far as the layout goes. */
export const FOLD_KINDS = Object.freeze(['none', 'book', 'tabletop']);

/** A half narrower or shorter than this is no place for a pane of its own. */
export const HALF_MIN = 240;

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Segment
 * @typedef {{ kind: 'none' } | { kind: 'book', at: number, gap: number } | { kind: 'tabletop', at: number, gap: number }} Fold
 */

const whole = (/** @type {unknown} */ n) => typeof n === 'number' && Number.isFinite(n);

/**
 * The segments of a report, checked: two rectangles inside the viewport.
 * @param {unknown} segments
 * @returns {Segment[] | null}
 */
export function segmentsOf(segments) {
  if (!Array.isArray(segments) || segments.length !== 2) return null;
  const out = [];
  for (const s of segments) {
    if (!s || typeof s !== 'object') return null;
    const { x, y, width, height } = /** @type {Record<string, unknown>} */ (s);
    if (![x, y, width, height].every(whole)) return null;
    if (/** @type {number} */ (width) <= 0 || /** @type {number} */ (height) <= 0) return null;
    out.push({ x: Number(x), y: Number(y), width: Number(width), height: Number(height) });
  }
  return out;
}

/**
 * The fold of a screen.
 * `at` is where the first half ends and `gap` what lies between the halves
 * (the hinge or the crease the system keeps clear), along the axis the fold
 * divides: across for a book, down for a tabletop.
 * @param {{ segments?: unknown, posture?: string | null }} report
 * @returns {Fold}
 */
export function foldOf({ segments, posture } = {}) {
  const parts = segmentsOf(segments);
  if (!parts) return { kind: 'none' };
  const [a, b] = parts;
  // Side by side: the second starts at or after the first's far edge, on the same row.
  if (Math.abs(a.y - b.y) < 1 && b.x >= a.x + a.width - 1) {
    if (a.width < HALF_MIN || b.width < HALF_MIN) return { kind: 'none' };
    return { kind: 'book', at: a.x + a.width, gap: Math.max(0, b.x - (a.x + a.width)) };
  }
  // One above the other: only a device standing half closed is laid out for
  // it; held flat, such a screen is one page.
  if (Math.abs(a.x - b.x) < 1 && b.y >= a.y + a.height - 1) {
    if (posture !== 'folded') return { kind: 'none' };
    if (a.height < HALF_MIN || b.height < HALF_MIN / 2) return { kind: 'none' };
    return { kind: 'tabletop', at: a.y + a.height, gap: Math.max(0, b.y - (a.y + a.height)) };
  }
  return { kind: 'none' };
}

/**
 * A report of reserved regions (what the iOS app's native side sends: the
 * view's size, and rectangles the system keeps, each `active` or not) as the
 * report `foldOf` reads. A fold is a division that is active: an iPhone Duo
 * open flat has one of no width that is not, and is one page. An active one
 * means the device is partly folded, which is the posture `folded`.
 * @param {unknown} detail
 * @returns {{ segments: Segment[] | null, posture: 'continuous' | 'folded' }}
 */
export function reportOfRegions(detail) {
  const flat = /** @type {const} */ ({ segments: null, posture: 'continuous' });
  if (!detail || typeof detail !== 'object') return flat;
  const { width, height, divisions } = /** @type {Record<string, unknown>} */ (detail);
  if (!whole(width) || !whole(height) || !Array.isArray(divisions)) return flat;
  const W = Number(width);
  const H = Number(height);
  const fold = divisions.find((r) => r && typeof r === 'object' && r.active === true && [r.x, r.y, r.width, r.height].every(whole));
  if (!fold) return flat;
  // A region may reach past the view: only what is inside divides it.
  const left = Math.max(0, fold.x);
  const right = Math.min(W, fold.x + fold.width);
  const top = Math.max(0, fold.y);
  const bottom = Math.min(H, fold.y + fold.height);
  // Down the screen: the halves are side by side. Across it: one over the other.
  const segments = bottom - top >= right - left
    ? [{ x: 0, y: 0, width: left, height: H }, { x: right, y: 0, width: W - right, height: H }]
    : [{ x: 0, y: 0, width: W, height: top }, { x: 0, y: bottom, width: W, height: H - bottom }];
  return { segments, posture: 'folded' };
}

/**
 * Whether two folds are the same for the layout.
 * @param {Fold} a @param {Fold} b
 */
export function sameFold(a, b) {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'none' || b.kind === 'none') return true;
  return Math.abs(a.at - b.at) < 0.5 && Math.abs(a.gap - b.gap) < 0.5;
}
