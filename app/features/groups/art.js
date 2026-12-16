/**
 * A group's mark: a small picture drawn from its name, so each group is known
 * at a glance in the list and at the top of its conversation. The same name
 * always gives the same picture; nothing is stored.
 *
 * Two colours from the name make a gradient; one of five motifs (a rising
 * sun, hills, light, rays, water) is drawn over it in white, faintly; the
 * name's first letter sits on top.
 */

const NS = 'http://www.w3.org/2000/svg';
const MOTIFS = ['sun', 'hills', 'light', 'rays', 'water'];
let made = 0;

/** FNV-1a over the name's code points: small, stable, well spread. */
export function nameHash(name) {
  let hash = 0x811c9dc5;
  for (const ch of String(name).trim().toLocaleLowerCase()) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** What the picture is made of, worked out from the name alone. */
export function artOf(name) {
  const hash = nameHash(name);
  const hue = hash % 360;
  return {
    hue,
    hue2: (hue + 25 + ((hash >>> 9) % 50)) % 360,
    turn: (hash >>> 4) % 4,
    motif: MOTIFS[(hash >>> 12) % MOTIFS.length],
    shift: (hash >>> 16) % 16,
    letter: firstLetter(name),
  };
}

/** The first letter as a reader sees it (a Burmese letter with its marks, say). */
function firstLetter(name) {
  const text = String(name).trim();
  if (!text) return '·';
  const Segmenter = globalThis.Intl?.Segmenter;
  const first = Segmenter ? new Segmenter().segment(text)[Symbol.iterator]().next().value?.segment : Array.from(text)[0];
  return (first ?? '·').toLocaleUpperCase();
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  node.append(...children);
  return node;
}

function motif(kind, shift) {
  const s = shift;
  switch (kind) {
    case 'sun':
      return el('g', { fill: 'none', stroke: '#fff', 'stroke-width': 3 },
        ...[12, 20, 28].map((r, i) => el('circle', { cx: 12 + s * 1.5, cy: 50, r, opacity: 0.26 - i * 0.06 })));
    case 'hills':
      return el('g', { fill: '#fff' },
        el('path', { d: `M0 ${34 - s / 3} Q 14 ${22 - s / 2} 28 32 T 48 ${28 + s / 4} V48 H0 Z`, opacity: 0.16 }),
        el('path', { d: `M0 42 Q 18 ${30 + s / 3} 34 40 T 48 38 V48 H0 Z`, opacity: 0.22 }));
    case 'light':
      return el('g', { fill: '#fff' },
        el('circle', { cx: 8 + s, cy: 10, r: 14, opacity: 0.14 }),
        el('circle', { cx: 40 - s / 2, cy: 30 + s / 2, r: 12, opacity: 0.12 }),
        el('circle', { cx: 18, cy: 44, r: 9, opacity: 0.16 }));
    case 'rays':
      return el('g', { fill: '#fff' },
        ...[0, 1, 2, 3, 4].map((i) => {
          const a = ((i * 18 + s * 2) * Math.PI) / 180;
          const b = a + (8 * Math.PI) / 180;
          return el('path', { d: `M0 0 L ${(80 * Math.cos(a)).toFixed(1)} ${(80 * Math.sin(a)).toFixed(1)} L ${(80 * Math.cos(b)).toFixed(1)} ${(80 * Math.sin(b)).toFixed(1)} Z`, opacity: 0.1 + (i % 2) * 0.06 });
        }));
    default:
      return el('g', { fill: 'none', stroke: '#fff', 'stroke-width': 2.5, 'stroke-linecap': 'round' },
        ...[0, 1, 2].map((i) => {
          const y = 26 + i * 8 + (s % 4);
          return el('path', { d: `M-4 ${y} Q 8 ${y - 6} 20 ${y} T 44 ${y} T 68 ${y}`, opacity: 0.28 - i * 0.06 });
        }));
  }
}

/** The picture, as an SVG to put inside an element of the size wanted. */
export function groupArt(name) {
  const art = artOf(name);
  const id = `grc-art-${(made += 1)}`;
  const ends = [[0, 0, 1, 1], [1, 0, 0, 1], [0, 1, 1, 0], [0, 0, 0, 1]][art.turn];
  return el('svg', { viewBox: '0 0 48 48', 'aria-hidden': 'true', focusable: 'false', class: 'grc-art', 'data-motif': art.motif },
    el('defs', {}, el('linearGradient', { id, x1: ends[0], y1: ends[1], x2: ends[2], y2: ends[3] },
      el('stop', { offset: 0, 'stop-color': `hsl(${art.hue} 62% 58%)` }),
      el('stop', { offset: 1, 'stop-color': `hsl(${art.hue2} 56% 38%)` }))),
    el('rect', { width: 48, height: 48, fill: `url(#${id})` }),
    motif(art.motif, art.shift),
    el('text', { x: 24, y: 25, 'text-anchor': 'middle', 'dominant-baseline': 'central', class: 'grc-art-letter' }, art.letter));
}
