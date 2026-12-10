const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const core = require('../receiver-core.js');
const source = fs.readFileSync(require.resolve('../receiver.js'), 'utf8');

function section(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i + 1);
  assert.ok(i >= 0 && j > i, 'receiver fixture section: ' + start);
  return source.slice(i, j);
}

// Use the real key, scrub/commit and response handlers; fake only Cast, UI and time.
// Times in this harness are deliberately small and asymmetric so a clipped
// current-stream position can never be mistaken for an adjacent-program offset.
function fixture({position = 12, paused = false, focus = 'timeline', control = 'play',
  presentation = {}, range = {start: 0, end: 100}} = {}) {
  const epoch = 1800000000;
  let time = 0, seq = 0, onMessage, onLoad;
  const timers = new Map(), seeks = [], messages = [];
  function later(fn, delay) {
    timers.set(++seq, {time: time + delay, fn});
    return seq;
  }
  function tick(delta) {
    const end = time + delta;
    for (;;) {
      const next = [...timers.entries()].sort((a,b) => a[1].time - b[1].time)[0];
      if (!next || next[1].time > end) break;
      timers.delete(next[0]); time = next[1].time; next[1].fn();
    }
    time = end;
  }
  const no = () => {};
  const manager = {getCurrentTimeSec: () => position, getPlayerState: () => paused ? 'PAUSED' : 'PLAYING',
    getDurationSec: () => range.end, seek: p => {seeks.push(p); position = p;},
    pause: () => {paused = true;}, play: () => {paused = false;},
    setMessageInterceptor: (_, fn) => {onLoad = fn;}};
  const env = {
    receiverCore: core, playerManager: manager, context: {addCustomMessageListener: (_,fn) => {onMessage = fn;}},
    cast: {framework: {messages: {PlayerState: {PAUSED: 'PAUSED', PLAYING: 'PLAYING', BUFFERING: 'BUFFERING'},
      MessageType:{LOAD:'LOAD'},StreamType:{BUFFERED:'BUFFERED'}}}}, sweetPlaybackData: data => data || {},
    currentPresentation: {contentKind: 'recording', contentKey: 'channel:7:archive:22', loadId: 99,
      isRecording: true, isLive: false, programmeStart: epoch-200, programmeEnd: epoch-100,
      supportsRecordingBoundarySeek: true, ...presentation},
    Date: class extends Date {static now() {return epoch * 1000 + time;}},
    setTimeout: later, clearTimeout: id => timers.delete(id), requestAnimationFrame: fn => later(fn, 16),
    cancelAnimationFrame: id => timers.delete(id), TRACKS_CHANNEL: 'tracks',
    receiverSeekWindow: () => range, usesCustomControls: () => true, controlsAreVisible: () => true,
    isOptionsVisible: () => false, showPause: no, showSeekPreview: no, hideSeekPreview: no,
    scheduleControlsHide: no, updatePauseProgress: no, scheduleTrackSelectionRestore: no,
    sendReceiverMessage: m => {messages.push(m);},
    messageMatchesCurrentContent: m => core.messageMatchesPlayback(m, env.currentPresentation),
    CONTROL_ORDER: ['rewind', 'play', 'forward'], focusedControlName: () => control,
    setControlsFocus: (area,idx) => {env.controlsFocusArea=area; if (idx!=null) control=env.CONTROL_ORDER[idx];},
    usesNativeControls: () => false, handledNavigationKeys: new Set(), navigator: {userAgent: ''},
    consumeRemoteKey: no, playbackPaused: paused, playbackEnded: false, playbackHasError: false,
    playbackStopped: false, controlsFocusArea: focus, controlsGeneration: 1, scrubHoldTimer: null,
    scrubReleaseTimer: null, senderSeekObserved: false,
  };
  vm.createContext(env);
  vm.runInContext([
    section('const SEEK_COMMIT_DELAY_MS', 'const PRESENTATION_START_TERMINAL_GUARD_MS'),
    section('let pendingSeek =', 'let timelineBoundsCache'),
    section('function clearTimer(', 'function formatTime('),
    section('const scrubPause =', 'let controlsGeneration'),
    section('function activateFocusedControl()', 'function consumeRemoteKey('),
    section('const physicalKey =', "window.addEventListener('blur'"),
    section('function handleReceiverKey(event)', '// Some TV remotes generate pointer clicks'),
    section('context.addCustomMessageListener(TRACKS_CHANNEL', '\n});') + '\n});',
    section('playerManager.setMessageInterceptor(cast.framework.messages.MessageType.LOAD,',
      '  setReceiverUiLanguage(hasOwn(mediaSettings') + 'return loadRequest; });',
  ].join('\n'), env);
  return {
    tick, seeks, state: () => ({paused, position}), requests: () => messages.filter(m => m.type === 'recording-boundary-seek'),
    key: (key, repeat=false) => env.handleReceiverKey({key,repeat}),
    reply: (req, accepted, overrides={}) => onMessage({data:{type:'recording-boundary-seek-result',
      contentKey:req.contentKey, loadId:req.loadId, requestId:req.requestId, accepted, ...overrides}}),
    carry: data => env.takeRecordingBoundaryStart(data),
    loadAutoplay: (id, autoplay) => onLoad({autoplay,media:{customData:{isRecording:true,
      contentKey:'channel:7:archive:21',recordingBoundaryRequestId:id}}}).autoplay,
    replace: (key, offset) => {
      env.clearRecordingBoundarySeek();
      env.currentPresentation = {contentKey:key,loadId:100,isRecording:true,boundaryStartFromEndMs:offset};
    },
    duration: (seconds, loading=false) => {
      manager.isLoadingTracks = () => loading; manager.getDurationSec = () => seconds;
      env.applyRecordingBoundaryStart();
    },
  };
}

test('recording boundary: both timeline arrows and focused ±30 controls carry the overrun and real pause intent', () => {
  for (const [direction, pos, offset] of [[-1,12,18],[1,91,21]]) {
    for (const focus of ['timeline','actions']) for (const paused of [true,false]) {
      const f=fixture({position:pos, paused, focus, control: direction < 0 ? 'rewind' : 'forward'});
      f.key(focus==='actions' ? 'Enter' : direction < 0 ? 'ArrowLeft' : 'ArrowRight');
      f.tick(2499); assert.deepEqual(f.requests(),[]);
      f.tick(1);
      assert.equal(f.requests().length,1, `${focus}: ${direction}`);
      const [r]=f.requests();
      assert.equal(r.direction,direction); assert.equal(r.offsetMs,offset*1000);
      assert.equal(r.positionMs,pos*1000); assert.equal(r.durationMs,100000);
      assert.equal(r.contentKey,'channel:7:archive:22'); assert.equal(r.loadId,99);
      assert.equal(typeof r.requestId,'string'); assert.ok(r.requestId);
      assert.equal(r.paused,paused); assert.deepEqual(f.seeks,[]);
    }
  }
});

test('held remote key accumulates overflow, sends once and ignores repeats during handoff', () => {
  const f=fixture({position:91});
  f.key('MediaFastForward'); f.tick(100); f.key('MediaFastForward',true);
  f.tick(2499); assert.equal(f.requests().length,0); f.tick(1);
  assert.equal(f.requests().length,1); assert.equal(f.requests()[0].offsetMs,51000);
  f.key('MediaFastForward',true); f.tick(2600);
  assert.equal(f.requests().length,1); assert.deepEqual(f.seeks,[]);
});

test('an outward step landing exactly on either programme boundary carries zero overflow', () => {
  for (const [pos,key,direction] of [[30,'ArrowLeft',-1],[70,'ArrowRight',1]]) {
    const f=fixture({position:pos}); f.key(key); f.tick(2500);
    const [r]=f.requests(); assert.ok(r,key); assert.equal(r.offsetMs,0);
    assert.equal(r.direction,direction); assert.deepEqual(f.seeks,[]);
  }
});

test('previous EPG LOAD seeks once against its own finite media duration, never its schedule or old duration', () => {
  for (const [position,offset,expected] of [[12,18000,119.875],[29.75,250,137.625],[30,0,136.875]]) {
    const f=fixture({position});
    f.key('MediaRewind'); f.tick(2500); const [r]=f.requests(); assert.ok(r);
    const data={isRecording:true,contentKey:'channel:7:archive:21',recordingBoundaryRequestId:r.requestId,
      recordingBoundaryStartOffsetFromEndMs:offset};
    assert.equal(f.carry({...data,recordingBoundaryRequestId:'unrelated'}),null);
    assert.equal(f.carry({...data,contentKey:r.contentKey}),null);
    assert.equal(f.carry({...data,recordingBoundaryStartOffsetFromEndMs:offset+1000}),null);
    const selected=f.carry(data); assert.equal(selected,offset);
    f.replace(data.contentKey,selected);
    f.duration(240,true); f.duration(NaN); assert.deepEqual(f.seeks,[]);
    f.duration(137.875); f.duration(138); assert.deepEqual(f.seeks,[expected]);
  }
});

test('reversing a pending crossing returns to the current recording, not its clipped edge', () => {
  const f=fixture({position:91});
  f.key('ArrowRight'); f.tick(100); f.key('ArrowLeft'); f.tick(2500);
  assert.deepEqual(f.requests(),[]); assert.equal(f.state().position,91);
  assert.ok(f.seeks.every(position => position === 91));
});

test('missing adjacent EPG entry or sender timeout restores the old position and pause intent without seeking to EOS', () => {
  for (const paused of [true,false]) for (const mode of ['denied','timeout']) {
    const f=fixture({position:91,paused});
    f.key('ArrowRight'); f.tick(2500);
    const [r]=f.requests(); assert.ok(r);
    if (mode==='denied') {
      f.reply(r,false,{loadId:98});
      assert.equal(f.state().paused,true); // old LOAD may not undo the current technical pause
      f.reply(r,false); f.reply(r,false); // idempotent
    } else f.tick(8100);
    assert.deepEqual(f.state(),{position:91,paused});
    assert.deepEqual(f.seeks,[]); assert.equal(f.requests().length,1);
  }
});

test('accepted request waits for the adjacent LOAD and cannot be mistaken for successful playback', () => {
  const f=fixture({position:12});
  f.key('MediaRewind'); f.tick(2500); const [r]=f.requests(); assert.ok(r);
  f.reply(r,true); f.tick(8100);
  assert.deepEqual(f.state(),{position:12,paused:true});
  f.key('MediaRewind',true); f.tick(7100);
  assert.deepEqual(f.state(),{position:12,paused:false});
  assert.equal(f.requests().length,1); assert.deepEqual(f.seeks,[]);
});

test('a late explicit Play/Pause applies to the matching next LOAD only', () => {
  for (const originallyPaused of [true,false]) {
    const f=fixture({position:12,paused:originallyPaused}); f.key('MediaRewind'); f.tick(2500);
    const [r]=f.requests(); assert.ok(r);
    f.key(originallyPaused ? 'MediaPlay' : 'MediaPause');
    assert.equal(f.loadAutoplay('not-our-handoff',!originallyPaused),!originallyPaused);
    assert.equal(f.loadAutoplay(r.requestId,!originallyPaused),originallyPaused);
  }
});

test('movies, senders without boundary opt-in and interior seeks retain ordinary local seeking', () => {
  for (const [presentation,position,expected] of [
    [{isRecording:false, isMovie:true, contentKind:'movie'},91,100],
    [{supportsRecordingBoundarySeek:undefined},91,100],
    [{},40,70],
  ]) {
    const f=fixture({position,presentation});
    f.key('ArrowRight'); f.tick(2500);
    assert.deepEqual(f.requests(),[]); assert.deepEqual(f.seeks,[expected]);
    assert.equal(f.state().paused,false);
  }
});

test('the start of a sliding media window is not the start of its EPG programme', () => {
  const f=fixture({position:48, range:{start:40,end:80}, presentation:{programmeEnd:1800001000}});
  f.key('ArrowLeft'); f.tick(2500);
  assert.deepEqual(f.requests(),[]); assert.deepEqual(f.seeks,[40]);
});
