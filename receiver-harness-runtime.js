(() => {
  const nativeMediaControlsOverlay = new URL(window.location.href)
    .searchParams.get('native-controls') === '1';
  const EVENT = {
    ERROR: 'ERROR',
    PLAYER_LOAD_COMPLETE: 'PLAYER_LOAD_COMPLETE',
    REQUEST_STOP: 'REQUEST_STOP',
    BUFFERING: 'BUFFERING',
    MEDIA_FINISHED: 'MEDIA_FINISHED',
    MEDIA_STATUS: 'MEDIA_STATUS',
    PAUSE: 'PAUSE',
    PLAYING: 'PLAYING',
    TIME_UPDATE: 'TIME_UPDATE',
    REQUEST_SEEK: 'REQUEST_SEEK',
  };

  const PLAYER_STATE = {
    IDLE: 'IDLE',
    BUFFERING: 'BUFFERING',
    PLAYING: 'PLAYING',
    PAUSED: 'PAUSED',
  };

  class HarnessCastMediaPlayer extends HTMLElement {
    constructor() {
      super();
      const root = this.attachShadow({mode: 'open'});
      root.innerHTML = `
        <style>
          :host { position: fixed; inset: 0; display: block; background: #030608; }
          #visual { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
          #shade { position: absolute; inset: 0; background: rgba(0, 0, 0, .12); }
          tv-overlay { position: absolute; inset: 0; }
          .shaka-text-container {
            position: absolute; left: 8%; right: 8%; bottom: 8%; z-index: 2;
            display: flex; justify-content: center; color: white; font: 600 4.4vh Inter, Arial;
          }
          .shaka-text-container span { padding: .08em .28em; white-space: pre-line; text-align:center; }
        </style>
        <video id="visual" hidden muted playsinline preload="metadata"></video>
        <div id="shade"></div>
        <div class="shaka-text-container"><span id="caption"></span></div>
        <tv-overlay></tv-overlay>
      `;
    }

    setPresentation({backgroundUrl = '', caption = ''} = {}) {
      const video = this.shadowRoot.getElementById('visual');
      if (backgroundUrl) {
        video.poster = backgroundUrl;
        if (!video.hasAttribute('src')) video.src = 'assets/harness-aspect.webm?v=lake2';
      } else {
        video.removeAttribute('poster');
      }
      video.hidden = !backgroundUrl;
      this.shadowRoot.getElementById('caption').textContent = caption;
    }

    setCaption(caption = '') {
      this.shadowRoot.getElementById('caption').textContent = caption;
    }

    getMediaElement() { return this.shadowRoot.getElementById('visual'); }
  }

  if (!customElements.get('cast-media-player')) {
    customElements.define('cast-media-player', HarnessCastMediaPlayer);
  }

  class MockAudioTracksManager {
    constructor() {
      this.tracks = [];
      this.activeId = -1;
    }

    getTracks() { return this.tracks; }
    getActiveId() { return this.activeId; }
    getTrackById(id) {
      return this.tracks.find(track => String(track.trackId) === String(id));
    }
    setActiveById(id) {
      if (this.getTrackById(id)) {
        this.activeId = id;
      }
    }
  }

  class MockTextTracksManager {
    constructor(onChange) {
      this.tracks = [];
      this.activeIds = [];
      this.style = null;
      this.onChange = onChange;
    }

    getTracks() { return this.tracks; }
    getActiveIds() { return [...this.activeIds]; }
    getTrackById(id) {
      return this.tracks.find(track => String(track.trackId) === String(id));
    }
    setActiveByIds(ids) {
      this.activeIds = (Array.isArray(ids) ? ids : [])
        .filter(id => this.getTrackById(id));
      this.onChange(this.activeIds);
    }
    getTextTracksStyle() { return this.style; }
    setTextTrackStyle(style) { this.style = style; }
  }

  class MockPlayerManager {
    constructor() {
      this.interceptors = new Map();
      this.listeners = new Map();
      this.state = PLAYER_STATE.IDLE;
      this.currentTime = 0;
      this.duration = 0;
      this.audio = new MockAudioTracksManager();
      this.text = new MockTextTracksManager(ids => this.renderCaption(ids));
      this.playbackInfoHandler = null;
      this.tick = window.setInterval(() => this.advance(), 1000);
      this.currentRequest = null;
    }

    setMessageInterceptor(type, handler) { this.interceptors.set(type, handler); }
    setMediaPlaybackInfoHandler(handler) { this.playbackInfoHandler = handler; }
    addEventListener(type, handler) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(handler);
    }
    emit(type, data = {}) {
      for (const handler of this.listeners.get(type) || []) handler(data);
    }
    getDurationSec() { return this.duration; }
    getCurrentTimeSec() { return this.currentTime; }
    getPlayerState() { return this.state; }
    getAudioTracksManager() { return this.audio; }
    getTextTracksManager() { return this.text; }

    load(request) {
      this.cancelTimers();
      const interceptor = this.interceptors.get('LOAD');
      this.currentRequest = interceptor ? interceptor(request) : request;
      const media = this.currentRequest.media || {};
      const data = media.customData || this.currentRequest.customData || {};
      if (this.playbackInfoHandler) {
        this.playbackInfoHandler(this.currentRequest, new cast.framework.PlaybackConfig());
      }
      const tracks = Array.isArray(media.tracks) ? media.tracks : [];
      this.audio.tracks = tracks.filter(track => track.type === 'AUDIO');
      this.audio.activeId = this.audio.tracks[0]?.trackId ?? -1;
      this.text.tracks = tracks.filter(track => track.type === 'TEXT');
      this.text.activeIds = [];
      this.currentTime = Number(this.currentRequest.currentTime) || 0;
      this.duration = data.isLive ? -1 : (Number(data.durationSec) || 8610);
      this.state = PLAYER_STATE.BUFFERING;
      this.wantPlay = this.currentRequest.autoplay !== false;
      this.updateVisual(media, data);
      this.emit(EVENT.BUFFERING, {isBuffering: true});
      this.loadTimer = window.setTimeout(() => {
        this.loadTimer = null;
        this.emit(EVENT.PLAYER_LOAD_COMPLETE, {});
        this.finishBuffer();
      }, 450);
    }

    updateVisual(media, data) {
      const player = document.getElementById('receiver-player');
      const backgroundUrl = data.backgroundUrl
        || data.thumbnailImageUrl
        || media.metadata?.images?.[0]?.url
        || '';
      player?.setPresentation({backgroundUrl});
    }

    renderCaption(ids) {
      const selected = this.text.getTrackById(ids[0]);
      const player = document.getElementById('receiver-player');
      const samples = ['First line — начало реплики.', 'Second line — продолжение.', 'Third line — третья строка видна?', 'Fourth line — нижняя граница.'];
      player?.setCaption(selected ? samples.slice(0, captionLines || 1).join('\n') : '');
    }

    cancelTimers() {
      clearTimeout(this.loadTimer);
      clearTimeout(this.bufferTimer);
      this.loadTimer = this.bufferTimer = null;
    }
    fail(error) {
      this.cancelTimers();
      this.wantPlay = false;
      this.state = PLAYER_STATE.IDLE;
      this.emit(EVENT.ERROR, error);
    }
    buffer() {
      if (this.state === PLAYER_STATE.IDLE) return;
      clearTimeout(this.bufferTimer);
      this.state = PLAYER_STATE.BUFFERING;
      this.emit(EVENT.BUFFERING, {isBuffering:true});
      this.bufferTimer = setTimeout(() => {
        this.bufferTimer = null;
        this.finishBuffer();
      }, 2800);
    }
    finishBuffer() {
      if (this.loadTimer || this.bufferTimer) return;
      this.state = this.wantPlay ? PLAYER_STATE.PLAYING : PLAYER_STATE.PAUSED;
      this.emit(EVENT.BUFFERING, {isBuffering:false});
      this.emit(this.wantPlay ? EVENT.PLAYING : EVENT.PAUSE, {});
    }
    play() {
      if (this.state === PLAYER_STATE.IDLE) return;
      this.wantPlay = true;
      if (this.loadTimer || this.bufferTimer) return;
      this.state = PLAYER_STATE.PLAYING;
      this.emit(EVENT.PLAYING, {});
    }
    pause() {
      if (this.state === PLAYER_STATE.IDLE) return;
      this.wantPlay = false;
      this.state = PLAYER_STATE.PAUSED;
      this.emit(EVENT.PAUSE, {});
    }
    seek(position) {
      if (!Number.isFinite(position) || this.duration < 0) return;
      this.currentTime = Math.max(0, Math.min(this.duration, position));
      this.emit(EVENT.REQUEST_SEEK, {requestData: {currentTime: this.currentTime}});
      this.emit(EVENT.TIME_UPDATE, {});
    }
    stop() {
      this.cancelTimers();
      this.state = PLAYER_STATE.IDLE;
      this.emit(EVENT.REQUEST_STOP, {});
    }
    advance() {
      if (this.state !== PLAYER_STATE.PLAYING) return;
      if (this.duration > 0) {
        const rate = document.getElementById('receiver-player')?.getMediaElement()?.playbackRate || 1;
        this.currentTime = Math.min(this.duration, this.currentTime + rate);
        if (this.currentTime >= this.duration) {
          this.state = PLAYER_STATE.IDLE;
          this.emit(EVENT.MEDIA_FINISHED, {endedReason: 'END_OF_STREAM'});
          return;
        }
      }
      this.emit(EVENT.TIME_UPDATE, {});
    }
  }

  class MockContext {
    constructor() {
      this.player = new MockPlayerManager();
      this.customListeners = new Map();
    }
    getPlayerManager() { return this.player; }
    addCustomMessageListener(namespace, listener) {
      this.customListeners.set(namespace, listener);
    }
    sendCustomMessage(namespace, senderId, message) {
      window.dispatchEvent(new CustomEvent('sweet-harness-message', {detail: message}));
    }
    dispatchCustomMessage(namespace, message) {
      this.customListeners.get(namespace)?.({data: message, senderId: 'browser-harness'});
    }
    start() {}
    stop() { this.player.stop(); }
  }

  const context = new MockContext();
  const nativeControls = {
    hasMediaControlsOverlay: () => Promise.resolve(nativeMediaControlsOverlay),
  };
  const textEdge = {
    NONE: 'NONE', OUTLINE: 'OUTLINE', DROP_SHADOW: 'DROP_SHADOW',
    RAISED: 'RAISED', DEPRESSED: 'DEPRESSED',
  };

  window.cast = {
    framework: {
      CastReceiverContext: {getInstance: () => context},
      CastReceiverOptions: class CastReceiverOptions {},
      PlaybackConfig: class PlaybackConfig {},
      ContentProtection: {WIDEVINE: 'WIDEVINE'},
      ui: {
        Controls: {getInstance: () => nativeControls},
      },
      events: {
        EventType: EVENT,
        EndedReason: {END_OF_STREAM: 'END_OF_STREAM'},
      },
      messages: {
        MessageType: {LOAD: 'LOAD', EDIT_TRACKS_INFO: 'EDIT_TRACKS_INFO', SET_PLAYBACK_RATE: 'SET_PLAYBACK_RATE'},
        PlayerState: PLAYER_STATE,
        StreamType: {LIVE: 'LIVE', BUFFERED: 'BUFFERED'},
        HlsSegmentFormat: {TS: 'TS'},
        HlsVideoSegmentFormat: {MPEG2_TS: 'MPEG2_TS'},
        TextTrackWindowType: {ROUNDED_CORNERS: 'ROUNDED_CORNERS'},
        TextTrackEdgeType: textEdge,
        TextTrackStyle: class TextTrackStyle {},
      },
      system: {MessageType: {JSON: 'JSON'}},
    },
  };

  const background = 'assets/harness-lake.svg';
  const standardTracks = [
    {trackId: 1, type: 'AUDIO', name: 'English Stereo', language: 'en'},
    {trackId: 2, type: 'AUDIO', name: 'Slovak Stereo', language: 'sk'},
    {trackId: 101, type: 'TEXT', name: 'English', language: 'en'},
    {trackId: 102, type: 'TEXT', name: 'Slovak', language: 'sk'},
    {trackId: 103, type: 'TEXT', name: 'Czech', language: 'cs'},
  ];

  let senderLanguage = 'ru', captionLines = 0, loadSequence = 0;
  function requestFor(kind) {
    const now = Math.floor(Date.now() / 1000);
    const common = {
      contentId: `browser-harness:${kind}`,
      contentType: 'application/x-mpegURL',
      tracks: standardTracks.map(track => ({...track})),
      metadata: {
        title: kind === 'series' ? 'Озёрный край' : kind === 'movie' ? 'Guardians of the Galaxy Vol. 3'
          : kind === 'recording' ? 'Discovery Channel HD'
            : 'National Geographic HD',
        subtitle: kind === 'series' ? 'Season 1, Episode 1' : '',
        images: [{url: kind === 'live' || kind === 'recording' ? 'assets/harness-channel.svg'
          : 'assets/harness-portrait.svg'}],
      },
    };
    const customData = {
      uiLanguage: senderLanguage,
      loadId: ++loadSequence,
      contentKey: `browser-harness:${kind}`,
      backgroundUrl: background,
      artworkUrl: common.metadata.images[0].url,
      title: common.metadata.title,
      seriesSubtitle: kind === 'series' ? 'Сезон 1 · Серия 1 — Первый маршрут' : '',
      isLive: kind === 'live',
      isRecording: kind === 'recording',
      isMovie: kind === 'movie' || kind === 'series',
      isSeries: kind === 'series',
      contentKind: kind,
      channelTitle: kind === 'recording' ? 'Discovery Channel HD' : 'National Geographic HD',
      programmeTitle: kind === 'recording' ? 'Expedition Unknown' : '',
      programmeStart: now - 900,
      programmeEnd: now + 1800,
      durationSec: kind === 'recording' ? 3600 : 8610,
      selectedAudioId: 1,
      selectedSubtitleId: captionLines ? 101 : -1,
      qualityOptions: [
        {maxHeight: -1, label: 'Auto'},
        {maxHeight: 1080, label: '1080p'},
        {maxHeight: 720, label: '720p'},
        {maxHeight: 480, label: '480p'},
        {maxHeight: 360, label: '360p'},
      ],
    };
    return {autoplay: true, currentTime: kind === 'recording' ? 620 : 0, media: {...common, customData}};
  }

  function dispatchKey(key, keyCode) {
    const event = new KeyboardEvent('keydown', {
      key, keyCode, which: keyCode, bubbles: true, cancelable: true,
    });
    window.dispatchEvent(event);
  }

  function installPanel() {
    const host = document.createElement('div');
    host.id = 'sweet-harness-panel';
    host.style.cssText = 'position:fixed;right:16px;top:16px;z-index:2147483647';
    const root = host.attachShadow({mode: 'open'});
    root.innerHTML = `
      <style>
        :host { color-scheme: dark; }
        .panel { width: 300px; padding: 12px; border: 1px solid #33515d; border-radius: 8px;
          background: rgba(7,18,24,.94); color: #fff; font: 14px Inter, Arial; box-shadow: 0 12px 32px #0008; }
        .head { display:flex; align-items:center; justify-content:space-between; margin-bottom:10px; }
        strong { font-size:15px; } .hint { color:#9fb6bf; font-size:11px; margin-top:8px; line-height:1.4; }
        .grid { display:grid; grid-template-columns:repeat(3,1fr); gap:6px; }
        button { min-height:34px; border:1px solid #35515c; border-radius:5px; background:#162831;
          color:#fff; font:600 12px Inter,Arial; cursor:pointer; }
        button:hover, button:focus { border-color:#20c5c9; outline:none; background:#20414a; }
        .remote { margin-top:8px; grid-template-columns:repeat(5,1fr); }
        .panel { max-height:calc(100vh - 60px); overflow:auto; }
        * { box-sizing:border-box; }
        .panel { width:min(340px,calc(100vw - 32px)); padding:16px; border-radius:14px; background:#0b171d; box-shadow:0 12px 40px #0006; }
        .head { margin:0; } .head strong::before { content:''; display:inline-block; width:8px; height:8px; border-radius:50%; background:#23d2c5; margin-right:9px; }
        .fields { display:grid; grid-template-columns:minmax(0,3fr) minmax(0,2fr); gap:8px; margin-top:16px; }
        label { display:grid; min-width:0; gap:6px; color:#b8cbd1; font-size:12px; }
        select { width:100%; min-width:0; height:35px; border-radius:7px; border:1px solid #35515c; background:#15272f; color:white; padding:0 7px; font:inherit; }
        h3,summary { font:600 12px/1.4 Inter,Arial,sans-serif; color:#aac4cc; }
        h3 { margin:15px 0 7px; }
        .modes { grid-template-columns:repeat(4,minmax(0,1fr)); }
        .cases { grid-template-columns:1fr 1fr 1.6fr; }
        button { border-radius:7px; } button[aria-pressed=true] { border-color:#24cfc3; color:#8ff9ed; background:#123739; }
        details { border-top:1px solid #294049; padding-top:10px; margin-top:14px; }
        summary { cursor:pointer; padding:3px 0; } :focus-visible { outline:2px solid #46d8ca; outline-offset:1px; }
        #collapse { width:32px; min-height:28px; } .collapsed .body { display:none; }
      </style>
      <div class="panel">
        <div class="head"><strong>Cast · Тестовый стенд</strong><button id="collapse" aria-label="Свернуть или развернуть панель" aria-expanded="true">−</button></div>
        <div class="body">
          <div class="fields"><label>Язык интерфейса <select id="lang"></select></label>
          <label>Строки субтитров <select id="lines"><option value="0">Выкл.</option><option>1</option><option>2</option><option>3</option><option>4</option></select></label>
          </div><h3>Что смотреть</h3><div class="grid modes">
            <button data-action="movie">Фильм</button><button data-action="series">Сериал</button>
            <button data-action="live">Эфир</button><button data-action="recording">Запись</button>
          </div><h3>Тестовые сценарии</h3><div class="grid cases">
            <button data-action="buffer">Буфер</button><button data-action="error">Ошибка</button>
            <button data-action="near-end" title="Запустить фильм за три секунды до конца">Финал · 3 сек</button>
          </div>
          <details><summary>Пульт и воспроизведение</summary><div class="grid remote">
            <button data-key="ArrowLeft">◀</button><button data-key="ArrowUp">▲</button>
            <button data-key="Enter">OK</button><button data-key="ArrowDown">▼</button>
            <button data-key="ArrowRight">▶</button>
          </div>
          <div class="grid" style="margin-top:6px">
            <button data-key="Escape">Назад</button><button data-action="pause">Пауза</button>
            <button data-action="play">Играть</button>
          </div>
          </details><div class="hint">Симулятор интерфейса · Cast и DRM проверяются на ТВ.</div>
        </div>
      </div>
    `;
    document.body.append(host);
    const panel = root.querySelector('.panel');
    const lang = root.getElementById('lang');
    const names = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['ru'], {type:'language'}) : null;
    for (const code of 'bg bs-BA cs el el-CY en et hr hu lt lv mk pl ro ru sk sl sq sr sr-ME uk xx'.split(' ')) {
      lang.add(new Option(code === 'xx' ? 'Неизвестный → English' : (names?.of(code) || code), code));
    }
    lang.value = senderLanguage;
    lang.onchange = () => {
      senderLanguage = lang.value;
      const data = context.player.currentRequest?.media?.customData;
      if (data) context.dispatchCustomMessage('urn:x-cast:tv.sweet.castdrm', {type:'set-ui-language', uiLanguage:senderLanguage, contentKey:data.contentKey, loadId:data.loadId});
    };
    const lines = root.getElementById('lines');
    lines.onchange = () => {
      captionLines = Number(lines.value);
      context.player.text.setActiveByIds(captionLines ? [101] : []);
    };
    root.getElementById('collapse').addEventListener('click', event => {
      event.stopPropagation();
      panel.classList.toggle('collapsed');
      event.currentTarget.setAttribute('aria-expanded', String(!panel.classList.contains('collapsed')));
      event.currentTarget.textContent = panel.classList.contains('collapsed') ? '+' : '-';
    });
    root.querySelectorAll('[data-action]').forEach(button => {
      button.addEventListener('click', () => {
        const action = button.dataset.action;
        if (['movie','series','live','recording','near-end'].includes(action)) {
          root.querySelectorAll('.modes button').forEach(item => item.setAttribute('aria-pressed', String(item.dataset.action === (action === 'near-end' ? 'movie' : action))));
        }
        if (['movie', 'series', 'live', 'recording'].includes(action)) {
          context.player.load(requestFor(action));
        } else if (action === 'near-end') {
          const request = requestFor('movie');
          request.currentTime = request.media.customData.durationSec - 3;
          context.player.load(request);
        } else if (action === 'pause') {
          context.player.pause();
        } else if (action === 'play') {
          context.player.play();
        } else if (action === 'buffer') {
          context.player.buffer();
        } else if (action === 'error') {
          context.player.fail({errorCode: 905, reason: 'Browser harness error'});
        }
        window.setTimeout(() => document.body.focus(), 0);
      });
    });
    root.querySelectorAll('[data-key]').forEach(button => {
      button.addEventListener('click', () => {
        const key = button.dataset.key;
        const keyCode = {ArrowLeft: 37, ArrowUp: 38, Enter: 13, ArrowDown: 40,
          ArrowRight: 39, Escape: 27}[key];
        dispatchKey(key, keyCode);
        window.setTimeout(() => document.body.focus(), 0);
      });
    });
  }

  window.SweetCastHarness = {
    context,
    installPanel,
    requestFor,
    nativeMediaControlsOverlay,
  };
})();
