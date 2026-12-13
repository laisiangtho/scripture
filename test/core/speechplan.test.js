import { strict as assert } from 'node:assert';
import test from 'node:test';

import { afterChapter, DEFAULT_PREFS, nextChapter, parsePrefs, rateLabel } from '../../app/core/speechplan.js';
import { category } from '../helpers.js';

test('the next chapter runs on across the end of a book, and stops after Revelation', () => {
  assert.deepEqual(nextChapter(category, 1, 1), { book: 1, chapter: 2 });
  assert.deepEqual(nextChapter(category, 1, 50), { book: 2, chapter: 1 }, 'Genesis 50 into Exodus 1');
  assert.deepEqual(nextChapter(category, 39, 4), { book: 40, chapter: 1 }, 'Malachi into Matthew');
  assert.equal(nextChapter(category, 66, 22), null);
});

test('the end of a chapter: stop, on, again, and the sleep timer first', () => {
  assert.deepEqual(afterChapter('stop', 'off', category, 1, 1), { do: 'stop', why: 'ended' });
  assert.deepEqual(afterChapter('next', 'off', category, 1, 1), { do: 'go', book: 1, chapter: 2, turn: false });
  assert.deepEqual(afterChapter('next', 30, category, 1, 50), { do: 'go', book: 2, chapter: 1, turn: true });
  assert.deepEqual(afterChapter('again', 'off', category, 19, 23), { do: 'go', book: 19, chapter: 23, turn: false });
  assert.deepEqual(afterChapter('next', 'end', category, 1, 1), { do: 'stop', why: 'sleep' }, 'asked to stop at the end of the chapter');
  assert.deepEqual(afterChapter('next', 'off', category, 66, 22), { do: 'stop', why: 'last' });
  assert.throws(() => afterChapter('loop', 'off', category, 1, 1), /end is one of stop, next, again/);
});

test('stored preferences are read as far as they hold good', () => {
  assert.deepEqual(parsePrefs(null), DEFAULT_PREFS);
  assert.deepEqual(parsePrefs({ rate: 1.25, end: 'again', player: 'strip' }), { rate: 1.25, end: 'again', player: 'strip' });
  assert.deepEqual(parsePrefs({ rate: 3, end: 'forever', player: 'side' }), DEFAULT_PREFS);
  assert.equal(rateLabel(0.75), '0.75×');
});
