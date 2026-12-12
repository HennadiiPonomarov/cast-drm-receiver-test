// Only fetch the DASH engine when the sender actually supplies DASH media.
(() => {
  let pending;
  function library() {
    if (window.dashjs) return Promise.resolve(window.dashjs);
    if (!pending) pending = new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.src = 'experiments/dash/dash-5.3.0.min.js';
      script.integrity = 'sha384-DzHBA9XMxUXbMQ/1HTgZDARwOr5kL906Bd4tzoqo5oknMxbwzufrtl74xB7Ke43s';
      let done=false;
      const finish=ok=>{
        if(done) return;
        done=true; clearTimeout(timer);
        script.onerror=script.onload=null;
        if(ok && window.dashjs) resolve(window.dashjs);
        else { script.remove(); reject(Error()); }
      };
      const timer=setTimeout(()=>finish(false),12000); // before the player's 45s startup deadline
      script.onload=()=>finish(true); script.onerror=()=>finish(false);
      try { document.head.append(script); } catch (_) { finish(false); }
    }).catch(e => { pending = null; throw e; });
    return pending;
  }
  window.createSweetDash = ({video,url,data,live,autoplay,shouldPlay,start,onError,onTracks,onWarning,onQualityFallback}) => {
    let player, ready=false, closed=false, warnedText=false, autoEnabled=true;
    const abort = new AbortController();
    const wantsPlay = () => (shouldPlay ? shouldPlay() : autoplay) !== false;
    // The stream may already be detached when the next LOAD snapshots its tracks.
    function readTrack(read,fallback) {
      if (!ready) return fallback;
      try { return read() ?? fallback; } catch (_) { return fallback; }
    }
    const list = type => readTrack(()=>player.getTracksFor(type),[]);
    const tracks = type => list(type).map(t=>({lang:t.lang,name:t.labels?.[0]?.text || t.lang || ''}));
    function currentAudioIndex() {
      const current=readTrack(()=>player.getCurrentTrackFor('audio'),null);
      if (!current) return -1;
      const audio=list('audio'), exact=audio.indexOf(current);
      if (exact>=0) return exact;
      // AdaptationSet@id is optional. Its index is not the position in
      // getTracksFor(), which excludes tracks without usable keys.
      if (current.id==null) return Number.isInteger(current.index)
        ? audio.findIndex(t=>t.id==null && t.index===current.index) : -1;
      return audio.findIndex(t=>t.id===current.id);
    }
    function supportsVideo(rep) {
      const mse=window.MediaSource || window.ManagedMediaSource;
      const mime=rep.mimeType || rep.mediaInfo?.mimeType;
      if (!mse?.isTypeSupported || !rep.codecs || !mime || !/^video\/[\w.+-]+$/i.test(mime)) return true;
      try { return mse.isTypeSupported(mime+'; codecs="'+rep.codecs+'"') !== false; }
      catch (_) { return true; } // unknown probe: rely on dash.js' own filtered list
    }
    function quality(height, options=[], initial=false) {
      if (!ready) return false;
      const auto = !(height > 0);
      const reps = readTrack(()=>player.getRepresentationsByType('video'),[])
        .filter(rep=>rep.id != null && Number.isFinite(rep.height) && rep.height > 0 && supportsVideo(rep));
      if (!reps.length) return false;
      if (auto && !initial && options.some(option=>option.maxHeight > 0 &&
          !reps.some(rep=>rep.height === option.maxHeight))) return false; // sender must request the full MPD
      let choices = reps.filter(r=>r.height === height);
      if (!auto && !choices.length && initial) {
        const sorted = reps.slice().sort((a,b)=>a.height-b.height);
        const actualHeight=(sorted.filter(r=>r.height <= height).pop() || sorted[0]).height;
        choices=reps.filter(r=>r.height===actualHeight);
      }
      const current=!auto && readTrack(()=>player.getCurrentRepresentationForType?.('video'),null);
      const family=r=>r.codecFamily || r.codecs?.split('.')[0];
      const rep=(current && (choices.find(r=>r.id===current.id) ||
        (current.codecs && choices.find(r=>r.codecs===current.codecs)) ||
        (family(current) && choices.find(r=>family(r)===family(current))))) || choices[0];
      if (!auto && !rep) return false;
      const setAuto=value=>player.updateSettings({streaming:{abr:{autoSwitchBitrate:{video:value}}}});
      try {
        setAuto(auto);
        if (!auto) player.setRepresentationForTypeById('video',rep.id);
      } catch (_) {
        // A period can end between reading the ladder and switching it.
        if (!closed && auto!==autoEnabled) try { setAuto(autoEnabled); } catch (_) {}
        return false;
      }
      if (closed) return false;
      autoEnabled=auto;
      if (!auto && initial && rep.height !== height) onQualityFallback?.(rep.height);
      return true;
    }
    return {
      dash:true, quality,
      get audioTracks(){return tracks('audio');}, get subtitleTracks(){return tracks('text');},
      get audioTrack(){return currentAudioIndex();},
      set audioTrack(n){const t=list('audio')[n]; if(t) player.setCurrentTrack(t);},
      get subtitleTrack(){return readTrack(()=>player.getCurrentTextTrackIndex(),-1);},
      set subtitleTrack(n){if(ready && (n===-1 || list('text')[n])) player.setTextTrack(n);},
      // Unlike reset(), dash.js 5.3 destroy() also releases the private factory
      // context, VideoModel and adapter. Each LOAD creates its own player.
      destroy(){
        if(closed)return;
        closed=true; ready=false; abort.abort();
        const previous=player; player=null;
        // destroy() itself calls attachSource(null), which throws when MSE
        // initialization failed. Do not lose the original error or the next LOAD.
        try { previous?.destroy(); } catch (_) { onWarning?.('DASH_TEARDOWN_FAILED'); }
      },
      async start(){
        let stage='DASH_LIBRARY_UNAVAILABLE';
        try {
          let drm;
          if(data.licenseUrl!=null||data.certificateUrl!=null||data.licenseHeaders!=null){
            stage='DRM_POLICY_UNAVAILABLE';
            if(!window.SweetReceiverDrm)throw Error();
            try{drm=window.SweetReceiverDrm.config(data,window.SweetReceiverDrmOrigins);}
            catch(error){stage=error.code==='DRM_LICENSE_HEADERS_UNSUPPORTED'?error.code:'DRM_ENDPOINT_INVALID';throw error;}
          }
          stage='DASH_LIBRARY_UNAVAILABLE';
          const lib=await library(); if(closed) return;
          stage='DASH_INIT_FAILED';
          player=lib.MediaPlayer().create();
          player.on(lib.MediaPlayer.events.ERROR,e=>{
            if(closed) return;
            const code=Number(e?.error?.code);
            // dash.js 5.3 TextSourceBuffer also publishes malformed optional
            // subtitle cues on the common ERROR bus; it does not stop A/V.
            if(code===33) {
              if(!warnedText) onWarning?.('DASH_TEXT_PARSE');
              warnedText=true; return;
            }
            onError('DASH_ERROR_'+(code||'UNKNOWN'));
          });
          player.on(lib.MediaPlayer.events.STREAM_INITIALIZED,()=>{
            if(closed) return;
            const first=!ready; ready=true;
            if(first) {
              quality(data.maxHeight, [], true);
              if(Number.isInteger(data.selectedAudioId)) this.audioTrack=data.selectedAudioId;
              if(Number.isInteger(data.selectedSubtitleId)) this.subtitleTrack=data.selectedSubtitleId;
            }
            onTracks();
          });
          const initialPlay=wantsPlay();
          video.autoplay=initialPlay;
          player.initialize(video,undefined,initialPlay);
          if(closed) return;
          if(drm?.licenseUrl){
            const protection={serverURL:drm.licenseUrl};
            if(drm.certificateUrl){
              stage='DASH_CERTIFICATE_FAILED';
              const bytes=await window.SweetReceiverDrm.certificate(drm.certificateUrl,{signal:abort.signal});
              if(closed) return;
              protection.serverCertificate=btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''));
            }
            player.setProtectionData({'com.widevine.alpha':protection});
          }
          stage='DASH_LOAD_FAILED';
          // dash.js snapshots autoPlay when attaching the source. A Cast command
          // can arrive during either the library or the certificate fetch.
          if(closed) return;
          const play=wantsPlay();
          video.autoplay=play;
          if(play!==initialPlay) player.setAutoPlay(play);
          if(!closed) player.attachSource(url,!live && Number.isFinite(start) && start>=0 ? start : undefined);
        } catch (_) {if(!closed) onError(stage);}
      }
    };
  };
})();
