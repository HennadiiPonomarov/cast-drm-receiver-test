const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const runtime = fs.readFileSync(require.resolve('../experiments/hls-movie/runtime.js'), 'utf8');

function harness(support) {
  let handler, media, reply, seeks = 0;
  const states = {'#receiver-pause':true, '#receiver-options':false};
  const bus = {send(_id,m) { reply = m; }};
  const transport = {
    getCastMessageBus:() => bus,
    addEventListener(_type,fn) {
      if (support === 'throws') throw new Error('Unsupported');
      handler = fn;
    },
  };
  class MediaManager {
    constructor() { media = this; }
    onStop() {}
    onSeek() { seeks++; }
  }
  const sdk = {CastReceiverManager:{getInstance:() => transport},MediaManager,
    CastMessageBus:{MessageType:{JSON:'json'}}};
  if (support !== 'absent') {
    sdk.CastReceiverManager.EventType = {SHOW_MEDIA_CONTROLS:'showmediacontrols'};
    sdk.system = {MediaControlsState:{SHOW:1,HIDE:0}};
  }
  const win = {cast:{receiver:sdk},addEventListener() {}};
  const host = {attachShadow:() => ({append() {}})};
  const document = {querySelector:id => id === '#receiver-player' ? host :
    {classList:{contains:cls => cls === 'visible' && states[id] === true}},
    createElement:() => ({style:{},addEventListener() {}})};
  vm.runInNewContext(runtime,{window:win,document});
  const context = win.cast.framework.CastReceiverContext.getInstance();
  context.addCustomMessageListener('test',() => {});
  return {
    emit: state => handler?.({mediaControlsState:state,url:'PRIVATE',customData:{token:'PRIVATE'}}),
    seek: data => media.onSeek({data}), seeks:() => seeks, states,
    read() { bus.onMessage({senderId:'sender',data:{type:'movie-test-trace-read'}}); return reply.trace; },
  };
}

test('Cast v2 SHOW/HIDE requests record only SWEET layer flags and never change them', () => {
  const h = harness('supported');
  h.emit(1); h.emit('untrusted'); h.emit(undefined);
  assert.equal(h.states['#receiver-pause'],true);
  h.states['#receiver-pause'] = false;
  h.states['#receiver-options'] = true;
  h.emit(0); h.seek({currentTime:23456,token:'PRIVATE'});
  assert.equal(h.states['#receiver-options'],true);
  assert.equal(h.seeks(),1);
  assert.deepEqual(Array.from(h.read(), e => e.label), [
    'SDK_CONTROLS_REQUEST:SHOW:hud=1:menu=0',
    'SDK_CONTROLS_REQUEST:HIDE:hud=0:menu=1',
    'CAST_SEEK_REQUEST:hud=0:menu=1',
  ]);
  for (let n = 0; n < 110; n++) h.emit(n % 2);
  assert.equal(h.read().length,96);
  assert.ok(!JSON.stringify(h.read()).includes('PRIVATE'));
});

test('missing or rejected SDK visibility events do not block transport controls', () => {
  for (const support of ['absent','throws']) {
    const h = harness(support);
    h.emit(1);
    assert.equal(h.read().length,0);
    h.seek({currentTime:0});
    assert.equal(h.seeks(),1);
    assert.equal(h.read().length,1);
  }
});
