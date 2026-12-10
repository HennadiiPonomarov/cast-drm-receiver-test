const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const core = require('../receiver-core.js');
const source = fs.readFileSync(require.resolve('../receiver.js'), 'utf8');
const part = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));

// Run the actual remote/custom-channel and media-request handlers against
// a deterministic clock; only the CAF transport and the visual shell are fake.
function fixture(initiallyPaused = false) {
  let time = 0, id = 0, position = 120, paused = initiallyPaused, bar = false, focus = 'play';
  const timers = new Map(), hooks = {}, seeks = [], relays = [], transport = [];
  const later = (fn, delay) => { timers.set(++id, {at: time + delay, fn}); return id; };
  const tick = delta => {
    const until = time + delta;
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > until) break;
      timers.delete(next[0]); time = next[1].at; next[1].fn();
    }
    time = until;
  };
  const manager = {
    getCurrentTimeSec: () => position, getPlayerState: () => paused ? 'PAUSED' : 'PLAYING',
    seek(p) { position = p; seeks.push(p); }, pause() { paused = true; transport.push('pause'); },
    play() { paused = false; transport.push('play'); },
    addEventListener(event, fn) { hooks[event] = fn; },
  };
  const env = {
    receiverCore: core, playerManager: manager, context: {addCustomMessageListener(ns, fn) { hooks.custom = fn; }},
    cast: {framework: {events: {EventType: {REQUEST_SEEK: 'seek'}},
      messages: {PlayerState: {PAUSED: 'PAUSED', PLAYING: 'PLAYING', BUFFERING: 'BUFFERING'}}}},
    currentPresentation: {contentKey: 'film', loadId: 7}, TRACKS_CHANNEL: 'tracks',
    setTimeout: later, clearTimeout: n => timers.delete(n), requestAnimationFrame: fn => later(fn, 16),
    cancelAnimationFrame: n => timers.delete(n), receiverSeekWindow: () => ({start: 0, end: 1000}),
    usesCustomControls: () => true, controlsAreVisible: () => bar, isOptionsVisible: () => false,
    showPause() { bar = true; }, showSeekPreview() {}, scheduleControlsHide() {}, updatePauseProgress() {},
    scheduleTrackSelectionRestore() {}, sendReceiverMessage(m) { relays.push([time, m]); },
    messageMatchesCurrentContent: m => core.messageMatchesPlayback(m, env.currentPresentation),
    CONTROL_ORDER: ['rewind', 'play', 'forward'], focusedControlName: () => focus,
    setControlsFocus(area, idx) { env.controlsFocusArea = area; focus = env.CONTROL_ORDER[idx] || focus; },
    handledNavigationKeys: new Set(), physicalKey: e => e.key, consumeRemoteKey() {},
    playbackPaused: initiallyPaused, playbackEnded: false, playbackHasError: false, playbackStopped: false,
    controlsFocusArea: 'actions', seekRepeatCount: 0, senderSeekObserved: false,
    console: {...console, warn(message, err) { throw err || Error(message); }},
  };
  for (const name of ['pendingSeek', 'seekPreviewFrame', 'seekCommitTimer', 'senderSeekPreviewTimer',
    'seekSettleTimer', 'seekResetTimer', 'scrubReleaseTimer', 'scrubHoldTimer', 'seekPreviewTimer',
    'pendingThumbnailImage', 'seekPreviewElement', 'previewSeekPosition', 'trackSwitchTimeline']) env[name] = null;
  vm.createContext(env);
  vm.runInContext([
    part('const SEEK_COMMIT_DELAY_MS', 'const PRESENTATION_START_TERMINAL_GUARD_MS'),
    part('function clearTimer(', 'function formatTime('),
    part('const scrubPause =', 'let controlsGeneration'),
    part('function hideSeekPreview()', 'function resetPresentationLayers('),
    part('function activateFocusedControl()', 'function consumeRemoteKey('),
    part('function handleReceiverKey(event)', 'function handleReceiverKeyUp('),
    part('playerManager.addEventListener(cast.framework.events.EventType.REQUEST_SEEK,',
      'context.addCustomMessageListener(TRACKS_CHANNEL'),
    part('context.addCustomMessageListener(TRACKS_CHANNEL', '\n});') + '\n});',
  ].join('\n'), env);
  return {
    env, seeks, relays, transport, tick,
    senderSeek(p) { position = p; hooks.seek({requestData: {currentTime: p}}); },
    hold(held, loadId = 7) { hooks.custom({data: {type: 'scrub-hold', held, contentKey: 'film', loadId}}); },
    key(key, repeat = false) { env.handleReceiverKey({key, repeat}); },
    focus(name) { bar = true; focus = name; env.controlsFocusArea = 'actions'; },
    state: () => ({position, paused}),
  };
}

test('new sender seek wins over a queued remote seek, including its queued animation frame', () => {
  for (const elapsed of [0, 1000, 2499]) {
    const f = fixture();
    f.env.previewRemoteSeek(1); f.tick(elapsed);
    f.senderSeek(600);
    const reported = f.relays.length;
    f.tick(7000);
    assert.deepEqual(f.seeks, []); assert.equal(f.relays.length, reported);
    assert.deepEqual(f.state(), {position: 600, paused: false});
  }
});

test('sender drag acquires a pending TV seek without a play pulse or stale commit', () => {
  for (const initiallyPaused of [false, true]) {
    const f = fixture(initiallyPaused);
    f.env.previewRemoteSeek(1); f.tick(100); f.hold(true); f.tick(3000);
    assert.equal(f.state().paused, true); assert.deepEqual(f.seeks, []);
    assert.deepEqual(f.transport, initiallyPaused ? [] : ['pause']);
    f.senderSeek(600); f.hold(false); f.tick(5000);
    assert.deepEqual(f.state(), {position: 600, paused: initiallyPaused});
  }
});

test('old sender LOAD cannot take over; the existing 1500 ms browser preview survives until commit', () => {
  const f = fixture();
  f.env.previewRemoteSeek(1); f.tick(32); f.hold(true, 6);
  f.tick(2467); assert.deepEqual(f.seeks, []);
  f.tick(1); assert.deepEqual(f.seeks, [150]);
  const times = f.relays.map(([ms, m]) => {
    assert.equal(m.contentKey, 'film'); assert.equal(m.loadId, 7); assert.equal(m.positionMs, 150000);
    return ms;
  });
  assert.ok(times.length >= 2 && times[0] < 100);
  const gaps = [...times.slice(1), 2500].map((t, i) => t - times[i]);
  assert.ok(gaps.every(g => g < 1500));
  f.tick(7000); assert.equal(f.relays.length, times.length);
});

test('explicit toggle during a seek obeys the button state, not the technical pause', () => {
  for (const initiallyPaused of [false, true]) {
    const f = fixture(initiallyPaused);
    f.env.previewRemoteSeek(1); f.tick(100);
    f.key('MediaPlayPause'); f.tick(3000);
    assert.deepEqual(f.seeks, [150]);
    assert.equal(f.state().paused, !initiallyPaused);
  }
});

test('holding OK to reveal controls does not toggle the new focus; only seek actions repeat', () => {
  const f = fixture();
  f.key('Enter'); f.key('Enter', true); f.key('Enter', true);
  assert.deepEqual(f.transport, []);
  f.key('Enter'); f.key('Enter', true); assert.deepEqual(f.transport, ['pause']);
  f.key('MediaPlayPause'); f.key('MediaPlayPause', true);
  assert.deepEqual(f.transport, ['pause', 'play']);
  f.focus('forward'); f.key('Enter'); f.key('Enter', true); f.tick(3000);
  assert.deepEqual(f.seeks, [180]);
});
