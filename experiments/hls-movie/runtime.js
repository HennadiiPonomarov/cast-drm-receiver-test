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
(() => {
  var _a, _b, _c, _d, _e, _f;
  const host = document.querySelector("#receiver-player");
  const root = host.attachShadow({ mode: "open" });
  const video = document.createElement("video");
  video.playsInline = true;
  video.controls = false;
  video.tabIndex = -1;
  video.style.cssText = "width:100%;height:100%;object-fit:contain;pointer-events:none";
  root.append(video);
  host.getMediaElement = () => video;
  const sdk = window.cast.receiver;
  const transport = sdk.CastReceiverManager.getInstance();
  const media = new sdk.MediaManager(video);
  const listeners = /* @__PURE__ */ new Map(), intercept = /* @__PURE__ */ new Map(), buses = /* @__PURE__ */ new Map();
  const emit = (type, event = {}) => (listeners.get(type) || []).forEach((fn) => fn(event));
  const keys = (words) => Object.fromEntries(words.split(" ").map((key) => [key, key]));
  let engine = null, loading = false, rebuffering = false, current = null, style = {};
  let loadOwner = null;
  const ownerActions = /* @__PURE__ */ new Set(["recording-boundary-seek", "quality-request", "playback-ended", "return-position"]);
  const ownerReplies = /* @__PURE__ */ new Set(["recording-boundary-seek-result", "quality-applied"]);
  const disconnected = (_a = sdk.CastReceiverManager.EventType) == null ? void 0 : _a.SENDER_DISCONNECTED;
  if (disconnected) (_b = transport.addEventListener) == null ? void 0 : _b.call(transport, disconnected, (event) => {
    if (!event.senderId) return;
    const wasOwner = loadOwner === event.senderId;
    if (wasOwner) loadOwner = null;
    if (current) emit("SWEET_SENDER_DISCONNECTED", { senderId: event.senderId, wasOwner });
  });
  let reportedDuration = 0;
  let lastBandwidthSample = null;
  let replacementTracks = null;
  let clearHlsAuxiliary;
  let subtitlesOff = false;
  const unpack = (value) => (value == null ? void 0 : value.sweetPlayback) || value || {};
  const playbackData = (r) => {
    var _a2;
    return __spreadValues(__spreadValues({}, unpack(r == null ? void 0 : r.customData)), unpack((_a2 = r == null ? void 0 : r.media) == null ? void 0 : _a2.customData));
  };
  const preference = (t) => {
    var _a2, _b2;
    return t && (t.name || t.lang || ((_a2 = t.attrs) == null ? void 0 : _a2["STABLE-RENDITION-ID"])) ? {
      name: t.name,
      lang: t.lang,
      assocLang: t.assocLang,
      characteristics: t.characteristics,
      forced: t.forced,
      channels: t.channels,
      stableId: (_b2 = t.attrs) == null ? void 0 : _b2["STABLE-RENDITION-ID"]
    } : void 0;
  };
  const textKey = (value) => String(value || "").trim().toLowerCase();
  function matchingRendition(list, wanted) {
    if (!wanted || !Array.isArray(list)) return -1;
    const candidates = list.map((track, id) => ({ track, id }));
    const unique = (rows) => rows.length === 1 ? rows[0].id : -1;
    if (wanted.stableId) {
      const stable = unique(candidates.filter(({ track }) => {
        var _a2;
        return ((_a2 = track.attrs) == null ? void 0 : _a2["STABLE-RENDITION-ID"]) === wanted.stableId;
      }));
      if (stable >= 0) return stable;
    }
    const role = (t) => textKey(t.characteristics).split(",").map((s) => s.trim()).sort().join(",");
    const compatible = candidates.filter(({ track }) => (!wanted.lang || textKey(track.lang) === textKey(wanted.lang)) && textKey(track.assocLang) === textKey(wanted.assocLang) && role(track) === role(wanted) && Boolean(track.forced) === Boolean(wanted.forced));
    const named = compatible.filter(({ track }) => wanted.name && textKey(track.name) === textKey(wanted.name));
    const sameName = unique(named);
    if (sameName >= 0) return sameName;
    const pool = named.length ? named : compatible;
    if (!wanted.lang && !named.length) return -1;
    if (wanted.channels) {
      const byChannels = unique(pool.filter(({ track }) => track.channels === wanted.channels));
      if (byChannels >= 0) return byChannels;
    }
    return unique(pool);
  }
  const badge = document.querySelector("#receiver-build");
  const trace = [];
  const build = Number((_c = document.querySelector('meta[name="sweet-receiver-build"]')) == null ? void 0 : _c.content) || 0;
  const diagKey = "sweet-cast-terminal-v2", ttl = 15 * 60 * 1e3;
  let diagOwner = null, attempt = 0, terminal = null, protocol = "CAST";
  try {
    localStorage.removeItem("sweet-cast-diag-v1");
  } catch (_) {
  }
  const diag = [];
  function appendNote(label) {
    if (diag.length >= 64) diag.shift();
    diag.push({ t: Date.now(), label: label.slice(0, 200) });
  }
  function note(label) {
    appendNote(label);
  }
  function lastFailure(owner) {
    try {
      const snap = terminal || JSON.parse(sessionStorage.getItem(diagKey) || "null");
      if (snap && (Date.now() >= snap.until || snap.until - Date.now() > ttl)) {
        terminal = null;
        sessionStorage.removeItem(diagKey);
        return [];
      }
      return owner && (snap == null ? void 0 : snap.owner) === owner && snap.build === build && Array.isArray(snap.rows) ? snap.rows.slice(-64) : [];
    } catch (_) {
      return [];
    }
  }
  function record(label) {
    if (trace.length >= 96) trace.shift();
    trace.push({ t: Date.now(), label });
  }
  function traceControlsRequest(label) {
    const shown = (selector) => {
      var _a2, _b2;
      return ((_b2 = (_a2 = document.querySelector(selector)) == null ? void 0 : _a2.classList) == null ? void 0 : _b2.contains("visible")) ? 1 : 0;
    };
    record(label + ":hud=" + shown("#receiver-pause") + ":menu=" + shown("#receiver-options"));
  }
  const controlsEvent = (_d = sdk.CastReceiverManager.EventType) == null ? void 0 : _d.SHOW_MEDIA_CONTROLS;
  const controlsStates = (_e = sdk.system) == null ? void 0 : _e.MediaControlsState;
  if (controlsEvent && controlsStates && typeof transport.addEventListener === "function") {
    try {
      transport.addEventListener(controlsEvent, (event) => {
        const state = event == null ? void 0 : event.mediaControlsState;
        if (state == null) return;
        if (state === controlsStates.SHOW) traceControlsRequest("SDK_CONTROLS_REQUEST:SHOW");
        else if (state === controlsStates.HIDE) traceControlsRequest("SDK_CONTROLS_REQUEST:HIDE");
      });
    } catch (_) {
    }
  }
  let startupTimer, stage, startupHint, appendRecovery, waitingForFirstFrame = false;
  let lastPlayingPosition = 0, playedThisLoad = false;
  let wantsPlayback = false, pendingQuality = null;
  function watchRecovery() {
    const recovery = appendRecovery;
    if (!recovery || recovery.timer != null || !wantsPlayback) return;
    const timer = recovery.timer = setTimeout(() => {
      if (appendRecovery === recovery && timer === recovery.timer && wantsPlayback) fail("bufferAppendError");
    }, 15e3);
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
    if (!loading) finishStartup();
    if (appendRecovery) {
      clearTimeout(appendRecovery.timer);
      appendRecovery.timer = null;
    }
  }
  function recoverySeek(position) {
    if (!appendRecovery || !Number.isFinite(position)) return;
    appendRecovery.position = position;
    if (appendRecovery.reattaching && !appendRecovery.live && (engine == null ? void 0 : engine.config))
      engine.config.startPosition = position;
  }
  function finishAppendRecovery() {
    if (appendRecovery) clearTimeout(appendRecovery.timer);
    appendRecovery = null;
  }
  let qualityLimit = "Auto", measuredSize = "", ladderInfo = "";
  function qualityFallback(height, data) {
    qualityLimit = height + "p";
    drawBadge();
    const selection = { height, contentKey: data.contentKey, loadId: data.loadId };
    if (loading) pendingQuality = selection;
    else emit("SWEET_QUALITY_APPLIED", selection);
  }
  function drawBadge() {
    if (badge) badge.textContent = ((engine == null ? void 0 : engine.dash) ? "dash.js 5.3.0" : "hls.js 1.7.3") + " · build " + build + (stage ? " · " + stage : "") + (measuredSize ? " · " + qualityLimit + " → " + measuredSize : "") + (ladderInfo ? " · " + ladderInfo : "");
  }
  function measureVideo() {
    if (!current || !engine || loading) return;
    const w = video.videoWidth, h = video.videoHeight;
    const size = w > 0 && h > 0 ? w + "×" + h : "";
    if (measuredSize === size) return;
    measuredSize = size;
    if (size) record("VIDEO:" + w + "x" + h);
    drawBadge();
  }
  video.addEventListener("resize", measureVideo);
  video.addEventListener("playing", measureVideo);
  video.addEventListener("timeupdate", measureVideo);
  const mark = (value) => {
    stage = value;
    record(value || "PLAYING");
    drawBadge();
  };
  function watchStartup() {
    if (startupTimer != null || !engine) return;
    waitingForFirstFrame = true;
    const timer = startupTimer = setTimeout(() => {
      if (timer !== startupTimer || !engine) return;
      fail(engine.dash ? "DASH_START_TIMEOUT" : "START_TIMEOUT / " + stage + (startupHint ? " / " + startupHint : ""));
    }, 45e3);
  }
  function finishStartup() {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  const tracks = (audio2) => {
    var _a2;
    return ((_a2 = audio2 ? engine == null ? void 0 : engine.audioTracks : engine == null ? void 0 : engine.subtitleTracks) == null ? void 0 : _a2.map((t, i) => ({
      trackId: i,
      name: t.name || "",
      language: t.lang || ""
    }))) || [];
  };
  let switchingAudio = null;
  const audio = {
    getTracks: () => tracks(true),
    getActiveId: () => {
      var _a2;
      return (_a2 = engine == null ? void 0 : engine.audioTrack) != null ? _a2 : -1;
    },
    getTrackById: (id) => tracks(true)[id],
    setActiveById: (id) => {
      if (engine && tracks(true)[id] && engine.audioTrack !== Number(id)) {
        record("AUDIO_REQUEST:" + Number(id));
        const hls = engine;
        switchingAudio = !loading && !video.paused && !video.seeking ? hls : null;
        try {
          hls.audioTrack = Number(id);
        } finally {
          switchingAudio = null;
        }
      }
    }
  };
  const text = {
    getTracks: () => tracks(false),
    getTrackById: (id) => tracks(false)[id],
    getActiveIds: () => engine && !subtitlesOff && engine.subtitleTrack >= 0 ? [engine.subtitleTrack] : [],
    setActiveByIds: (ids) => {
      if (!engine) return;
      subtitlesOff = !ids.length;
      engine.subtitleDisplay = !subtitlesOff;
      engine.subtitleTrack = subtitlesOff ? -1 : Number(ids[0]);
    },
    getTextTracksStyle: () => style,
    setTextTrackStyle: (next) => {
      style = next;
    }
  };
  let drmLifetime = null;
  function clear() {
    var _a2, _b2;
    drmLifetime == null ? void 0 : drmLifetime.abort();
    drmLifetime = null;
    clearHlsAuxiliary == null ? void 0 : clearHlsAuxiliary();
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
    startupHint = "";
    const previous = engine;
    engine = null;
    current = null;
    loading = false;
    rebuffering = false;
    loadOwner = null;
    measuredSize = "";
    qualityLimit = "Auto";
    ladderInfo = "";
    drawBadge();
    reportedDuration = 0;
    try {
      previous == null ? void 0 : previous.destroy();
    } catch (_) {
      try {
        (_a2 = previous == null ? void 0 : previous.stopLoad) == null ? void 0 : _a2.call(previous);
      } catch (_2) {
      }
      try {
        (_b2 = previous == null ? void 0 : previous.detachMedia) == null ? void 0 : _b2.call(previous);
      } catch (_2) {
      }
      try {
        video.removeAttribute("src");
        video.load();
      } catch (_2) {
      }
    }
  }
  function fail(code) {
    const pending = loading;
    const senderId = loadOwner, serial = attempt;
    if (window.SweetReceiverCore) code = window.SweetReceiverCore.safePlaybackCode(code, window.Hls);
    appendNote("TERMINAL:" + protocol + ":" + (stage || "PLAYING") + ":" + code);
    terminal = { build, owner: diagOwner, until: Date.now() + ttl, rows: diag.slice() };
    try {
      if (diagOwner) sessionStorage.setItem(diagKey, JSON.stringify(terminal));
    } catch (_) {
    }
    clear();
    mark("ERROR");
    try {
      if (pending) media.sendLoadError("LOAD_FAILED", { code });
      else media.resetMediaElement("ERROR");
    } finally {
      if (attempt === serial) emit("ERROR", { reason: code, senderId });
    }
  }
  media.onLoad = (event) => {
    var _a2, _b2, _c2;
    const before = playbackData(current), after = playbackData(event.data);
    const warmEstimate = engine && after.contentKey && after.contentKey === before.contentKey && lastBandwidthSample && Date.now() - lastBandwidthSample.time < 3e4 ? lastBandwidthSample.bps : null;
    lastBandwidthSample = null;
    const sameContent = engine && after.contentKey && after.contentKey === before.contentKey;
    const unchanged = (key, id) => after[key] == null || after[key] === before[key] || after[key] === id;
    const keepAudio = sameContent && unchanged("selectedAudioId", engine.audioTrack) && (!after.selectedAudioName || after.selectedAudioName === before.selectedAudioName);
    const keepText = sameContent && unchanged("selectedSubtitleId", engine.subtitleTrack) && after.selectedSubtitleId !== -1;
    replacementTracks = sameContent ? {
      audio: keepAudio && preference((_a2 = engine.audioTracks) == null ? void 0 : _a2[engine.audioTrack]),
      subtitle: keepText && !subtitlesOff && preference((_b2 = engine.subtitleTracks) == null ? void 0 : _b2[engine.subtitleTrack]),
      off: after.selectedSubtitleId === -1 || keepText && (subtitlesOff || !loading && engine.subtitleTrack === -1)
    } : null;
    clear();
    loading = true;
    loadOwner = event.senderId || null;
    diagOwner = loadOwner;
    const serial = ++attempt;
    diag.length = trace.length = 0;
    terminal = null;
    protocol = "CAST";
    try {
      sessionStorage.removeItem(diagKey);
    } catch (_) {
    }
    const note2 = (label) => {
      if (attempt === serial && current && !terminal) appendNote(label);
    };
    mark("LOAD");
    let request;
    try {
      request = intercept.get("LOAD")(event.data);
    } catch (_) {
      return fail("CAST_LOAD_INIT_FAILED");
    }
    if (!(request == null ? void 0 : request.media)) return fail("CAST_MEDIA_MISSING");
    current = request;
    wantsPlayback = request.autoplay !== false;
    const data = playbackData(request);
    if (data.licenseUrl != null || data.certificateUrl != null || data.licenseHeaders != null) {
      if (!window.SweetReceiverDrm) return fail("DRM_POLICY_UNAVAILABLE");
      try {
        Object.assign(data, window.SweetReceiverDrm.config(data, window.SweetReceiverDrmOrigins));
      } catch (e) {
        return fail(e.code === "DRM_LICENSE_HEADERS_UNSUPPORTED" ? e.code : "DRM_ENDPOINT_INVALID");
      }
    }
    qualityLimit = data.maxHeight > 0 ? data.maxHeight + "p" : "Auto";
    const recording = data.isRecording === true || data.contentKind === "recording";
    const live = !recording && (data.isLive === true || data.contentKind === "live" || request.media.streamType === "LIVE");
    record(recording ? "RECORDING" : live ? "LIVE" : "VOD");
    const rawUrl = request.media.contentUrl || request.media.contentId;
    const url = window.SweetReceiverCore ? window.SweetReceiverCore.resourceUrl(rawUrl) : rawUrl;
    if (!url) return fail("MEDIA_URL_INVALID");
    if (data.manifestType === "DASH" || /dash\+xml/i.test(request.media.contentType || "") || /\.mpd(?:[?#]|$)/i.test(url) || data.scheme === "HTTP_DASH") {
      protocol = "DASH";
      if (!window.createSweetDash) return fail("DASH_LIBRARY_UNAVAILABLE");
      if (!data.licenseUrl && (data.protectionSystem === "WIDEVINE" || ((_c2 = data.drm) == null ? void 0 : _c2.type) === "DRM_WIDEVINE"))
        return fail("WIDEVINE_LICENSE_MISSING");
      note2("DASH:LOAD");
      subtitlesOff = data.selectedSubtitleId === -1;
      const dash = window.createSweetDash({
        video,
        url,
        data,
        live,
        autoplay: wantsPlayback,
        start: request.currentTime,
        shouldPlay: () => current === request && wantsPlayback,
        onError: (code) => {
          if (engine === dash) fail(code);
        },
        onWarning: (code) => {
          if (engine === dash) note2(code);
        },
        onQualityFallback: (height) => {
          if (engine !== dash) return;
          qualityFallback(height, data);
        },
        onTracks: () => {
          if (engine === dash) emit("SWEET_TRACKS_UPDATED");
        }
      });
      engine = dash;
      watchStartup();
      dash.start();
      return;
    }
    protocol = "HLS";
    const traceLoad = (label) => {
      if (serial === attempt && current === request) record(label);
    };
    const launch = () => startHls(request, data, url, recording, live, warmEstimate, note2, traceLoad);
    if (!window.Hls && window.sweetLoadHls) {
      window.sweetLoadHls().then(() => {
        if (serial === attempt && current === request) launch();
      }, () => {
        if (serial === attempt && current === request) fail("HLS_LIBRARY_UNAVAILABLE");
      });
    } else launch();
  };
  function playableLevel(level) {
    const mse = window.MediaSource || window.ManagedMediaSource;
    if (!level.videoCodec || !(mse == null ? void 0 : mse.isTypeSupported)) return true;
    try {
      return mse.isTypeSupported('video/mp4; codecs="' + level.videoCodec + '"');
    } catch (_) {
      return true;
    }
  }
  function startHls(request, data, url, recording, live, warmEstimate, note2, record2) {
    var _a2, _b2;
    let supportError;
    try {
      const library = window.Hls;
      if (typeof (library == null ? void 0 : library.isSupported) !== "function") supportError = "HLS_LIBRARY_UNAVAILABLE";
      else if (!library.isSupported()) supportError = "HLS_NOT_SUPPORTED";
    } catch (_) {
      supportError = "HLS_SUPPORT_CHECK_FAILED";
    }
    if (supportError) return fail(supportError);
    try {
      if (!data.licenseUrl && (data.protectionSystem === "WIDEVINE" || ((_a2 = data.drm) == null ? void 0 : _a2.type) === "DRM_WIDEVINE")) {
        return fail("WIDEVINE_LICENSE_MISSING");
      }
      const byTrack = /* @__PURE__ */ new WeakMap();
      const observedSessions = /* @__PURE__ */ new WeakSet(), observedRequests = /* @__PURE__ */ new WeakSet();
      let requestNumber = 0;
      note2("LOAD");
      let sawLicense = false, firstDrmError, firstException;
      const drmSignal = data.licenseUrl ? (drmLifetime = new AbortController()).signal : null;
      const drm = data.licenseUrl ? {
        sweetRequestLicense(url2, challenge, context2, key) {
          if (url2 !== data.licenseUrl) throw Error("DRM_ENDPOINT_INVALID");
          return window.SweetReceiverDrm.license(url2, challenge, { signal: drmSignal, report: (phase, op) => {
            if (drmSignal.aborted) return;
            if (phase === "start") {
              observedRequests.delete(op);
              drm.licenseXhrSetup(op, url2, __spreadProps(__spreadValues({}, context2), { decryptdata: key }));
            } else {
              note2("DRM_HTTP:" + requestIds.get(op) + ":" + op.status);
            }
          } });
        },
        sweetFetchCertificate(url2) {
          if (url2 !== data.certificateUrl) return Promise.reject(Error("DRM_ENDPOINT_INVALID"));
          return window.SweetReceiverDrm.certificate(url2, { signal: drmSignal });
        },
        licenseXhrSetup(xhr, _url, context2) {
          var _a3, _b3, _c2;
          sawLicense = true;
          const session = context2 == null ? void 0 : context2.mediaKeysSession;
          if (session && !observedSessions.has(session)) {
            observedSessions.add(session);
            (_a3 = session.addEventListener) == null ? void 0 : _a3.call(session, "message", (e) => {
              if (["license-request", "license-renewal", "license-release"].includes(e.messageType)) note2("DRM_MSG:" + e.messageType);
            });
            (_b3 = session.addEventListener) == null ? void 0 : _b3.call(session, "keystatuseschange", () => {
              var _a4, _b4;
              const states = /* @__PURE__ */ new Set();
              (_b4 = (_a4 = session.keyStatuses) == null ? void 0 : _a4.forEach) == null ? void 0 : _b4.call(_a4, (s) => states.add(["usable", "expired", "released", "output-restricted", "output-downscaled", "status-pending", "internal-error"].includes(s) ? s : "other"));
              note2("DRM_KEYS:" + Array.from(states).sort().join(","));
            });
          }
          if (!observedRequests.has(xhr)) {
            observedRequests.add(xhr);
            const n = ++requestNumber;
            requestIds.set(xhr, n);
            note2("DRM_XHR:" + n);
            (_c2 = xhr.addEventListener) == null ? void 0 : _c2.call(xhr, "loadend", () => note2("DRM_HTTP:" + n + ":" + Number(xhr.status || 0)));
          }
          if (context2 == null ? void 0 : context2.decryptdata) byTrack.set(context2.decryptdata, { xhr, session: context2.mediaKeysSession });
        },
        emeEnabled: true,
        drmSystems: { "com.widevine.alpha": __spreadValues({
          licenseUrl: data.licenseUrl
        }, data.certificateUrl ? { serverCertificateUrl: data.certificateUrl } : {}) }
      } : {};
      const requestIds = /* @__PURE__ */ new WeakMap();
      const Loader = (_b2 = Hls.DefaultConfig) == null ? void 0 : _b2.loader;
      const repairedPlaylists = /* @__PURE__ */ new Map();
      const auxiliary = /* @__PURE__ */ new Set();
      let initProbes;
      const beginAuxiliary = (ms) => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), ms);
        const job = {
          signal: ctrl.signal,
          cancel() {
            ctrl.abort();
            job.close();
          },
          close() {
            clearTimeout(timer);
            auxiliary.delete(job);
          }
        };
        auxiliary.add(job);
        return job;
      };
      clearHlsAuxiliary = () => {
        for (const job of auxiliary) job.cancel();
        initProbes == null ? void 0 : initProbes.clear();
      };
      const resolveInit = (key, read) => {
        initProbes || (initProbes = movieInitProbeCache());
        return initProbes.resolve(key, read);
      };
      let imagesUrl, images, imageAt, indexedFragments, fragmentAt, fetching = false, retryAfter = 0;
      if (recording) window.recordingPreviewAt = (position) => {
        var _a3, _b3, _c2;
        if (!imagesUrl || engine !== hls || !Number.isFinite(position) || position < 0) return null;
        const fragments = (_c2 = (_b3 = (_a3 = hls.levels) == null ? void 0 : _a3[hls.currentLevel]) == null ? void 0 : _b3.details) == null ? void 0 : _c2.fragments;
        if (fragments !== indexedFragments) {
          indexedFragments = fragments;
          fragmentAt = fragments && movieIntervalLookup(fragments, (f2) => f2.start, (f2) => f2.duration);
        }
        if (imageAt && position > 0) {
          const ranges = video.seekable;
          if (position === video.duration || (ranges == null ? void 0 : ranges.length) && position === ranges.end(ranges.length - 1))
            position = Math.max(0, position - 1e-3);
        }
        const f = fragmentAt == null ? void 0 : fragmentAt(position);
        const date = Number.isFinite(f == null ? void 0 : f.programDateTime) ? f.programDateTime + (position - f.start) * 1e3 : data.programmeStart > 0 ? (Number(data.programmeStart) + position) * 1e3 : NaN;
        const frame = imageAt == null ? void 0 : imageAt(position, date);
        if (!frame && (!images || images.growing) && !fetching && Date.now() >= retryAfter) {
          fetching = true;
          const job = beginAuxiliary(5e3), playlistUrl = imagesUrl;
          fetch(playlistUrl, { credentials: "omit", cache: "no-cache", signal: job.signal }).then((response) => __async(null, null, function* () {
            var _a4, _b4, _c3, _d2;
            if (!response.ok || job.signal.aborted || engine !== hls) {
              if (response.status === 429 || response.status === 503)
                retryAfter = Date.now() + movieRetryAfterMs((_b4 = (_a4 = response.headers) == null ? void 0 : _a4.get) == null ? void 0 : _b4.call(_a4, "Retry-After"));
              yield (_d2 = (_c3 = response.body) == null ? void 0 : _c3.cancel) == null ? void 0 : _d2.call(_c3);
              return;
            }
            const body = yield SweetReceiverCore.readPreviewPlaylist(response, job.signal);
            if (job.signal.aborted || engine !== hls || playlistUrl !== imagesUrl) return;
            const next = SweetReceiverCore.imagePlaylist(body, response.url || playlistUrl);
            if (next) {
              images = next;
              imageAt = movieImageLookup(next.frames);
            }
          })).catch(() => {
          }).finally(() => {
            job.close();
            fetching = false;
            retryAfter = Math.max(retryAfter, Date.now() + 2e3);
            if (engine === hls && Number.isFinite(previewSeekPosition)) showSeekPreview(previewSeekPosition, false, null, true);
          });
        }
        return (frame == null ? void 0 : frame.imageUrl) ? frame : null;
      };
      let rawLadder = "?";
      const summarize = (heights) => [...new Set(heights)].slice(0, 12).join("/") || "?";
      const reportLadder = () => {
        ladderInfo = "SRC:" + rawLadder + " HLS:" + summarize(hls.levels.map((l) => l.height || "?"));
        record2("QUALITY:" + qualityLimit + " " + ladderInfo);
        drawBadge();
      };
      const probe = Loader ? { pLoader: class extends Loader {
        // XHR is already DONE during async playlist preparation. abort() no
        // longer marks its stats, and destroy() discards the stats entirely.
        // Drop this consumer only: another loader may share the same probe.
        abort() {
          this.cancelled = true;
          super.abort();
        }
        destroy() {
          this.cancelled = true;
          super.destroy();
        }
        load(ctx, config, callbacks) {
          var _a3;
          const active = () => {
            var _a4;
            return engine === hls && !this.cancelled && !((_a4 = this.stats) == null ? void 0 : _a4.aborted);
          };
          if (ctx.type === "manifest" && ((_a3 = config.loadPolicy) == null ? void 0 : _a3.errorRetry))
            config = movieInitialManifestPolicy(this, config);
          super.load(ctx, config, __spreadProps(__spreadValues({}, callbacks), { onSuccess: (...args) => __async(this, null, function* () {
            var _a4;
            if (!active()) return;
            try {
              const kind = ["manifest", "level", "audioTrack", "subtitleTrack"].includes(ctx.type) ? ctx.type : "playlist";
              if (typeof ((_a4 = args[0]) == null ? void 0 : _a4.data) === "string") {
                if (kind === "manifest") {
                  const rows = args[0].data.match(/^#EXT-X-STREAM-INF:[^\r\n]*/gm) || [];
                  rawLadder = rows.length ? summarize(rows.map((row) => {
                    var _a5;
                    return ((_a5 = row.match(/(?:[:,])RESOLUTION=\d+x(\d+)(?:,|$)/i)) == null ? void 0 : _a5[1]) || "?";
                  })) : /^#EXT(?:INF:|-X-TARGETDURATION:)/m.test(args[0].data) ? "media" : "?";
                }
                if (recording && kind === "manifest") imagesUrl = SweetReceiverCore.imageTrackUrl(args[0].data, args[0].url || ctx.url);
                const facts = moviePlaylistFacts(args[0].data);
                record2(kind + ":" + facts);
                if (facts.includes("WV:KEYID_NO") && ["level", "audioTrack"].includes(kind)) {
                  const source = args[0].data, base = args[0].url || ctx.url;
                  const cached = repairedPlaylists.get(base);
                  if (cached && cached.source === source) {
                    args[0].data = cached.result;
                  } else {
                    const job = beginAuxiliary(5e3);
                    try {
                      const result = yield movieRepairPlaylist(source, base, (step) => {
                        if (active()) record2(kind + ":" + step);
                      }, job.signal, resolveInit);
                      if (!active()) return;
                      args[0].data = result;
                      if (result !== source && source.length + result.length <= 512 * 1024) {
                        if (repairedPlaylists.size >= 8) repairedPlaylists.delete(repairedPlaylists.keys().next().value);
                        repairedPlaylists.set(base, { source, result });
                      }
                    } finally {
                      job.close();
                    }
                  }
                }
              }
            } catch (_) {
              if (active()) record2("PLAYLIST_PROBE_FAILED");
            }
            if (active()) callbacks.onSuccess(...args);
          }) }));
        }
      } } : {};
      const startPosition = !live && Number.isFinite(request.currentTime) && request.currentTime >= 0 ? request.currentTime : recording ? 0 : -1;
      class ReceiverHls extends Hls {
        trigger(event, detail) {
          if (switchingAudio === this && event === Hls.Events.BUFFER_FLUSHING && (detail == null ? void 0 : detail.type) === "audio" && detail.startOffset === 0 && detail.endOffset === Infinity) {
            const now = video.currentTime, ranges = video.buffered;
            for (let i = 0; i < ((ranges == null ? void 0 : ranges.length) || 0); i++) {
              if (ranges.start(i) <= now && now < ranges.end(i)) {
                detail = __spreadProps(__spreadValues({}, detail), { startOffset: Math.min(now + 4, ranges.end(i)) });
                break;
              }
            }
          }
          return super.trigger(event, detail);
        }
      }
      const hls = new ReceiverHls(__spreadValues(__spreadValues(__spreadValues(__spreadProps(__spreadValues(__spreadValues({}, drm), probe), {
        startPosition,
        progressive: true,
        enableWorker: true,
        startFragPrefetch: true,
        lowLatencyMode: false,
        startOnSegmentBoundary: startPosition <= 0,
        nextAudioTrackBufferFlushForwardOffset: 2,
        maxBufferSize: 0,
        maxBufferLength: live ? 12 : 30,
        maxMaxBufferLength: live ? 14 : 30,
        maxStarvationDelay: 4,
        maxLoadingDelay: 2,
        // Retain recent rewind data; let hls.js trim older played segments.
        backBufferLength: live || recording ? 120 : 30
      }), !(data.maxHeight > 0) && __spreadValues({
        useMediaCapabilities: false,
        startLevel: -1,
        testBandwidth: !warmEstimate
      }, warmEstimate && { abrEwmaDefaultEstimate: warmEstimate })), (replacementTracks == null ? void 0 : replacementTracks.audio) && { audioPreference: replacementTracks.audio }), (replacementTracks == null ? void 0 : replacementTracks.subtitle) && { subtitlePreference: replacementTracks.subtitle }));
      engine = hls;
      if (recording && Hls.Events.LEVEL_PTS_UPDATED)
        hls.on(Hls.Events.LEVEL_PTS_UPDATED, () => {
          indexedFragments = null;
          fragmentAt = null;
        });
      let startupAssistArmed = wantsPlayback;
      hls.on(Hls.Events.BUFFER_APPENDED, () => {
        if (!startupAssistArmed || !wantsPlayback || engine !== hls || playedThisLoad || appendRecovery || video.seeking || video.ended) return;
        try {
          const ranges = video.buffered;
          if (!(ranges == null ? void 0 : ranges.length)) return;
          const start = ranges.start(0), end = ranges.end(0);
          if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
          const now = video.currentTime;
          if (startPosition <= 0 && !recording && (live || data.licenseUrl) && now < start)
            video.currentTime = start + Math.min(0.05, (end - start) / 2);
          startupAssistArmed = false;
          if (!video.paused) Promise.resolve(video.play()).catch(() => {
          });
        } catch (_) {
        }
      });
      let attemptedAppendRecovery = false, sourceWasLoaded = false;
      let groupUpdateQueued = false;
      const groupChanged = () => {
        if (engine !== hls || loading || groupUpdateQueued) return;
        groupUpdateQueued = true;
        Promise.resolve().then(() => {
          groupUpdateQueued = false;
          if (engine === hls && !loading) emit("SWEET_TRACKS_UPDATED");
        });
      };
      for (const event of [Hls.Events.AUDIO_TRACKS_UPDATED, Hls.Events.SUBTITLE_TRACKS_UPDATED]) {
        if (event) hls.on(event, groupChanged);
      }
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_, { id }) => {
        if (engine === hls) record2("AUDIO_SWITCHED:" + id);
      });
      hls.on(Hls.Events.FRAG_BUFFERED, (_, { frag }) => {
        var _a3;
        if (engine !== hls || (frag == null ? void 0 : frag.type) !== "main" || typeof frag.sn !== "number") return;
        const bps = (_a3 = frag.stats) == null ? void 0 : _a3.bwEstimate;
        if (Number.isFinite(bps) && bps > 0) lastBandwidthSample = { bps, time: Date.now() };
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, (_, { level }) => {
        var _a3;
        if (engine !== hls) return;
        reportLadder();
        record2("QUALITY:" + level + ":" + (((_a3 = hls.levels[level]) == null ? void 0 : _a3.height) || 0) + "p/" + hls.levels.length + ":" + Math.round((hls.bandwidthEstimate || 0) / 1e3) + "kbps");
      });
      subtitlesOff = data.selectedSubtitleId === -1 || (replacementTracks == null ? void 0 : replacementTracks.off) === true;
      if (subtitlesOff) hls.subtitleDisplay = false;
      emit("BUFFERING", { isBuffering: true });
      watchStartup();
      hls.on(Hls.Events.ERROR, (_, e) => {
        var _a3, _b3, _c2, _d2, _e2, _f2, _g, _h, _i, _j, _k, _l, _m, _n;
        if (engine !== hls) return;
        if (e.fatal || e.type === "keySystemError" || /^buffer/.test(e.details)) {
          const detail = Object.values(Hls.ErrorDetails || {}).includes(e.details) ? e.details : "other";
          const track = e.sourceBufferName || ((_a3 = e.frag) == null ? void 0 : _a3.type);
          const cause2 = ["QuotaExceededError", "InvalidStateError", "NotSupportedError", "OperationError"].includes((_b3 = e.error) == null ? void 0 : _b3.name) ? e.error.name : "other";
          note2([
            "HLS",
            detail,
            e.fatal ? "fatal" : "warning",
            ["video", "audio", "main", "audiovideo"].includes(track) ? track : "unknown",
            Math.floor(video.currentTime || 0),
            cause2,
            Number(((_c2 = video.error) == null ? void 0 : _c2.code) || 0)
          ].join(":"));
        }
        if (!e.fatal) {
          if (!firstDrmError && e.type === "keySystemError") firstDrmError = e.details;
          if (!firstException && e.details === "internalException") {
            const event = Object.values(Hls.Events).includes(e.event) ? e.event : "EVENT";
            const name = ["TypeError", "RangeError", "ReferenceError", "InvalidStateError", "NotSupportedError"].includes((_d2 = e.error) == null ? void 0 : _d2.name) ? e.error.name : "Error";
            const frame = /hls\.(?:min|sweet-1\.7\.3)\.js:(\d{1,8}:\d{1,8})\b/.exec(String(((_e2 = e.error) == null ? void 0 : _e2.stack) || ""));
            firstException = [e.details, event, name, frame == null ? void 0 : frame[1]].filter(Boolean).join(":");
            record2(firstException);
          }
          startupHint = firstException || firstDrmError || e.details;
          return;
        }
        const cause = (_f2 = e.error) == null ? void 0 : _f2.name;
        const named = [
          "NotSupportedError",
          "InvalidStateError",
          "QuotaExceededError",
          "NotAllowedError",
          "OperationError",
          "TypeError"
        ].includes(cause);
        let code = e.details || "HLS_ERROR";
        if (e.type === "keySystemError" || code === "keySystemNoKeys") {
          const message = String(((_g = e.error) == null ? void 0 : _g.message) || "");
          const reason = /not encountered in playlist/.test(message) ? "KID_NOT_IN_PLAYLIST" : /schm.*missing/.test(message) ? "INIT_BOX" : /Unable to find format for key-system/.test(message) ? "KEY_FORMAT" : named ? cause : "";
          const entry = byTrack.get(e.decryptdata || ((_h = e.frag) == null ? void 0 : _h.decryptdata));
          const stage2 = !data.licenseUrl ? "NO_LICENSE_URL" : !sawLicense ? "BEFORE_LICENSE" : !entry ? "UNMATCHED_SESSION" : entry.xhr.status ? "HTTP_" + entry.xhr.status : "NO_HTTP_STATUS";
          let usable = false;
          (_k = (_j = (_i = entry == null ? void 0 : entry.session) == null ? void 0 : _i.keyStatuses) == null ? void 0 : _j.forEach) == null ? void 0 : _k.call(_j, (status) => {
            if (status === "usable") usable = true;
          });
          const policyReason = ["DRM_LICENSE_TIMEOUT", "DRM_LICENSE_NETWORK", "DRM_LICENSE_INVALID", "DRM_CANCELLED"].includes(e.sweetLicenseReason) ? e.sweetLicenseReason : "";
          code += " / " + [reason, stage2, policyReason, usable && "USABLE", firstDrmError].filter(Boolean).join(" / ");
        }
        const resetPosition = video.currentTime === 0 && lastPlayingPosition > 0 && cause === "InvalidStateError";
        const recoverLive = live && playedThisLoad && cause === "InvalidStateError" && typeof hls.detachMedia === "function" && typeof hls.attachMedia === "function";
        const validPosition = Number.isFinite(video.currentTime) && video.currentTime > 0 && !video.seeking;
        const completedArchive = recording && cause === "InvalidStateError" && validPosition && Number.isFinite(video.duration) && video.currentTime < video.duration && ((_n = (_m = (_l = hls.levels) == null ? void 0 : _l[hls.currentLevel]) == null ? void 0 : _m.details) == null ? void 0 : _n.live) === false;
        const pausedVod = !wantsPlayback && !waitingForFirstFrame && cause === "InvalidStateError";
        const recoverVod = !live && (!recording || completedArchive) && typeof hls.recoverMediaError === "function" && (resetPosition || validPosition && (!video.paused || pausedVod));
        if (code === "bufferAppendError" && !attemptedAppendRecovery && !loading && !video.ended && (recoverLive || recoverVod)) {
          attemptedAppendRecovery = true;
          note2(recoverLive ? "HLS:appendRecovery:live" : "HLS:appendRecovery:start");
          appendRecovery = {
            live: recoverLive,
            position: recoverLive ? null : resetPosition ? lastPlayingPosition : video.currentTime,
            resetPosition: !live && resetPosition,
            reattaching: true,
            timer: null
          };
          watchRecovery();
          try {
            if (wantsPlayback) emit("BUFFERING", { isBuffering: true });
            if (recoverLive) {
              hls.detachMedia();
              hls.attachMedia(video);
            } else {
              hls.config.startPosition = appendRecovery.position;
              hls.config.startOnSegmentBoundary = false;
              hls.recoverMediaError();
            }
            return;
          } catch (_2) {
          }
        }
        fail(code);
      });
      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        if (engine !== hls) return;
        if (!sourceWasLoaded) {
          sourceWasLoaded = true;
          mark("MANIFEST");
          hls.loadSource(url);
        } else if (appendRecovery) {
          if (appendRecovery.live) {
            const edge = hls.liveSyncPosition;
            hls.startLoad(Number.isFinite(edge) && edge > 0 ? edge : -1);
          } else if (appendRecovery.resetPosition) hls.startLoad(appendRecovery.position);
          if (wantsPlayback) Promise.resolve(video.play()).catch(() => {
          });
        }
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (engine !== hls) return;
        reportLadder();
        mark("MEDIA");
        if (data.maxHeight > 0) {
          const variants = hls.levels.map((level, index) => ({ height: level.height, index })).filter((v) => Number.isFinite(v.height) && v.height > 0 && playableLevel(hls.levels[v.index])).sort((a, b) => b.height - a.height);
          const choice = variants.find((v) => v.height <= data.maxHeight) || variants[variants.length - 1];
          if (choice) {
            hls.startLevel = choice.index;
            hls.loadLevel = choice.index;
            if (choice.height !== Number(data.maxHeight)) qualityFallback(choice.height, data);
          } else if (hls.levels.length && hls.levels.every((level) => !playableLevel(level))) {
            return fail("NO_SUPPORTED_VIDEO_RENDITION");
          } else qualityLimit += " (Auto)";
        }
        video.autoplay = wantsPlayback;
        if (video.autoplay) Promise.resolve().then(() => {
          if (engine === hls && wantsPlayback) return video.play();
        }).catch((e) => {
          if (engine === hls && wantsPlayback && e.name !== "AbortError") fail("PLAY_" + e.name);
        });
      });
      hls.attachMedia(video);
    } catch (_) {
      fail("HLS_LOAD_FAILED");
    }
  }
  function reportDuration() {
    var _a2;
    const seconds = video.duration;
    if (!current || !engine || !Number.isFinite(seconds) || seconds <= 0 || Math.abs(seconds - reportedDuration) < 0.1) return;
    const data = playbackData(current);
    if (current.media.streamType === "LIVE" && data.contentKind !== "recording" && data.isRecording !== true) return;
    const info = (_a2 = media.getMediaInformation) == null ? void 0 : _a2.call(media);
    if (!info || info.contentId !== current.media.contentId) return;
    media.setMediaInformation(__spreadProps(__spreadValues({}, info), { duration: seconds }), true);
    reportedDuration = seconds;
  }
  video.addEventListener("durationchange", () => {
    if (!loading) reportDuration();
  });
  video.addEventListener("loadedmetadata", () => {
    if (engine && (appendRecovery == null ? void 0 : appendRecovery.reattaching) && video.readyState >= 1) {
      appendRecovery.reattaching = false;
      if (!appendRecovery.live && Math.abs(video.currentTime - appendRecovery.position) > 0.05)
        video.currentTime = appendRecovery.position;
    }
    if (!engine || !loading || video.readyState < 1) return;
    loading = false;
    measureVideo();
    if (subtitlesOff) engine.subtitleTrack = -1;
    reportDuration();
    if (!wantsPlayback) {
      finishStartup();
      mark("PAUSED");
    }
    const audioMatch = matchingRendition(engine.audioTracks, replacementTracks == null ? void 0 : replacementTracks.audio);
    emit("PLAYER_LOAD_COMPLETE", {
      replaceAudioId: Boolean(replacementTracks == null ? void 0 : replacementTracks.audio),
      matchedAudio: audioMatch >= 0 ? audioMatch : (replacementTracks == null ? void 0 : replacementTracks.audio) ? engine.audioTrack : -1,
      replaceSubtitleId: Boolean(replacementTracks == null ? void 0 : replacementTracks.subtitle),
      matchedSubtitle: matchingRendition(engine.subtitleTracks, replacementTracks == null ? void 0 : replacementTracks.subtitle),
      off: replacementTracks == null ? void 0 : replacementTracks.off
    });
    if (pendingQuality && !loading) {
      const selection = pendingQuality;
      pendingQuality = null;
      emit("SWEET_QUALITY_APPLIED", selection);
    }
  });
  video.addEventListener("play", () => {
    if (current && !wantsPlayback && !video.paused) video.pause();
  });
  video.addEventListener("playing", () => {
    if (!engine || loading || video.paused || video.ended || video.readyState < 2) return;
    playedThisLoad = true;
    waitingForFirstFrame = false;
    rebuffering = false;
    finishStartup();
    mark("");
    emit("PLAYING");
  });
  video.addEventListener("error", () => {
    if (engine && video.error) fail("VIDEO_ERROR_" + video.error.code);
  });
  video.addEventListener("timeupdate", () => {
    if (engine && !loading && !video.paused && !video.ended && !video.seeking && video.currentTime > 0)
      lastPlayingPosition = video.currentTime;
    if ((appendRecovery == null ? void 0 : appendRecovery.live) && appendRecovery.position === null && !video.paused && video.readyState >= 2 && video.currentTime > 0)
      appendRecovery.position = video.currentTime;
    if (appendRecovery && appendRecovery.position !== null && !video.seeking && !video.paused && video.readyState >= 2 && video.currentTime > appendRecovery.position + 0.25) {
      note("HLS:appendRecovery:continued");
      finishAppendRecovery();
    }
    if (engine && !loading) emit("TIME_UPDATE");
  });
  video.addEventListener("pause", () => {
    if (engine && !loading && video.paused && !video.ended) {
      if ((appendRecovery == null ? void 0 : appendRecovery.reattaching) && wantsPlayback) return;
      rebuffering = false;
      if (video.currentTime > 0 && !appendRecovery) {
        lastPlayingPosition = 0;
        playedThisLoad = false;
      }
      emit("PAUSE");
    }
  });
  video.addEventListener("seeked", () => {
    if (engine && video.readyState >= 2 && !appendRecovery) lastPlayingPosition = video.currentTime || 0;
  });
  video.addEventListener("waiting", () => {
    if (!engine || loading || video.paused || video.ended || video.readyState >= 3) return;
    rebuffering = true;
    emit("BUFFERING", { isBuffering: true });
  });
  video.addEventListener("canplay", () => {
    if (!engine || loading || video.readyState < 3) return;
    rebuffering = false;
    emit("BUFFERING", { isBuffering: false });
  });
  video.addEventListener("ended", () => {
    if (!engine || loading || !video.ended) return;
    waitingForFirstFrame = false;
    finishStartup();
    finishAppendRecovery();
    emit("MEDIA_FINISHED", {
      endedReason: "END_OF_STREAM",
      currentMediaTime: video.currentTime,
      confirmedElementEnd: true
    });
  }, true);
  const defaultStop = media.onStop.bind(media);
  for (const [command, play] of [["onPlay", true], ["onPause", false]]) {
    const native = media[command];
    if (typeof native === "function") media[command] = (event) => {
      setPlaybackIntent(play);
      return native.call(media, event);
    };
  }
  const defaultSeek = (_f = media.onSeek) == null ? void 0 : _f.bind(media);
  if (defaultSeek) media.onSeek = (event) => {
    var _a2, _b2, _c2, _d2, _e2;
    if (Number.isFinite((_a2 = event.data) == null ? void 0 : _a2.currentTime)) traceControlsRequest("CAST_SEEK_REQUEST");
    if (((_b2 = event.data) == null ? void 0 : _b2.resumeState) === "PLAYBACK_START") setPlaybackIntent(true);
    if (((_c2 = event.data) == null ? void 0 : _c2.resumeState) === "PLAYBACK_PAUSE") setPlaybackIntent(false);
    defaultSeek(event);
    recoverySeek((_d2 = event.data) == null ? void 0 : _d2.currentTime);
    if (engine && Number.isFinite((_e2 = event.data) == null ? void 0 : _e2.currentTime))
      emit("REQUEST_SEEK", { requestData: event.data });
  };
  media.onStop = (event) => {
    clear();
    defaultStop(event);
    emit("REQUEST_STOP", { confirmedTransportStop: true });
  };
  const supportedInterceptors = /* @__PURE__ */ new Set(["LOAD"]);
  for (const [type, method] of [["SET_PLAYBACK_RATE", "onSetPlaybackRate"], ["EDIT_TRACKS_INFO", "onEditTracksInfo"]]) {
    const native = media[method];
    if (typeof native !== "function") continue;
    supportedInterceptors.add(type);
    media[method] = (event) => {
      const hook = intercept.get(type);
      if (hook) {
        const request = event.data;
        const statusStyle = request.textTrackStyle;
        if (type === "SET_PLAYBACK_RATE" && request.playbackRate == null && Number.isFinite(request.relativePlaybackRate))
          request.playbackRate = (video.playbackRate || 1) * request.relativePlaybackRate;
        hook(request);
        if (type === "EDIT_TRACKS_INFO" && statusStyle && request.textTrackStyle && request.textTrackStyle !== statusStyle) {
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
      var _a2, _b2;
      const hls = engine, data = playbackData(current);
      if (!hls || loading || data.contentKey !== presentation.contentKey || data.loadId !== presentation.loadId) return false;
      if (hls.dash) return hls.quality(height, presentation.qualityOptions);
      if (!((_a2 = hls.levels) == null ? void 0 : _a2.length)) return false;
      const levels = hls.levels;
      if ((presentation.isLive || presentation.isRecording) && [height, presentation.maxHeight, video.videoHeight, (_b2 = levels[hls.currentLevel]) == null ? void 0 : _b2.height].some((value) => value >= 2160)) return false;
      const index = levels.findIndex((level) => level.height === height && playableLevel(level));
      if (height === -1 ? !presentation.qualityOptions.every((option) => option.maxHeight <= 0 || levels.some((level) => level.height === option.maxHeight)) : index < 0) return false;
      try {
        hls.nextLevel = height === -1 ? -1 : index;
        if (height === -1 ? !hls.autoLevelEnabled : hls.manualLevel !== index) return false;
        qualityLimit = height === -1 ? "Auto" : height + "p";
        drawBadge();
        return true;
      } catch (_) {
        return false;
      }
    },
    isLoadingTracks: () => loading,
    setMessageInterceptor(type, fn) {
      if (!supportedInterceptors.has(type)) throw new TypeError("Unsupported Cast v2 interceptor: " + type);
      intercept.set(type, fn);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    getAudioTracksManager: () => audio,
    getTextTracksManager: () => text,
    getDurationSec: () => video.duration,
    getCurrentTimeSec: () => video.currentTime,
    getPlayerState() {
      if (!current) return "IDLE";
      if (loading || (appendRecovery == null ? void 0 : appendRecovery.reattaching) && (video.paused || video.readyState < 2))
        return wantsPlayback ? "BUFFERING" : "PAUSED";
      return video.paused ? "PAUSED" : rebuffering ? "BUFFERING" : "PLAYING";
    },
    play: () => {
      setPlaybackIntent(true);
      return video.play();
    },
    pause: () => {
      setPlaybackIntent(false);
      video.pause();
    },
    seek: (t) => {
      video.currentTime = t;
      recoverySeek(t);
    },
    stop: () => {
      clear();
      media.resetMediaElement("CANCELLED");
      emit("REQUEST_STOP");
    }
  };
  const context = {
    transportKind: "cast-v2",
    getPlayerManager: () => manager,
    addCustomMessageListener(ns, fn) {
      const bus = transport.getCastMessageBus(ns, sdk.CastMessageBus.MessageType.JSON);
      buses.set(ns, bus);
      bus.onMessage = (event) => {
        var _a2, _b2;
        if (((_a2 = event.data) == null ? void 0 : _a2.type) === "receiver-diag-read") {
          const failure = lastFailure(event.senderId);
          const allowed = event.senderId && event.senderId === diagOwner && (current || failure.length);
          bus.send(event.senderId, { type: "receiver-diag", recent: allowed ? diag.slice() : [], failure });
        } else if (((_b2 = event.data) == null ? void 0 : _b2.type) === "movie-test-trace-read") {
          const allowed = !attempt || event.senderId && event.senderId === diagOwner && (current || lastFailure(event.senderId).length);
          bus.send(event.senderId, { type: "movie-test-trace", build, trace: allowed ? trace.slice() : [] });
        } else {
          let msg = event.data;
          if (typeof msg === "string") {
            try {
              msg = JSON.parse(msg);
            } catch (_) {
              return;
            }
          }
          const active = current && playbackData(current);
          const handshake = (msg == null ? void 0 : msg.type) === "request-tracks" || (msg == null ? void 0 : msg.type) === "quality-catalog" || (msg == null ? void 0 : msg.type) === "set-ui-language" && typeof msg.uiLanguage === "string" && msg.uiLanguage.trim();
          if (handshake && !loadOwner && event.senderId && (active == null ? void 0 : active.contentKey) && msg.contentKey === active.contentKey && Number.isFinite(msg.loadId) && msg.loadId === active.loadId)
            loadOwner = event.senderId;
          if (ownerReplies.has(msg == null ? void 0 : msg.type) && (!loadOwner || loadOwner !== event.senderId)) return;
          if ((msg == null ? void 0 : msg.type) !== "request-tracks" && !Number.isFinite(msg == null ? void 0 : msg.loadId) && (Number.isFinite(active == null ? void 0 : active.loadId) || !loadOwner || loadOwner !== event.senderId)) return;
          fn(event);
        }
      };
    },
    sendCustomMessage(ns, id, msg) {
      const bus = buses.get(ns);
      if (!bus) return false;
      if (ownerActions.has(msg == null ? void 0 : msg.type)) return loadOwner ? bus.send(loadOwner, msg) : false;
      if ((msg == null ? void 0 : msg.type) === "receiver-error" && !id) return false;
      if (id) return bus.send(id, msg);
      return bus.broadcast(msg);
    },
    start: () => {
      mark("WAIT_LOAD");
      transport.start();
    },
    stop: () => transport.stop()
  };
  window.cast.framework = {
    CastReceiverContext: { getInstance: () => context },
    CastReceiverOptions: class {
    },
    system: { MessageType: { JSON: "JSON" } },
    events: {
      EventType: keys("ERROR PLAYER_LOAD_COMPLETE REQUEST_STOP BUFFERING MEDIA_FINISHED MEDIA_STATUS PAUSE PLAYING TIME_UPDATE REQUEST_SEEK SWEET_TRACKS_UPDATED SWEET_QUALITY_APPLIED SWEET_SENDER_DISCONNECTED"),
      EndedReason: { END_OF_STREAM: "END_OF_STREAM" }
    },
    messages: {
      MessageType: Object.fromEntries([...supportedInterceptors].map((key) => [key, key])),
      PlayerState: keys("IDLE BUFFERING PLAYING PAUSED"),
      StreamType: keys("LIVE BUFFERED"),
      HlsSegmentFormat: keys("TS FMP4"),
      HlsVideoSegmentFormat: keys("MPEG2_TS FMP4"),
      TextTrackWindowType: keys("ROUNDED_CORNERS"),
      TextTrackEdgeType: keys("NONE OUTLINE DROP_SHADOW RAISED DEPRESSED"),
      TextTrackStyle: class {
      }
    }
  };
  window.addEventListener("pagehide", clear, { once: true });
})();
