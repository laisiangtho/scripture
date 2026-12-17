/**
 * The picture of a chapter being read aloud, for the system's media controls
 * (the lock screen, a notification, a car's screen): an SVG drawn from the
 * chapter itself, turned into a PNG by the page (features/speech/nowplaying.js).
 *
 * Type only, no mark: the chapter's number large, the book's name in the
 * translation's own words, the translation's short name at the foot. The
 * ground is a colour for the kind of book (Law, Poetry, Gospels…), warm in
 * the Old Testament and cool in the New, so one book's chapters look alike
 * and the kinds tell apart at a glance, even as a thumbnail.
 */

/** Ground colours by section id (public/category.json), deep enough for white type. */
export const KIND_COLOURS = Object.freeze({
  1: '#8a4b26', // Law: umber
  2: '#7c6224', // History: ochre
  3: '#8c2f4f', // Poetry: wine
  4: '#6a3577', // Major Prophets: plum
  5: '#55407e', // Minor Prophets: violet
  6: '#1d6474', // Gospels: teal
  7: '#2a6a4b', // Acts: green
  8: '#2c5490', // Letters to churches: blue
  9: '#3d5876', // Letters to people: slate
  10: '#4b4a8a', // Hebrews: indigo
  11: '#256a78', // General letters: sea
});
const FALLBACK = '#4a4954';

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** A hex colour moved toward white (amount > 0) or black (amount < 0). */
export function shade(hex, amount) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`shade: a colour is #rrggbb, not ${JSON.stringify(hex)}`);
  const n = Number.parseInt(m[1], 16);
  const to = amount > 0 ? 255 : 0;
  const k = Math.min(1, Math.abs(amount));
  const ch = (v) => Math.round(v + (to - v) * k).toString(16).padStart(2, '0');
  return `#${ch((n >> 16) & 255)}${ch((n >> 8) & 255)}${ch(n & 255)}`;
}

/**
 * Type sized to its line: a long book name ("Thessalonikerbrevet") is set
 * smaller rather than cut.
 */
const fit = (text, size, width) => Math.min(size, Math.floor(width / Math.max(1, [...String(text)].length * 0.56)));

/**
 * @param {{ bookName: string, chapter: string, kind?: number, translation?: string, size?: number }} o
 *   `chapter` is the number as the reader writes it (its own digits)
 * @returns {string} an SVG document
 */
export function chapterArt({ bookName, chapter, kind, translation = '', size = 512 }) {
  if (!bookName || !chapter) throw new Error('chapterArt: a book name and a chapter are needed');
  const ground = KIND_COLOURS[/** @type {keyof typeof KIND_COLOURS} */ (kind)] ?? FALLBACK;
  const s = size / 512;
  const font = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', 'Noto Sans Myanmar', sans-serif";
  const number = escape(chapter);
  // Digits other than 0–9 (Burmese ၁၂၃) stand much taller in their fonts.
  const numberSize = fit(chapter, /^[0-9]+$/.test(chapter) ? 232 : 150, 420) * s;
  const nameSize = fit(bookName, 46, 430) * s;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    '<defs>',
    `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${shade(ground, 0.12)}"/><stop offset="1" stop-color="${shade(ground, -0.55)}"/></linearGradient>`,
    `<radialGradient id="l" cx=".3" cy=".22" r=".75"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>`,
    '</defs>',
    `<rect width="${size}" height="${size}" fill="url(#g)"/>`,
    `<rect width="${size}" height="${size}" fill="url(#l)"/>`,
    // A quiet ring behind the number: a voice going out.
    `<circle cx="${256 * s}" cy="${226 * s}" r="${150 * s}" fill="none" stroke="#fff" stroke-opacity=".08" stroke-width="${2 * s}"/>`,
    `<circle cx="${256 * s}" cy="${226 * s}" r="${188 * s}" fill="none" stroke="#fff" stroke-opacity=".05" stroke-width="${2 * s}"/>`,
    `<text x="${256 * s}" y="${226 * s}" text-anchor="middle" dominant-baseline="central" font-family="${font}" font-size="${numberSize}" font-weight="700" fill="#fff" letter-spacing="${-4 * s}">${number}</text>`,
    `<text x="${256 * s}" y="${404 * s}" text-anchor="middle" font-family="${font}" font-size="${nameSize}" font-weight="600" fill="#fff" fill-opacity=".9">${escape(bookName)}</text>`,
    translation
      ? `<text x="${256 * s}" y="${462 * s}" text-anchor="middle" font-family="${font}" font-size="${20 * s}" font-weight="600" fill="#fff" fill-opacity=".55" letter-spacing="${3 * s}">${escape(String(translation).toUpperCase())}</text>`
      : '',
    '</svg>',
  ].join('');
}
