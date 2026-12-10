const test = require('node:test');
const assert = require('node:assert/strict');
const { allowsPlaybackRate, applyPlaybackRate, findReceiverVideo,
  pictureObjectFit, resolveRequestedRate, remoteSeekDirection, seekHasSettled } = require('../receiver-core.js');

test('dedicated remote seek buttons do not consume ordinary navigation keys', () => {
  for (const [key,code,id,dir] of [['MediaRewind','',0,-1],['','MediaFastForward',0,1],
    ['Unidentified','',412,-1],['Unidentified','',417,1],['ArrowLeft','ArrowLeft',37,0],
    ['MediaPlayPause','',179,0]]) assert.equal(remoteSeekDirection(key,code,id),dir);
});

test('a clock tick near the archive boundary cannot acknowledge an unsent seek', () => {
  assert.equal(seekHasSettled(0,true,1),false);
  assert.equal(seekHasSettled(600,true,599),false);
  assert.equal(seekHasSettled(0,false,0),true);
  assert.equal(seekHasSettled(600,false,540),false);
  assert.equal(seekHasSettled(null,false,0),false);
});

test('only movies, series and recordings accept a non-normal requested rate', () => {
  for (const contentKind of ['movie', 'series', 'recording']) {
    assert.ok(allowsPlaybackRate({contentKind}));
    assert.equal(resolveRequestedRate({contentKind}, 1.75), 1.75);
    // Keep the existing sender contract, even though the remote cycles 1–2×.
    assert.equal(resolveRequestedRate({contentKind}, 0.25), 0.25);
    for (const rate of [3, 0, '2', NaN, undefined]) {
      assert.equal(resolveRequestedRate({contentKind}, rate), 1);
    }
  }
  for (const item of [null, {}, {contentKind: 'trailer'}, {contentKind: 'live'},
    {isLive: true, isMovie: true, contentKind: 'movie'}]) {
    assert.equal(allowsPlaybackRate(item), false);
    assert.equal(resolveRequestedRate(item, 2), 1);
  }
});

test('uses the CAF video accessor even on a closed shadow root', () => {
  const video = {tagName: 'VIDEO'};
  assert.equal(findReceiverVideo({getMediaElement: () => video}), video);
  assert.equal(findReceiverVideo({getMediaElement: () => ({tagName: 'AUDIO'})}), null);
  assert.equal(findReceiverVideo(null), null);
  assert.equal(findReceiverVideo({getMediaElement() { throw Error('not ready'); },
    shadowRoot: {querySelector: () => video}}), video);
});

test('an unsupported rate on a decoder does not throw or report success', () => {
  assert.equal(applyPlaybackRate({get playbackRate() { return 1; },
    set playbackRate(_) { throw Error('unsupported'); }}, 2), false);
  assert.equal(applyPlaybackRate({get playbackRate() { return 1; },
    set playbackRate(_) {}}, 2), false);
});

test('fits a selected dimension while preserving video aspect on all screens', () => {
  const screen = [1920, 1080];
  for (const [source, width, height] of [
    [[1080, 1920], 'cover', 'contain'],
    [[1440, 1080], 'cover', 'contain'],
    [[1920, 800], 'contain', 'cover'],
  ]) {
    assert.equal(pictureObjectFit('fixed-width', ...source, ...screen), width);
    assert.equal(pictureObjectFit('fixed-height', ...source, ...screen), height);
    assert.equal(pictureObjectFit('fit', ...source, ...screen), 'contain');
    assert.equal(pictureObjectFit('fill', ...source, ...screen), 'fill');
  }
  assert.equal(pictureObjectFit('fixed-width', 1920, 1080, 1080, 1920), 'contain');
  assert.equal(pictureObjectFit('fixed-height', 1920, 1080, 1080, 1920), 'cover');
  assert.equal(pictureObjectFit('fixed-height', 0, 0, ...screen), 'contain');
  assert.equal(pictureObjectFit('invalid', 1, 1, ...screen), null);
});
