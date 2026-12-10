const test = require('node:test');
const assert = require('node:assert/strict');
const {
  applyPlaybackRate,
  createShakaPlaybackConfig,
  hasMultipleVideoQualities,
  nativeHeaderPresentation,
  nativeHeaderVisibilityMode,
  nativeOverlayMetadata,
  resolveHlsPackaging,
  resolveSubtitleAppearance,
  shouldNotifyPlaybackEnded,
  messageMatchesPlayback,
  recordingClockEpoch,
  playbackSeekWindow,
} = require('../receiver-core.js');

test('growing recording uses its currently seekable part, not scheduled duration', () => {
  const recording = {isRecording: true, programmeEnd: 3600};
  let edge = 600;
  const ranges = {length: 1, start: () => 40, end: () => edge};
  for (const duration of [Infinity, NaN, 3600]) {
    assert.deepEqual(playbackSeekWindow(recording, duration, ranges, 570, 700), {start: 40, end: 600});
  }
  edge += 30;
  assert.deepEqual(playbackSeekWindow(recording, Infinity, ranges, 600, 730), {start: 40, end: 630});
  assert.equal(playbackSeekWindow(recording, Infinity, null, 0, 700), null);
  assert.deepEqual(playbackSeekWindow(recording, 3595, ranges, 200, 4000), {start: 0, end: 3595});
  assert.equal(playbackSeekWindow({isLive: true}, Infinity, ranges, 200), null);
});

test('recording clock uses EPG start plus media position or actual duration', () => {
  const start = Date.UTC(2026, 11, 3, 10, 0) / 1000;
  const recording = {isRecording: true, programmeStart: start, programmeEnd: start + 3600};
  assert.equal(recordingClockEpoch(recording, 0), start);
  assert.equal(recordingClockEpoch(recording, 2929), start + 2929);
  assert.equal(recordingClockEpoch(recording, 5509), start + 5509);
  assert.equal(recordingClockEpoch({...recording, isLive: true}, 20), null);
  assert.equal(recordingClockEpoch({programmeStart: start}, 20), null);
  assert.equal(recordingClockEpoch({...recording, programmeStart: 0}, 20), null);
  assert.equal(recordingClockEpoch(recording, NaN), null);
});

test('rejects stale commands for replacement loads of the same content', () => {
  const active = {contentKey: 'movie:42', loadId: 200};
  assert.equal(messageMatchesPlayback({contentKey: 'movie:42', loadId: 199}, active), false);
  assert.equal(messageMatchesPlayback({contentKey: 'movie:42', loadId: 200}, active), true);
  assert.equal(messageMatchesPlayback({contentKey: 'movie:43', loadId: 200}, active), false);
  assert.equal(messageMatchesPlayback({contentKey: 'movie:42'}, active), true);
  assert.equal(messageMatchesPlayback({contentKey: 'movie:42', loadId: null}, active), false);
  assert.equal(messageMatchesPlayback({loadId: 200}, null), false);
});

test('applies 0.25x and other player speeds without seeking or changing pause state', () => {
  for (const paused of [false, true]) {
    const media = {playbackRate: 1, currentTime: 70, paused};
    for (const rate of [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]) {
      assert.equal(applyPlaybackRate(media, rate), true);
      assert.deepEqual(media, {playbackRate: rate, currentTime: 70, paused});
    }
  }
});

test('rejects invalid playback rates and missing receiver media', () => {
  const media = {playbackRate: 1};
  for (const rate of [0, -1, 0.1, 3, NaN, Infinity, null, undefined, '0.25']) {
    assert.equal(applyPlaybackRate(media, rate), false);
    assert.equal(media.playbackRate, 1);
  }
  assert.equal(applyPlaybackRate(null, 0.25), false);
});

test('isolates ABR state between replacement loads', () => {
  class AbrManager {
    constructor() {
      /** @type {Array<{bandwidth: number}>} */
      this.variants = [];
    }
  }
  const createAbrManager = () => new AbrManager();
  const first = createShakaPlaybackConfig({maxHeight: 720}, createAbrManager);
  const second = createShakaPlaybackConfig({maxHeight: 1080}, createAbrManager);
  const firstManager = first.abrFactory();
  firstManager.variants.push({bandwidth: 1000000});

  assert.notEqual(first.abrFactory, second.abrFactory);
  assert.deepEqual(second.abrFactory().variants, []);
  assert.equal(first.abr.restrictions.maxHeight, 720);
  assert.equal(second.abr.restrictions.maxHeight, 1080);
  assert.equal(first.restrictions.maxHeight, Infinity);
  assert.equal(second.restrictions.maxHeight, Infinity);
});

test('explicitly removes the previous height restriction when returning to auto', () => {
  for (const maxHeight of [-1, 0, null, undefined, NaN, Infinity]) {
    const config = createShakaPlaybackConfig({maxHeight}, () => ({}));
    assert.equal(config.restrictions.maxHeight, Infinity);
    assert.equal(config.abr.restrictions.maxHeight, Infinity);
  }
});

test('all loads use sequence mode for HLS without changing the DASH parser', () => {
  for (const contentKind of ['movie', 'series', 'live', 'recording', undefined]) {
    const {manifest} = createShakaPlaybackConfig({contentKind}, () => ({}));
    assert.deepEqual(manifest, {hls: {sequenceMode: true}});
  }
});

test('shows quality selection only for multiple distinct video heights', () => {
  assert.equal(hasMultipleVideoQualities([
    {maxHeight: -1, label: 'Auto'},
    {maxHeight: 720, label: '720p'},
  ]), false);
  assert.equal(hasMultipleVideoQualities([
    {maxHeight: -1, label: 'Auto'},
    {maxHeight: 720, label: '720p'},
    {maxHeight: 720, label: '720p AVC'},
  ]), false);
  assert.equal(hasMultipleVideoQualities([
    {maxHeight: -1, label: 'Auto'},
    {maxHeight: 1080, label: '1080p'},
    {maxHeight: 720, label: '720p'},
  ]), true);
});

test('does not show a generic subtitle for a live channel', () => {
  const header = nativeHeaderPresentation({
    title: 'Widevine DRM',
    channelTitle: 'National Geographic HD',
    subtitle: 'Live',
    artworkUrl: 'https://static.sweet.tv/natgeo.png',
    isLive: true,
  });

  assert.deepEqual(header, {
    visible: true,
    layout: 'channel',
    title: 'National Geographic HD',
    subtitle: '',
    artworkUrl: 'https://static.sweet.tv/natgeo.png',
  });
});

test('shows the programme below a channel title for a recording', () => {
  const header = nativeHeaderPresentation({
    title: 'Discovery recording',
    channelTitle: 'Discovery Channel HD',
    programmeTitle: 'Gold Rush',
    isRecording: true,
  });

  assert.equal(header.layout, 'channel');
  assert.equal(header.title, 'Discovery Channel HD');
  assert.equal(header.subtitle, 'Gold Rush');
});

test('keeps a secondary line only for series', () => {
  const movie = nativeHeaderPresentation({
    title: 'Guardians of the Galaxy Vol. 3',
    subtitle: 'Widevine DRM',
    isMovie: true,
  });
  const series = nativeHeaderPresentation({
    title: 'Miraculous: Tales of Ladybug & Cat Noir',
    subtitle: 'Season 1, Episode 1',
    isSeries: true,
  });

  assert.equal(movie.subtitle, '');
  assert.equal(series.subtitle, 'Season 1, Episode 1');
});

test('uses a channel title when a live payload has no media title', () => {
  const header = nativeHeaderPresentation({
    channelTitle: 'TVN',
    isLive: true,
  });

  assert.equal(header.visible, true);
  assert.equal(header.title, 'TVN');
  assert.equal(header.layout, 'channel');
});

test('keeps native artwork metadata but removes duplicated native copy', () => {
  const metadata = nativeOverlayMetadata({
    title: 'National Geographic HD',
    subtitle: 'Widevine DRM',
    images: [{url: 'https://static.sweet.tv/natgeo.png'}],
    metadataType: 0,
  });

  assert.equal(metadata.title, '');
  assert.equal(metadata.subtitle, '');
  assert.deepEqual(metadata.images, [{url: 'https://static.sweet.tv/natgeo.png'}]);
  assert.equal(metadata.metadataType, 0);
});

test('keeps the native header through the initial WebOS overlay hand-off', () => {
  assert.equal(nativeHeaderVisibilityMode({
    hasPresentation: true,
    overlayVisibility: false,
    initial: true,
  }), 'grace');
  assert.equal(nativeHeaderVisibilityMode({
    hasPresentation: true,
    overlayVisibility: null,
  }), 'grace');
  assert.equal(nativeHeaderVisibilityMode({
    hasPresentation: true,
    overlayVisibility: true,
  }), 'follow');
  assert.equal(nativeHeaderVisibilityMode({
    hasPresentation: true,
    overlayVisibility: false,
  }), 'hide');
  assert.equal(nativeHeaderVisibilityMode({
    hasPresentation: false,
    overlayVisibility: true,
  }), 'hide');
});

test('maps only fully declared CMAF/fMP4 HLS packaging', () => {
  assert.deepEqual(resolveHlsPackaging({
    hlsSegmentFormat: 'fmp4',
    hlsVideoSegmentFormat: 'FMP4',
  }), {
    segmentFormat: 'FMP4',
    videoSegmentFormat: 'FMP4',
  });
  assert.equal(resolveHlsPackaging({hlsSegmentFormat: 'FMP4'}), null);
});

test('maps MPEG-TS packaging and leaves unknown formats for CAF autodetection', () => {
  assert.deepEqual(resolveHlsPackaging({
    hlsSegmentFormat: 'TS',
    hlsVideoSegmentFormat: 'MPEG2_TS',
  }), {
    segmentFormat: 'TS',
    videoSegmentFormat: 'MPEG2_TS',
  });
  assert.equal(resolveHlsPackaging({
    hlsSegmentFormat: 'TS',
    hlsVideoSegmentFormat: 'FMP4',
  }), null);
});

test('accepts shared sender subtitle appearance presets', () => {
  assert.deepEqual(resolveSubtitleAppearance({
    size: 'large',
    style: 'contrast',
  }), {
    size: 'large',
    style: 'contrast',
  });
});

test('rejects incomplete or unknown sender subtitle appearance presets', () => {
  assert.equal(resolveSubtitleAppearance({size: 'large'}), null);
  assert.equal(resolveSubtitleAppearance({
    size: 'extra-large',
    style: 'contrast',
  }), null);
  assert.equal(resolveSubtitleAppearance({
    size: 'medium',
    style: 'transparent',
  }), null);
});

test('notifies the sender only for a natural series or recording end', () => {
  const naturalEnd = {
    endedReason: 'end-of-stream',
    endOfStreamReason: 'end-of-stream',
    hasPresentation: true,
  };

  assert.equal(shouldNotifyPlaybackEnded({
    ...naturalEnd,
    isSeries: true,
  }), true);
  assert.equal(shouldNotifyPlaybackEnded({
    ...naturalEnd,
    isRecording: true,
  }), true);
  assert.equal(shouldNotifyPlaybackEnded({
    ...naturalEnd,
    isSeries: true,
    hasPlaybackError: true,
  }), false);
  assert.equal(shouldNotifyPlaybackEnded({
    ...naturalEnd,
    isSeries: true,
    replacementLoadActive: true,
  }), false);
  assert.equal(shouldNotifyPlaybackEnded({
    ...naturalEnd,
    isSeries: true,
    presentationStartTerminal: true,
  }), false);
  assert.equal(shouldNotifyPlaybackEnded({
    ...naturalEnd,
    endedReason: 'stopped',
    isSeries: true,
  }), false);
  assert.equal(shouldNotifyPlaybackEnded({
    ...naturalEnd,
    isSeries: false,
    isRecording: false,
  }), false);
});
