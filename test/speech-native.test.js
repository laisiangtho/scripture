import { strict as assert } from 'node:assert';
import test from 'node:test';

import { AHEAD, base64, createNativeReading } from '../app/features/speech/native.js';
import { category } from './helpers.js';

/** A player that keeps what it is handed and lets a test speak for it. */
function fakeReader() {
  const calls = [];
  let tell = null;
  return {
    calls,
    say: (event) => tell(event),
    read: async (args, onEvent) => { calls.push(['read', args]); tell = onEvent; },
    queue: async (chapters) => { calls.push(['queue', chapters]); },
    control: async (action, at) => { calls.push(['control', action, at]); },
    tune: async (settings) => { calls.push(['tune', settings]); },
  };
}

function setUp() {
  const reader = fakeReader();
  const heard = [];
  const reading = createNativeReading({
    reader,
    category,
    text: async (book, chapter) => ({ verses: { 1: { text: `${book}:${chapter}:1` }, 2: { text: `${book}:${chapter}:2` } }, numbers: [1, 2] }),
    describe: (book, chapter) => ({ album: `B${book}`, artist: 'KJV', intro: `Book ${book} chapter ${chapter}`, title: (v) => `${book} ${chapter}:${v}` }),
    art: async (book, chapter) => `art-${book}-${chapter}`,
    on: {
      verse: (at) => heard.push(['verse', at.book, at.chapter, at.at]),
      state: (state, why) => heard.push(['state', state, why]),
      error: (message) => heard.push(['error', message]),
    },
  });
  return { reader, heard, reading };
}

const keys = (chapters) => chapters.map((c) => `${c.book}.${c.chapter}${c.art ? '*' : ''}`);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('native reading: the chapter before, this one, and the next few, art with this and the next', async () => {
  const { reader, reading } = setUp();
  await reading.start({ book: 1, chapter: 50, at: 1, voice: 'v', lang: 'en', rate: 1, end: 'next', stopAt: 0, stopAtChapterEnd: false });
  const [kind, args] = reader.calls[0];
  assert.equal(kind, 'read');
  assert.deepEqual(keys(args.chapters).slice(0, 4), ['1.49', '1.50*', '2.1*', '2.2'], 'across the end of Genesis into Exodus');
  assert.equal(args.chapters.length, 2 + AHEAD);
  assert.deepEqual(args.chapters[1].verses, [{ n: 1, text: '1:50:1', title: '1 50:1' }, { n: 2, text: '1:50:2', title: '1 50:2' }]);
  assert.equal(args.chapters[1].intro, 'Book 1 chapter 50');
  assert.equal(args.at, 1);
});

test('native reading: stopping at the chapter\'s end hands over no chapters after it', async () => {
  const { reader, reading } = setUp();
  await reading.start({ book: 1, chapter: 1, at: 0, voice: '', lang: 'en', rate: 1, end: 'stop', stopAt: 0, stopAtChapterEnd: false });
  assert.deepEqual(keys(reader.calls[0][1].chapters), ['1.1*'], 'Genesis 1 has nothing before it');
});

test('native reading: what the player reports reaches the page, and a new chapter tops the window up', async () => {
  const { reader, heard, reading } = setUp();
  await reading.start({ book: 1, chapter: 1, at: 0, voice: '', lang: 'en', rate: 1, end: 'next', stopAt: 0, stopAtChapterEnd: false });
  reader.say({ type: 'verse', book: 1, chapter: 1, at: 1 });
  reader.say({ type: 'state', state: 'paused' });
  reader.say({ type: 'chapter', book: 1, chapter: 2 });
  await tick(); await tick();
  assert.deepEqual(heard, [['verse', 1, 1, 1], ['state', 'paused', undefined]]);
  const [kind, more] = reader.calls.at(-1);
  assert.equal(kind, 'queue');
  assert.deepEqual(keys(more), ['1.3*', `1.${2 + AHEAD}`], 'the next one\'s art, and one more chapter on');
  assert.ok(reading.textOf(1, 3), 'the page keeps the text it handed over');
});

test('native reading: nothing is heard from a reading that was let go', async () => {
  const { reader, heard, reading } = setUp();
  await reading.start({ book: 1, chapter: 1, at: 0, voice: '', lang: 'en', rate: 1, end: 'next', stopAt: 0, stopAtChapterEnd: false });
  reading.forget();
  reader.say({ type: 'verse', book: 1, chapter: 1, at: 1 });
  assert.deepEqual(heard, []);
  await reading.tune({ end: 'stop' });
  assert.deepEqual(reader.calls.at(-1), ['tune', { end: 'stop' }]);
});

test('base64: a blob\'s bytes, as the bridge carries them', async () => {
  assert.equal(await base64(new Blob([new Uint8Array([0, 255, 104, 105])])), 'AP9oaQ==');
});
