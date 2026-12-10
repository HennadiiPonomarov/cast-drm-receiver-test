const test = require('node:test');
const assert = require('node:assert/strict');
const {parseThumbnailManifest} = require('../receiver-core.js');
const base = 'https://cdn.example/channel/frames.json';
test('growing TV image rendition retains wall-clock time after its window slides', () => {
  const {imageTrackUrl, imagePlaylist} = require('../receiver-core.js');
  const url = imageTrackUrl('#EXTM3U\n#EXT-X-IMAGE-STREAM-INF:CODECS="jpeg",URI="jpeg/list.m3u8",RESOLUTION=320x180', base);
  assert.equal(url, 'https://cdn.example/channel/jpeg/list.m3u8');
  const stamp = '2026-12-10T14:48:08Z';
  const prefix = '#EXTM3U\n#EXT-X-PROGRAM-DATE-TIME:' + stamp;
  const {frames, growing} = imagePlaylist(prefix + '\n#EXTINF:4,\none.jpg\n#EXTINF:4,\ntwo.jpg', url);
  assert.equal(growing, true);
  assert.equal(frames[1].date, Date.parse(stamp) + 4000);
  assert.equal(frames[1].imageUrl, 'https://cdn.example/channel/jpeg/two.jpg');
  assert.equal(imagePlaylist(prefix + '\n#EXTINF:4,\n#EXT-X-GAP\none.jpg', url).frames[0].imageUrl, '');
});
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
