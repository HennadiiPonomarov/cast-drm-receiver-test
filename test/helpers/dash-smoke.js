// node test/helpers/dash-smoke.js SITE_DIR DIR_WITH_FFMPEG_DASH_STREAM
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
async function main(){
  const site=path.resolve(process.argv[2]), fixtures=path.resolve(process.argv[3]),root=path.resolve(__dirname,'../..');
  const {chromium}=require(require.resolve('playwright-core',{paths:[site]}));
  let scripts=0;
  const server=http.createServer((q,a)=>{
    const u=q.url.split('?')[0];
    if(u==='/') return a.setHeader('content-type','text/html').end('<!doctype html><div id="receiver-player"></div>');
    if(!/^\/(?:experiments\/(?:hls-movie|dash)\/[\w.-]+\.js|stream\.mpd|[\w-]+\.m4s|hls\/[\w.-]+)$/.test(u)) return a.writeHead(404).end();
    const file=u.startsWith('/experiments/')?path.join(root,u):u.startsWith('/hls/')?path.join(site,'output/playwright/hls-mp4-progressive',u.slice(5)):path.join(fixtures,u);
    if(!fs.existsSync(file))return a.writeHead(404).end();
    if(u.endsWith('dash-5.3.0.min.js')) scripts++;
    a.setHeader('content-type',u.endsWith('.js')?'application/javascript':u.endsWith('.mpd')?'application/dash+xml':u.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp4');
    fs.createReadStream(file).pipe(a);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let b;
  try{
    b=await chromium.launch({channel:'chrome',args:['--autoplay-policy=no-user-gesture-required']});
    const p=await b.newPage();
    const errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.goto('http://127.0.0.1:'+server.address().port);
    await p.evaluate(()=>{
      class MockMedia {constructor(){window.media=this;} onStop(){} sendLoadError(){} resetMediaElement(){}}
      window.cast={receiver:{CastReceiverManager:{getInstance:()=>({})},MediaManager:MockMedia}};
    });
    for(const src of ['experiments/hls-movie/hls.sweet-1.7.3.js','experiments/dash/adapter.js','experiments/hls-movie/runtime.js'])
      await p.addScriptTag({url:'/'+src});
    await p.evaluate(()=>{
      const mgr=cast.framework.CastReceiverContext.getInstance().getPlayerManager();
      mgr.setMessageInterceptor('LOAD',x=>x);
      mgr.addEventListener('ERROR',e=>window.failure=e.reason);
      window.v=document.querySelector('#receiver-player').getMediaElement();
      v.muted=true;
    });
    for(const [format,url,start,width] of [['HLS','/hls/avc.m3u8',0,640],['DASH','/stream.mpd',2,320],['HLS','/hls/avc.m3u8',0,640]]){
      await p.evaluate(([format,url,start])=>{
        window.failure=null;
        const request={currentTime:start,autoplay:true,media:{contentUrl:location.origin+url,streamType:'BUFFERED',
          customData:{sweetPlayback:{manifestType:format,contentKind:'movie',selectedSubtitleId:-1}}}};
        media.onLoad({data:request});
      },[format,url,start]);
      await p.waitForFunction(([start,width])=>window.failure || (!v.paused && v.videoWidth===width && v.readyState>=2 && v.currentTime>start+.25 && v.currentTime<start+2),[start,width],{timeout:17000});
      const result=await p.evaluate(()=>({error:window.failure,seconds:v.currentTime,width:v.videoWidth}));
      assert.equal(result.error,null); console.log(format,result);
      if(format==='DASH')assert.equal(scripts,1);
      if(format==='HLS' && scripts===0)assert.equal(await p.evaluate(()=>typeof window.dashjs),'undefined');
    }
    assert.equal(scripts,1);assert.deepEqual(errors,[]);
  }finally{await b?.close();server.closeAllConnections();server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
