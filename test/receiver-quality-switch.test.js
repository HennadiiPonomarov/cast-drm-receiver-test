const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../receiver.js'), 'utf8').replace(/\r/g, '');
const actual = name => {
  const start = source.indexOf('function ' + name + '(');
  assert.notEqual(start, -1);
  return source.slice(start, source.indexOf('\n}', start) + 2);
};

function fixture(initial = 720) {
  let time = 0;
  const messages = [], noop = () => {}, heights = [-1, 720, 480, 360];
  const env = {
    currentPresentation: {contentKey: 'film', loadId: 11, maxHeight: initial,
      qualityOptions: heights.map(maxHeight => ({maxHeight, label: String(maxHeight)}))},
    controlsGeneration: 1, receiverQualitySwitch: null, pendingControlAfterLoad: null,
    QUALITY_MANUAL_RETRY_MS: Number(source.match(/const QUALITY_MANUAL_RETRY_MS = (\d+)/)[1]),
    menuSection: 'quality', CONTROL_ORDER: ['play', 'quality'], showControlsOnNextPlayback: true,
    Date: {now: () => time}, playbackHasError: false, playbackEnded: false,
    cast: {framework: {messages: {PlayerState: {PLAYING: 'PLAYING', PAUSED: 'PAUSED'}}}},
    playerManager: {getPlayerState: () => 'PLAYING', getCurrentTimeSec: () => 10 + time},
    activeTrackSelection: () => ({audioId: 2, subtitleId: 3}), heldTrackTimeline: () => null,
    rememberTrackTimeline: noop, closeOptionsAndRestoreFocus: noop, updateControlAvailability: noop,
    setControlsFocus: noop, showPause: noop, controlElementFor: () => ({hidden: false}),
    translate: k => k, updateControlLabels: noop, isOptionsVisible: () => false,
    sendReceiverMessage: m => messages.push({...m}),
  };
  vm.createContext(env);
  vm.runInContext(['hasOwn','normalizedMaxHeight','normalizedQualityOptions','optionItems','isSelectableOption',
    'applySelectedOption','requestReceiverQuality','observeReceiverQualityLoad','confirmLocalQualityLoad',
    'acknowledgeReceiverQuality','restorePendingControlAfterLoad','resendReceiverQualityComplete',
    'applyQualityCatalog'].map(actual).join('\n'), env);
  return {
    env, messages, requests: () => messages.filter(m => m.type === 'quality-request').map(m => m.maxHeight),
    tick: delta => { time += delta; }, selected: () => env.optionItems().find(item => item.selected)?.id,
    choose(h) { env.menuSelection = env.optionItems().findIndex(item => item.id === h); env.applySelectedOption(); },
    load(h, id = 12, key = 'film', tagged = true) {
      env.currentPresentation = {...env.currentPresentation, contentKey:key, loadId:id, maxHeight:h};
      env.observeReceiverQualityLoad({maxHeight:h, qualityReplacement:tagged});
      if (env.pendingControlAfterLoad?.contentKey === key) env.pendingControlAfterLoad.loadObserved = true;
    },
    ack(h = 480, id = 12, key = 'film') { env.acknowledgeReceiverQuality({maxHeight:h, loadId:id, contentKey:key}); },
  };
}

test('selecting confirmed height or Auto does not request another LOAD', () => {
  for (const height of [720, -1]) {
    const f = fixture(height); f.choose(height); assert.deepEqual(f.requests(), []);
  }
});

test('remote quality and Auto use the active player without reloading or accepting a stale catalog', () => {
  const f = fixture();
  f.env.playerManager.trySwitchQuality = () => true;
  f.choose(360);
  f.env.applyQualityCatalog({loadId:11, maxHeight:720, options:f.env.currentPresentation.qualityOptions});
  assert.equal(f.selected(), 360);
  f.choose(-1);
  assert.equal(f.selected(), -1);
  assert.deepEqual(f.messages.map(m => [m.type,m.loadId,m.maxHeight]),
    [['quality-switched',11,360], ['quality-switched',11,-1]]);
});

test('coalesces rapid changes and waits for matching receiver and sender confirmations', () => {
  const f = fixture();
  f.choose(480); f.choose(-1); f.choose(360);
  assert.deepEqual(f.requests(), [480]); assert.equal(f.selected(), 720);
  f.ack(); f.load(480); f.ack(); assert.equal(f.selected(), 720);
  f.env.restorePendingControlAfterLoad(true); // PLAYING can restore focus before LOAD_COMPLETE.
  f.env.applyQualityCatalog({loadId:12, maxHeight:480, options:f.env.currentPresentation.qualityOptions});
  assert.equal(f.selected(), 720);
  f.env.confirmLocalQualityLoad(); assert.equal(f.selected(), 480);
  f.ack(480,11); f.ack(480,12,'other'); f.ack(360); assert.deepEqual(f.requests(), [480]);
  f.tick(5); f.ack(); f.ack();
  assert.deepEqual(f.requests(), [480, 360]); assert.equal(f.messages[1].loadId, 12);
  assert.equal(f.messages[1].positionMs, 15000);
  f.load(360,13); f.env.confirmLocalQualityLoad(); f.ack(360,13);
  assert.equal(f.selected(), 360); assert.deepEqual(f.requests(), [480, 360]);
});

test('returning to the pending choice does not reload twice; returning to the former choice does', () => {
  for (const latest of [480, 720]) {
    const f = fixture(); f.choose(480); f.choose(360); f.choose(latest);
    f.load(480); f.env.confirmLocalQualityLoad(); f.ack();
    assert.deepEqual(f.requests(), latest === 480 ? [480] : [480,720]);
  }
});

test('unrelated title, same-title restart, unoffered height or failed playback do not replay old requests', () => {
  for (const mode of ['unrelated','restart','unoffered','error','finished','expired']) {
    const f = fixture(); f.choose(480); f.choose(360);
    f.load(480,12,mode === 'unrelated' ? 'other' : 'film',mode !== 'restart'); f.env.confirmLocalQualityLoad();
    if (mode === 'error') f.env.playbackHasError = true;
    if (mode === 'finished') f.env.playbackEnded = true;
    if (mode === 'expired') f.tick(60001);
    if (mode === 'unoffered') f.env.applyQualityCatalog({options:[{maxHeight:480},{maxHeight:720}]});
    f.ack(); assert.deepEqual(f.requests(), [480], mode);
  }
});

test('an ignored request permits a manual retry after five seconds, never retries automatically', () => {
  const f = fixture(); f.choose(480); f.tick(4999); f.choose(360);
  assert.deepEqual(f.requests(), [480]); f.tick(1);
  assert.deepEqual(f.requests(), [480]); f.choose(360); assert.deepEqual(f.requests(), [480,360]);
});

test('slow matching load is not retried, missing sender acknowledgement allows manual recovery', () => {
  const f = fixture(); f.choose(480); f.load(480); f.tick(7000); f.choose(360);
  assert.deepEqual(f.requests(), [480]); f.env.confirmLocalQualityLoad(); f.env.resendReceiverQualityComplete();
  f.env.resendReceiverQualityComplete(); assert.equal(f.messages.filter(m => m.type === 'load-complete').length, 1);
  f.tick(4999); f.choose(360); f.env.confirmLocalQualityLoad(); f.tick(1); f.choose(360);
  assert.deepEqual(f.requests(), [480,360]); f.ack(); assert.deepEqual(f.requests(), [480,360]);
});
