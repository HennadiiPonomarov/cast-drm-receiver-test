// Cast Web Receiver v2 owns its media bus/status and standard transport commands.
// This adapter owns the HLS/DASH engine and exposes only the hooks it dispatches.
(() => {
  const host = document.querySelector('#receiver-player');
  const root = host.attachShadow({mode:'open'});
  const video = document.createElement('video');
  video.playsInline = true;
  video.controls = false;
  video.tabIndex = -1;
  // Pointer/OK interaction belongs to the receiver UI, not the media element.
  video.style.cssText = 'width:100%;height:100%;object-fit:contain;pointer-events:none';
  root.append(video);
  host.getMediaElement = () => video;
  const sdk = window.cast.receiver;
  const transport = sdk.CastReceiverManager.getInstance();
  const media = new sdk.MediaManager(video);
  const listeners = new Map(), intercept = new Map(), buses = new Map();
  const emit = (type, event = {}) => (listeners.get(type) || []).forEach(fn => fn(event));
  const keys = words => Object.fromEntries(words.split(' ').map(key => [key, key]));
  let engine = null, loading = false, rebuffering = false, current = null, style = {};
  // Only the sender that loaded the media executes navigation on behalf of the TV.
  // Other senders still share status and can send scoped playback controls.
  let loadOwner = null;
  const ownerActions = new Set(['recording-boundary-seek', 'quality-request', 'playback-ended', 'return-position']);
  const ownerReplies = new Set(['recording-boundary-seek-result', 'quality-applied']);
  const disconnected = sdk.CastReceiverManager.EventType?.SENDER_DISCONNECTED;
  if (disconnected) transport.addEventListener?.(disconnected, event => {
    if (!event.senderId) return;
    const wasOwner = loadOwner === event.senderId;
    if (wasOwner) loadOwner = null;
    if (current) emit('SWEET_SENDER_DISCONNECTED', {senderId:event.senderId, wasOwner});
  });
  let reportedDuration = 0;
  let lastBandwidthSample = null;
  let replacementTracks = null;
  let clearHlsAuxiliary;
  let subtitlesOff = false;
  const unpack = value => value?.sweetPlayback || value || {};
  const playbackData = r => ({...unpack(r?.customData), ...unpack(r?.media?.customData)});
  const preference = t => t && (t.name || t.lang || t.attrs?.['STABLE-RENDITION-ID']) ? {
    name:t.name, lang:t.lang, assocLang:t.assocLang, characteristics:t.characteristics,
    forced:t.forced, channels:t.channels, stableId:t.attrs?.['STABLE-RENDITION-ID'],
  } : undefined;
  const textKey = value => String(value || '').trim().toLowerCase();
  function matchingRendition(list, wanted) {
    if (!wanted || !Array.isArray(list)) return -1;
    const candidates = list.map((track, id) => ({track, id}));
    const unique = rows => rows.length === 1 ? rows[0].id : -1;
    if (wanted.stableId) {
      const stable = unique(candidates.filter(({track}) => track.attrs?.['STABLE-RENDITION-ID'] === wanted.stableId));
      if (stable >= 0) return stable;
    }
    const role = t => textKey(t.characteristics).split(',').map(s => s.trim()).sort().join(',');
    const compatible = candidates.filter(({track}) => (!wanted.lang || textKey(track.lang) === textKey(wanted.lang)) &&
      textKey(track.assocLang) === textKey(wanted.assocLang) && role(track) === role(wanted) &&
      Boolean(track.forced) === Boolean(wanted.forced));
    const named = compatible.filter(({track}) => wanted.name && textKey(track.name) === textKey(wanted.name));
    const sameName = unique(named);
    if (sameName >= 0) return sameName;
    const pool = named.length ? named : compatible;
    if (!wanted.lang && !named.length) return -1;
    if (wanted.channels) {
      const byChannels = unique(pool.filter(({track}) => track.channels === wanted.channels));
      if (byChannels >= 0) return byChannels;
    }
    return unique(pool);
  }
  const badge = document.querySelector('#receiver-build');
  const trace = [];
  const build = Number(document.querySelector('meta[name="sweet-receiver-build"]')?.content) || 0;
  const diagKey = 'sweet-cast-terminal-v2', ttl = 15 * 60 * 1000;
  let diagOwner = null, attempt = 0, terminal = null, protocol = 'CAST';
  try { localStorage.removeItem('sweet-cast-diag-v1'); } catch (_) {}
  const diag = [];
  function appendNote(label) {
    if (diag.length >= 64) diag.shift();
    diag.push({t:Date.now(), label:label.slice(0,200)});
  }
  function note(label) { appendNote(label); }
  function lastFailure(owner) {
    try {
      const snap = terminal || JSON.parse(sessionStorage.getItem(diagKey) || 'null');
      if (snap && (Date.now() >= snap.until || snap.until - Date.now() > ttl)) {
        terminal = null; sessionStorage.removeItem(diagKey); return [];
      }
      return owner && snap?.owner === owner && snap.build === build && Array.isArray(snap.rows) ? snap.rows.slice(-64) : [];
    } catch (_) { return []; }
  }
  function record(label) {
    if (trace.length >= 96) trace.shift();
    trace.push({t: Date.now(), label});
  }
  function traceControlsRequest(label) {
    // Report only our DOM state, not whether the TV has painted another layer.
    const shown = selector => document.querySelector(selector)?.classList?.contains('visible') ? 1 : 0;
    record(label + ':hud=' + shown('#receiver-pause') + ':menu=' + shown('#receiver-options'));
  }
  const controlsEvent = sdk.CastReceiverManager.EventType?.SHOW_MEDIA_CONTROLS;
  const controlsStates = sdk.system?.MediaControlsState;
  if (controlsEvent && controlsStates && typeof transport.addEventListener === 'function') {
    try {
      transport.addEventListener(controlsEvent, event => {
        const state = event?.mediaControlsState;
        if (state == null) return;
        if (state === controlsStates.SHOW) traceControlsRequest('SDK_CONTROLS_REQUEST:SHOW');
        else if (state === controlsStates.HIDE) traceControlsRequest('SDK_CONTROLS_REQUEST:HIDE');
      });
    } catch (_) { /* Optional v2 diagnostic; receiver startup must not depend on it. */ }
  }
  let startupTimer, stage, startupHint, appendRecovery, waitingForFirstFrame = false;
  let lastPlayingPosition = 0, playedThisLoad = false;
  // Detaching MSE pauses the element too. Only a transport/UI command changes
  // the viewer's intent; don't infer a user pause from that transient state.
  let wantsPlayback = false, pendingQuality = null;
  function watchRecovery() {
    const recovery = appendRecovery;
    if (!recovery || recovery.timer != null || !wantsPlayback) return;
    const timer = recovery.timer = setTimeout(() => {
      if (appendRecovery === recovery && timer === recovery.timer && wantsPlayback) fail('bufferAppendError');
    }, 15000);
  }
  function setPlaybackIntent(play) {
    if (!current) return;
    wantsPlayback = play;
    if (play) {
      if (waitingForFirstFrame && !loading && !appendRecovery) watchStartup();
      watchRecovery();
      return;
    }
    video.autoplay = false;
    if (!loading) finishStartup(); // Keep a deadline for a missing manifest.
    if (appendRecovery) {
      clearTimeout(appendRecovery.timer);
      appendRecovery.timer = null;
    }
  }
  function recoverySeek(position) {
    if (!appendRecovery || !Number.isFinite(position)) return;
    appendRecovery.position = position;
    if (appendRecovery.reattaching && !appendRecovery.live && engine?.config)
      engine.config.startPosition = position;
  }
  function finishAppendRecovery() {
    if (appendRecovery) clearTimeout(appendRecovery.timer);
    appendRecovery = null;
  }
  let qualityLimit = 'Auto', measuredSize = '', ladderInfo = '';
  function qualityFallback(height, data) {
    qualityLimit = height + 'p';
    drawBadge();
    const selection = {height, contentKey:data.contentKey, loadId:data.loadId};
    // Let LOAD_COMPLETE commit the requested quality before reporting the
    // actual fallback. A failed or superseded LOAD must not change the menu.
    if (loading) pendingQuality = selection;
    else emit('SWEET_QUALITY_APPLIED', selection);
  }
  function drawBadge() {
    if (badge) badge.textContent = (engine?.dash ? 'dash.js 5.3.0' : 'hls.js 1.7.3') + ' · build ' + build +
      (stage ? ' · ' + stage : '') + (measuredSize ? ' · ' + qualityLimit + ' → ' + measuredSize : '') +
      (ladderInfo ? ' · ' + ladderInfo : '');
  }
  function measureVideo() {
    if (!current || !engine || loading) return;
    const w = video.videoWidth, h = video.videoHeight;
    const size = w > 0 && h > 0 ? w + '×' + h : '';
    if (measuredSize === size) return;
    measuredSize = size;
    if (size) record('VIDEO:' + w + 'x' + h);
    drawBadge();
  }
  video.addEventListener('resize', measureVideo);
  video.addEventListener('playing', measureVideo);
  video.addEventListener('timeupdate', measureVideo);
  const mark = value => {
    stage = value;
    record(value || 'PLAYING');
    drawBadge();
  };
  function watchStartup() {
    if (startupTimer != null || !engine) return;
    waitingForFirstFrame = true;
    const timer = startupTimer = setTimeout(() => {
      if (timer !== startupTimer || !engine) return;
      fail(engine.dash ? 'DASH_START_TIMEOUT' :
        'START_TIMEOUT / ' + stage + (startupHint ? ' / ' + startupHint : ''));
    }, 45000);
  }
  function finishStartup() {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  const tracks = audio => (audio ? engine?.audioTracks : engine?.subtitleTracks)?.map((t, i) => ({
    trackId: i, name: t.name || '', language: t.lang || '',
  })) || [];
  let switchingAudio = null;
  const audio = {
    getTracks: () => tracks(true), getActiveId: () => engine?.audioTrack ?? -1,
    getTrackById: id => tracks(true)[id],
    setActiveById: id => {
      if (engine && tracks(true)[id] && engine.audioTrack !== Number(id)) {
        record('AUDIO_REQUEST:' + Number(id));
        const hls = engine;
        switchingAudio = !loading && !video.paused && !video.seeking ? hls : null;
        try { hls.audioTrack = Number(id); } finally { switchingAudio = null; }
      }
    },
  };
  const text = {
    getTracks: () => tracks(false), getTrackById: id => tracks(false)[id],
    getActiveIds: () => engine && !subtitlesOff && engine.subtitleTrack >= 0 ? [engine.subtitleTrack] : [],
    setActiveByIds: ids => {
      if (!engine) return;
      subtitlesOff = !ids.length;
      engine.subtitleDisplay = !subtitlesOff;
      engine.subtitleTrack = subtitlesOff ? -1 : Number(ids[0]);
    },
    getTextTracksStyle: () => style, setTextTrackStyle: next => { style = next; },
  };
  let drmLifetime = null;
  function clear() {
    drmLifetime?.abort();
    drmLifetime = null;
    clearHlsAuxiliary?.();
    clearHlsAuxiliary = null;
    finishAppendRecovery();
    lastPlayingPosition = 0;
    playedThisLoad = false;
    wantsPlayback = false;
    video.autoplay = false;
    pendingQuality = null;
    window.recordingPreviewAt = null;
    finishStartup();
    waitingForFirstFrame = false;
    startupHint = '';
    const previous = engine;
    engine = null; current = null; loading = false; rebuffering = false; loadOwner = null;
    measuredSize = ''; qualityLimit = 'Auto'; ladderInfo = '';
    drawBadge();
    reportedDuration = 0;
    try { previous?.destroy(); }
    catch (_) {
      // Some TV MSE implementations throw on a second detach. Old callbacks
      // are already fenced out; keep the incoming LOAD / STOP reply alive.
      try { previous?.stopLoad?.(); } catch (_) {}
      try { previous?.detachMedia?.(); } catch (_) {}
      try { video.removeAttribute('src'); video.load(); } catch (_) {}
    }
  }
  function fail(code) {
    const pending = loading;
    const senderId = loadOwner, serial = attempt;
    if (window.SweetReceiverCore) code = window.SweetReceiverCore.safePlaybackCode(code, window.Hls);
    appendNote('TERMINAL:' + protocol + ':' + (stage || 'PLAYING') + ':' + code);
    terminal = {build, owner:diagOwner, until:Date.now()+ttl, rows:diag.slice()};
    try { if (diagOwner) sessionStorage.setItem(diagKey, JSON.stringify(terminal)); } catch (_) {}
    clear();
    mark('ERROR');
    try {
      if (pending) media.sendLoadError('LOAD_FAILED', {code});
      else media.resetMediaElement('ERROR');
    } finally {
      if (attempt === serial) emit('ERROR', {reason:code, senderId});
    }
  }
  media.onLoad = event => {
    const before = playbackData(current), after = playbackData(event.data);
    const warmEstimate = engine && after.contentKey && after.contentKey === before.contentKey
      && lastBandwidthSample && Date.now() - lastBandwidthSample.time < 30000
      ? lastBandwidthSample.bps : null;
    lastBandwidthSample = null;
    const sameContent = engine && after.contentKey && after.contentKey === before.contentKey;
    // A replacement may carry sender indices from the previous manifest. Preserve
    // the actual selection, but do not override an explicitly changed choice.
    const unchanged = (key,id) => after[key] == null || after[key] === before[key] || after[key] === id;
    const keepAudio = sameContent && unchanged('selectedAudioId',engine.audioTrack) &&
      (!after.selectedAudioName || after.selectedAudioName === before.selectedAudioName);
    const keepText = sameContent && unchanged('selectedSubtitleId',engine.subtitleTrack) && after.selectedSubtitleId !== -1;
    replacementTracks = sameContent ? {
      audio:keepAudio && preference(engine.audioTracks?.[engine.audioTrack]),
      subtitle:keepText && !subtitlesOff && preference(engine.subtitleTracks?.[engine.subtitleTrack]),
      off:after.selectedSubtitleId === -1 || (keepText && (subtitlesOff || (!loading && engine.subtitleTrack === -1))),
    } : null;
    clear();
    loading = true;
    loadOwner = event.senderId || null;
    diagOwner = loadOwner;
    const serial = ++attempt;
    diag.length = trace.length = 0; terminal = null; protocol = 'CAST';
    try { sessionStorage.removeItem(diagKey); } catch (_) {}
    const note = label => { if (attempt === serial && current && !terminal) appendNote(label); };
    mark('LOAD');
    let request;
    try { request = intercept.get('LOAD')(event.data); }
    catch (_) { return fail('CAST_LOAD_INIT_FAILED'); }
    if (!request?.media) return fail('CAST_MEDIA_MISSING');
    current = request;
    wantsPlayback = request.autoplay !== false;
    const data = playbackData(request);
    if(data.licenseUrl!=null||data.certificateUrl!=null||data.licenseHeaders!=null){
      if(!window.SweetReceiverDrm)return fail('DRM_POLICY_UNAVAILABLE');
      try { Object.assign(data,window.SweetReceiverDrm.config(data,window.SweetReceiverDrmOrigins)); }
      catch(e){ return fail(e.code==='DRM_LICENSE_HEADERS_UNSUPPORTED'?e.code:'DRM_ENDPOINT_INVALID'); }
    }
    qualityLimit = data.maxHeight > 0 ? data.maxHeight + 'p' : 'Auto';
    const recording = data.isRecording === true || data.contentKind === 'recording';
    const live = !recording && (data.isLive === true || data.contentKind === 'live' || request.media.streamType === 'LIVE');
    record(recording ? 'RECORDING' : live ? 'LIVE' : 'VOD');
    const rawUrl = request.media.contentUrl || request.media.contentId;
    const url = window.SweetReceiverCore ? window.SweetReceiverCore.resourceUrl(rawUrl) : rawUrl;
    if (!url) return fail('MEDIA_URL_INVALID');
    if (data.manifestType === 'DASH' || /dash\+xml/i.test(request.media.contentType || '') ||
        /\.mpd(?:[?#]|$)/i.test(url) || data.scheme === 'HTTP_DASH') {
      protocol = 'DASH';
      if (!window.createSweetDash) return fail('DASH_LIBRARY_UNAVAILABLE');
      if (!data.licenseUrl && (data.protectionSystem === 'WIDEVINE' || data.drm?.type === 'DRM_WIDEVINE'))
        return fail('WIDEVINE_LICENSE_MISSING');
      note('DASH:LOAD');
      subtitlesOff = data.selectedSubtitleId === -1;
      const dash = window.createSweetDash({video,url,data,live,autoplay:wantsPlayback,start:request.currentTime,
        shouldPlay:()=>current===request && wantsPlayback,
        onError:code=>{if(engine===dash) fail(code);},
        onWarning:code=>{if(engine===dash) note(code);},
        onQualityFallback:height=>{
          if(engine!==dash) return;
          qualityFallback(height, data);
        },
        onTracks:()=>{if(engine===dash) emit('SWEET_TRACKS_UPDATED');}});
      engine=dash;
      watchStartup();
      dash.start();
      return;
    }
    protocol = 'HLS';
    const traceLoad = label => { if (serial === attempt && current === request) record(label); };
    const launch = () => startHls(request, data, url, recording, live, warmEstimate, note, traceLoad);
    if (!window.Hls && window.sweetLoadHls) {
      window.sweetLoadHls().then(() => {
        if (serial === attempt && current === request) launch();
      }, () => { if (serial === attempt && current === request) fail('HLS_LIBRARY_UNAVAILABLE'); });
    } else launch();
  };
  function playableLevel(level) {
    const mse = window.MediaSource || window.ManagedMediaSource;
    if (!level.videoCodec || !mse?.isTypeSupported) return true;
    try { return mse.isTypeSupported('video/mp4; codecs="' + level.videoCodec + '"'); }
    catch (_) { return true; } // A missing platform probe is not a codec rejection.
  }
  function startHls(request, data, url, recording, live, warmEstimate, note, record) {
    let supportError;
    try {
      const library = window.Hls;
      if (typeof library?.isSupported !== 'function') supportError = 'HLS_LIBRARY_UNAVAILABLE';
      else if (!library.isSupported()) supportError = 'HLS_NOT_SUPPORTED';
    } catch (_) {
      supportError = 'HLS_SUPPORT_CHECK_FAILED';
    }
    if (supportError) return fail(supportError);
    try {
      if (!data.licenseUrl && (data.protectionSystem === 'WIDEVINE' || data.drm?.type === 'DRM_WIDEVINE')) {
        return fail('WIDEVINE_LICENSE_MISSING');
      }
      const byTrack = new WeakMap();
      const observedSessions = new WeakSet(), observedRequests = new WeakSet();
      let requestNumber = 0;
      note('LOAD');
      let sawLicense = false, firstDrmError, firstException;
      const drmSignal=data.licenseUrl?(drmLifetime=new AbortController()).signal:null;
      const drm = data.licenseUrl ? {
        sweetRequestLicense(url,challenge,context,key){
          if(url!==data.licenseUrl)throw Error('DRM_ENDPOINT_INVALID');
          return window.SweetReceiverDrm.license(url,challenge,{signal:drmSignal,report:(phase,op)=>{
            if(drmSignal.aborted)return;
            if(phase==='start'){
              observedRequests.delete(op);
              drm.licenseXhrSetup(op,url,{...context,decryptdata:key});
            }else{
              note('DRM_HTTP:'+requestIds.get(op)+':'+op.status);
            }
          }});
        },
        sweetFetchCertificate(url){
          if(url!==data.certificateUrl)return Promise.reject(Error('DRM_ENDPOINT_INVALID'));
          return window.SweetReceiverDrm.certificate(url,{signal:drmSignal});
        },
        licenseXhrSetup(xhr, _url, context) {
          sawLicense = true;
          const session = context?.mediaKeysSession;
          if (session && !observedSessions.has(session)) {
            observedSessions.add(session);
            // The first message already fired before XHR setup; never infer its type.
            session.addEventListener?.('message', e => {
              if (['license-request','license-renewal','license-release'].includes(e.messageType)) note('DRM_MSG:'+e.messageType);
            });
            session.addEventListener?.('keystatuseschange', () => {
              const states = new Set();
              session.keyStatuses?.forEach?.(s => states.add(['usable','expired','released','output-restricted','output-downscaled','status-pending','internal-error'].includes(s) ? s : 'other'));
              note('DRM_KEYS:'+Array.from(states).sort().join(','));
            });
          }
          if (!observedRequests.has(xhr)) {
            observedRequests.add(xhr);
            const n = ++requestNumber;
            requestIds.set(xhr,n);
            note('DRM_XHR:'+n);
            xhr.addEventListener?.('loadend', () => note('DRM_HTTP:'+n+':'+Number(xhr.status || 0)));
          }
          if (context?.decryptdata) byTrack.set(context.decryptdata, {xhr, session:context.mediaKeysSession});
        },
        emeEnabled: true,
        drmSystems: {'com.widevine.alpha': {
          licenseUrl: data.licenseUrl,
          ...(data.certificateUrl ? {serverCertificateUrl: data.certificateUrl} : {}),
        }},
      } : {};
      const requestIds=new WeakMap();
      const Loader = Hls.DefaultConfig?.loader;
      const repairedPlaylists = new Map();
      const auxiliary = new Set();
      let initProbes;
      const beginAuxiliary = ms => {
        const ctrl = new AbortController();
        const timer = setTimeout(()=>ctrl.abort(),ms);
        const job={signal:ctrl.signal, cancel(){ctrl.abort(); job.close();},
          close(){clearTimeout(timer); auxiliary.delete(job);}};
        auxiliary.add(job); return job;
      };
      clearHlsAuxiliary = () => {
        for(const job of auxiliary) job.cancel();
        initProbes?.clear();
      };
      const resolveInit = (key, read) => {
        initProbes ||= movieInitProbeCache();
        return initProbes.resolve(key,read);
      };
      let imagesUrl, images, imageAt, indexedFragments, fragmentAt, fetching = false, retryAfter = 0;
      if (recording) window.recordingPreviewAt = position => {
        if (!imagesUrl || engine !== hls || !Number.isFinite(position) || position < 0) return null;
        const fragments = hls.levels?.[hls.currentLevel]?.details?.fragments;
        if (fragments !== indexedFragments) {
          indexedFragments=fragments;
          fragmentAt=fragments && movieIntervalLookup(fragments,f=>f.start,f=>f.duration);
        }
        // The remote can land exactly on the inclusive seek limit. Both
        // fragment and image intervals exclude their end. Sample just inside
        // the media edge, never at the end of a lagging image playlist.
        if (imageAt && position > 0) {
          const ranges = video.seekable;
          if (position === video.duration || (ranges?.length && position === ranges.end(ranges.length - 1)))
            position = Math.max(0, position - 0.001);
        }
        const f = fragmentAt?.(position);
        const date = Number.isFinite(f?.programDateTime)
          ? f.programDateTime + (position - f.start) * 1000
          : data.programmeStart > 0 ? (Number(data.programmeStart) + position) * 1000 : NaN;
        const frame = imageAt?.(position,date);
        if (!frame && (!images || images.growing) && !fetching && Date.now() >= retryAfter) {
          fetching = true;
          const job=beginAuxiliary(5000), playlistUrl=imagesUrl;
          fetch(playlistUrl, {credentials:'omit', cache:'no-cache',signal:job.signal}).then(async response => {
            if (!response.ok || job.signal.aborted || engine!==hls) {
              if (response.status === 429 || response.status === 503)
                retryAfter = Date.now() + movieRetryAfterMs(response.headers?.get?.('Retry-After'));
              await response.body?.cancel?.();
              return;
            }
            const body=await SweetReceiverCore.readPreviewPlaylist(response,job.signal);
            if (job.signal.aborted || engine!==hls || playlistUrl!==imagesUrl) return;
            const next = SweetReceiverCore.imagePlaylist(body, response.url || playlistUrl);
            if (next) { images=next; imageAt=movieImageLookup(next.frames); }
          }).catch(() => {}).finally(() => {
            job.close();
            fetching = false; retryAfter = Math.max(retryAfter, Date.now() + 2000);
            if (engine === hls && Number.isFinite(previewSeekPosition)) showSeekPreview(previewSeekPosition, false, null, true);
          });
        }
        return frame?.imageUrl ? frame : null;
      };
      let rawLadder = '?';
      const summarize = heights => [...new Set(heights)].slice(0,12).join('/') || '?';
      const reportLadder = () => {
        ladderInfo = 'SRC:' + rawLadder + ' HLS:' + summarize(hls.levels.map(l => l.height || '?'));
        record('QUALITY:' + qualityLimit + ' ' + ladderInfo);
        drawBadge();
      };
      const probe = Loader ? {pLoader: class extends Loader {
        // XHR is already DONE during async playlist preparation. abort() no
        // longer marks its stats, and destroy() discards the stats entirely.
        // Drop this consumer only: another loader may share the same probe.
        abort() { this.cancelled = true; super.abort(); }
        destroy() { this.cancelled = true; super.destroy(); }
        load(ctx, config, callbacks) {
          const active = () => engine === hls && !this.cancelled && !this.stats?.aborted;
          if(ctx.type==='manifest' && config.loadPolicy?.errorRetry)
            config=movieInitialManifestPolicy(this,config);
          super.load(ctx, config, {...callbacks, onSuccess: async (...args) => {
            if (!active()) return;
            try {
              const kind = ['manifest','level','audioTrack','subtitleTrack'].includes(ctx.type) ? ctx.type : 'playlist';
              if (typeof args[0]?.data === 'string') {
                if (kind === 'manifest') {
                  const rows = args[0].data.match(/^#EXT-X-STREAM-INF:[^\r\n]*/gm) || [];
                  rawLadder = rows.length ? summarize(rows.map(row =>
                    row.match(/(?:[:,])RESOLUTION=\d+x(\d+)(?:,|$)/i)?.[1] || '?')) :
                    /^#EXT(?:INF:|-X-TARGETDURATION:)/m.test(args[0].data) ? 'media' : '?';
                }
                if (recording && kind === 'manifest') imagesUrl = SweetReceiverCore.imageTrackUrl(args[0].data, args[0].url || ctx.url);
                const facts = moviePlaylistFacts(args[0].data);
                record(kind + ':' + facts);
                if (facts.includes('WV:KEYID_NO') && ['level','audioTrack'].includes(kind)) {
                  const source = args[0].data, base = args[0].url || ctx.url;
                  const cached = repairedPlaylists.get(base);
                  if (cached && cached.source === source) {
                    args[0].data = cached.result;
                  } else {
                    const job = beginAuxiliary(5000);
                    try {
                      const result = await movieRepairPlaylist(source, base, step => {
                        if(active()) record(kind + ':' + step);
                      }, job.signal, resolveInit);
                      if (!active()) return;
                      args[0].data = result;
                      if (result !== source && source.length + result.length <= 512 * 1024) {
                        if (repairedPlaylists.size >= 8) repairedPlaylists.delete(repairedPlaylists.keys().next().value);
                        repairedPlaylists.set(base, {source, result});
                      }
                    } finally { job.close(); }
                  }
                }
              }
            } catch (_) { if (active()) record('PLAYLIST_PROBE_FAILED'); }
            if (active()) callbacks.onSuccess(...args);
          }});
        }
      }} : {};
      // -1 lets hls.js choose the live edge. A growing recording is still a
      // recording: honor the sender's position, including an explicit zero.
      const startPosition = !live && Number.isFinite(request.currentTime) && request.currentTime >= 0
        ? request.currentTime : recording ? 0 : -1;
      class ReceiverHls extends Hls {
        trigger(event, detail) {
          // A manual language change can synchronously discard all queued audio.
          // Keep the playable prefix while the new rendition starts arriving.
          if (switchingAudio === this && event === Hls.Events.BUFFER_FLUSHING &&
              detail?.type === 'audio' && detail.startOffset === 0 && detail.endOffset === Infinity) {
            const now = video.currentTime, ranges = video.buffered;
            for (let i = 0; i < (ranges?.length || 0); i++) {
              if (ranges.start(i) <= now && now < ranges.end(i)) {
                detail = {...detail, startOffset:Math.min(now + 4, ranges.end(i))};
                break;
              }
            }
          }
          return super.trigger(event, detail);
        }
      }
      const hls = new ReceiverHls({...drm, ...probe, startPosition,
        progressive:true, enableWorker:true, startFragPrefetch:true, lowLatencyMode:false,
        startOnSegmentBoundary:startPosition <= 0, nextAudioTrackBufferFlushForwardOffset:2,
        maxBufferSize:0, maxBufferLength:live ? 12 : 30, maxMaxBufferLength:live ? 14 : 30,
        maxStarvationDelay:4, maxLoadingDelay:2,
        // Retain recent rewind data; let hls.js trim older played segments.
        backBufferLength:live || recording ? 120 : 30,
        // Some TV receivers play HD manually but report it unsupported to the
        // optional ABR decodingInfo probe. Keep MSE codec and DRM checks intact.
        ...(!(data.maxHeight > 0) && {useMediaCapabilities:false, startLevel:-1, testBandwidth:!warmEstimate,
          ...(warmEstimate && {abrEwmaDefaultEstimate:warmEstimate})}),
        ...(replacementTracks?.audio && {audioPreference:replacementTracks.audio}),
        ...(replacementTracks?.subtitle && {subtitlePreference:replacementTracks.subtitle}),
      });
      engine = hls;
      if(recording && Hls.Events.LEVEL_PTS_UPDATED)
        hls.on(Hls.Events.LEVEL_PTS_UPDATED,()=>{ indexedFragments=null; fragmentAt=null; });
      let startupAssistArmed = wantsPlayback;
      hls.on(Hls.Events.BUFFER_APPENDED, () => {
        if (!startupAssistArmed || !wantsPlayback || engine !== hls || playedThisLoad || appendRecovery || video.seeking || video.ended) return;
        try {
          const ranges = video.buffered;
          if (!ranges?.length) return;
          const start = ranges.start(0), end = ranges.end(0);
          if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
          // Explicit bookmarks, growing recordings and unprotected VOD at zero
          // keep their own startup timeline. Never seek back over a bookmark.
          const now = video.currentTime;
          if (startPosition <= 0 && !recording && (live || data.licenseUrl) && now < start)
            video.currentTime = start + Math.min(0.05, (end - start) / 2);
          startupAssistArmed = false;
          if (!video.paused) Promise.resolve(video.play()).catch(() => {});
        } catch (_) { /* Buffered ranges can disappear on detach. */ }
      });
      let attemptedAppendRecovery = false, sourceWasLoaded = false;
      let groupUpdateQueued = false;
      const groupChanged = () => {
        if (engine !== hls || loading || groupUpdateQueued) return;
        groupUpdateQueued = true;
        Promise.resolve().then(() => {
          groupUpdateQueued = false;
          if (engine === hls && !loading) emit('SWEET_TRACKS_UPDATED');
        });
      };
      for (const event of [Hls.Events.AUDIO_TRACKS_UPDATED, Hls.Events.SUBTITLE_TRACKS_UPDATED]) {
        if (event) hls.on(event, groupChanged);
      }
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_, {id}) => {
        if (engine === hls) record('AUDIO_SWITCHED:' + id);
      });
      hls.on(Hls.Events.FRAG_BUFFERED, (_, {frag}) => {
        if (engine !== hls || frag?.type !== 'main' || typeof frag.sn !== 'number') return;
        const bps = frag.stats?.bwEstimate;
        if (Number.isFinite(bps) && bps > 0) lastBandwidthSample = {bps, time:Date.now()};
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, (_, {level}) => {
        if (engine !== hls) return;
        reportLadder();
        record('QUALITY:' + level + ':' + (hls.levels[level]?.height || 0) + 'p/' +
          hls.levels.length + ':' + Math.round((hls.bandwidthEstimate || 0) / 1000) + 'kbps');
      });
      subtitlesOff = data.selectedSubtitleId === -1 || replacementTracks?.off === true;
      if (subtitlesOff) hls.subtitleDisplay = false;
      emit('BUFFERING', {isBuffering:true});
      watchStartup();
      hls.on(Hls.Events.ERROR, (_, e) => {
        if (engine !== hls) return;
        if (e.fatal || e.type === 'keySystemError' || /^buffer/.test(e.details)) {
          const detail = Object.values(Hls.ErrorDetails || {}).includes(e.details) ? e.details : 'other';
          const track = e.sourceBufferName || e.frag?.type;
          const cause = ['QuotaExceededError','InvalidStateError','NotSupportedError','OperationError'].includes(e.error?.name) ? e.error.name : 'other';
          note(['HLS', detail, e.fatal ? 'fatal' : 'warning', ['video','audio','main','audiovideo'].includes(track) ? track : 'unknown',
            Math.floor(video.currentTime || 0), cause, Number(video.error?.code || 0)].join(':'));
        }
        if (!e.fatal) {
          if (!firstDrmError && e.type === 'keySystemError') firstDrmError = e.details;
          if (!firstException && e.details === 'internalException') {
            const event = Object.values(Hls.Events).includes(e.event) ? e.event : 'EVENT';
            const name = ['TypeError','RangeError','ReferenceError','InvalidStateError','NotSupportedError']
              .includes(e.error?.name) ? e.error.name : 'Error';
            // Only report a bundle line/column, never a URL, stack or exception message.
            const frame = /hls\.(?:min|sweet-1\.7\.3)\.js:(\d{1,8}:\d{1,8})\b/.exec(String(e.error?.stack || ''));
            firstException = [e.details, event, name, frame?.[1]].filter(Boolean).join(':');
            record(firstException);
          }
          startupHint = firstException || firstDrmError || e.details;
          return;
        }
        // Only expose standard exception names, never URLs, headers or license payloads.
        const cause = e.error?.name;
        const named = ['NotSupportedError', 'InvalidStateError', 'QuotaExceededError',
          'NotAllowedError', 'OperationError', 'TypeError'].includes(cause);
        let code = e.details || 'HLS_ERROR';
        if (e.type === 'keySystemError' || code === 'keySystemNoKeys') {
          const message = String(e.error?.message || '');
          const reason = /not encountered in playlist/.test(message) ? 'KID_NOT_IN_PLAYLIST'
            : /schm.*missing/.test(message) ? 'INIT_BOX'
            : /Unable to find format for key-system/.test(message) ? 'KEY_FORMAT'
            : named ? cause : '';
          const entry = byTrack.get(e.decryptdata || e.frag?.decryptdata);
          const stage = !data.licenseUrl ? 'NO_LICENSE_URL' : !sawLicense ? 'BEFORE_LICENSE'
            : !entry ? 'UNMATCHED_SESSION' : entry.xhr.status ? 'HTTP_' + entry.xhr.status : 'NO_HTTP_STATUS';
          let usable = false;
          entry?.session?.keyStatuses?.forEach?.(status => { if (status === 'usable') usable = true; });
          const policyReason=['DRM_LICENSE_TIMEOUT','DRM_LICENSE_NETWORK','DRM_LICENSE_INVALID','DRM_CANCELLED'].includes(e.sweetLicenseReason)
            ? e.sweetLicenseReason : '';
          code += ' / ' + [reason, stage, policyReason, usable && 'USABLE', firstDrmError].filter(Boolean).join(' / ');
        }
        // A running VOD can recover a broken SourceBuffer without a new Cast LOAD.
        // Never retry authorization/key failures or loop on a bad fragment.
        const resetPosition = video.currentTime === 0 && lastPlayingPosition > 0 && cause === 'InvalidStateError';
        const recoverLive = live && playedThisLoad && cause === 'InvalidStateError' &&
          typeof hls.detachMedia === 'function' && typeof hls.attachMedia === 'function';
        // A paused decoder can still be appending. Only reopen an established
        // VOD session, never a growing archive with a sliding clock.
        const validPosition = Number.isFinite(video.currentTime) && video.currentTime > 0 && !video.seeking;
        const completedArchive = recording && cause === 'InvalidStateError' && validPosition &&
          Number.isFinite(video.duration) && video.currentTime < video.duration &&
          hls.levels?.[hls.currentLevel]?.details?.live === false;
        const pausedVod = !wantsPlayback && !waitingForFirstFrame && cause === 'InvalidStateError';
        const recoverVod = !live && (!recording || completedArchive) && typeof hls.recoverMediaError === 'function' &&
          (resetPosition || (validPosition && (!video.paused || pausedVod)));
        if (code === 'bufferAppendError' && !attemptedAppendRecovery &&
            !loading && !video.ended && (recoverLive || recoverVod)) {
          attemptedAppendRecovery = true;
          note(recoverLive ? 'HLS:appendRecovery:live' : 'HLS:appendRecovery:start');
          appendRecovery = {live:recoverLive, position:recoverLive ? null : resetPosition ? lastPlayingPosition : video.currentTime,
            resetPosition:!live && resetPosition, reattaching:true, timer:null};
          watchRecovery();
          try {
            if (wantsPlayback) emit('BUFFERING', {isBuffering:true});
            if (recoverLive) { hls.detachMedia(); hls.attachMedia(video); }
            else {
              // After a fatal error hls.js can auto-start on MEDIA_ATTACHED
              // using the original LOAD bookmark. Use the actual clock instead.
              hls.config.startPosition = appendRecovery.position;
              hls.config.startOnSegmentBoundary = false;
              hls.recoverMediaError();
            }
            return;
          } catch (_) { /* normal fatal path */ }
        }
        fail(code);
      });
      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        if (engine !== hls) return;
        if (!sourceWasLoaded) { sourceWasLoaded = true; mark('MANIFEST'); hls.loadSource(url); }
        else if (appendRecovery) {
          if (appendRecovery.live) {
            const edge = hls.liveSyncPosition;
            hls.startLoad(Number.isFinite(edge) && edge > 0 ? edge : -1);
          }
          else if (appendRecovery.resetPosition) hls.startLoad(appendRecovery.position);
          if (wantsPlayback) Promise.resolve(video.play()).catch(() => {});
        }
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (engine !== hls) return;
        reportLadder();
        mark('MEDIA');
        if (data.maxHeight > 0) {
          const variants = hls.levels.map((level, index) => ({height:level.height, index}))
            .filter(v => Number.isFinite(v.height) && v.height > 0 && playableLevel(hls.levels[v.index]))
            .sort((a, b) => b.height - a.height);
          const choice = variants.find(v => v.height <= data.maxHeight) || variants[variants.length - 1];
          if (choice) {
            hls.startLevel = choice.index;
            hls.loadLevel = choice.index; // Manual rendition, not an ABR index ceiling.
            if (choice.height !== Number(data.maxHeight)) qualityFallback(choice.height, data);
          } else if (hls.levels.length && hls.levels.every(level => !playableLevel(level))) {
            return fail('NO_SUPPORTED_VIDEO_RENDITION');
          } else qualityLimit += ' (Auto)';
        }
        video.autoplay = wantsPlayback;
        if (video.autoplay) Promise.resolve().then(() => {
          if (engine === hls && wantsPlayback) return video.play();
        }).catch(e => {
          if (engine === hls && wantsPlayback && e.name !== 'AbortError') fail('PLAY_' + e.name);
        });
      });
      hls.attachMedia(video);
    } catch (_) { fail('HLS_LOAD_FAILED'); }
  }
  // The Cast SDK acknowledges the pending LOAD on loadedmetadata.
  function reportDuration() {
    const seconds = video.duration;
    if (!current || !engine || !Number.isFinite(seconds) || seconds <= 0 ||
        Math.abs(seconds - reportedDuration) < 0.1) return;
    const data = playbackData(current);
    if (current.media.streamType === 'LIVE' && data.contentKind !== 'recording' && data.isRecording !== true) return;
    const info = media.getMediaInformation?.();
    if (!info || info.contentId !== current.media.contentId) return;
    // MSE may acquire its real duration after the first MEDIA_STATUS.
    // Publish the full MediaInformation so RemotePlayer.duration updates too.
    media.setMediaInformation({...info, duration:seconds}, true);
    reportedDuration = seconds;
  }
  video.addEventListener('durationchange', () => { if (!loading) reportDuration(); });
  video.addEventListener('loadedmetadata', () => {
    if (engine && appendRecovery?.reattaching && video.readyState >= 1) {
      appendRecovery.reattaching = false;
      if (!appendRecovery.live && Math.abs(video.currentTime - appendRecovery.position) > 0.05)
        video.currentTime = appendRecovery.position;
    }
    if (!engine || !loading || video.readyState < 1) return;
    loading = false;
    measureVideo();
    if (subtitlesOff) engine.subtitleTrack = -1;
    reportDuration();
    if (!wantsPlayback) { finishStartup(); mark('PAUSED'); }
    const audioMatch = matchingRendition(engine.audioTracks, replacementTracks?.audio);
    emit('PLAYER_LOAD_COMPLETE', {
      replaceAudioId:Boolean(replacementTracks?.audio),
      matchedAudio:audioMatch >= 0 ? audioMatch : replacementTracks?.audio ? engine.audioTrack : -1,
      replaceSubtitleId:Boolean(replacementTracks?.subtitle),
      matchedSubtitle:matchingRendition(engine.subtitleTracks, replacementTracks?.subtitle),
      off:replacementTracks?.off,
    });
    if (pendingQuality && !loading) {
      const selection = pendingQuality;
      pendingQuality = null;
      emit('SWEET_QUALITY_APPLIED', selection);
    }
  });
  video.addEventListener('play', () => {
    // dash.js may have queued autoplay before a newer pause command.
    if (current && !wantsPlayback && !video.paused) video.pause();
  });
  video.addEventListener('playing', () => {
    if (!engine || loading || video.paused || video.ended || video.readyState < 2) return;
    playedThisLoad = true;
    waitingForFirstFrame = false;
    rebuffering = false;
    finishStartup();
    mark('');
    emit('PLAYING');
  });
  video.addEventListener('error', () => {
    if (engine && video.error) fail('VIDEO_ERROR_' + video.error.code);
  });
  video.addEventListener('timeupdate', () => {
    if (engine && !loading && !video.paused && !video.ended && !video.seeking && video.currentTime > 0)
      lastPlayingPosition = video.currentTime;
    if (appendRecovery?.live && appendRecovery.position === null && !video.paused && video.readyState >= 2 && video.currentTime > 0)
      appendRecovery.position = video.currentTime;
    if (appendRecovery && appendRecovery.position !== null && !video.seeking && !video.paused &&
        video.readyState >= 2 && video.currentTime > appendRecovery.position + 0.25) {
      note('HLS:appendRecovery:continued');
      finishAppendRecovery();
    }
    if (engine && !loading) emit('TIME_UPDATE');
  });
  video.addEventListener('pause', () => {
    if (engine && !loading && video.paused && !video.ended) {
      if (appendRecovery?.reattaching && wantsPlayback) return;
      rebuffering = false;
      if (video.currentTime > 0 && !appendRecovery) { lastPlayingPosition = 0; playedThisLoad = false; }
      emit('PAUSE');
    }
  });
  video.addEventListener('seeked', () => {
    if (engine && video.readyState >= 2 && !appendRecovery) lastPlayingPosition = video.currentTime || 0;
  });
  video.addEventListener('waiting', () => {
    if (!engine || loading || video.paused || video.ended || video.readyState >= 3) return;
    rebuffering = true;
    emit('BUFFERING', {isBuffering:true});
  });
  video.addEventListener('canplay', () => {
    if (!engine || loading || video.readyState < 3) return;
    rebuffering = false;
    emit('BUFFERING', {isBuffering:false});
  });
  video.addEventListener('ended', () => {
    // The element is reused: a queued event for A must not finish a loading B.
    // Read the final state before Cast v2's non-capturing listener can clear
    // src and call load() at queue end. Keep the SDK's default handling intact.
    if (!engine || loading || !video.ended) return;
    waitingForFirstFrame = false;
    finishStartup();
    finishAppendRecovery();
    emit('MEDIA_FINISHED', {
      endedReason:'END_OF_STREAM', currentMediaTime:video.currentTime, confirmedElementEnd:true,
    });
  }, true);
  const defaultStop = media.onStop.bind(media);
  for (const [command, play] of [['onPlay',true],['onPause',false]]) {
    const native = media[command];
    if (typeof native === 'function') media[command] = event => {
      setPlaybackIntent(play);
      return native.call(media, event);
    };
  }
  const defaultSeek = media.onSeek?.bind(media);
  if (defaultSeek) media.onSeek = event => {
    if (Number.isFinite(event.data?.currentTime)) traceControlsRequest('CAST_SEEK_REQUEST');
    if (event.data?.resumeState === 'PLAYBACK_START') setPlaybackIntent(true);
    if (event.data?.resumeState === 'PLAYBACK_PAUSE') setPlaybackIntent(false);
    defaultSeek(event);
    recoverySeek(event.data?.currentTime);
    if (engine && Number.isFinite(event.data?.currentTime))
      emit('REQUEST_SEEK', {requestData:event.data});
  };
  media.onStop = event => { clear(); defaultStop(event); emit('REQUEST_STOP',{confirmedTransportStop:true}); };
  // Cast v2 validates session/params before these hooks. Preserve its native
  // PLAY/PAUSE/SEEK, track-ID validation and its one reply with the requestId.
  const supportedInterceptors = new Set(['LOAD']);
  for (const [type, method] of [['SET_PLAYBACK_RATE','onSetPlaybackRate'], ['EDIT_TRACKS_INFO','onEditTracksInfo']]) {
    const native = media[method];
    if (typeof native !== 'function') continue;
    supportedInterceptors.add(type);
    media[method] = event => {
      const hook = intercept.get(type);
      if (hook) {
        const request = event.data;
        const statusStyle = request.textTrackStyle;
        if (type === 'SET_PLAYBACK_RATE' && request.playbackRate == null && Number.isFinite(request.relativePlaybackRate))
          request.playbackRate = (video.playbackRate || 1) * request.relativePlaybackRate;
        hook(request);
        // v2 caches the incoming style object in MediaInformation *before*
        // invoking onEditTracksInfo. Keep its outgoing status in sync too.
        if (type === 'EDIT_TRACKS_INFO' && statusStyle && request.textTrackStyle &&
            request.textTrackStyle !== statusStyle) {
          for (const key of Object.keys(statusStyle)) delete statusStyle[key];
          Object.assign(statusStyle, request.textTrackStyle);
          request.textTrackStyle = statusStyle;
        }
      }
      return native.call(media, event);
    };
  }
  const manager = {
    trySwitchQuality(height, presentation) {
      const hls = engine, data = playbackData(current);
      if (!hls || loading || data.contentKey !== presentation.contentKey ||
          data.loadId !== presentation.loadId) return false;
      if (hls.dash) return hls.quality(height, presentation.qualityOptions);
      if (!hls.levels?.length) return false;
      const levels = hls.levels;
      // Some TV decoders stall on an in-place HD/UHD transition. Use the
      // sender's normal replacement LOAD for UHD TV, including leaving Auto
      // when the decoded or currently selected rendition is already UHD.
      if ((presentation.isLive || presentation.isRecording) &&
          [height, presentation.maxHeight, video.videoHeight, levels[hls.currentLevel]?.height]
            .some(value => value >= 2160)) return false;
      const index = levels.findIndex(level => level.height === height && playableLevel(level));
      // Auto must not stay trapped in a manifest limited by a previous LOAD.
      if (height === -1 ? !presentation.qualityOptions.every(option =>
        option.maxHeight <= 0 || levels.some(level => level.height === option.maxHeight)) : index < 0) return false;
      try {
        hls.nextLevel = height === -1 ? -1 : index;
        if (height === -1 ? !hls.autoLevelEnabled : hls.manualLevel !== index) return false;
        qualityLimit = height === -1 ? 'Auto' : height + 'p';
        drawBadge();
        return true;
      } catch (_) { return false; }
    },
    isLoadingTracks: () => loading,
    setMessageInterceptor(type, fn) {
      if (!supportedInterceptors.has(type)) throw new TypeError('Unsupported Cast v2 interceptor: ' + type);
      intercept.set(type, fn);
    },
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    getAudioTracksManager: () => audio, getTextTracksManager: () => text,
    getDurationSec: () => video.duration, getCurrentTimeSec: () => video.currentTime,
    getPlayerState() {
      if (!current) return 'IDLE';
      if (loading || (appendRecovery?.reattaching && (video.paused || video.readyState < 2)))
        return wantsPlayback ? 'BUFFERING' : 'PAUSED';
      return video.paused ? 'PAUSED' : rebuffering ? 'BUFFERING' : 'PLAYING';
    },
    play: () => { setPlaybackIntent(true); return video.play(); },
    pause: () => { setPlaybackIntent(false); video.pause(); },
    seek: t => { video.currentTime = t; recoverySeek(t); },
    stop: () => { clear(); media.resetMediaElement('CANCELLED'); emit('REQUEST_STOP'); },
  };
  const context = {
    transportKind: 'cast-v2',
    getPlayerManager: () => manager,
    addCustomMessageListener(ns, fn) {
      const bus = transport.getCastMessageBus(ns, sdk.CastMessageBus.MessageType.JSON);
      buses.set(ns, bus); bus.onMessage = event => {
        if (event.data?.type === 'receiver-diag-read') {
          const failure = lastFailure(event.senderId);
          const allowed = event.senderId && event.senderId === diagOwner && (current || failure.length);
          bus.send(event.senderId, {type:'receiver-diag', recent:allowed ? diag.slice() : [], failure});
        } else if (event.data?.type === 'movie-test-trace-read') {
          const allowed = !attempt || event.senderId && event.senderId === diagOwner && (current || lastFailure(event.senderId).length);
          bus.send(event.senderId, {type:'movie-test-trace', build, trace:allowed ? trace.slice() : []});
        } else {
          // Request-tracks is read-only. A joined sender can take over only
          // after the owner left, and only by identifying this exact LOAD.
          let msg = event.data;
          if (typeof msg === 'string') { try { msg = JSON.parse(msg); } catch (_) { return; } }
          const active = current && playbackData(current);
          // Web reconnect sends unscoped request-tracks, followed by scoped
          // language even when the channel has no quality catalog to publish.
          const handshake = msg?.type === 'request-tracks' || msg?.type === 'quality-catalog' ||
            (msg?.type === 'set-ui-language' && typeof msg.uiLanguage === 'string' && msg.uiLanguage.trim());
          if (handshake &&
              !loadOwner && event.senderId && active?.contentKey &&
              msg.contentKey === active.contentKey && Number.isFinite(msg.loadId) && msg.loadId === active.loadId)
            loadOwner = event.senderId;
          if (ownerReplies.has(msg?.type) && (!loadOwner || loadOwner !== event.senderId)) return;
          if (msg?.type !== 'request-tracks' && !Number.isFinite(msg?.loadId) &&
              (Number.isFinite(active?.loadId) || !loadOwner || loadOwner !== event.senderId)) return;
          fn(event);
        }
      };
    },
    sendCustomMessage(ns, id, msg) {
      const bus = buses.get(ns);
      if (!bus) return false;
      if (ownerActions.has(msg?.type)) return loadOwner ? bus.send(loadOwner, msg) : false;
      // receiver-error may trigger a new live/quality LOAD. The original owner
      // is captured before clear(); never let two joined senders both retry.
      if (msg?.type === 'receiver-error' && !id) return false;
      if (id) return bus.send(id, msg);
      return bus.broadcast(msg);
    },
    start: () => { mark('WAIT_LOAD'); transport.start(); }, stop: () => transport.stop(),
  };
  window.cast.framework = {
    CastReceiverContext:{getInstance:() => context}, CastReceiverOptions:class {},
    system:{MessageType:{JSON:'JSON'}}, events:{
      EventType:keys('ERROR PLAYER_LOAD_COMPLETE REQUEST_STOP BUFFERING MEDIA_FINISHED MEDIA_STATUS PAUSE PLAYING TIME_UPDATE REQUEST_SEEK SWEET_TRACKS_UPDATED SWEET_QUALITY_APPLIED SWEET_SENDER_DISCONNECTED'),
      EndedReason:{END_OF_STREAM:'END_OF_STREAM'},
    }, messages:{
      MessageType:Object.fromEntries([...supportedInterceptors].map(key => [key, key])), PlayerState:keys('IDLE BUFFERING PLAYING PAUSED'),
      StreamType:keys('LIVE BUFFERED'), HlsSegmentFormat:keys('TS FMP4'), HlsVideoSegmentFormat:keys('MPEG2_TS FMP4'),
      TextTrackWindowType:keys('ROUNDED_CORNERS'), TextTrackEdgeType:keys('NONE OUTLINE DROP_SHADOW RAISED DEPRESSED'),
      TextTrackStyle:class {},
    },
  };
  window.addEventListener('pagehide', clear, {once:true});
})();
