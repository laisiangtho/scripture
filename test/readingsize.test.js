/**
 * The reading text's size: the range, the slider's stops, and the size a
 * first run starts at.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { defaultSettings, parseSettings, READING } from '../app/core/settings.js';
import { createSettings } from '../app/services/settings.js';
import { category } from './helpers.js';

const SIZE = READING.size;

test('the stops rise from the smallest size to the largest, finer at the small end', () => {
  const { stops } = SIZE;
  assert.equal(stops[0], SIZE.min);
  assert.equal(stops.at(-1), SIZE.max);
  assert.ok(stops.includes(SIZE.default), 'the default is a stop');
  const gaps = stops.slice(1).map((s, i) => s - stops[i]);
  assert.ok(gaps.every((g) => g > 0), 'rising');
  assert.ok(gaps.every((g, i) => i === 0 || g >= gaps[i - 1]), 'never finer as the size grows');
  for (const s of [14, 15, 16, 17, 18, 19, 20]) assert.ok(stops.includes(s), `${s} is a stop`);
});

test('a kept size is any whole size inside the range; outside it is clamped', () => {
  const read = (readingSize) => parseSettings({ ...defaultSettings, readingSize }, { category }).readingSize;
  assert.equal(read(41), 41, 'a size between stops stays as typed');
  assert.equal(read(96), 96);
  assert.equal(read(10), 10);
  assert.equal(read(400), SIZE.max);
  assert.equal(read(2), SIZE.min);
});

const memoryStore = (kept = null) => ({ getSettings: async () => kept, putSettings: async () => {} });

test('a first run starts at the device size; kept settings are never overruled by it', async () => {
  const first = await createSettings({ store: memoryStore(), category, firstReadingSize: 26 });
  assert.equal(first.get().readingSize, 26);
  const plain = await createSettings({ store: memoryStore(), category });
  assert.equal(plain.get().readingSize, SIZE.default);
  const kept = await createSettings({ store: memoryStore({ ...defaultSettings, readingSize: 15 }), category, firstReadingSize: 26 });
  assert.equal(kept.get().readingSize, 15);
});
