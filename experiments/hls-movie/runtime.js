// Experimental HLS-only runtime. The Cast media bus owns transport/status;
// hls.js alone owns the media source. Adapt the existing SWEET overlay to both.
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
  let engine = null, loading = false, current = null, style = {};
  let reportedDuration = 0;
  let lastBandwidthSample = null;
  let replacementTracks = null;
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
  // Keep the last failure even if Chrome was closed and the receiver restarts.
  const diagKey = 'sweet-cast-diag-v1';
  const diag = [];
  function note(label) {
    if (diag.length >= 64) diag.shift();
    diag.push({t:Date.now(), label});
  }
  function lastFailure() {
    try { return JSON.parse(localStorage.getItem(diagKey) || '[]'); } catch (_) { return []; }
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
  let startupTimer, stage, startupHint, appendRecovery;
  let lastPlayingPosition = 0, playedThisLoad = false;
  function finishAppendRecovery() {
    if (appendRecovery) clearTimeout(appendRecovery.timer);
    appendRecovery = null;
  }
  let qualityLimit = 'Auto', measuredSize = '', ladderInfo = '';
  function drawBadge() {
    if (badge) badge.textContent = (engine?.dash ? 'dash.js 5.3.0' : 'hls.js 1.7.3') + ' · all streams test 43' +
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
  function clear() {
    finishAppendRecovery();
    lastPlayingPosition = 0;
    playedThisLoad = false;
    window.recordingPreviewAt = null;
    finishStartup();
    startupHint = '';
    const previous = engine;
    engine = null; current = null; loading = false;
    measuredSize = ''; qualityLimit = 'Auto'; ladderInfo = '';
    drawBadge();
    reportedDuration = 0;
    previous?.destroy();
  }
  function fail(code) {
    const pending = loading;
    clear();
    mark('ERROR');
    try {
      if (pending) media.sendLoadError('LOAD_FAILED', {code});
      else media.resetMediaElement('ERROR');
    } finally { emit('ERROR', {reason:code}); }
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
    mark('LOAD');
    let request;
    try { request = intercept.get('LOAD')(event.data); }
    catch (_) { return fail('CAST_LOAD_INIT_FAILED'); }
    if (!request?.media) return fail('CAST_MEDIA_MISSING');
    current = request;
    const data = playbackData(request);
    qualityLimit = data.maxHeight > 0 ? data.maxHeight + 'p' : 'Auto';
    const recording = data.isRecording === true || data.contentKind === 'recording';
    const live = !recording && (data.isLive === true || data.contentKind === 'live' || request.media.streamType === 'LIVE');
    record(recording ? 'RECORDING' : live ? 'LIVE' : 'VOD');
    const url = request.media.contentUrl || request.media.contentId;
    if (data.manifestType === 'DASH' || /dash\+xml/i.test(request.media.contentType || '') ||
        /\.mpd(?:[?#]|$)/i.test(url) || data.scheme === 'HTTP_DASH') {
      if (!window.createSweetDash) return fail('DASH_LIBRARY_UNAVAILABLE');
      if (!data.licenseUrl && (data.protectionSystem === 'WIDEVINE' || data.drm?.type === 'DRM_WIDEVINE'))
        return fail('WIDEVINE_LICENSE_MISSING');
      note('DASH:LOAD');
      subtitlesOff = data.selectedSubtitleId === -1;
      const dash = window.createSweetDash({video,url,data,live,autoplay:request.autoplay!==false,start:request.currentTime,
        onError:code=>{if(engine===dash) fail(code);},
        onTracks:()=>{if(engine===dash) emit('SWEET_TRACKS_UPDATED');}});
      engine=dash;
      startupTimer=setTimeout(()=>{if(engine===dash) fail('DASH_START_TIMEOUT');},45000);
      dash.start();
      return;
    }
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
      const drm = data.licenseUrl ? {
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
      const Loader = Hls.DefaultConfig?.loader;
      const repairedPlaylists = new Map();
      let imagesUrl, images, fetching = false, retryAfter = 0;
      if (recording) window.recordingPreviewAt = position => {
        if (!imagesUrl || engine !== hls) return null;
        const fragments = hls.levels?.[hls.currentLevel]?.details?.fragments || [];
        const f = fragments.find(f => position >= f.start && position < f.start + f.duration);
        const date = Number.isFinite(f?.programDateTime)
          ? f.programDateTime + (position - f.start) * 1000
          : data.programmeStart > 0 ? (Number(data.programmeStart) + position) * 1000 : NaN;
        const frame = images?.frames.find(frame => Number.isFinite(frame.date) && Number.isFinite(date)
          ? date >= frame.date && date < frame.date + frame.duration * 1000
          : position >= frame.start && position < frame.start + frame.duration);
        if (!frame && (!images || images.growing) && !fetching && Date.now() >= retryAfter) {
          fetching = true;
          fetch(imagesUrl, {credentials:'omit', cache:'no-cache'}).then(async response => {
            if (!response.ok) return;
            const next = SweetReceiverCore.imagePlaylist(await response.text(), response.url || imagesUrl);
            if (engine === hls && next) images = next;
          }).catch(() => {}).finally(() => {
            fetching = false; retryAfter = Date.now() + 2000;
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
        load(ctx, config, callbacks) {
          super.load(ctx, config, {...callbacks, onSuccess: async (...args) => {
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
                    const guard = new AbortController();
                    const timeout = setTimeout(() => guard.abort(), 5000);
                    try {
                      const result = await movieRepairPlaylist(source, base, step => record(kind + ':' + step), guard.signal);
                      args[0].data = result;
                      if (result !== source && source.length + result.length <= 512 * 1024) {
                        if (repairedPlaylists.size >= 8) repairedPlaylists.delete(repairedPlaylists.keys().next().value);
                        repairedPlaylists.set(base, {source, result});
                      }
                    } finally { clearTimeout(timeout); }
                  }
                }
              }
            } catch (_) { record('PLAYLIST_PROBE_FAILED'); }
            if (engine === hls && !this.stats?.aborted) callbacks.onSuccess(...args);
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
      let startupAssistArmed = request.autoplay !== false;
      hls.on(Hls.Events.BUFFER_APPENDED, () => {
        if (!startupAssistArmed || engine !== hls || playedThisLoad || appendRecovery || video.seeking || video.ended) return;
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
      startupTimer = setTimeout(() => {
        if (engine === hls) fail('START_TIMEOUT / ' + stage + (startupHint ? ' / ' + startupHint : ''));
      }, 45000);
      hls.on(Hls.Events.ERROR, (_, e) => {
        if (engine !== hls) return;
        if (e.fatal || e.type === 'keySystemError' || /^buffer/.test(e.details)) {
          const detail = Object.values(Hls.ErrorDetails || {}).includes(e.details) ? e.details : 'other';
          const track = e.sourceBufferName || e.frag?.type;
          const cause = ['QuotaExceededError','InvalidStateError','NotSupportedError','OperationError'].includes(e.error?.name) ? e.error.name : 'other';
          note(['HLS', detail, e.fatal ? 'fatal' : 'warning', ['video','audio','main','audiovideo'].includes(track) ? track : 'unknown',
            Math.floor(video.currentTime || 0), cause, Number(video.error?.code || 0)].join(':'));
          if (e.fatal) {
            try { localStorage.setItem(diagKey, JSON.stringify(diag)); } catch (_) {}
          }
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
          code += ' / ' + [reason, stage, usable && 'USABLE', firstDrmError].filter(Boolean).join(' / ');
        }
        // A running VOD can recover a broken SourceBuffer without a new Cast LOAD.
        // Never retry authorization/key failures or loop on a bad fragment.
        const resetPosition = video.currentTime === 0 && lastPlayingPosition > 0 && cause === 'InvalidStateError';
        const recoverLive = live && playedThisLoad && cause === 'InvalidStateError' &&
          typeof hls.detachMedia === 'function' && typeof hls.attachMedia === 'function';
        if (code === 'bufferAppendError' && !attemptedAppendRecovery && !recording &&
            !loading && !video.ended && (recoverLive || (!live && (resetPosition || (!video.paused && !video.seeking && video.currentTime > 0)))) &&
            (recoverLive || typeof hls.recoverMediaError === 'function')) {
          attemptedAppendRecovery = true;
          note(recoverLive ? 'HLS:appendRecovery:live' : 'HLS:appendRecovery:start');
          appendRecovery = {live:recoverLive, position:recoverLive ? null : resetPosition ? lastPlayingPosition : video.currentTime, resetPosition:!live && resetPosition, timer:setTimeout(() => {
            if (engine === hls && appendRecovery) fail('bufferAppendError');
          }, 15000)};
          try {
            if (recoverLive) { hls.detachMedia(); hls.attachMedia(video); }
            else hls.recoverMediaError();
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
          Promise.resolve(video.play()).catch(() => {});
        }
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (engine !== hls) return;
        reportLadder();
        mark('MEDIA');
        if (data.maxHeight > 0) {
          const variants = hls.levels.map((level, index) => ({height:level.height, index}))
            .filter(v => Number.isFinite(v.height) && v.height > 0)
            .sort((a, b) => b.height - a.height);
          const choice = variants.find(v => v.height <= data.maxHeight) || variants[variants.length - 1];
          if (choice) {
            hls.startLevel = choice.index;
            hls.loadLevel = choice.index; // Manual rendition, not an ABR index ceiling.
            if (choice.height !== Number(data.maxHeight)) qualityLimit += ' (' + choice.height + 'p)';
          } else qualityLimit += ' (Auto)';
        }
        video.autoplay = request.autoplay !== false;
        if (video.autoplay) Promise.resolve().then(() => {
          if (engine === hls) return video.play();
        }).catch(e => {
          if (engine === hls && e.name !== 'AbortError') fail('PLAY_' + e.name);
        });
      });
      hls.attachMedia(video);
    } catch (_) { fail('HLS_LOAD_FAILED'); }
  };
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
    if (engine && appendRecovery?.resetPosition && video.currentTime === 0)
      video.currentTime = appendRecovery.position;
    if (!engine || !loading || video.readyState < 1) return;
    loading = false;
    measureVideo();
    if (subtitlesOff) engine.subtitleTrack = -1;
    reportDuration();
    if (current?.autoplay === false) { finishStartup(); mark('PAUSED'); }
    const audioMatch = matchingRendition(engine.audioTracks, replacementTracks?.audio);
    emit('PLAYER_LOAD_COMPLETE', {
      replaceAudioId:Boolean(replacementTracks?.audio),
      matchedAudio:audioMatch >= 0 ? audioMatch : replacementTracks?.audio ? engine.audioTrack : -1,
      replaceSubtitleId:Boolean(replacementTracks?.subtitle),
      matchedSubtitle:matchingRendition(engine.subtitleTracks, replacementTracks?.subtitle),
      off:replacementTracks?.off,
    });
  });
  video.addEventListener('playing', () => {
    if (!engine || loading || video.paused || video.ended || video.readyState < 2) return;
    playedThisLoad = true;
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
    if (appendRecovery && appendRecovery.position !== null && video.currentTime > appendRecovery.position + 0.25) {
      note('HLS:appendRecovery:continued');
      finishAppendRecovery();
    }
    if (engine && !loading) emit('TIME_UPDATE');
  });
  video.addEventListener('pause', () => {
    if (engine && !loading && video.paused && !video.ended) {
      if (video.currentTime > 0 && !appendRecovery) { lastPlayingPosition = 0; playedThisLoad = false; }
      emit('PAUSE');
    }
  });
  video.addEventListener('seeked', () => {
    if (engine && video.readyState >= 2 && !appendRecovery) lastPlayingPosition = video.currentTime || 0;
  });
  video.addEventListener('waiting', () => { if (engine) emit('BUFFERING',{isBuffering:true}); });
  video.addEventListener('canplay', () => { if (engine) emit('BUFFERING',{isBuffering:false}); });
  video.addEventListener('ended', () => {
    // The element is reused: a queued event for A must not finish a loading B.
    // Read the final state before Cast v2's non-capturing listener can clear
    // src and call load() at queue end. Keep the SDK's default handling intact.
    if (engine && !loading && video.ended) emit('MEDIA_FINISHED', {
      endedReason:'END_OF_STREAM', currentMediaTime:video.currentTime, confirmedElementEnd:true,
    });
  }, true);
  const defaultStop = media.onStop.bind(media);
  const defaultSeek = media.onSeek?.bind(media);
  if (defaultSeek) media.onSeek = event => {
    if (Number.isFinite(event.data?.currentTime)) traceControlsRequest('CAST_SEEK_REQUEST');
    defaultSeek(event);
    if (engine && Number.isFinite(event.data?.currentTime))
      emit('REQUEST_SEEK', {requestData:event.data});
  };
  media.onStop = event => { clear(); defaultStop(event); emit('REQUEST_STOP',{confirmedTransportStop:true}); };
  const manager = {
    trySwitchQuality(height, presentation) {
      const hls = engine, data = playbackData(current);
      if (!hls || loading || data.contentKey !== presentation.contentKey ||
          data.loadId !== presentation.loadId) return false;
      if (hls.dash) return hls.quality(height);
      if (!hls.levels?.length) return false;
      const levels = hls.levels;
      // Some TV decoders stall on an in-place HD/UHD transition. Use the
      // sender's normal replacement LOAD for UHD TV, including leaving Auto
      // when the decoded or currently selected rendition is already UHD.
      if ((presentation.isLive || presentation.isRecording) &&
          [height, presentation.maxHeight, video.videoHeight, levels[hls.currentLevel]?.height]
            .some(value => value >= 2160)) return false;
      const index = levels.findIndex(level => level.height === height);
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
    // Playback is configured in media.onLoad; never call the CAF/Shaka hook.
    setMediaPlaybackInfoHandler() {},
    setMessageInterceptor: (type, fn) => intercept.set(type, fn),
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    getAudioTracksManager: () => audio, getTextTracksManager: () => text,
    getDurationSec: () => video.duration, getCurrentTimeSec: () => video.currentTime,
    getPlayerState: () => !current ? 'IDLE' : loading ? 'BUFFERING' : video.paused ? 'PAUSED' : 'PLAYING',
    play: () => video.play(), pause: () => video.pause(), seek: t => { video.currentTime = t; },
    stop: () => { clear(); media.resetMediaElement('CANCELLED'); emit('REQUEST_STOP'); },
  };
  const context = {
    getPlayerManager: () => manager,
    addCustomMessageListener(ns, fn) {
      const bus = transport.getCastMessageBus(ns, sdk.CastMessageBus.MessageType.JSON);
      buses.set(ns, bus); bus.onMessage = event => {
        if (event.data?.type === 'receiver-diag-read') {
          bus.send(event.senderId, {type:'receiver-diag', recent:diag.slice(), failure:lastFailure()});
        } else if (event.data?.type === 'movie-test-trace-read') {
          bus.send(event.senderId, {type:'movie-test-trace', build:43, trace:trace.slice()});
        } else fn(event);
      };
    },
    sendCustomMessage(ns, id, msg) { if (id) buses.get(ns)?.send(id,msg); else buses.get(ns)?.broadcast(msg); },
    start: () => { mark('WAIT_LOAD'); transport.start(); }, stop: () => transport.stop(),
  };
  window.cast.framework = {
    CastReceiverContext:{getInstance:() => context}, CastReceiverOptions:class {},
    system:{MessageType:{JSON:'JSON'}}, events:{
      EventType:keys('ERROR PLAYER_LOAD_COMPLETE REQUEST_STOP BUFFERING MEDIA_FINISHED MEDIA_STATUS PAUSE PLAYING TIME_UPDATE REQUEST_SEEK SWEET_TRACKS_UPDATED'),
      EndedReason:{END_OF_STREAM:'END_OF_STREAM'},
    }, messages:{
      MessageType:keys('LOAD EDIT_TRACKS_INFO SET_PLAYBACK_RATE'), PlayerState:keys('IDLE BUFFERING PLAYING PAUSED'),
      StreamType:keys('LIVE BUFFERED'), HlsSegmentFormat:keys('TS FMP4'), HlsVideoSegmentFormat:keys('MPEG2_TS FMP4'),
      TextTrackWindowType:keys('ROUNDED_CORNERS'), TextTrackEdgeType:keys('NONE OUTLINE DROP_SHADOW RAISED DEPRESSED'),
      TextTrackStyle:class {},
    },
  };
  window.addEventListener('pagehide', clear, {once:true});
})();
