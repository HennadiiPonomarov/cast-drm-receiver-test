const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../receiver.js'), 'utf8');
const runtime = fs.readFileSync(require.resolve('../experiments/hls-movie/runtime.js'), 'utf8');

test('completion shows the finished episode and clears its label for the following movie', () => {
  const noop = () => {};
  const c = {currentPresentation:{isSeries:true,title:'Destination X',subtitle:'1 сезон, 3 епізод'},
    endTitleElement:{},endMetaElement:{},endEpisodeElement:{},endArtworkElement:null,endElement:{},
    resetPresentationLayers:noop,hideLoader:noop,hideTransition:noop,hideIdle:noop,setLayerVisible:noop,translate:k=>k};
  vm.runInNewContext(source.slice(source.indexOf('function showEnd()'),source.indexOf('function parseVttTime(')), c);
  c.showEnd();
  assert.equal(c.endTitleElement.textContent,'Destination X');
  assert.deepEqual(c.endEpisodeElement,{textContent:'1 сезон, 3 епізод',hidden:false});
  assert.equal(c.endMetaElement.textContent,'finished');
  c.currentPresentation = {isMovie:true,title:'Movie'};
  c.showEnd();
  assert.deepEqual(c.endEpisodeElement,{textContent:'',hidden:true});
});

test('only a verified end of the current HLS load bypasses the stale-event guard', () => {
  const finished = [], video = {ended:false, currentTime:101, addEventListener(_, fn) { this.end = fn; }};
  const c = {video, engine:{}, loading:true, currentPresentation:{terminalStatus:{}},
    playbackHasError:false, playbackStopped:false,
    isPresentationStartTerminalEvent:()=>true, isReplacementLoadActive:()=>false,
    cast:{framework:{events:{EndedReason:{END_OF_STREAM:'END_OF_STREAM'}}}},
    finishPresentation:(why, t)=>finished.push([why,t])};
  c.emit = (_, event) => c.handleMediaFinished(event);
  vm.runInNewContext(source.slice(source.indexOf('function handleMediaFinished('),
    source.indexOf('function handleMediaTerminalStatus(')), c);
  vm.runInNewContext(runtime.slice(runtime.indexOf("video.addEventListener('ended'"),
    runtime.indexOf('const defaultStop')), c);
  c.handleMediaFinished({endedReason:'END_OF_STREAM',currentMediaTime:90});
  assert.equal(c.currentPresentation.terminalStatus.earlyEndSeen,true);
  video.ended=true; video.end(); // late notification while the replacement loads
  c.loading=false; video.ended=false; video.end();
  assert.deepEqual(finished,[]);
  video.ended=true; video.end();
  assert.deepEqual(finished,[['END_OF_STREAM',101]]);
});

test('capture the final HLS position before Cast v2 clears the media element, without intercepting its event', () => {
  const capture = [], bubble = [], calls = [];
  const video = {ended: true, currentTime: 987,
    addEventListener(type, fn, options) {
      assert.equal(type, 'ended');
      (options === true || options?.capture ? capture : bubble).push(fn);
    }};
  // The earlier SDK listener is at the same target, non-capturing. On the last
  // queue item its normal reset clears src and calls load(), clearing the clock.
  video.addEventListener('ended', () => {
    calls.push('sdk reset');
    video.ended = false;
    video.currentTime = 0;
  });
  const c = {video, engine: {}, loading: false, emit(type, e) { calls.push([type, e.currentMediaTime]); }};
  vm.runInNewContext(runtime.slice(runtime.indexOf("video.addEventListener('ended'"),
    runtime.indexOf('const defaultStop')), c);
  for (const fn of [...capture, ...bubble]) fn();
  assert.deepEqual(calls, [['MEDIA_FINISHED', 987], 'sdk reset']);
});

test('a confirmed Cast STOP during startup clears presentation, ambiguous notifications do not', () => {
  let count=0, stop;
  const c={cast:{framework:{events:{EventType:{REQUEST_STOP:'stop'}}}},
    playerManager:{addEventListener:(_,fn)=>{stop=fn;}},
    enterStoppedState:()=>count++,isReplacementLoadActive:()=>false,isPresentationStartTerminalEvent:()=>true};
  vm.runInNewContext(source.slice(source.indexOf('playerManager.addEventListener(cast.framework.events.EventType.REQUEST_STOP,'),
    source.indexOf('playerManager.addEventListener(cast.framework.events.EventType.BUFFERING,')),c);
  stop({});
  assert.equal(count,0);
  stop({confirmedTransportStop:true});
  assert.equal(count,1);
});

test('a finished archive shows the completion card once even without a next sender LOAD', () => {
  const c = {cast:{framework:{events:{EndedReason:{END_OF_STREAM:'EOS'}}}},
    receiverCore:require('../receiver-core.js'), currentPresentation:{contentKey:'channel:1:123',loadId:7,isRecording:true},
    playbackHasError:false, playbackEnded:false, messages:[], cards:0, stops:0};
  c.sendReceiverMessage = m => c.messages.push(m);
  c.showEnd = () => c.cards++;
  c.enterStoppedState = () => c.stops++;
  vm.runInNewContext(source.slice(source.indexOf('function finishPresentation('),
    source.indexOf('playerManager.addEventListener(cast.framework.events.EventType.REQUEST_STOP,')), c);
  c.finishPresentation('EOS', 1234);
  c.finishPresentation('EOS', 0); // SDK's later notification after clearing the clock
  assert.equal(c.playbackEnded, true);
  assert.equal(c.cards, 1);
  assert.equal(c.stops, 0);
  assert.equal(c.messages.length, 1);
  assert.deepEqual({...c.messages[0]}, {type:'playback-ended', contentKey:'channel:1:123', loadId:7, positionMs:1234000});

  for (const [presentation, reason, error] of [[{isLive:true}, 'EOS', false], [{isRecording:true}, 'STOP', false],
    [{isRecording:true}, 'EOS', true]]) {
    c.currentPresentation = presentation; c.playbackHasError = error;
    c.finishPresentation(reason, 10);
  }
  assert.equal(c.cards, 1);
  assert.equal(c.messages.length, 1);
  assert.equal(c.stops, 3);
});
