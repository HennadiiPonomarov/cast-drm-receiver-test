'use strict';
// Based on the website's hlsProgressiveMp4 tests. The metric is bytes received
// at the first remuxed media output, not time to render on a real television.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const fixtures = require('../fixtures/progressive-mp4.json');
const receiverBundle = path.resolve(__dirname, '../../experiments/hls-movie/hls.sweet-1.7.3.js');

function openLibrary(file = receiverBundle) {
  const src = fs.readFileSync(file, 'utf8');
  // Change only the exports in an in-memory copy, keeping the shipped worker,
  // parser and remuxer code intact. The bundle served to devices is untouched.
  assert.equal(src.match(/return Hls;/g)?.length, 1, 'Expected one readable UMD export');
  const module = { exports: {} };
  vm.runInNewContext(src.replace('return Hls;',
    'return { MP4Demuxer, PassThroughRemuxer, ChunkMetadata, logger };'), {
    module, exports: module.exports, Uint8Array, ArrayBuffer, DataView, Promise,
    Error, console, performance, self: { performance, setTimeout, clearTimeout },
  }, { filename: file });
  return module.exports;
}

function parser(lib, kind, progressive) {
  const { init, segment } = fixtures[kind];
  const audio = kind === 'audio' ? 'mp4a.40.2' : undefined;
  const video = { avc: 'avc1.64000a', hevc: 'hvc1.1.6.L30.90' }[kind];
  const initBytes = Uint8Array.from(Buffer.from(init, 'base64'));
  const observer = { removeAllListeners() {} };
  const demux = new lib.MP4Demuxer(observer, { progressive }, undefined, lib.logger);
  const remux = new lib.PassThroughRemuxer(observer, {}, {}, lib.logger);
  demux.resetInitSegment(initBytes, audio, video, 2);
  remux.resetInitSegment(initBytes, audio, video, null);
  let id = 0;
  return {
    bytes: Uint8Array.from(Buffer.from(segment, 'base64')),
    push(data) {
      const meta = new lib.ChunkMetadata(0, 1, ++id, 0, -1, false, 2);
      const d = demux.demux(data, 0, meta, false, false, remux.needsVideoKeyframe());
      const output = remux.remux(d.audioTrack, d.videoTrack, d.id3Track, d.textTrack, 0, true, false,
        audio ? 'audio' : 'main', meta, d.initData, d.sampleData);
      return output.video || output.audio;
    },
    flush() { return demux.flush(0, new lib.ChunkMetadata(0, 1, ++id, 0, -1, false, 2)); },
  };
}

async function compare(lib, kind, chunkBytes = 257) {
  const baseline = parser(lib, kind, false);
  const baselineOutput = baseline.push(baseline.bytes);
  assert.ok(baselineOutput, 'Whole-segment reference must emit media');
  const p = parser(lib, kind, true), outputs = [];
  let first = null;
  for (let offset = 0; offset < p.bytes.length; offset += chunkBytes) {
    const received = Math.min(offset + chunkBytes, p.bytes.length);
    const out = p.push(p.bytes.slice(offset, received));
    if (out) {
      first ??= received;
      outputs.push(out);
    }
  }
  assert.ok(outputs.length > 1 && first < p.bytes.length, 'Expected delivery before segment EOF');
  assert.deepEqual(Buffer.concat(outputs.map(o => o.data1)), Buffer.from(baselineOutput.data1));
  assert.deepEqual(Buffer.from(baselineOutput.data1), Buffer.from(p.bytes));
  assert.equal((await p.flush()).videoTrack.samples.length, 0, 'No duplicate bytes at EOF');
  assert.ok(Math.abs(outputs[0].startDTS - baselineOutput.startDTS) < 1e-7);
  assert.ok(Math.abs(outputs.at(-1).endDTS - baselineOutput.endDTS) < 1e-7);
  for (let i = 1; i < outputs.length; i++) {
    assert.ok(Math.abs(outputs[i].startDTS - outputs[i - 1].endDTS) < 1e-7, 'Decode timeline discontinuity');
  }
  return { kind, chunkBytes, wholeSegmentBytes: p.bytes.length, firstOutputBytes: first, outputs: outputs.length };
}

module.exports = { openLibrary, compare, parser };
if (require.main === module) {
  (async () => {
    const lib = openLibrary(process.argv[2]);
    console.table(await Promise.all(Object.keys(fixtures).map(kind => compare(lib, kind))));
  })().catch(error => { console.error(error); process.exitCode = 1; });
}
