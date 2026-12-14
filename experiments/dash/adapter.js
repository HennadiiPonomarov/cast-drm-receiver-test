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
  let pending;
  function library() {
    if (window.dashjs) return Promise.resolve(window.dashjs);
    if (!pending) pending = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "experiments/dash/dash-5.3.0.min.js";
      script.integrity = "sha384-DzHBA9XMxUXbMQ/1HTgZDARwOr5kL906Bd4tzoqo5oknMxbwzufrtl74xB7Ke43s";
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        script.onerror = script.onload = null;
        if (ok && window.dashjs) resolve(window.dashjs);
        else {
          script.remove();
          reject(Error());
        }
      };
      const timer = setTimeout(() => finish(false), 12e3);
      script.onload = () => finish(true);
      script.onerror = () => finish(false);
      try {
        document.head.append(script);
      } catch (_) {
        finish(false);
      }
    }).catch((e) => {
      pending = null;
      throw e;
    });
    return pending;
  }
  window.createSweetDash = ({ video, url, data, live, autoplay, shouldPlay, start, onError, onTracks, onWarning, onQualityFallback }) => {
    let player, ready = false, closed = false, warnedText = false, autoEnabled = true;
    const abort = new AbortController();
    const wantsPlay = () => (shouldPlay ? shouldPlay() : autoplay) !== false;
    function readTrack(read, fallback) {
      var _a2;
      if (!ready) return fallback;
      try {
        return (_a2 = read()) != null ? _a2 : fallback;
      } catch (_) {
        return fallback;
      }
    }
    const list = (type) => readTrack(() => player.getTracksFor(type), []);
    const tracks = (type) => list(type).map((t) => {
      var _a2, _b;
      return { lang: t.lang, name: ((_b = (_a2 = t.labels) == null ? void 0 : _a2[0]) == null ? void 0 : _b.text) || t.lang || "" };
    });
    function currentAudioIndex() {
      const current = readTrack(() => player.getCurrentTrackFor("audio"), null);
      if (!current) return -1;
      const audio = list("audio"), exact = audio.indexOf(current);
      if (exact >= 0) return exact;
      if (current.id == null) return Number.isInteger(current.index) ? audio.findIndex((t) => t.id == null && t.index === current.index) : -1;
      return audio.findIndex((t) => t.id === current.id);
    }
    function supportsVideo(rep) {
      var _a2;
      const mse = window.MediaSource || window.ManagedMediaSource;
      const mime = rep.mimeType || ((_a2 = rep.mediaInfo) == null ? void 0 : _a2.mimeType);
      if (!(mse == null ? void 0 : mse.isTypeSupported) || !rep.codecs || !mime || !/^video\/[\w.+-]+$/i.test(mime)) return true;
      try {
        return mse.isTypeSupported(mime + '; codecs="' + rep.codecs + '"') !== false;
      } catch (_) {
        return true;
      }
    }
    function quality(height, options = [], initial = false) {
      if (!ready) return false;
      const auto = !(height > 0);
      const reps = readTrack(() => player.getRepresentationsByType("video"), []).filter((rep2) => rep2.id != null && Number.isFinite(rep2.height) && rep2.height > 0 && supportsVideo(rep2));
      if (!reps.length) return false;
      if (auto && !initial && options.some((option) => option.maxHeight > 0 && !reps.some((rep2) => rep2.height === option.maxHeight))) return false;
      let choices = reps.filter((r) => r.height === height);
      if (!auto && !choices.length && initial) {
        const sorted = reps.slice().sort((a, b) => a.height - b.height);
        const actualHeight = (sorted.filter((r) => r.height <= height).pop() || sorted[0]).height;
        choices = reps.filter((r) => r.height === actualHeight);
      }
      const current = !auto && readTrack(() => {
        var _a2;
        return (_a2 = player.getCurrentRepresentationForType) == null ? void 0 : _a2.call(player, "video");
      }, null);
      const family = (r) => {
        var _a2;
        return r.codecFamily || ((_a2 = r.codecs) == null ? void 0 : _a2.split(".")[0]);
      };
      const rep = current && (choices.find((r) => r.id === current.id) || current.codecs && choices.find((r) => r.codecs === current.codecs) || family(current) && choices.find((r) => family(r) === family(current))) || choices[0];
      if (!auto && !rep) return false;
      const setAuto = (value) => player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: value } } } });
      try {
        setAuto(auto);
        if (!auto) player.setRepresentationForTypeById("video", rep.id);
      } catch (_) {
        if (!closed && auto !== autoEnabled) try {
          setAuto(autoEnabled);
        } catch (_2) {
        }
        return false;
      }
      if (closed) return false;
      autoEnabled = auto;
      if (!auto && initial && rep.height !== height) onQualityFallback == null ? void 0 : onQualityFallback(rep.height);
      return true;
    }
    return {
      dash: true,
      quality,
      get audioTracks() {
        return tracks("audio");
      },
      get subtitleTracks() {
        return tracks("text");
      },
      get audioTrack() {
        return currentAudioIndex();
      },
      set audioTrack(n) {
        const t = list("audio")[n];
        if (t) player.setCurrentTrack(t);
      },
      get subtitleTrack() {
        return readTrack(() => player.getCurrentTextTrackIndex(), -1);
      },
      set subtitleTrack(n) {
        if (ready && (n === -1 || list("text")[n])) player.setTextTrack(n);
      },
      // Unlike reset(), dash.js 5.3 destroy() also releases the private factory
      // context, VideoModel and adapter. Each LOAD creates its own player.
      destroy() {
        if (closed) return;
        closed = true;
        ready = false;
        abort.abort();
        const previous = player;
        player = null;
        try {
          previous == null ? void 0 : previous.destroy();
        } catch (_) {
          onWarning == null ? void 0 : onWarning("DASH_TEARDOWN_FAILED");
        }
      },
      start() {
        return __async(this, null, function* () {
          let stage = "DASH_LIBRARY_UNAVAILABLE";
          try {
            let drm;
            if (data.licenseUrl != null || data.certificateUrl != null || data.licenseHeaders != null) {
              stage = "DRM_POLICY_UNAVAILABLE";
              if (!window.SweetReceiverDrm) throw Error();
              try {
                drm = window.SweetReceiverDrm.config(data, window.SweetReceiverDrmOrigins);
              } catch (error) {
                stage = error.code === "DRM_LICENSE_HEADERS_UNSUPPORTED" ? error.code : "DRM_ENDPOINT_INVALID";
                throw error;
              }
            }
            stage = "DASH_LIBRARY_UNAVAILABLE";
            const lib = yield library();
            if (closed) return;
            stage = "DASH_INIT_FAILED";
            player = lib.MediaPlayer().create();
            player.on(lib.MediaPlayer.events.ERROR, (e) => {
              var _a2;
              if (closed) return;
              const code = Number((_a2 = e == null ? void 0 : e.error) == null ? void 0 : _a2.code);
              if (code === 33) {
                if (!warnedText) onWarning == null ? void 0 : onWarning("DASH_TEXT_PARSE");
                warnedText = true;
                return;
              }
              onError("DASH_ERROR_" + (code || "UNKNOWN"));
            });
            player.on(lib.MediaPlayer.events.STREAM_INITIALIZED, () => {
              if (closed) return;
              const first = !ready;
              ready = true;
              if (first) {
                quality(data.maxHeight, [], true);
                if (Number.isInteger(data.selectedAudioId)) this.audioTrack = data.selectedAudioId;
                if (Number.isInteger(data.selectedSubtitleId)) this.subtitleTrack = data.selectedSubtitleId;
              }
              onTracks();
            });
            const initialPlay = wantsPlay();
            video.autoplay = initialPlay;
            player.initialize(video, void 0, initialPlay);
            if (closed) return;
            if (drm == null ? void 0 : drm.licenseUrl) {
              const protection = { serverURL: drm.licenseUrl };
              if (drm.certificateUrl) {
                stage = "DASH_CERTIFICATE_FAILED";
                const bytes = yield window.SweetReceiverDrm.certificate(drm.certificateUrl, { signal: abort.signal });
                if (closed) return;
                protection.serverCertificate = btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
              }
              player.setProtectionData({ "com.widevine.alpha": protection });
            }
            stage = "DASH_LOAD_FAILED";
            if (closed) return;
            const play = wantsPlay();
            video.autoplay = play;
            if (play !== initialPlay) player.setAutoPlay(play);
            if (!closed) player.attachSource(url, !live && Number.isFinite(start) && start >= 0 ? start : void 0);
          } catch (_) {
            if (!closed) onError(stage);
          }
        });
      }
    };
  };
})();
