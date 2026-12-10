const test = require('node:test');
const assert = require('node:assert/strict');
const {parseThumbnailManifest} = require('../receiver-core.js');
const base = 'https://cdn.example/channel/frames.json';
test('TV descriptor resolves its sprite relative to the final playlist URL', () => {
  const body = JSON.stringify({columns:'8', rows:5, interval:10, image_url:'frames.jpg'});
  assert.deepEqual(parseThumbnailManifest(body, base), {cues:[], sprite:{
    cols:8, rows:5, interval:10, imageUrl:'https://cdn.example/channel/frames.jpg',
  }});
});
test('zero-sized grids cannot replace the sender sprite', () => {
  assert.equal(parseThumbnailManifest('{"columns":0,"rows":5,"interval":10,"image_url":"frames.jpg"}', base).sprite, null);
});
test('WebVTT still uses the existing cue parser', () => {
  const cues = [{start:0,end:10}];
  assert.deepEqual(parseThumbnailManifest('WEBVTT', base, (body, url) => {
    assert.equal(body, 'WEBVTT'); assert.equal(url, base); return cues;
  }), {cues, sprite:null});
});
