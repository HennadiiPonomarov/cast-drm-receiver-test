'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openLibrary, compare, parser } = require('./helpers/progressive-benchmark.js');
const lib = openLibrary();
for (const kind of ['avc', 'hevc', 'audio']) {
  for (const chunkBytes of [7, 257, kind === 'audio' ? 512 : 4096]) {
    test(kind + ' progressive output precedes EOF and matches full bytes/timestamps at chunk size ' + chunkBytes,
      () => compare(lib, kind, chunkBytes));
  }
  test(kind + ' rejects a prematurely closed fragment', async () => {
    const p = parser(lib, kind, true);
    p.push(p.bytes.slice(0, Math.floor(p.bytes.length / 2)));
    await assert.rejects(async () => p.flush(), /Truncated progressive MP4/);
  });
}
