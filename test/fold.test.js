import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldOf, reportOfRegions, sameFold, segmentsOf } from '../app/core/fold.js';

const book = [{ x: 0, y: 0, width: 328, height: 951 }, { x: 341, y: 0, width: 328, height: 951 }];
const table = [{ x: 0, y: 0, width: 951, height: 328 }, { x: 0, y: 341, width: 951, height: 328 }];

test('a screen in one piece has no fold', () => {
  for (const segments of [undefined, null, [], [book[0]], [...book, book[0]], 'two', [book[0], null], [book[0], { x: 0, y: 0, width: 0, height: 10 }], [book[0], { x: 'a', y: 0, width: 5, height: 5 }]]) {
    assert.deepEqual(foldOf({ segments, posture: 'folded' }), { kind: 'none' }, JSON.stringify(segments));
  }
  assert.deepEqual(foldOf(), { kind: 'none' });
});

test('two halves side by side are a book, however it is held', () => {
  assert.deepEqual(foldOf({ segments: book, posture: 'continuous' }), { kind: 'book', at: 328, gap: 13 });
  assert.deepEqual(foldOf({ segments: book, posture: 'folded' }), { kind: 'book', at: 328, gap: 13 });
  // A crease with nothing kept clear.
  assert.deepEqual(foldOf({ segments: [{ x: 0, y: 0, width: 334, height: 900 }, { x: 334, y: 0, width: 335, height: 900 }] }), { kind: 'book', at: 334, gap: 0 });
});

test('one half over the other is a desk only when the device stands half closed', () => {
  assert.deepEqual(foldOf({ segments: table, posture: 'folded' }), { kind: 'tabletop', at: 328, gap: 13 });
  assert.deepEqual(foldOf({ segments: table, posture: 'continuous' }), { kind: 'none' });
  assert.deepEqual(foldOf({ segments: table }), { kind: 'none' });
});

test('a half too small for a pane divides nothing', () => {
  assert.deepEqual(foldOf({ segments: [{ x: 0, y: 0, width: 200, height: 800 }, { x: 200, y: 0, width: 400, height: 800 }] }), { kind: 'none' });
  assert.deepEqual(foldOf({ segments: [{ x: 0, y: 0, width: 400, height: 200 }, { x: 0, y: 200, width: 400, height: 400 }], posture: 'folded' }), { kind: 'none' });
});

test('halves that neither sit side by side nor one over the other are no fold', () => {
  assert.deepEqual(foldOf({ segments: [book[0], { x: 341, y: 40, width: 328, height: 900 }], posture: 'folded' }), { kind: 'none' });
});

test('segments are read as numbers, and only two of them', () => {
  assert.deepEqual(segmentsOf(book), book);
  assert.equal(segmentsOf([book[0]]), null);
  assert.equal(segmentsOf([book[0], { x: 0, y: 0, width: Infinity, height: 1 }]), null);
});

test('the same fold twice is no change', () => {
  assert.ok(sameFold({ kind: 'none' }, { kind: 'none' }));
  assert.ok(sameFold({ kind: 'book', at: 328, gap: 13 }, { kind: 'book', at: 328.2, gap: 13 }));
  assert.ok(!sameFold({ kind: 'book', at: 328, gap: 13 }, { kind: 'book', at: 334, gap: 13 }));
  assert.ok(!sameFold({ kind: 'book', at: 328, gap: 13 }, { kind: 'tabletop', at: 328, gap: 13 }));
  assert.ok(!sameFold({ kind: 'none' }, { kind: 'book', at: 328, gap: 0 }));
});

test('reserved regions from the iOS app: an active division is a fold, an inactive one is not', () => {
  const open = { width: 951, height: 669, occlusions: [], divisions: [{ x: 475.5, y: 0, width: 0, height: 669, active: false }] };
  assert.deepEqual(reportOfRegions(open), { segments: null, posture: 'continuous' });
  assert.deepEqual(foldOf(reportOfRegions(open)), { kind: 'none' });

  const book = { width: 951, height: 669, occlusions: [], divisions: [{ x: 465, y: -20, width: 21, height: 720, active: true }] };
  assert.deepEqual(foldOf(reportOfRegions(book)), { kind: 'book', at: 465, gap: 21 });

  const table = { width: 669, height: 951, occlusions: [], divisions: [{ x: 0, y: 465, width: 669, height: 21, active: true }] };
  assert.deepEqual(foldOf(reportOfRegions(table)), { kind: 'tabletop', at: 465, gap: 21 });

  for (const bad of [null, 'x', {}, { width: 1, height: 1 }, { width: 951, height: 669, divisions: [{ x: 'a', active: true }] }, { width: 951, height: 669, divisions: [null] }]) {
    assert.deepEqual(reportOfRegions(bad), { segments: null, posture: 'continuous' });
  }
});
