(function exposeReceiverCore(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.SweetReceiverCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createReceiverCore() {
  'use strict';

  function text(value) {
    return String(value || '').trim();
  }

  // Public language bundles in the December sender (including el-CY and sr-ME).
  // This is the language of our controls, never a content or track language.
  const siteUiLanguages = new Set('en sq bs bg hr cs et el hu lv lt mk pl ro ru sr sk sl uk'.split(' '));
  function resolveUiLanguage(value) {
    if (typeof value !== 'string' || value.length > 40) return 'en';
    const raw = value.trim().replace(/_/g, '-').toLowerCase();
    if (raw === 'al') return 'sq'; // historical site route alias, not a country lookup
    if (raw === 'bs-ba-ba') return 'bs-BA';
    const m = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?$/.exec(raw);
    if (!m || !siteUiLanguages.has(m[1])) return 'en';
    return [m[1], m[2] && m[2][0].toUpperCase()+m[2].slice(1), m[3]?.toUpperCase()].filter(Boolean).join('-');
  }

  function allowsPlaybackRate(presentation) {
    if (!presentation || presentation.isLive || presentation.contentKind === 'live') return false;
    return ['recording', 'movie', 'series'].includes(presentation.contentKind);
  }

  function resolveRequestedRate(presentation, rate) {
    return allowsPlaybackRate(presentation) && Number.isFinite(rate) && rate >= 0.25 && rate <= 2
      ? rate : 1;
  }

  function pictureObjectFit(mode, videoWidth, videoHeight, boxWidth, boxHeight) {
    if (mode === 'fill') return 'fill';
    if (mode === 'fit') return 'contain';
    if (mode !== 'fixed-width' && mode !== 'fixed-height') return null;
    if (![videoWidth, videoHeight, boxWidth, boxHeight].every(n => Number.isFinite(n) && n > 0)) {
      return 'contain'; // loadedmetadata/resize re-evaluates this provisional fit
    }
    const sourceIsWider = videoWidth / videoHeight >= boxWidth / boxHeight;
    // Both choices preserve the pixel aspect. E.g. 4:3 fitted to the width
    // of a 16:9 screen must crop vertically rather than stretch horizontally.
    return (mode === 'fixed-width') === sourceIsWider ? 'contain' : 'cover';
  }

  function findReceiverVideo(playerElement) {
    // CAF can encapsulate the actual element; probing an open shadow root alone
    // doesn't work on every receiver.
    let media;
    try { media = playerElement?.getMediaElement?.(); } catch (_) {}
    if (!media) media = playerElement?.shadowRoot?.querySelector('video') || playerElement?.querySelector('video');
    return media?.tagName === 'VIDEO' ? media : null;
  }

  function applyPlaybackRate(mediaElement, rate) {
    if (!mediaElement || !Number.isFinite(rate) || rate < 0.25 || rate > 2) {
      return false;
    }
    try {
      if (mediaElement.playbackRate !== rate) mediaElement.playbackRate = rate;
      return mediaElement.playbackRate === rate;
    } catch (_) {
      // Some TV decoders reject rates supported by the browser/CAF.
      return false;
    }
  }

  /**
   * @template T
   * @param {{maxHeight?: number|null}} playback
   * @param {() => T} createAbrManager
   */
  function createShakaPlaybackConfig(playback, createAbrManager) {
    const maxHeight = Number(playback.maxHeight);
    return {
      // Applies only to the HLS parser, including loads without sender metadata.
      manifest: {hls: {sequenceMode: true}},
      // CAF reuses its Shaka player. A new factory identity also replaces the
      // ABR manager, so replacement loads cannot reuse its old variant list.
      abrFactory: () => createAbrManager(),
      // Clear the hard limit from earlier loads. A media playlist may expose
      // only one height; rejecting it here can fail loading with Shaka 4032.
      restrictions: {
        maxHeight: Infinity,
      },
      abr: {
        // Prefer the requested ceiling among playable variants. Shaka can
        // choose the lowest bandwidth if no variant meets that ceiling.
        restrictions: {
          maxHeight: Number.isFinite(maxHeight) && maxHeight > 0
            ? maxHeight
            : Infinity,
        },
      },
    };
  }

  function hasMultipleVideoQualities(options) {
    const heights = new Set();
    for (const option of Array.isArray(options) ? options : []) {
      const height = Number(option?.maxHeight);
      if (Number.isFinite(height) && height > 0) {
        heights.add(height);
      }
    }
    return heights.size > 1;
  }

  /**
   * Returns a CAF-compatible HLS packaging description only when both media
   * segment formats are known. Guessing TS for CMAF causes black video on
   * affected Cast devices, so unknown streams must remain autodetected.
   */
  function resolveHlsPackaging(customData = {}) {
    const segmentFormat = text(customData.hlsSegmentFormat).toUpperCase();
    const videoSegmentFormat = text(customData.hlsVideoSegmentFormat).toUpperCase();

    if (segmentFormat === 'FMP4' && videoSegmentFormat === 'FMP4') {
      return {segmentFormat: 'FMP4', videoSegmentFormat: 'FMP4'};
    }
    if (segmentFormat === 'TS' && videoSegmentFormat === 'MPEG2_TS') {
      return {segmentFormat: 'TS', videoSegmentFormat: 'MPEG2_TS'};
    }
    return null;
  }

  function resolveSubtitleAppearance(value = {}) {
    const size = text(value.size);
    const style = text(value.style);
    const validSizes = ['small', 'medium', 'large'];
    const validStyles = ['drop-shadow', 'dark', 'contrast', 'light'];

    if (!validSizes.includes(size) || !validStyles.includes(style)) {
      return null;
    }
    return {size, style};
  }

  function shouldNotifyPlaybackEnded({
    endedReason = '',
    endOfStreamReason = '',
    hasPlaybackError = false,
    hasPresentation = false,
    isRecording = false,
    isSeries = false,
    presentationStartTerminal = false,
    replacementLoadActive = false,
  } = {}) {
    return hasPresentation
      && (isSeries || isRecording)
      && !hasPlaybackError
      && !presentationStartTerminal
      && !replacementLoadActive
      && endedReason === endOfStreamReason;
  }

  /**
   * Builds only the copy rendered by the receiver above OEM native controls.
   * The native player receives artwork separately; it must not receive the
   * sender's generic DRM/type labels, otherwise LG renders duplicate metadata.
   */
  function nativeHeaderPresentation(presentation = {}) {
    const isChannel = Boolean(presentation.isLive || presentation.isRecording);
    const mediaTitle = text(presentation.title);
    const channelTitle = text(presentation.channelTitle);
    const programmeTitle = text(presentation.programmeTitle);
    const title = isChannel ? (channelTitle || mediaTitle) : mediaTitle;

    let subtitle = '';
    if (presentation.isRecording) {
      subtitle = programmeTitle || (mediaTitle !== title ? mediaTitle : '');
    } else if (presentation.isSeries) {
      subtitle = text(presentation.subtitle);
    }

    return {
      visible: Boolean(title),
      layout: isChannel ? 'channel' : 'movie',
      title,
      subtitle,
      artworkUrl: text(presentation.artworkUrl),
    };
  }

  /**
   * LG/WebOS renders a native metadata panel in addition to Custom Receiver
   * DOM. Keep visual assets available to the platform, but remove textual
   * fields: our header is the single source of title, episode and programme
   * copy, so the native panel must not duplicate it underneath.
   */
  function nativeOverlayMetadata(metadata = {}) {
    return {
      ...metadata,
      title: '',
      subtitle: '',
    };
  }

  /**
   * Native CAF overlays are not consistent across receiver devices. In
   * particular, WebOS can report its overlay as hidden before it has painted
   * the first native controls frame. Keep the receiver header briefly while
   * that hand-off settles instead of immediately hiding it.
   */
  function nativeHeaderVisibilityMode({
    hasPresentation = false,
    overlayVisibility = null,
    initial = false,
  } = {}) {
    if (!hasPresentation) {
      return 'hide';
    }
    if (overlayVisibility === true) {
      return 'follow';
    }
    if (initial || overlayVisibility === null) {
      return 'grace';
    }
    return 'hide';
  }

  function messageMatchesPlayback(message, presentation) {
    if (!presentation || !message) return false;
    const contentKey = String(message.contentKey || '');
    if (!contentKey || contentKey !== presentation.contentKey) return false;
    // Older senders do not include loadId. New senders must identify the
    // exact replacement LOAD, not just the movie/channel being played.
    if (!Object.prototype.hasOwnProperty.call(message, 'loadId')) return true;
    return Number.isFinite(message.loadId) && message.loadId === presentation.loadId;
  }

  function recordingClockEpoch(presentation, positionSeconds) {
    const start = presentation?.programmeStart;
    if (!presentation?.isRecording || presentation.isLive
        || !Number.isFinite(start) || start <= 0
        || !Number.isFinite(positionSeconds) || positionSeconds < 0) return null;
    const epoch = start + positionSeconds;
    return Number.isFinite(new Date(epoch * 1000).getTime()) ? epoch : null;
  }

  function normalizePlaybackSettings(requestSettings, mediaSettings) {
    const data = {...requestSettings, ...mediaSettings};
    if (data.isRecording === true || data.contentKind === 'recording') {
      data.isRecording = true;
      data.isLive = false;
    }
    return data;
  }

  function playbackSeekWindow(presentation, duration, ranges, position, now = Date.now() / 1000) {
    if (presentation?.isLive) return null;
    const finite = Number.isFinite(duration) && duration > 0;
    if (presentation?.isRecording && (!finite || presentation.programmeEnd > now)) {
      // A growing archive may have no finite duration. Only advertise time
      // the media element can actually seek to, not the scheduled EPG end.
      let nearest = null, distance = Infinity;
      for (let i = 0; i < (ranges?.length || 0); i++) {
        const start = ranges.start(i), end = ranges.end(i);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
        const gap = Math.max(start - position, position - end, 0);
        if (!nearest || gap < distance) { nearest = {start, end}; distance = gap; }
      }
      return nearest;
    }
    return finite ? {start: 0, end: duration} : null;
  }

  function isRawAndroidRemoteKey(key, eventCode, platform) {
    // Native KeyEvent values collide with DOM letter and function-key codes.
    // An identified DOM key always wins; "CrKey" alone says nothing about OS.
    return /\bandroid\b/i.test(platform || '')
      && [key, eventCode].every(name => !name || name === 'Unidentified');
  }

  function remoteSeekDirection(key, eventCode, code, platform = '') {
    if (key === 'MediaRewind' || eventCode === 'MediaRewind' || code === 412) return -1;
    if (key === 'MediaFastForward' || eventCode === 'MediaFastForward' || code === 417) return 1;
    if (isRawAndroidRemoteKey(key, eventCode, platform)) {
      if (code === 89) return -1;
      if (code === 90) return 1;
    }
    return 0;
  }

  function remotePlaybackCommand(key, eventCode, code, platform = '') {
    const names = [key, eventCode];
    if (names.some(name => /^(?:Arrow)?(?:Left|Right|Up|Down)$/.test(name))) return null;
    if (names.includes('MediaPlayPause')) return 'toggle';
    if (names.includes('MediaPlay') || names.includes('Play')) return 'play';
    if (names.includes('MediaPause') || names.includes('Pause')) return 'pause';
    if (names.includes('MediaStop') || code === 178 || code === 413) return 'stop';
    if (code === 179 || code === 10252) return 'toggle';
    if (code === 415) return 'play';
    if (isRawAndroidRemoteKey(key, eventCode, platform)) {
      if (code === 85) return 'toggle';
      if (code === 86) return 'stop';
      if (code === 126) return 'play';
      if (code === 127) return 'pause';
    }
    // Both Tizen and webOS document 19 as Pause; Android's raw DPAD_UP is
    // also 19. Never repurpose an unidentified Android/generic remote key.
    if (code === 19 && /\b(?:tizen|web[o0]s|netcast)\b/i.test(platform)
        && !/\bandroid\b/i.test(platform)) return 'pause';
    return null;
  }

  function seekHasSettled(target, commitPending, actual) {
    return !commitPending && Number.isFinite(target) && Number.isFinite(actual)
      && Math.abs(actual - target) < 2.5;
  }

  function trackIdOrNone(value) {
    if (typeof value !== 'number'
        && (typeof value !== 'string' || value.trim() === '')) return -1;
    const id = Number(value);
    return Number.isSafeInteger(id) && id >= 0 ? id : -1;
  }

  // A quality change can LOAD the very same content again. Its CAF track
  // IDs live in a new generation even when the sender omits its loadId.
  function createSubtitleSelectionGuard(durationMs) {
    let lock = null;
    return {
      remember(id, generation, now = Date.now()) {
        lock = {id, generation, expiresAt: now + durationMs};
      },
      shouldIgnore(id, generation, now = Date.now()) {
        if (lock && lock.generation === generation && now <= lock.expiresAt
            && lock.id !== id) return true;
        lock = null;
        return false;
      },
    };
  }

  // Keep opaque signed queries unchanged. Only the local, same-origin test server
  // may serve cleartext; never let a production LOAD inherit that exception.
  function resourceUrl(raw, base, upgrade = false, page = globalThis.location?.href) {
    if (typeof raw !== 'string' || !raw || /[\u0000-\u0020\u007f\\]/.test(raw)) return '';
    try {
      const url = new URL(raw, base || undefined);
      if (url.username || url.password) return '';
      if (url.protocol === 'http:' && page && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
          && url.origin === new URL(page).origin) return url.href;
      if (upgrade && url.protocol === 'http:') url.protocol = 'https:';
      return url.protocol === 'https:' ? url.href : '';
    } catch (_) { return ''; }
  }

  function safePlaybackCode(value, hls = globalThis.Hls) {
    if (typeof value !== 'string' && !Number.isSafeInteger(value)) return 'UNKNOWN';
    const fixed = new Set(('UNKNOWN ERROR HLS_ERROR HLS_LIBRARY_UNAVAILABLE HLS_NOT_SUPPORTED HLS_SUPPORT_CHECK_FAILED ' +
      'HLS_LOAD_FAILED CAST_LOAD_INIT_FAILED CAST_MEDIA_MISSING MEDIA_URL_INVALID WIDEVINE_LICENSE_MISSING NO_SUPPORTED_VIDEO_RENDITION ' +
      'DASH_LIBRARY_UNAVAILABLE DASH_START_TIMEOUT DASH_INIT_FAILED DASH_CERTIFICATE_FAILED DASH_LOAD_FAILED ' +
      'START_TIMEOUT LOAD MANIFEST MEDIA PAUSED KID_NOT_IN_PLAYLIST INIT_BOX KEY_FORMAT NO_LICENSE_URL ' +
      'BEFORE_LICENSE UNMATCHED_SESSION NO_HTTP_STATUS USABLE DRM_POLICY_UNAVAILABLE DRM_URL_INVALID ' +
      'DRM_ENDPOINT_INVALID DRM_LICENSE_HEADERS_UNSUPPORTED DRM_LICENSE_TIMEOUT DRM_LICENSE_NETWORK DRM_LICENSE_INVALID DRM_CANCELLED ' +
      'NotSupportedError InvalidStateError QuotaExceededError NotAllowedError OperationError TypeError').split(' '));
    const knownDetails = new Set(Object.values(hls?.ErrorDetails || {}));
    const knownEvents = new Set(Object.values(hls?.Events || {}));
    return String(value).slice(0,240).split(' / ').slice(0,5).map(token => {
      if (fixed.has(token) || knownDetails.has(token) ||
        /^(?:\d{1,5}|HTTP_[1-5]\d\d|VIDEO_ERROR_[1-4]|DASH_ERROR_(?:\d{1,4}|UNKNOWN)|PLAY_(?:NotAllowedError|NotSupportedError|AbortError))$/.test(token)) return token;
      const m = /^internalException:([a-zA-Z0-9]+):(TypeError|RangeError|ReferenceError|InvalidStateError|NotSupportedError|Error)(?::\d{1,8}:\d{1,8})?$/.exec(token);
      return m && (m[1] === 'EVENT' || knownEvents.has(m[1])) ? token : 'UNKNOWN';
    }).join(' / ');
  }

  function imageTrackUrl(master, base) {
    let best = null, rank = -Infinity;
    for (const line of master.split(/\r?\n/)) {
      if (!line.startsWith('#EXT-X-IMAGE-STREAM-INF:')) continue;
      const attrs = Object.fromEntries(Array.from(line.slice(line.indexOf(':') + 1)
        .matchAll(/(?:^|,)([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g), m => [m[1], m[2] ?? m[3]]));
      if (attrs.CODECS !== 'jpeg' || !attrs.URI) continue;
      const url = resourceUrl(attrs.URI, base, true);
      const height = Number((attrs.RESOLUTION || '').split('x')[1]) || 0;
      const score = height >= 360 ? 1e6 - height : height;
      if (url && score > rank) { best = url; rank = score; }
    }
    return best;
  }

  // No response.text() fallback: without a streaming reader we cannot bound
  // a chunked body. Thumbnails are optional; A/V playback never needs them.
  async function readPreviewPlaylist(response, signal, limit=4*1024*1024) {
    const body=response.body;
    if (!body?.getReader || typeof TextDecoder==='undefined') {
      try { await body?.cancel?.(); } catch (_) {}
      throw new Error('PREVIEW_STREAM_UNAVAILABLE');
    }
    const reader=body.getReader();
    let bytes=new Uint8Array(0), length=0, complete=false;
    try {
      if(Number(response.headers?.get?.('Content-Length'))>limit) throw new Error('PREVIEW_LIMIT');
      while(true) {
        if(signal?.aborted) throw new Error('PREVIEW_CANCELLED');
        const {done,value}=await reader.read();
        if(done) {complete=true; break;}
        if(value.byteLength>limit-length) throw new Error('PREVIEW_LIMIT');
        const total=length+value.byteLength;
        if(total>bytes.length) {
          const next=new Uint8Array(Math.min(limit,Math.max(8192,total,bytes.length*2)));
          next.set(bytes); bytes=next;
        }
        bytes.set(value,length); length=total;
      }
      if(signal?.aborted) throw new Error('PREVIEW_CANCELLED');
      return new TextDecoder().decode(bytes.subarray(0,length));
    } finally {
      try { if(!complete) await reader.cancel(); } catch (_) {}
      reader.releaseLock?.();
    }
  }

  // EPG is already a parsed Cast LOAD (not an HTTP body). Bound the copy and
  // keep the active programme in the centre even if its sender index is large.
  function epgWindow(raw, activeIndex, previous) {
    const supplied=Array.isArray(raw), input=supplied?raw:(previous?.epgItems || []);
    const oldOffset=supplied?0:(previous?.epgWindowOffset || 0);
    const previousGlobal=previous?.activeEpgIndex>=0 ?
      previous.activeEpgIndex+(previous.epgWindowOffset || 0) : -1;
    const global=Number.isSafeInteger(Number(activeIndex)) && activeIndex!=null ? Number(activeIndex) : previousGlobal;
    const active=global-oldOffset;
    const max=256, valid=active>=0 && active<input.length;
    const offset=Math.min(Math.max(0,input.length-max),Math.max(0,(valid?active:0)-(max>>1)));
    const epgItems=input.slice(offset,offset+max).map(item=>({
      title: typeof item?.title==='string'?item.title.slice(0,512):'',
      start: Number(item?.start)||0, end: Number(item?.end)||0,
    }));
    return {epgItems,activeEpgIndex:valid?active-offset:-1,epgWindowOffset:oldOffset+offset};
  }

  function imagePlaylist(body, base) {
    const lines = body.trim().split(/\r?\n/).map(s => s.trim());
    if (lines[0] !== '#EXTM3U') return null;
    const frames = [];
    let start = 0, date = NaN, duration = NaN, gap = false;
    for (const line of lines) {
      if (/^#EXT-X-(?:BYTERANGE|KEY|MAP|TILES|DEFINE):/.test(line) && line !== '#EXT-X-KEY:METHOD=NONE') return null;
      if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) date = Date.parse(line.slice(line.indexOf(':')+1));
      else if (line === '#EXT-X-DISCONTINUITY') date = NaN;
      else if (line === '#EXT-X-GAP') gap = true;
      else if (line.startsWith('#EXTINF:')) duration = Number(line.slice(8).split(',')[0]);
      else if (line && !line.startsWith('#')) {
        const url = resourceUrl(line, base, true);
        if (!Number.isFinite(duration) || duration <= 0 || !url) return null;
        frames.push({start, date, duration, imageUrl:gap ? '' : url});
        start += duration; date += duration * 1000; duration = NaN; gap = false;
      }
    }
    return {frames, growing:!lines.includes('#EXT-X-ENDLIST')};
  }

  function parseThumbnailManifest(body, baseUrl, parseVtt) {
    const source = body.trim();
    if (!source.startsWith('{')) return {cues: parseVtt(source, baseUrl), sprite: null};
    const descriptor = JSON.parse(source);
    const cols = Number(descriptor.columns), rows = Number(descriptor.rows);
    const interval = Number(descriptor.interval);
    if (![cols, rows].every(n => Number.isSafeInteger(n) && n > 0) ||
        !Number.isFinite(interval) || interval <= 0 ||
        typeof descriptor.image_url !== 'string' || !descriptor.image_url.trim()) {
      return {cues: [], sprite: null};
    }
    const url = resourceUrl(descriptor.image_url, baseUrl, true);
    return {cues: [], sprite: url ? {imageUrl:url, cols, rows, interval} : null};
  }

  function createScrubPause(isPaused, pause, play) {
    const owners = new Set();
    let resume = false;
    let restoring = null;
    return {
      buttonPaused() { return owners.size ? !resume : restoring ? false : isPaused(); },
      setPausedIntent(paused) {
        if (!owners.size) return false;
        // A gesture pauses the transport temporarily. Apply the user's
        // explicit Play/Pause decision when its last owner releases.
        resume = !paused;
        return true;
      },
      begin(owner) {
        if (!owners.size) {
          resume = !!restoring || !isPaused();
          restoring = null;
          owners.add(owner);
          if (resume) pause();
          return;
        }
        owners.add(owner);
      },
      finish(owner) {
        if (!owners.delete(owner) || owners.size) return;
        const shouldPlay = resume;
        resume = false;
        if (shouldPlay && isPaused()) {
          const token = restoring = {};
          const settled = () => { if (restoring === token) restoring = null; };
          Promise.resolve(play()).then(settled, settled);
        }
      },
      reset() { owners.clear(); resume = false; restoring = null; },
    };
  }

  return Object.freeze({
    resourceUrl, safePlaybackCode,
    createScrubPause,
    parseThumbnailManifest,
    imageTrackUrl, imagePlaylist, readPreviewPlaylist, epgWindow,
    playbackSeekWindow,
    remoteSeekDirection,
    isRawAndroidRemoteKey,
    remotePlaybackCommand,
    seekHasSettled,
    normalizePlaybackSettings,
    resolveUiLanguage,
    allowsPlaybackRate,
    findReceiverVideo,
    pictureObjectFit,
    resolveRequestedRate,
    recordingClockEpoch,
    messageMatchesPlayback,
    applyPlaybackRate,
    createShakaPlaybackConfig,
    hasMultipleVideoQualities,
    nativeHeaderPresentation,
    nativeHeaderVisibilityMode,
    nativeOverlayMetadata,
    resolveHlsPackaging,
    resolveSubtitleAppearance,
    shouldNotifyPlaybackEnded,
    createSubtitleSelectionGuard,
    trackIdOrNone,
  });
});
