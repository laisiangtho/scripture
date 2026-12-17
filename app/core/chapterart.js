/**
 * The picture of a chapter being read aloud, for the system's media controls
 * (the lock screen, a notification, a car's screen): an SVG drawn from the
 * chapter itself, turned into a PNG by the page (features/speech/nowplaying.js)
 * and handed to the browser or to the phone's own player.
 *
 * It is the app's mark opened out rather than the mark itself: the silver
 * cover with its darker spine, the edge of the pages along the foot, the red
 * ribbon, and serif type as on the cover. What changes is the chapter's own:
 *
 *   - a ring of the book's chapters, one stroke each (Obadiah one, the Psalms
 *     150), those already behind brighter, this one in the ribbon's red;
 *   - the chapter's number in the ring, the translation's short name under it;
 *   - the book's name below the ring, in the translation's own words;
 *   - the chapter's verses as the lines of the page edge: a short chapter has
 *     few, a long one many.
 */

/** The mark's colours (public/icons/icon.svg), the cover a little deeper for white type. */
export const MARK = Object.freeze({
  coverTop: '#8a8a8a',
  coverFoot: '#3f3f41',
  spine: '#5a5a5c',
  pageLight: '#f9f9f9',
  pageShade: '#b6b6b6',
  ribbon: '#ff3737',
});

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Type sized to its line: a long book name is set smaller rather than cut. */
const fit = (text, size, width, per) => Math.min(size, Math.floor(width / Math.max(1, [...String(text)].length * per)));

/** A number kept to two places, so the SVG stays short. */
const r2 = (n) => Math.round(n * 100) / 100;

/**
 * The ring: `total` strokes around a circle, from the top, clockwise.
 * @returns {string} SVG paths: behind, ahead, and this one
 */
export function chapterRing({ total, at, cx, cy, radius, length, width }) {
  if (!Number.isInteger(total) || total < 1) throw new Error(`chapterRing: total is a whole number of chapters, not ${JSON.stringify(total)}`);
  if (!Number.isInteger(at) || at < 1 || at > total) throw new Error(`chapterRing: at is a chapter from 1 to ${total}, not ${JSON.stringify(at)}`);
  const behind = [];
  const ahead = [];
  let here = '';
  // Few chapters: long strokes with gaps; many: fine strokes close together.
  const stroke = Math.max(0.9, Math.min(width, ((2 * Math.PI * radius) / total) * 0.55));
  for (let i = 1; i <= total; i += 1) {
    const a = (-Math.PI / 2) + ((i - 1) / total) * 2 * Math.PI;
    const out = i === at ? length * 1.45 : length;
    const d = `M${r2(cx + Math.cos(a) * radius)} ${r2(cy + Math.sin(a) * radius)}L${r2(cx + Math.cos(a) * (radius + out))} ${r2(cy + Math.sin(a) * (radius + out))}`;
    if (i < at) behind.push(d);
    else if (i > at) ahead.push(d);
    else here = d;
  }
  return [
    behind.length ? `<path d="${behind.join('')}" stroke="#fff" stroke-opacity=".62" stroke-width="${r2(stroke)}" stroke-linecap="round"/>` : '',
    ahead.length ? `<path d="${ahead.join('')}" stroke="#fff" stroke-opacity=".2" stroke-width="${r2(stroke)}" stroke-linecap="round"/>` : '',
    `<path d="${here}" stroke="${MARK.ribbon}" stroke-width="${r2(Math.max(stroke * 1.6, 3))}" stroke-linecap="round"/>`,
  ].join('');
}

/**
 * @param {{
 *   bookName: string, chapter: number, chapters: number, verses?: number,
 *   number?: string, translation?: string, size?: number,
 * }} o `chapter` of the book's `chapters`; `number` is the chapter as the
 *   reader writes it (its own digits), `chapter` by default
 * @returns {string} an SVG document
 */
export function chapterArt({ bookName, chapter, chapters, verses = 0, number = String(chapter), translation = '', size = 512 }) {
  if (!bookName) throw new Error('chapterArt: a book name is needed');
  const s = size / 512;
  const serif = "'Bookman Old Style', 'URW Bookman', Georgia, 'Noto Serif', 'Noto Serif Myanmar', 'Times New Roman', serif";
  const cx = 270 * s;
  const cy = 214 * s;
  // Digits other than 0–9 (Burmese ၁၂၃) stand much taller in their fonts.
  const numberSize = fit(number, /^[0-9]+$/.test(number) ? 150 : 96, 240, 0.6) * s;
  const nameSize = fit(bookName, 44, 420, 0.55) * s;
  const pagesTop = 456 * s;
  // The page edge: a line for every few verses, at least three, at most twelve.
  const lines = Math.max(3, Math.min(12, Math.round((verses || 20) / 6)));
  const pageLines = Array.from({ length: lines }, (_, i) => {
    const y = r2(pagesTop + ((i + 1) * (size - pagesTop)) / (lines + 1));
    return `M${r2(28 * s)} ${y}H${size}`;
  }).join('');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    '<defs>',
    `<linearGradient id="c" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" stop-color="${MARK.coverTop}"/><stop offset="1" stop-color="${MARK.coverFoot}"/></linearGradient>`,
    `<linearGradient id="p" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${MARK.pageLight}"/><stop offset="1" stop-color="${MARK.pageShade}"/></linearGradient>`,
    '<radialGradient id="l" cx=".62" cy=".3" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".18"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>',
    '</defs>',
    // The cover, its sheen, the spine.
    `<rect width="${size}" height="${size}" fill="url(#c)"/>`,
    `<rect width="${size}" height="${size}" fill="url(#l)"/>`,
    `<rect width="${r2(26 * s)}" height="${size}" fill="${MARK.spine}"/>`,
    `<rect x="${r2(26 * s)}" width="${r2(2 * s)}" height="${size}" fill="#fff" fill-opacity=".16"/>`,
    // The chapters of the book, and the chapter.
    chapterRing({ total: chapters, at: chapter, cx, cy, radius: 158 * s, length: 14 * s, width: 5 * s }),
    `<text x="${cx}" y="${r2(cy - 6 * s)}" text-anchor="middle" dominant-baseline="central" font-family="${serif}" font-size="${r2(numberSize)}" font-weight="700" fill="#fff">${escape(number)}</text>`,
    translation
      ? `<text x="${cx}" y="${r2(cy + 98 * s)}" text-anchor="middle" font-family="${serif}" font-size="${r2(17 * s)}" fill="#fff" fill-opacity=".7" letter-spacing="${r2(3 * s)}">${escape(String(translation).toUpperCase())}</text>`
      : '',
    `<text x="${cx}" y="${r2(426 * s)}" text-anchor="middle" font-family="${serif}" font-size="${r2(nameSize)}" font-weight="700" fill="#fff">${escape(bookName)}</text>`,
    // The pages along the foot, and the ribbon over them.
    `<rect x="${r2(28 * s)}" y="${pagesTop}" width="${size}" height="${r2(size - pagesTop)}" fill="url(#p)"/>`,
    `<path d="${pageLines}" stroke="#000" stroke-opacity=".12" stroke-width="${r2(1 * s)}"/>`,
    `<path d="M${r2(58 * s)} ${r2(pagesTop - 6 * s)}h${r2(24 * s)}v${r2(size - pagesTop + 6 * s)}l${r2(-12 * s)} ${r2(-12 * s)}l${r2(-12 * s)} ${r2(12 * s)}z" fill="${MARK.ribbon}"/>`,
    '</svg>',
  ].join('');
}
