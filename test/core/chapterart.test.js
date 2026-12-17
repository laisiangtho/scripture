import { strict as assert } from 'node:assert';
import test from 'node:test';

import { chapterArt, KIND_COLOURS, shade } from '../../app/core/chapterart.js';

test('chapterArt: the number, the book and the translation, and no mark', () => {
  const svg = chapterArt({ bookName: 'Psalms', chapter: '23', kind: 3, translation: 'kjv' });
  assert.match(svg, /^<svg [^>]*viewBox="0 0 512 512"/);
  assert.match(svg, />23<\/text>/);
  assert.match(svg, />Psalms<\/text>/);
  assert.match(svg, />KJV<\/text>/);
  assert.ok(svg.includes(shade(KIND_COLOURS[3], 0.12)), 'the ground is the kind\'s colour');
  assert.doesNotMatch(svg, /<image/);
});

test('chapterArt: names are written as text, never as markup', () => {
  const svg = chapterArt({ bookName: '<b>&"\'', chapter: '1' });
  assert.match(svg, />&lt;b&gt;&amp;&quot;&#39;<\/text>/);
});

test('chapterArt: a long name is set smaller, other digits smaller still', () => {
  const size = (svg, text) => Number(new RegExp(`font-size="([\\d.]+)"[^>]*>${text}<`).exec(svg)[1]);
  assert.ok(size(chapterArt({ bookName: 'Thessalonikerbrevet', chapter: '4' }), 'Thessalonikerbrevet') < size(chapterArt({ bookName: 'John', chapter: '4' }), 'John'));
  assert.ok(size(chapterArt({ bookName: 'John', chapter: '၂၃' }), '၂၃') < size(chapterArt({ bookName: 'John', chapter: '23' }), '23'));
});

test('chapterArt and shade refuse what they cannot draw', () => {
  assert.throws(() => chapterArt({ bookName: '', chapter: '1' }), /book name and a chapter/);
  assert.throws(() => shade('red', 0.1), /#rrggbb/);
  assert.equal(shade('#000000', 1), '#ffffff');
  assert.equal(shade('#808080', 0), '#808080');
});
