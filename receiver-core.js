var __defProp = Object.defineProperty;
var __defProps = Object.defineProperties;
var __getOwnPropDescs = Object.getOwnPropertyDescriptors;
var __getOwnPropSymbols = Object.getOwnPropertySymbols;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __propIsEnum = Object.prototype.propertyIsEnumerable;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __spreadValues = (a, b) => {
  for (var prop in b || (b = {}))
    if (__hasOwnProp.call(b, prop))
      __defNormalProp(a, prop, b[prop]);
  if (__getOwnPropSymbols)
    for (var prop of __getOwnPropSymbols(b)) {
      if (__propIsEnum.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    }
  return a;
};
var __spreadProps = (a, b) => __defProps(a, __getOwnPropDescs(b));
var __async = (__this, __arguments, generator) => {
  return new Promise((resolve, reject) => {
    var fulfilled = (value) => {
      try {
        step(generator.next(value));
      } catch (e) {
        reject(e);
      }
    };
    var rejected = (value) => {
      try {
        step(generator.throw(value));
      } catch (e) {
        reject(e);
      }
    };
    var step = (x) => x.done ? resolve(x.value) : Promise.resolve(x.value).then(fulfilled, rejected);
    step((generator = generator.apply(__this, __arguments)).next());
  });
};
(function exposeReceiverCore(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.SweetReceiverCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createReceiverCore() {
  "use strict";
  function text(value) {
    return String(value || "").trim();
  }
  const siteUiLanguages = new Set("en sq bs bg hr cs et el hu lv lt mk pl ro ru sr sk sl uk".split(" "));
  function resolveUiLanguage(value) {
    var _a;
    if (typeof value !== "string" || value.length > 40) return "en";
    const raw = value.trim().replace(/_/g, "-").toLowerCase();
    if (raw === "al") return "sq";
    if (raw === "bs-ba-ba") return "bs-BA";
    const m = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?$/.exec(raw);
    if (!m || !siteUiLanguages.has(m[1])) return "en";
    return [m[1], m[2] && m[2][0].toUpperCase() + m[2].slice(1), (_a = m[3]) == null ? void 0 : _a.toUpperCase()].filter(Boolean).join("-");
  }
  function allowsPlaybackRate(presentation) {
    if (!presentation || presentation.isLive || presentation.contentKind === "live") return false;
    return ["recording", "movie", "series"].includes(presentation.contentKind);
  }
  function resolveRequestedRate(presentation, rate) {
    return allowsPlaybackRate(presentation) && Number.isFinite(rate) && rate >= 0.25 && rate <= 2 ? rate : 1;
  }
  function pictureObjectFit(mode, videoWidth, videoHeight, boxWidth, boxHeight) {
    if (mode === "fill") return "fill";
    if (mode === "fit") return "contain";
    if (mode !== "fixed-width" && mode !== "fixed-height") return null;
    if (![videoWidth, videoHeight, boxWidth, boxHeight].every((n) => Number.isFinite(n) && n > 0)) {
      return "contain";
    }
    const sourceIsWider = videoWidth / videoHeight >= boxWidth / boxHeight;
    return mode === "fixed-width" === sourceIsWider ? "contain" : "cover";
  }
  function findReceiverVideo(playerElement) {
    var _a, _b;
    let media;
    try {
      media = (_a = playerElement == null ? void 0 : playerElement.getMediaElement) == null ? void 0 : _a.call(playerElement);
    } catch (_) {
    }
    if (!media) media = ((_b = playerElement == null ? void 0 : playerElement.shadowRoot) == null ? void 0 : _b.querySelector("video")) || (playerElement == null ? void 0 : playerElement.querySelector("video"));
    return (media == null ? void 0 : media.tagName) === "VIDEO" ? media : null;
  }
  function applyPlaybackRate(mediaElement, rate) {
    if (!mediaElement || !Number.isFinite(rate) || rate < 0.25 || rate > 2) {
      return false;
    }
    try {
      if (mediaElement.playbackRate !== rate) mediaElement.playbackRate = rate;
      return mediaElement.playbackRate === rate;
    } catch (_) {
      return false;
    }
  }
  function createShakaPlaybackConfig(playback, createAbrManager) {
    const maxHeight = Number(playback.maxHeight);
    return {
      // Applies only to the HLS parser, including loads without sender metadata.
      manifest: { hls: { sequenceMode: true } },
      // CAF reuses its Shaka player. A new factory identity also replaces the
      // ABR manager, so replacement loads cannot reuse its old variant list.
      abrFactory: () => createAbrManager(),
      // Clear the hard limit from earlier loads. A media playlist may expose
      // only one height; rejecting it here can fail loading with Shaka 4032.
      restrictions: {
        maxHeight: Infinity
      },
      abr: {
        // Prefer the requested ceiling among playable variants. Shaka can
        // choose the lowest bandwidth if no variant meets that ceiling.
        restrictions: {
          maxHeight: Number.isFinite(maxHeight) && maxHeight > 0 ? maxHeight : Infinity
        }
      }
    };
  }
  function hasMultipleVideoQualities(options) {
    const heights = /* @__PURE__ */ new Set();
    for (const option of Array.isArray(options) ? options : []) {
      const height = Number(option == null ? void 0 : option.maxHeight);
      if (Number.isFinite(height) && height > 0) {
        heights.add(height);
      }
    }
    return heights.size > 1;
  }
  function resolveHlsPackaging(customData = {}) {
    const segmentFormat = text(customData.hlsSegmentFormat).toUpperCase();
    const videoSegmentFormat = text(customData.hlsVideoSegmentFormat).toUpperCase();
    if (segmentFormat === "FMP4" && videoSegmentFormat === "FMP4") {
      return { segmentFormat: "FMP4", videoSegmentFormat: "FMP4" };
    }
    if (segmentFormat === "TS" && videoSegmentFormat === "MPEG2_TS") {
      return { segmentFormat: "TS", videoSegmentFormat: "MPEG2_TS" };
    }
    return null;
  }
  function resolveSubtitleAppearance(value = {}) {
    const size = text(value.size);
    const style = text(value.style);
    const validSizes = ["small", "medium", "large"];
    const validStyles = ["drop-shadow", "dark", "contrast", "light"];
    if (!validSizes.includes(size) || !validStyles.includes(style)) {
      return null;
    }
    return { size, style };
  }
  function shouldNotifyPlaybackEnded({
    endedReason = "",
    endOfStreamReason = "",
    hasPlaybackError = false,
    hasPresentation = false,
    isRecording = false,
    isSeries = false,
    presentationStartTerminal = false,
    replacementLoadActive = false
  } = {}) {
    return hasPresentation && (isSeries || isRecording) && !hasPlaybackError && !presentationStartTerminal && !replacementLoadActive && endedReason === endOfStreamReason;
  }
  function nativeHeaderPresentation(presentation = {}) {
    const isChannel = Boolean(presentation.isLive || presentation.isRecording);
    const mediaTitle = text(presentation.title);
    const channelTitle = text(presentation.channelTitle);
    const programmeTitle = text(presentation.programmeTitle);
    const title = isChannel ? channelTitle || mediaTitle : mediaTitle;
    let subtitle = "";
    if (presentation.isRecording) {
      subtitle = programmeTitle || (mediaTitle !== title ? mediaTitle : "");
    } else if (presentation.isSeries) {
      subtitle = text(presentation.subtitle);
    }
    return {
      visible: Boolean(title),
      layout: isChannel ? "channel" : "movie",
      title,
      subtitle,
      artworkUrl: text(presentation.artworkUrl)
    };
  }
  function nativeOverlayMetadata(metadata = {}) {
    return __spreadProps(__spreadValues({}, metadata), {
      title: "",
      subtitle: ""
    });
  }
  function nativeHeaderVisibilityMode({
    hasPresentation = false,
    overlayVisibility = null,
    initial = false
  } = {}) {
    if (!hasPresentation) {
      return "hide";
    }
    if (overlayVisibility === true) {
      return "follow";
    }
    if (initial || overlayVisibility === null) {
      return "grace";
    }
    return "hide";
  }
  function messageMatchesPlayback(message, presentation) {
    if (!presentation || !message) return false;
    const contentKey = String(message.contentKey || "");
    if (!contentKey || contentKey !== presentation.contentKey) return false;
    if (!Object.prototype.hasOwnProperty.call(message, "loadId")) return true;
    return Number.isFinite(message.loadId) && message.loadId === presentation.loadId;
  }
  function recordingClockEpoch(presentation, positionSeconds) {
    const start = presentation == null ? void 0 : presentation.programmeStart;
    if (!(presentation == null ? void 0 : presentation.isRecording) || presentation.isLive || !Number.isFinite(start) || start <= 0 || !Number.isFinite(positionSeconds) || positionSeconds < 0) return null;
    const epoch = start + positionSeconds;
    return Number.isFinite(new Date(epoch * 1e3).getTime()) ? epoch : null;
  }
  function normalizePlaybackSettings(requestSettings, mediaSettings) {
    const data = __spreadValues(__spreadValues({}, requestSettings), mediaSettings);
    if (data.isRecording === true || data.contentKind === "recording") {
      data.isRecording = true;
      data.isLive = false;
    }
    return data;
  }
  function playbackSeekWindow(presentation, duration, ranges, position, now = Date.now() / 1e3) {
    if (presentation == null ? void 0 : presentation.isLive) return null;
    const finite = Number.isFinite(duration) && duration > 0;
    if ((presentation == null ? void 0 : presentation.isRecording) && (!finite || presentation.programmeEnd > now)) {
      let nearest = null, distance = Infinity;
      for (let i = 0; i < ((ranges == null ? void 0 : ranges.length) || 0); i++) {
        const start = ranges.start(i), end = ranges.end(i);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
        const gap = Math.max(start - position, position - end, 0);
        if (!nearest || gap < distance) {
          nearest = { start, end };
          distance = gap;
        }
      }
      return nearest;
    }
    return finite ? { start: 0, end: duration } : null;
  }
  function isRawAndroidRemoteKey(key, eventCode, platform) {
    return /\bandroid\b/i.test(platform || "") && [key, eventCode].every((name) => !name || name === "Unidentified");
  }
  function remoteSeekDirection(key, eventCode, code, platform = "") {
    if (key === "MediaRewind" || eventCode === "MediaRewind" || code === 412) return -1;
    if (key === "MediaFastForward" || eventCode === "MediaFastForward" || code === 417) return 1;
    if (isRawAndroidRemoteKey(key, eventCode, platform)) {
      if (code === 89) return -1;
      if (code === 90) return 1;
    }
    return 0;
  }
  function remotePlaybackCommand(key, eventCode, code, platform = "") {
    const names = [key, eventCode];
    if (names.some((name) => /^(?:Arrow)?(?:Left|Right|Up|Down)$/.test(name))) return null;
    if (names.includes("MediaPlayPause")) return "toggle";
    if (names.includes("MediaPlay") || names.includes("Play")) return "play";
    if (names.includes("MediaPause") || names.includes("Pause")) return "pause";
    if (names.includes("MediaStop") || code === 178 || code === 413) return "stop";
    if (code === 179 || code === 10252) return "toggle";
    if (code === 415) return "play";
    if (isRawAndroidRemoteKey(key, eventCode, platform)) {
      if (code === 85) return "toggle";
      if (code === 86) return "stop";
      if (code === 126) return "play";
      if (code === 127) return "pause";
    }
    if (code === 19 && /\b(?:tizen|web[o0]s|netcast)\b/i.test(platform) && !/\bandroid\b/i.test(platform)) return "pause";
    return null;
  }
  function seekHasSettled(target, commitPending, actual) {
    return !commitPending && Number.isFinite(target) && Number.isFinite(actual) && Math.abs(actual - target) < 2.5;
  }
  function trackIdOrNone(value) {
    if (typeof value !== "number" && (typeof value !== "string" || value.trim() === "")) return -1;
    const id = Number(value);
    return Number.isSafeInteger(id) && id >= 0 ? id : -1;
  }
  function createSubtitleSelectionGuard(durationMs) {
    let lock = null;
    return {
      remember(id, generation, now = Date.now()) {
        lock = { id, generation, expiresAt: now + durationMs };
      },
      shouldIgnore(id, generation, now = Date.now()) {
        if (lock && lock.generation === generation && now <= lock.expiresAt && lock.id !== id) return true;
        lock = null;
        return false;
      }
    };
  }
  function resourceUrl(raw, base, upgrade = false, page = ((_a) => (_a = globalThis.location) == null ? void 0 : _a.href)()) {
    if (typeof raw !== "string" || !raw || /[\u0000-\u0020\u007f\\]/.test(raw)) return "";
    try {
      const url = new URL(raw, base || void 0);
      if (url.username || url.password) return "";
      if (url.protocol === "http:" && page && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.origin === new URL(page).origin) return url.href;
      if (upgrade && url.protocol === "http:") url.protocol = "https:";
      return url.protocol === "https:" ? url.href : "";
    } catch (_) {
      return "";
    }
  }
  function safePlaybackCode(value, hls = globalThis.Hls) {
    if (typeof value !== "string" && !Number.isSafeInteger(value)) return "UNKNOWN";
    const fixed = new Set("UNKNOWN ERROR HLS_ERROR HLS_LIBRARY_UNAVAILABLE HLS_NOT_SUPPORTED HLS_SUPPORT_CHECK_FAILED HLS_LOAD_FAILED CAST_LOAD_INIT_FAILED CAST_MEDIA_MISSING MEDIA_URL_INVALID WIDEVINE_LICENSE_MISSING NO_SUPPORTED_VIDEO_RENDITION DASH_LIBRARY_UNAVAILABLE DASH_START_TIMEOUT DASH_INIT_FAILED DASH_CERTIFICATE_FAILED DASH_LOAD_FAILED START_TIMEOUT LOAD MANIFEST MEDIA PAUSED KID_NOT_IN_PLAYLIST INIT_BOX KEY_FORMAT NO_LICENSE_URL BEFORE_LICENSE UNMATCHED_SESSION NO_HTTP_STATUS USABLE DRM_POLICY_UNAVAILABLE DRM_URL_INVALID DRM_ENDPOINT_INVALID DRM_LICENSE_HEADERS_UNSUPPORTED DRM_LICENSE_TIMEOUT DRM_LICENSE_NETWORK DRM_LICENSE_INVALID DRM_CANCELLED NotSupportedError InvalidStateError QuotaExceededError NotAllowedError OperationError TypeError".split(" "));
    const knownDetails = new Set(Object.values((hls == null ? void 0 : hls.ErrorDetails) || {}));
    const knownEvents = new Set(Object.values((hls == null ? void 0 : hls.Events) || {}));
    return String(value).slice(0, 240).split(" / ").slice(0, 5).map((token) => {
      if (fixed.has(token) || knownDetails.has(token) || /^(?:\d{1,5}|HTTP_[1-5]\d\d|VIDEO_ERROR_[1-4]|DASH_ERROR_(?:\d{1,4}|UNKNOWN)|PLAY_(?:NotAllowedError|NotSupportedError|AbortError))$/.test(token)) return token;
      const m = /^internalException:([a-zA-Z0-9]+):(TypeError|RangeError|ReferenceError|InvalidStateError|NotSupportedError|Error)(?::\d{1,8}:\d{1,8})?$/.exec(token);
      return m && (m[1] === "EVENT" || knownEvents.has(m[1])) ? token : "UNKNOWN";
    }).join(" / ");
  }
  function imageTrackUrl(master, base) {
    let best = null, rank = -Infinity;
    for (const line of master.split(/\r?\n/)) {
      if (!line.startsWith("#EXT-X-IMAGE-STREAM-INF:")) continue;
      const attrs = Object.fromEntries(Array.from(line.slice(line.indexOf(":") + 1).matchAll(/(?:^|,)([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g), (m) => {
        var _a;
        return [m[1], (_a = m[2]) != null ? _a : m[3]];
      }));
      if (attrs.CODECS !== "jpeg" || !attrs.URI) continue;
      const url = resourceUrl(attrs.URI, base, true);
      const height = Number((attrs.RESOLUTION || "").split("x")[1]) || 0;
      const score = height >= 360 ? 1e6 - height : height;
      if (url && score > rank) {
        best = url;
        rank = score;
      }
    }
    return best;
  }
  function readPreviewPlaylist(_0, _1) {
    return __async(this, arguments, function* (response, signal, limit = 4 * 1024 * 1024) {
      var _a, _b, _c, _d;
      const body = response.body;
      if (!(body == null ? void 0 : body.getReader) || typeof TextDecoder === "undefined") {
        try {
          yield (_a = body == null ? void 0 : body.cancel) == null ? void 0 : _a.call(body);
        } catch (_) {
        }
        throw new Error("PREVIEW_STREAM_UNAVAILABLE");
      }
      const reader = body.getReader();
      let bytes = new Uint8Array(0), length = 0, complete = false;
      try {
        if (Number((_c = (_b = response.headers) == null ? void 0 : _b.get) == null ? void 0 : _c.call(_b, "Content-Length")) > limit) throw new Error("PREVIEW_LIMIT");
        while (true) {
          if (signal == null ? void 0 : signal.aborted) throw new Error("PREVIEW_CANCELLED");
          const { done, value } = yield reader.read();
          if (done) {
            complete = true;
            break;
          }
          if (value.byteLength > limit - length) throw new Error("PREVIEW_LIMIT");
          const total = length + value.byteLength;
          if (total > bytes.length) {
            const next = new Uint8Array(Math.min(limit, Math.max(8192, total, bytes.length * 2)));
            next.set(bytes);
            bytes = next;
          }
          bytes.set(value, length);
          length = total;
        }
        if (signal == null ? void 0 : signal.aborted) throw new Error("PREVIEW_CANCELLED");
        return new TextDecoder().decode(bytes.subarray(0, length));
      } finally {
        try {
          if (!complete) yield reader.cancel();
        } catch (_) {
        }
        (_d = reader.releaseLock) == null ? void 0 : _d.call(reader);
      }
    });
  }
  function epgWindow(raw, activeIndex, previous) {
    const supplied = Array.isArray(raw), input = supplied ? raw : (previous == null ? void 0 : previous.epgItems) || [];
    const oldOffset = supplied ? 0 : (previous == null ? void 0 : previous.epgWindowOffset) || 0;
    const previousGlobal = (previous == null ? void 0 : previous.activeEpgIndex) >= 0 ? previous.activeEpgIndex + (previous.epgWindowOffset || 0) : -1;
    const global = Number.isSafeInteger(Number(activeIndex)) && activeIndex != null ? Number(activeIndex) : previousGlobal;
    const active = global - oldOffset;
    const max = 256, valid = active >= 0 && active < input.length;
    const offset = Math.min(Math.max(0, input.length - max), Math.max(0, (valid ? active : 0) - (max >> 1)));
    const epgItems = input.slice(offset, offset + max).map((item) => ({
      title: typeof (item == null ? void 0 : item.title) === "string" ? item.title.slice(0, 512) : "",
      start: Number(item == null ? void 0 : item.start) || 0,
      end: Number(item == null ? void 0 : item.end) || 0
    }));
    return { epgItems, activeEpgIndex: valid ? active - offset : -1, epgWindowOffset: oldOffset + offset };
  }
  function imagePlaylist(body, base) {
    const lines = body.trim().split(/\r?\n/).map((s) => s.trim());
    if (lines[0] !== "#EXTM3U") return null;
    const frames = [];
    let start = 0, date = NaN, duration = NaN, gap = false;
    for (const line of lines) {
      if (/^#EXT-X-(?:BYTERANGE|KEY|MAP|TILES|DEFINE):/.test(line) && line !== "#EXT-X-KEY:METHOD=NONE") return null;
      if (line.startsWith("#EXT-X-PROGRAM-DATE-TIME:")) date = Date.parse(line.slice(line.indexOf(":") + 1));
      else if (line === "#EXT-X-DISCONTINUITY") date = NaN;
      else if (line === "#EXT-X-GAP") gap = true;
      else if (line.startsWith("#EXTINF:")) duration = Number(line.slice(8).split(",")[0]);
      else if (line && !line.startsWith("#")) {
        const url = resourceUrl(line, base, true);
        if (!Number.isFinite(duration) || duration <= 0 || !url) return null;
        frames.push({ start, date, duration, imageUrl: gap ? "" : url });
        start += duration;
        date += duration * 1e3;
        duration = NaN;
        gap = false;
      }
    }
    return { frames, growing: !lines.includes("#EXT-X-ENDLIST") };
  }
  function parseThumbnailManifest(body, baseUrl, parseVtt) {
    const source = body.trim();
    if (!source.startsWith("{")) return { cues: parseVtt(source, baseUrl), sprite: null };
    const descriptor = JSON.parse(source);
    const cols = Number(descriptor.columns), rows = Number(descriptor.rows);
    const interval = Number(descriptor.interval);
    if (![cols, rows].every((n) => Number.isSafeInteger(n) && n > 0) || !Number.isFinite(interval) || interval <= 0 || typeof descriptor.image_url !== "string" || !descriptor.image_url.trim()) {
      return { cues: [], sprite: null };
    }
    const url = resourceUrl(descriptor.image_url, baseUrl, true);
    return { cues: [], sprite: url ? { imageUrl: url, cols, rows, interval } : null };
  }
  function createScrubPause(isPaused, pause, play) {
    const owners = /* @__PURE__ */ new Set();
    let resume = false;
    let restoring = null;
    return {
      buttonPaused() {
        return owners.size ? !resume : restoring ? false : isPaused();
      },
      setPausedIntent(paused) {
        if (!owners.size) return false;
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
          const settled = () => {
            if (restoring === token) restoring = null;
          };
          Promise.resolve(play()).then(settled, settled);
        }
      },
      reset() {
        owners.clear();
        resume = false;
        restoring = null;
      }
    };
  }
  return Object.freeze({
    resourceUrl,
    safePlaybackCode,
    createScrubPause,
    parseThumbnailManifest,
    imageTrackUrl,
    imagePlaylist,
    readPreviewPlaylist,
    epgWindow,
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
    trackIdOrNone
  });
});
