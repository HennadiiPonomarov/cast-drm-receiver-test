// Only fetch the DASH engine when the sender actually supplies DASH media.
(() => {
  let pending;
  function library() {
    if (window.dashjs) return Promise.resolve(window.dashjs);
    if (!pending) pending = new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.src = 'experiments/dash/dash-5.3.0.min.js';
      script.integrity = 'sha384-DzHBA9XMxUXbMQ/1HTgZDARwOr5kL906Bd4tzoqo5oknMxbwzufrtl74xB7Ke43s';
      script.onload = () => window.dashjs ? resolve(window.dashjs) : reject(Error());
      script.onerror = () => reject(Error());
      document.head.append(script);
    }).catch(e => { pending = null; throw e; });
    return pending;
  }
  window.createSweetDash = ({video,url,data,live,autoplay,start,onError,onTracks}) => {
    let player, ready=false, closed=false;
    const abort = new AbortController();
    const list = type => ready ? player.getTracksFor(type) || [] : [];
    const tracks = type => list(type).map(t=>({lang:t.lang,name:t.labels?.[0]?.text || t.lang || ''}));
    function quality(height) {
      if (!ready) return false;
      const auto = !(height > 0);
      const reps = player.getRepresentationsByType('video');
      const rep = reps.find(r=>r.height === height);
      if (!auto && !rep) return false;
      player.updateSettings({streaming:{abr:{autoSwitchBitrate:{video:auto}}}});
      if (rep && !auto) player.setRepresentationForTypeById('video',rep.id);
      return true;
    }
    return {
      dash:true, quality,
      get audioTracks(){return tracks('audio');}, get subtitleTracks(){return tracks('text');},
      get audioTrack(){return ready ? list('audio').findIndex(t=>t.id===player.getCurrentTrackFor('audio')?.id) : -1;},
      set audioTrack(n){const t=list('audio')[n]; if(t) player.setCurrentTrack(t);},
      get subtitleTrack(){return ready ? player.getCurrentTextTrackIndex() : -1;},
      set subtitleTrack(n){if(ready) player.setTextTrack(n);},
      destroy(){closed=true; ready=false; abort.abort(); player?.reset();},
      async start(){
        let stage='DASH_LIBRARY_UNAVAILABLE';
        try {
          const lib=await library(); if(closed) return;
          stage='DASH_INIT_FAILED';
          player=lib.MediaPlayer().create();
          player.on(lib.MediaPlayer.events.ERROR,e=>{
            if(!closed) onError('DASH_ERROR_'+(Number(e?.error?.code)||'UNKNOWN'));
          });
          player.on(lib.MediaPlayer.events.STREAM_INITIALIZED,()=>{
            if(closed) return;
            const first=!ready; ready=true;
            if(first) {
              quality(data.maxHeight);
              if(Number.isInteger(data.selectedAudioId)) this.audioTrack=data.selectedAudioId;
              if(Number.isInteger(data.selectedSubtitleId)) this.subtitleTrack=data.selectedSubtitleId;
            }
            onTracks();
          });
          video.autoplay=autoplay;
          player.initialize(video,undefined,autoplay);
          if(closed) return;
          if(data.licenseUrl){
            const protection={serverURL:data.licenseUrl};
            if(data.certificateUrl){
              stage='DASH_CERTIFICATE_FAILED';
              const resp=await fetch(data.certificateUrl,{signal:abort.signal,credentials:'omit'});
              if(!resp.ok) throw Error();
              const bytes=new Uint8Array(await resp.arrayBuffer());
              if(closed) return;
              if(!bytes.length || bytes.length>65536) throw Error();
              protection.serverCertificate=btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''));
            }
            player.setProtectionData({'com.widevine.alpha':protection});
          }
          stage='DASH_LOAD_FAILED';
          if(!closed) player.attachSource(url,!live && Number.isFinite(start) && start>=0 ? start : undefined);
        } catch (_) {if(!closed) onError(stage);}
      }
    };
  };
})();
