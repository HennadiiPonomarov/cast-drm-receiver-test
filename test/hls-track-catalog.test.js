const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const runtime = fs.readFileSync(require.resolve('../experiments/hls-movie/runtime.js'), 'utf8');
const overlay = fs.readFileSync(require.resolve('../receiver.js'), 'utf8');
const core = require('../receiver-core.js');

function harness() {
  let media, hls;
  const events = {}, messages = [];
  const video = {style:{}, addEventListener:(k, fn) => (events[k] ||= []).push(fn)};
  const host = {attachShadow:() => ({append() {}})};
  class MediaManager {
    constructor() { media = this; }
    onStop() {}
  }
  class Hls {
    static Events = {MEDIA_ATTACHED:'a', MANIFEST_PARSED:'m', ERROR:'e', FRAG_BUFFERED:'f',
      LEVEL_SWITCHED:'l', AUDIO_TRACK_SWITCHED:'as', AUDIO_TRACKS_UPDATED:'au', SUBTITLE_TRACKS_UPDATED:'su'};
    static isSupported() { return true; }
    constructor(config) {
      this.config = config; this.handlers = {}; this.audioTracks = []; this.subtitleTracks = [];
      this.audioTrack = -1; this.subtitleTrack = -1; hls = this;
    }
    on(key, fn) { this.handlers[key] = fn; }
    attachMedia() { this.handlers.a(); }
    loadSource() {}
    destroy() {}
  }
  const cast = {receiver:{MediaManager, CastReceiverManager:{getInstance:() => ({})}}};
  const ctx = vm.createContext({window:{Hls,cast,addEventListener() {}}, Hls, cast, console,
    document:{querySelector:() => host, createElement:() => video},
    setTimeout:() => 1, clearTimeout() {}, receiverCore:core});
  vm.runInContext(runtime, ctx);
  const mgr = cast.framework.CastReceiverContext.getInstance().getPlayerManager();
  Object.assign(ctx, {playerManager:mgr, controlsGeneration:0, lastTrackCatalogSignature:'',
    confirmedAudioId:() => hls.audioTrack, activeTrackSelection:() => ({subtitleId:hls.subtitleTrack}),
    sameTrackId:(a,b) => a === b, setActiveSubtitleIds:ids => mgr.getTextTracksManager().setActiveByIds(ids),
    updateControlAvailability() {}, updateControlLabels() {}, isOptionsVisible:() => false,
    sendReceiverMessage:m => messages.push(m), scheduleSubtitleStyleRestore() {}});
  const between = (start, end) => overlay.slice(overlay.indexOf(start), overlay.indexOf(end, overlay.indexOf(start)));
  vm.runInContext(between('function toTrackPayload(', 'function cancelTrackSelectionRestore('),ctx);
  vm.runInContext(between('function restoreRequestedTrackSelection(', 'function scheduleTrackSelectionRestore('),ctx);
  vm.runInContext(between('if (cast.framework.events.EventType.SWEET_TRACKS_UPDATED)', "playerManager.addEventListener(cast.framework.events.EventType.PLAYER_LOAD_COMPLETE"),ctx);
  mgr.addEventListener('PLAYER_LOAD_COMPLETE', event => {
    ctx.event = event;
    vm.runInContext(between('  if (currentPresentation && event?.replaceAudioId)', '  observeReceiverVideo'),ctx);
    ctx.sendTrackCatalog();
  });
  mgr.setMessageInterceptor('LOAD', request => {
    ctx.controlsGeneration++;
    ctx.currentPresentation = {...request.media.customData};
    return request;
  });
  return {
    quality(height, presentation) { return mgr.trySwitchQuality(height, presentation); },
    fire(name, state) { Object.assign(video, state); events[name]?.forEach(fn => fn()); },
    listen(name, fn) { mgr.addEventListener(name, fn); },
    load(data) {
      media.onLoad({data:{autoplay:false,media:{contentId:'fixture',customData:{contentKey:'film', contentKind:'movie', ...data}}}});
      return hls;
    },
    ready() {
      events.loadedmetadata.forEach(fn => fn());
      ctx.restoreRequestedTrackSelection(); // production also schedules a delayed restore
    },
    request() { ctx.sendTrackCatalog(); }, messages,
  };
}
const t = (name,lang,extra = {}) => ({name,lang,...extra});

test('TV UHD transitions require a replacement LOAD in both directions; HD stays seamless', () => {
  const h = harness();
  for (const kind of ['isLive','isRecording']) {
    const p = {contentKey:'channel:1118',loadId:3,[kind]:true,maxHeight:-1,
      qualityOptions:[720,1080,2160].map(maxHeight => ({maxHeight}))};
    const engine = h.load(p);
    engine.levels = [720,1080,2160].map(height => ({height}));
    Object.defineProperty(engine,'nextLevel',{set(index){this.manualLevel=index;}});
    h.ready();
    engine.currentLevel = 1;
    assert.equal(h.quality(2160,p), false);
    assert.equal(h.quality(720,p), true);
    engine.currentLevel = 2;
    assert.equal(h.quality(1080,p), false);
    assert.equal(h.quality(-1,{...p,maxHeight:2160}), false);
  }
});

test('switching live channels ignores queued media events before the replacement has data', () => {
  const h = harness(), states = [];
  h.load({contentKind:'live', contentKey:'live:A'}); h.ready();
  for (const name of ['PLAYER_LOAD_COMPLETE','PLAYING','PAUSE']) h.listen(name, () => states.push(name));
  h.load({contentKind:'live', contentKey:'live:B'});
  h.fire('loadedmetadata', {readyState:0, paused:true});
  h.fire('playing', {}); h.fire('pause', {});
  assert.deepEqual(states, []);
  h.fire('loadedmetadata', {readyState:1});
  h.fire('playing', {readyState:3, paused:false});
  h.fire('pause', {}); // stale pause from A, B is still playing
  assert.deepEqual(states, ['PLAYER_LOAD_COMPLETE','PLAYING']);
  h.fire('pause', {paused:true});
  assert.equal(states.at(-1),'PAUSE');
});

test('replacement LOAD remaps renamed/reordered tracks without applying a stale numeric ID', () => {
  const h = harness();
  const old = h.load({maxHeight:360, selectedAudioId:1, selectedSubtitleId:1});
  old.audioTracks = [t('UA','uk'),t('English 5.1','en')];
  old.subtitleTracks = [t('UA','uk'),t('English SDH','en')];
  old.audioTrack = old.subtitleTrack = 1;
  h.ready();
  const next = h.load({maxHeight:720, selectedAudioId:1, selectedSubtitleId:1});
  next.audioTracks = [t('English Stereo','en'),t('UA','uk')];
  next.subtitleTracks = [t('English','en'),t('UA','uk')];
  next.audioTrack = next.subtitleTrack = 1;
  h.ready();
  assert.equal(next.audioTrack,0);
  assert.equal(next.subtitleTrack,0);
  // With ambiguous language-only candidates keep the engine's active audio
  // instead of the former index, and don't enable a random subtitle variant.
  const other = h.load({maxHeight:1080, selectedAudioId:1, selectedSubtitleId:1});
  other.audioTracks = [t('UA','uk'),t('English director','en'),t('English main','en')];
  other.subtitleTracks = [t('UA','uk'),t('English A','en'),t('English B','en')];
  other.audioTrack = 2; other.subtitleTrack = 1;
  h.ready();
  assert.equal(other.audioTrack,2);
  assert.equal(other.subtitleTrack,-1);
});

test('updated groups with unchanged active ID reach overlay/sender once; loading and stale events do not', async () => {
  const h = harness();
  const old = h.load({selectedAudioId:0, selectedSubtitleId:-1});
  old.handlers.au(); h.request(); await Promise.resolve();
  assert.equal(h.messages.length,0);
  old.audioTracks = [t('EN','en')]; old.audioTrack = 0;
  h.ready();
  old.audioTracks.push(t('PL','pl')); old.subtitleTracks = [t('PL','pl')];
  old.handlers.au(); old.handlers.su(); await Promise.resolve();
  assert.equal(h.messages.length,2);
  const m = h.messages[1];
  assert.equal(m.audioId,0); assert.equal(m.audio.length,2); assert.equal(m.subtitles.length,1);
  old.handlers.su(); await Promise.resolve();
  assert.equal(h.messages.length,2);
  old.audioTracks.push(t('RU','ru')); old.handlers.au();
  const next = h.load({contentKey:'different', selectedSubtitleId:-1});
  old.handlers.au(); next.handlers.su(); h.request(); await Promise.resolve();
  assert.equal(h.messages.length,2);
  h.ready(); assert.equal(h.messages.length,3);
  assert.equal(h.messages[2].contentKey,'different');
  assert.equal(h.messages[2].audio.length,0);
});

test('explicit new audio/off choices and a different film take precedence over preferences', () => {
  const h = harness();
  const first = h.load({selectedAudioId:0, selectedSubtitleId:0});
  first.audioTracks = [t('ENG','en'),t('UKR','uk')];
  first.subtitleTracks = [t('English','en')];
  first.audioTrack = first.subtitleTrack = 0;
  h.ready();
  const next = h.load({selectedAudioId:1, selectedSubtitleId:-1});
  next.audioTracks = first.audioTracks; next.subtitleTracks = first.subtitleTracks;
  next.audioTrack = next.subtitleTrack = 0;
  h.ready();
  // The replacement matcher must not overwrite the explicit new choice.
  assert.equal(next.config.audioPreference,undefined);
  assert.equal(next.audioTrack,1);
  assert.equal(next.subtitleTrack,-1);
  const independent = h.load({contentKey:'unrelated',selectedAudioId:0,selectedSubtitleId:0});
  assert.equal(independent.config.audioPreference,undefined);
  assert.equal(independent.config.subtitlePreference,undefined);
  assert.notEqual(independent.subtitleDisplay,false);
});
