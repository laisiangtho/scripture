import { strict as assert } from 'node:assert';
import test from 'node:test';

import { chapterArt, chapterRing, MARK } from '../../app/core/chapterart.js';

test('chapterArt: the number, the book and the translation, in the mark\'s colours', () => {
  const svg = chapterArt({ bookName: 'Psalms', chapter: 23, chapters: 150, verses: 6, translation: 'kjv' });
  assert.match(svg, /^<svg [^>]*viewBox="0 0 512 512"/);
  assert.match(svg, />23<\/text>/);
  assert.match(svg, />Psalms<\/text>/);
  assert.match(svg, />KJV<\/text>/);
  assert.ok(svg.includes(MARK.ribbon) && svg.includes(MARK.coverTop) && svg.includes(MARK.pageLight));
  assert.doesNotMatch(svg, /<image/, 'drawn, not the mark pasted in');
});

test('chapterArt: the chapter in its own digits; names written as text, never markup', () => {
  assert.match(chapterArt({ bookName: 'ဆာလံ', chapter: 23, chapters: 150, number: '၂၃' }), />၂၃<\/text>/);
  assert.match(chapterArt({ bookName: '<b>&"\'', chapter: 1, chapters: 1 }), />&lt;b&gt;&amp;&quot;&#39;<\/text>/);
});

test('chapterArt: a long name is set smaller; a long chapter draws more page lines', () => {
  const size = (svg, text) => Number(new RegExp(`font-size="([\\d.]+)"[^>]*>${text}<`).exec(svg)[1]);
  assert.ok(size(chapterArt({ bookName: 'Thessalonikerbrevet', chapter: 4, chapters: 5 }), 'Thessalonikerbrevet')
    < size(chapterArt({ bookName: 'John', chapter: 4, chapters: 21 }), 'John'));
  const lines = (svg) => /stroke-opacity="\.12"/.test(svg) && svg.match(/<path d="(M[^"]*H512)+"/)[0].split('H512').length - 1;
  assert.ok(lines(chapterArt({ bookName: 'Psalms', chapter: 119, chapters: 150, verses: 176 }))
    > lines(chapterArt({ bookName: 'Psalms', chapter: 117, chapters: 150, verses: 2 })));
});

test('chapterRing: a stroke for each chapter, this one apart', () => {
  const ring = chapterRing({ total: 21, at: 3, cx: 0, cy: 0, radius: 100, length: 10, width: 4 });
  const [behind, ahead, here] = ring.match(/<path d="[^"]*"/g).map((p) => (p.match(/M/g) ?? []).length);
  assert.deepEqual([behind, ahead, here], [2, 18, 1]);
  assert.equal(chapterRing({ total: 1, at: 1, cx: 0, cy: 0, radius: 100, length: 10, width: 4 }).match(/<path/g).length, 1, 'Obadiah: one');
  assert.throws(() => chapterRing({ total: 5, at: 6, cx: 0, cy: 0, radius: 1, length: 1, width: 1 }), /at is a chapter from 1 to 5/);
  assert.throws(() => chapterArt({ bookName: '', chapter: 1, chapters: 1 }), /book name/);
});
