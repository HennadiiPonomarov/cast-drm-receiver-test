const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs'),path=require('node:path');
function fixture(){
  const calls=[],events={};
  const sdk={MediaPlayer:Object.assign(()=>({create:()=>({
    initialize:()=>calls.push('initialize'),on:(e,fn)=>events[e]=fn,
    setProtectionData:p=>calls.push(p['com.widevine.alpha'].serverURL),
    attachSource:(url,time)=>calls.push([url,time]),reset:()=>calls.push('reset')
  })}),{events:{STREAM_INITIALIZED:'ready',ERROR:'error'}})};
  const window={dashjs:sdk};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../experiments/dash/adapter.js'),'utf8'),{window,AbortController});
  const create=(live=false)=>window.createSweetDash({video:{},url:'movie.mpd',start:16,live,data:{licenseUrl:'license'},onError:code=>calls.push(code)});
  return {create,calls,events};
}
test('DASH configures Widevine before MPD load; only VOD receives bookmark',async()=>{
  for(const live of [false,true]){
    const {create,calls}=fixture(),p=create(live);await p.start();
    assert.deepEqual(calls,['initialize','license',['movie.mpd',live?undefined:16]]);
  }
});
test('superseded lazy DASH startup never attaches to the reused video',async()=>{
  const {create,calls}=fixture(),p=create(),started=p.start();p.destroy();await started;
  assert.deepEqual(calls,[]);
});
