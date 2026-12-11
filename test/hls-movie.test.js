const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

test('movie receiver handles Cast LOAD with Widevine, bookmark and clear replacement', async () => {
  const events = {};
  const video = {style: {}, play:async () => {}, addEventListener(k,fn) {events[k]=fn;}};
  const surfaces = [];
  const host = {attachShadow: () => ({append(element) { surfaces.push(element); }})};
  let media, player, failure, timeout, repairs = 0;
  class MediaManager {
    constructor() { media = this; }
    onStop() {}
    onSeek(event) { this.seekTarget = event.data.currentTime; }
    sendLoadError(_, {code}) { failure = code; }
  }
  class Hls {
    static Events = {MEDIA_ATTACHED: 'attached', ERROR:'error', MANIFEST_PARSED:'manifest',
      FRAG_BUFFERED:'buffered', LEVEL_SWITCHED:'switched', BUFFER_APPENDED:'appended'};
    static isSupported() { return true; }
    constructor(config) { this.config = config; this.handlers = {}; player = this; }
    on(k, fn) { this.handlers[k] = fn; }
    attachMedia(v) { assert.equal(v, video); this.handlers.attached(); }
    loadSource(url) { this.url = url; }
    trigger(_, detail) { this.lastFlush = detail; }
    destroy() { this.destroyed = true; }
  }
  const saved = new Map(), bus = {send(_id, msg) { this.reply = msg; }};
  const cast = {receiver:{CastReceiverManager:{getInstance: () => ({getCastMessageBus:() => bus})}, MediaManager, CastMessageBus:{MessageType:{JSON:'json'}}}};
  const receiverWindow = {Hls, cast, addEventListener() {}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../experiments/hls-movie/runtime.js'), 'utf8'), {
    Hls, setTimeout: fn => { timeout = fn; return 1; }, clearTimeout: () => { timeout = null; },
    AbortController, localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)}, moviePlaylistFacts: () => 'WV:KEYID_NO',
    movieRepairPlaylist: async source => { repairs++; return source + '-prepared'; },
    window:receiverWindow, document:{querySelector: () => host, createElement: () => video},
  });
  assert.deepEqual(surfaces, [video]);
  assert.equal(video.controls, false);
  assert.equal(video.playsInline, true);
  assert.equal(video.tabIndex, -1);
  assert.match(video.style.cssText, /pointer-events:\s*none/);
  for (const entry of ['index.html', 'experiments/hls-movie/index.html']) {
    const markup = fs.readFileSync(path.join(__dirname, '..', entry), 'utf8');
    assert.match(markup, /<sweet-hls-surface\s+id="receiver-player"/i);
    assert.doesNotMatch(markup, /<cast-media-player\b/i);
  }
  cast.framework.CastReceiverContext.getInstance().getPlayerManager().setMessageInterceptor('LOAD', r => r);
  const load = (data, currentTime = 32, streamType = 'BUFFERED') => media.onLoad({data:{currentTime, media:{streamType,contentUrl:'https://example.test/movie.m3u8',
    customData:{sweetPlayback:{manifestType:'HLS', contentKind:'movie', ...data}}}}});
  const startupFailures = [];
  cast.framework.CastReceiverContext.getInstance().getPlayerManager().addEventListener('ERROR', e => startupFailures.push(e.reason));
  for (const [module, expected] of [
    [undefined, 'HLS_LIBRARY_UNAVAILABLE'],
    [{}, 'HLS_LIBRARY_UNAVAILABLE'],
    [{isSupported: () => false}, 'HLS_NOT_SUPPORTED'],
    [{isSupported: () => { throw new Error('test-only probe failure'); }}, 'HLS_SUPPORT_CHECK_FAILED'],
  ]) {
    receiverWindow.Hls = module;
    failure = null;
    assert.doesNotThrow(() => load({}));
    assert.equal(failure, expected);
    assert.deepEqual(startupFailures.splice(0), [expected]);
    assert.equal(timeout == null, true);
    assert.equal(player, undefined);
  }
  receiverWindow.Hls = Hls;
  failure = null;
  load({licenseUrl:'https://example.test/license'});
  const protectedPlayer = player;
  assert.equal(player.config.progressive,true);
  assert.equal(player.config.startFragPrefetch,true);
  assert.equal(player.config.maxBufferLength,30);
  assert.equal(player.config.startOnSegmentBoundary,false);
  video.currentTime = 32; video.paused = false;
  let startupPlays = 0;
  video.play = async () => { startupPlays++; };
  video.buffered = {length:0};
  player.handlers.appended();
  assert.equal(startupPlays,0);
  video.buffered = {length:1,start:()=>40,end:()=>43};
  player.handlers.appended(); player.handlers.appended();
  assert.equal(startupPlays,1);
  assert.equal(video.currentTime,32); // Never move a saved bookmark to the first partial range.
  assert.equal(player.config.drmSystems['com.widevine.alpha'].licenseUrl, 'https://example.test/license');
  assert.equal(player.config.emeEnabled, true);
  assert.equal(player.config.startPosition, 32);
  assert.equal(player.url, 'https://example.test/movie.m3u8');
  const error = {fatal:true, details:'keySystemNoKeys', error:{message:'Key ID private not encountered in playlist'}};
  player.handlers.error(null, error);
  assert.equal(failure, 'keySystemNoKeys / KID_NOT_IN_PLAYLIST / BEFORE_LICENSE');
  load({licenseUrl:'https://example.test/license'});
  const decryptdata = {};
  const session = new EventTarget(), xhr = new EventTarget();
  xhr.status = 403;
  session.keyStatuses = new Map([['PRIVATE', 'expired']]);
  player.config.licenseXhrSetup(xhr, 'PRIVATE', {decryptdata, mediaKeysSession:session});
  session.dispatchEvent(Object.assign(new Event('message'), {messageType:'license-renewal'}));
  session.dispatchEvent(new Event('keystatuseschange'));
  xhr.dispatchEvent(new Event('loadend'));
  player.handlers.error(null, {...error, decryptdata, error:{name:'OperationError'}});
  assert.equal(failure, 'keySystemNoKeys / OperationError / HTTP_403');
  cast.framework.CastReceiverContext.getInstance().addCustomMessageListener('test',()=>{});
  bus.onMessage({senderId:'sender',data:{type:'receiver-diag-read'}});
  const report = bus.reply.failure.map(e=>e.label);
  for (const label of ['DRM_MSG:license-renewal','DRM_KEYS:expired','DRM_HTTP:1:403']) assert.ok(report.includes(label));
  assert.ok(report.some(label=>label.includes(':fatal:')));
  assert.ok(!JSON.stringify(bus.reply).includes('PRIVATE'));
  load({licenseUrl:'https://example.test/license'});
  player.config.licenseXhrSetup({status:200}, '', {decryptdata});
  player.handlers.error(null, {...error, decryptdata:{}, error:{}});
  assert.equal(failure, 'keySystemNoKeys / UNMATCHED_SESSION');
  load({});
  assert.equal(protectedPlayer.destroyed, true);
  assert.equal(player.config.emeEnabled, undefined);
  player.handlers.error(null, {fatal:false, details:'internalException', event:'manifest',
    error:{name:'TypeError', stack:'at f (https://example.test/hls.min.js:1:321)'}});
  player.handlers.error(null, {fatal:false, details:'bufferStalledError'});
  timeout();
  assert.equal(failure, 'START_TIMEOUT / MANIFEST / internalException:manifest:TypeError:1:321');
  load({manifestType:'DASH'});
  assert.equal(failure, 'DASH_LIBRARY_UNAVAILABLE');
  let dashStarted=0, dashDestroyed=0;
  receiverWindow.createSweetDash=()=>({start(){dashStarted++;},destroy(){dashDestroyed++;}});
  load({manifestType:'DASH'});
  assert.equal(dashStarted,1);
  failure = null;
  load({contentKind:'live', isLive:true}, 32, 'LIVE');
  const livePlayer = player;
  assert.equal(dashDestroyed,1);
  assert.equal(player.config.startPosition, -1);
  load({contentKind:'recording', isRecording:true}, 123);
  assert.equal(livePlayer.destroyed, true);
  assert.equal(player.config.startPosition, 123);
  load({contentKind:'recording', isRecording:true}, 0, 'LIVE');
  assert.equal(player.config.startPosition, 0);
  load({contentKind:'series'}, 42);
  assert.equal(player.config.startPosition, 42);
  assert.equal(failure, null);
  const updates = [];
  media.getMediaInformation = () => ({contentUrl:player.url});
  media.setMediaInformation = (info, broadcast) => updates.push([info.duration,broadcast]);
  video.duration = NaN;
  events.loadedmetadata();
  video.duration = 6885;
  events.durationchange();
  events.durationchange();
  assert.deepEqual(updates, [[6885,true]]);
  const mgr = cast.framework.CastReceiverContext.getInstance().getPlayerManager();
  let preview;
  mgr.addEventListener('REQUEST_SEEK',e => {preview=e.requestData.currentTime;});
  media.onSeek({data:{currentTime:242}});
  assert.equal(media.seekTarget,242);
  assert.equal(preview,242);
  load({contentKey:'film', maxHeight:-1});
  const original = player;
  original.levels = [{height:360},{height:720}];
  original.audioTracks = [{name:'Русский Stereo',lang:'ru'},{name:'English',lang:'en'}];
  original.audioTrack = 1;
  original.subtitleTracks = [{name:'Polski',lang:'pl'}];
  original.subtitleTrack = 0;
  load({contentKey:'film', maxHeight:250, qualityReplacement:true});
  player.levels = [{height:144},{height:240},{height:360}];
  player.handlers.manifest();
  assert.equal(player.startLevel,1);
  assert.equal(player.config.useMediaCapabilities,undefined);
  assert.equal(player.loadLevel,1);
  assert.equal(player.config.audioPreference.name,'English');
  assert.equal(player.config.subtitlePreference.name,'Polski');
  player.audioTracks = original.audioTracks.slice().reverse();
  player.subtitleTracks = [{name:'English',lang:'en'},...original.subtitleTracks];
  let restored;
  mgr.addEventListener('PLAYER_LOAD_COMPLETE',e => {restored=e;});
  events.loadedmetadata();
  assert.equal(restored.matchedAudio,0);
  assert.equal(restored.matchedSubtitle,1);
  load({contentKey:'off-film',selectedSubtitleId:-1});
  const subtitles = mgr.getTextTracksManager();
  player.subtitleTrack = 0; // Manifest declares Polish DEFAULT=YES.
  assert.equal(player.subtitleDisplay,false);
  assert.equal(subtitles.getActiveIds().length,0);
  events.loadedmetadata();
  assert.equal(player.subtitleTrack,-1);
  subtitles.setActiveByIds([0]);
  assert.equal(player.subtitleDisplay,true);
  assert.equal(subtitles.getActiveIds()[0],0);
  Hls.Events.BUFFER_FLUSHING = 'flush';
  video.currentTime = 20;
  video.buffered = {length:1,start:()=>10,end:()=>29};
  player.audioTracks = [{name:'A'}, {name:'B'}];
  const flush = type => player.trigger('flush', {type,startOffset:0,endOffset:Infinity});
  let audioId = 0;
  Object.defineProperty(player,'audioTrack',{get:()=>audioId,set:id=>{
    audioId = id;
    flush('video'); assert.equal(player.lastFlush.startOffset,0);
    flush('audio');
  }});
  mgr.getAudioTracksManager().setActiveById(1);
  assert.equal(player.lastFlush.startOffset,24);
  flush('audio'); assert.equal(player.lastFlush.startOffset,0);
  video.paused = true;
  mgr.getAudioTracksManager().setActiveById(0);
  assert.equal(player.lastFlush.startOffset,0);
  video.paused = false;
  for (const [height, index] of [[240,2],[720,0],[-1,undefined],[360,2],[144,2]]) {
    load({contentKey:'film', maxHeight:height});
    player.levels = [{height:720},{height:0},{height:240},{height:1080}];
    player.handlers.manifest();
    assert.equal(player.startLevel,index);
    assert.equal(player.loadLevel,index);
  }
  player.handlers.buffered(null,{frag:{type:'main',sn:1,stats:{bwEstimate:6800000}}});
  load({contentKey:'film',maxHeight:-1});
  assert.equal(player.config.startLevel,-1);
  assert.equal(player.config.testBandwidth,false);
  assert.equal(player.config.useMediaCapabilities,false);
  assert.equal(player.config.abrEwmaDefaultEstimate,6800000);
  assert.equal(player.loadLevel,undefined);
  player.handlers.buffered(null,{frag:{type:'main',sn:2,stats:{bwEstimate:9000000}}});
  load({contentKey:'other-film',maxHeight:-1});
  assert.equal(player.config.testBandwidth,true);
  assert.equal(player.config.useMediaCapabilities,false);
  assert.equal(player.config.abrEwmaDefaultEstimate,undefined);
  Hls.DefaultConfig = {loader:class {
    load(ctx, config, callbacks) { return callbacks.onSuccess({data:ctx.fixture}); }
  }};
  load({contentKey:'film',maxHeight:-1});
  const playlist = new player.config.pLoader();
  playlist.load({type:'manifest', fixture:'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=427x240\na.m3u8\n#EXT-X-STREAM-INF:RESOLUTION=1280x720,BANDWIDTH=2000000\nb.m3u8'}, {}, {onSuccess() {}});
  player.levels = [{height:240}];
  player.handlers.manifest();
  assert.match(host.textContent,/SRC:240\/720 HLS:240$/);
  const audioPlaylist = fixture => new Promise(resolve => new player.config.pLoader().load(
    {type:'audioTrack', url:'https://example.test/a.m3u8', fixture}, {}, {onSuccess:r => resolve(r.data)}));
  assert.equal(await audioPlaylist('one'),'one-prepared');
  assert.equal(await audioPlaylist('one'),'one-prepared');
  assert.equal(repairs,1);
  assert.equal(await audioPlaylist('two'),'two-prepared');
  assert.equal(repairs,2);
  load({contentKey:'recording-b',contentKind:'recording'}, 42, 'LIVE');
  assert.equal(await audioPlaylist('two'),'two-prepared');
  assert.equal(repairs,3);
  video.duration = 900;
  events.loadedmetadata();
  assert.deepEqual(updates.at(-1),[900,true]);
  // A mid-film append failure recovers locally once, without reloading the URL.
  load({contentKey:'protected-recovery',licenseUrl:'https://example.test/license'});
  video.currentTime = 960; video.readyState = 4;
  video.paused = false; video.seeking = false; video.ended = false;
  events.loadedmetadata();
  let recoveries = 0, reloads = 0;
  player.loadSource = () => { reloads++; };
  player.recoverMediaError = () => { recoveries++; player.handlers.attached(); };
  const append = {fatal:true, details:'bufferAppendError'};
  player.handlers.error(null, append);
  assert.equal(recoveries,1);
  assert.equal(reloads,0);
  assert.ok(!player.destroyed);
  video.currentTime += 1; events.timeupdate();
  assert.equal(timeout,null);
  media.resetMediaElement = () => {};
  player.handlers.error(null, append);
  assert.equal(recoveries,1);
  assert.ok(player.destroyed);
  load({contentKey:'clock-reset',licenseUrl:'https://example.test/license'});
  events.loadedmetadata();
  video.currentTime = 979; video.paused = false; events.timeupdate();
  video.currentTime = 0; video.paused = true;
  const starts = [];
  player.startLoad = seconds => starts.push(seconds);
  player.recoverMediaError = () => player.handlers.attached();
  player.handlers.error(null,{...append,error:{name:'InvalidStateError'}});
  assert.deepEqual(starts,[979]);
  events.loadedmetadata();
  assert.equal(video.currentTime,979);
  video.currentTime++; events.timeupdate();
  assert.equal(timeout,null);
  load({contentKind:'live'}, 0, 'LIVE');
  video.duration = 1200;
  events.loadedmetadata();
  assert.deepEqual(updates.at(-1),[900,true]);
  // Live DRM rollover: the element has already lost its clock. Resume at
  // the live edge instead of the old media time, only once for this LOAD.
  load({contentKind:'live',licenseUrl:'https://example.test/license'},0,'LIVE');
  assert.equal(player.config.maxBufferLength,12);
  assert.equal(player.config.maxMaxBufferLength,14);
  protectedPlayer.handlers.appended(); // Outgoing callbacks cannot move the live clock.
  video.paused = true; video.currentTime = 0; video.seeking = false;
  const before = startupPlays;
  player.handlers.appended();
  assert.equal(startupPlays,before);
  assert.equal(video.currentTime,10.05);
  events.loadedmetadata(); video.paused = false; video.currentTime = 314;
  events.playing(); events.timeupdate(); video.currentTime = 0; video.paused = true;
  let detaches = 0;
  player.detachMedia = () => detaches++;
  player.startLoad = seconds => starts.push(seconds);
  player.handlers.error(null,{...append,error:{name:'InvalidStateError'}});
  assert.equal(detaches,1); assert.equal(starts.at(-1),-1);
  video.paused = false; video.currentTime = 401; events.timeupdate();
  assert.ok(timeout);
  video.currentTime++; events.timeupdate(); assert.equal(timeout,null);
  player.handlers.error(null,{...append,error:{name:'InvalidStateError'}});
  assert.equal(detaches,1); assert.ok(player.destroyed);
});
