import assert from 'node:assert/strict';
import { test } from 'node:test';

import { diffWords, words } from '../../app/core/worddiff.js';

test('words: letters with their marks are one word; spaces and punctuation their own', () => {
  assert.deepEqual(words('Pasian in, a it.'), ['Pasian', ' ', 'in', ',', ' ', 'a', ' ', 'it', '.']);
  assert.deepEqual(words('မိသားစု ဖတ်'), ['မိသားစု', ' ', 'ဖတ်']);
});

test('a comma put in, a word changed, a word taken out', () => {
  assert.deepEqual(diffWords('For God so loved the world', 'For God so loved the world,'),
    [{ kind: 'same', text: 'For God so loved the world' }, { kind: 'in', text: ',' }]);
  assert.deepEqual(diffWords('Pasian in leitung a it', 'Pasian in leitung mite a it'),
    [{ kind: 'same', text: 'Pasian in leitung ' }, { kind: 'in', text: 'mite ' }, { kind: 'same', text: 'a it' }]);
  assert.deepEqual(diffWords('the the world', 'the world'), [{ kind: 'same', text: 'the ' }, { kind: 'out', text: 'the ' }, { kind: 'same', text: 'world' }]);
  const swapped = diffWords('ziahah', 'ziahna');
  assert.deepEqual(swapped, [{ kind: 'out', text: 'ziahah' }, { kind: 'in', text: 'ziahna' }]);
  assert.deepEqual(diffWords('', 'new'), [{ kind: 'in', text: 'new' }]);
  assert.deepEqual(diffWords('same', 'same'), [{ kind: 'same', text: 'same' }]);
});
