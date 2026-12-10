const test = require('node:test');
const assert = require('node:assert/strict');
const {createSubtitleSelectionGuard, trackIdOrNone} = require('../receiver-core.js');
const {normalizePlaybackSettings, playbackSeekWindow} = require('../receiver-core.js');

test('recording B in a live envelope stays seekable; a true live channel does not', () => {
  const data = normalizePlaybackSettings({contentKind:'recording',loadId:2}, {isLive:true});
  assert.equal(data.loadId,2);
  assert.equal(data.isRecording,true);
  assert.deepEqual(playbackSeekWindow(data,1800,null,0),{start:0,end:1800});
  assert.deepEqual(playbackSeekWindow(data,Infinity,{length:1,start:()=>30,end:()=>180},45),
    {start:30,end:180});
  assert.equal(playbackSeekWindow(normalizePlaybackSettings({}, {isLive:true}),1800,null,0),null);
});

test('a same-film replacement LOAD releases the previous subtitle selection lock', () => {
  const guard = createSubtitleSelectionGuard(10000);
  guard.remember(101, 1, 200);
  assert.equal(guard.shouldIgnore(102, 1, 201), true);
  assert.equal(guard.shouldIgnore(102, 2, 202), false);
  assert.equal(guard.shouldIgnore(-1, 2, 203), false);
});

test('matching sender acknowledgement and timeout both release a same-load lock', () => {
  const guard = createSubtitleSelectionGuard(10000);
  guard.remember(-1, 4, 200);
  assert.equal(guard.shouldIgnore(101, 4, 201), true);
  assert.equal(guard.shouldIgnore(-1, 4, 202), false);
  assert.equal(guard.shouldIgnore(101, 4, 203), false);
  guard.remember(102, 4, 204);
  assert.equal(guard.shouldIgnore(101, 4, 10205), false);
});

test('missing CAF track IDs cannot select or report track zero', () => {
  for (const id of [null, undefined, '', '  ', false, NaN, -1, 2.5]) {
    assert.equal(trackIdOrNone(id), -1);
  }
  for (const id of [0, '0', 101, '101']) {
    assert.equal(trackIdOrNone(id), Number(id));
  }
});
