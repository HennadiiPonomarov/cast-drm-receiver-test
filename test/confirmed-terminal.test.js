const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../receiver.js'), 'utf8');
const runtime = fs.readFileSync(require.resolve('../experiments/hls-movie/runtime.js'), 'utf8');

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
