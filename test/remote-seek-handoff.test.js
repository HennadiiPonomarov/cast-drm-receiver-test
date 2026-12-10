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
    navigator: {userAgent: ''}, handledNavigationKeys: new Set(), consumeRemoteKey(e) { e.handled = true; },
    suppressBackKeyUp: false, suppressStopKeyUp: false, showNativeMetadataHeader() {},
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
    part('const physicalKey =', "window.addEventListener('blur'"),
    part('function handleReceiverKey(event)', '// Some TV remotes generate pointer clicks'),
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

test('end card ignores transport navigation and stale sender scrub holds', () => {
  const f = fixture();
  f.env.playbackEnded = true;
  for (const key of ['Enter','ArrowLeft','ArrowUp','ArrowRight','ArrowDown']) {
    const event = {key};
    f.env.handleReceiverKey(event);
    assert.equal(event.handled,true);
    f.env.handleReceiverKeyUp({key});
  }
  f.hold(true); f.tick(3200); f.hold(false); f.tick(7000);
  assert.deepEqual(f.seeks,[]); assert.deepEqual(f.transport,[]);
});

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

test('named Play and Pause are idempotent and do not interrupt a scrub to start transport early', () => {
  const f = fixture();
  f.key('MediaPlay'); f.key('MediaPlay'); assert.deepEqual(f.transport, []);
  f.env.previewRemoteSeek(1); f.tick(16);
  f.key('MediaPause'); f.key('MediaPause'); f.tick(2600);
  assert.deepEqual(f.transport, ['pause']); assert.equal(f.state().paused, true);
  f.env.previewRemoteSeek(1); f.tick(16);
  f.key('MediaPlay'); f.key('MediaPlay'); assert.equal(f.state().paused, true);
  f.tick(2600); assert.deepEqual(f.transport, ['pause', 'play']); assert.equal(f.state().paused, false);
  const fromCode = {key: 'Unidentified', code: 'MediaPause'};
  f.env.handleReceiverKey(fromCode); assert.equal(fromCode.handled, true); assert.equal(f.state().paused, true);
  f.env.handleReceiverKeyUp(fromCode);
  f.key('Play'); f.key('Pause'); assert.deepEqual(f.transport, ['pause', 'play', 'pause', 'play', 'pause']);
});

test('Samsung numeric media codes are paired on keyup; Android or unknown raw 19 remains DPAD_UP', () => {
  const f = fixture();
  const event = code => ({key: 'Unidentified', code: 'Unidentified', keyCode: code});
  f.env.navigator.userAgent = 'Mozilla/5.0 (SMART-TV; Linux; Tizen 7.0)';
  const fn = (kind, e) => { f.env[kind](e); return e.handled === true; };
  const down = e => fn('handleReceiverKey', e), up = e => fn('handleReceiverKeyUp', e);
  assert.ok(down(event(19))); assert.ok(f.state().paused);
  assert.ok(down(event(415))); assert.equal(f.state().paused, false);
  assert.ok(up(event(19))); assert.ok(up(event(415))); assert.equal(up(event(19)), false);
  assert.ok(down(event(10252))); assert.ok(f.state().paused);
  assert.ok(down({...event(10252), repeat: true})); assert.ok(f.state().paused); assert.ok(up(event(10252)));
  assert.ok(down(event(415)));
  assert.equal(core.remotePlaybackCommand('ArrowUp', '', 19, f.env.navigator.userAgent), null);
  for (const ua of ['Web0S; Linux/SmartTV', 'webOS.TV-2024']) {
    assert.equal(core.remotePlaybackCommand('Unidentified', '', 19, ua), 'pause');
  }
  for (const ua of ['Android TV', '', 'Android WebOS-Test']) {
    assert.equal(core.remotePlaybackCommand('Unidentified', '', 19, ua), null);
    f.env.navigator.userAgent = ua;
    f.env.timelineIsFocusable = () => true;
    assert.ok(down(event(19))); assert.equal(f.state().paused, false); assert.ok(up(event(19)));
  }
  f.env.usesCustomControls = () => false;
  assert.equal(down(event(415)), false); assert.equal(up(event(415)), false);
});

test('raw Android TV transport codes preserve absolute commands, seek direction and key releases', () => {
  const f = fixture();
  // Use an explicit platform signal even if the device's UA is generic.
  f.env.navigator = {userAgent: 'CrKey', userAgentData: {platform: 'Android'}};
  const press = (keyCode, repeat = false) => {
    const e = {key: 'Unidentified', code: 'Unidentified', keyCode, repeat};
    f.env.handleReceiverKey(e); assert.equal(e.handled, true);
  };
  const release = keyCode => {
    const e = {key: 'Unidentified', keyCode};
    f.env.handleReceiverKeyUp(e); assert.equal(e.handled, true);
  };
  press(85); press(85, true); release(85); assert.equal(f.state().paused, true);
  press(126); release(126); press(126); release(126); assert.equal(f.state().paused, false);
  press(127); release(127); press(127); release(127); assert.equal(f.state().paused, true);
  assert.deepEqual(f.transport, ['pause', 'play', 'pause']);
  press(89); release(89); f.tick(3000); assert.deepEqual(f.seeks, [90]);
  // Let the prior settle window expire in this harness without media-time ticks.
  f.tick(3500);
  press(90); release(90); f.tick(3000); assert.deepEqual(f.seeks, [90, 120]);
  let stops = 0; f.env.stopPlaybackFromRemote = () => { stops++; };
  press(86); press(86, true); release(86); assert.equal(stops, 1);
});

test('desktop letters, function keys, modifiers, IME and unclassified Cast/CEC codes are not remote commands', () => {
  for (const ua of ['Android TV', 'Chromecast CrKey', 'Desktop']) {
    const f = fixture(); f.env.navigator.userAgent = ua;
    f.env.stopPlaybackFromRemote = () => assert.fail('an ordinary V must not stop the receiver');
    let active = false; f.env.showPause = () => { active = true; };
    const cases = [
      ...['B','U','V','Y','Z'].map(c => ({key: c.toLowerCase(), code: 'Key' + c, keyCode: c.charCodeAt(0)})),
      {key: 'F15', code: 'F15', keyCode: 126}, {key: 'F16', code: 'F16', keyCode: 127},
      {key: 'Unidentified', code: 'KeyV', keyCode: 86},
      {key: 'Unidentified', code: 'Unidentified', keyIdentifier: 'U+0056', keyCode: 86},
      {keyCode: 86, ctrlKey: true}, {keyCode: 85, metaKey: true},
      {keyCode: 89, isComposing: true}, {keyCode: 90, target: {isContentEditable: true}},
    ];
    if (ua !== 'Android TV') cases.push(...[66, 85, 86, 89, 90, 126, 127].map(keyCode => ({keyCode})));
    for (const e of cases) {
      f.env.handleReceiverKey(e); assert.notEqual(e.handled, true, JSON.stringify(e));
      f.env.handleReceiverKeyUp(e); assert.notEqual(e.handled, true);
    }
    assert.equal(active, false); assert.deepEqual(f.transport, []); assert.deepEqual(f.seeks, []);
  }
});

test('generic Cast accepts named CEC-derived actions when delivered; Android center/enter and D-pad remain available', () => {
  const f = fixture(); f.env.navigator.userAgent = 'Chromecast CrKey';
  f.key('MediaPause'); assert.equal(f.state().paused, true);
  f.key('MediaFastForward'); f.tick(2600); assert.deepEqual(f.seeks, [150]);
  for (const code of [23, 66]) {
    const d = fixture(); d.env.navigator.userAgent = 'Android TV';
    const key = () => { const e = {key: 'Unidentified', keyCode: code}; d.env.handleReceiverKey(e); assert.ok(e.handled); };
    key(); assert.deepEqual(d.transport, []); key(); assert.deepEqual(d.transport, ['pause']);
  }
  const d = fixture(); d.env.navigator.userAgent = 'Android TV';
  d.env.timelineIsFocusable = () => true;
  for (const code of [19, 20, 21, 22]) {
    d.env.controlsFocusArea = 'timeline';
    const e = {key: 'Unidentified', keyCode: code}; d.env.handleReceiverKey(e); assert.ok(e.handled);
  }
  assert.ok(d.env.seekCommitTimer !== null); // left/right on the timeline still seek
});
