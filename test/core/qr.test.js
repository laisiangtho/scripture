/**
 * QR codes (app/core/qr.js). Every version here was also read back by a
 * QR reader (zxing-cpp) while it was written; these keep its shape.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { qrMatrix, qrSvg } from '../../app/core/qr.js';

/** The finder pattern's 7×7 at (x, y). */
function finderAt(m, x, y) {
  for (let dy = 0; dy < 7; dy++) {
    for (let dx = 0; dx < 7; dx++) {
      const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
      if (m[y + dy][x + dx] !== (ring !== 2)) return false;
    }
  }
  return true;
}

test('the smallest version that holds the text, with its three finder patterns', () => {
  for (const [text, size] of [['hi', 21], ['https://beta.laisiangtho.com/?g=KX7MAQPA', 29], ['x'.repeat(205), 57]]) {
    const m = qrMatrix(text);
    assert.equal(m.length, size, text.slice(0, 20));
    assert.ok(m.every((row) => row.length === size));
    assert.ok(finderAt(m, 0, 0) && finderAt(m, size - 7, 0) && finderAt(m, 0, size - 7));
    // Timing patterns, and the module that is always dark.
    for (let i = 8; i < size - 8; i++) assert.equal(m[6][i], i % 2 === 0);
    assert.equal(m[size - 8][8], true);
  }
});

test('the same text, the same code; too long a text is said', () => {
  assert.deepEqual(qrMatrix('https://laisiangtho.com/?g=ABCDEFGH'), qrMatrix('https://laisiangtho.com/?g=ABCDEFGH'));
  assert.throws(() => qrMatrix('x'.repeat(300)), /more than a QR code here holds/);
});

test('as SVG: a quiet zone of four modules', () => {
  const svg = qrSvg('hi', { size: 120 });
  assert.match(svg, /^<svg [^>]*viewBox="0 0 29 29" width="120" height="120"/);
  assert.match(svg, /<path d="M4 4h1v1h-1z/);
});
