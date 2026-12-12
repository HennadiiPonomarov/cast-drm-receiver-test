const context = cast.framework.CastReceiverContext.getInstance();
const playerManager = context.getPlayerManager();
const receiverCore = globalThis.SweetReceiverCore || {};
const TRACKS_CHANNEL = 'urn:x-cast:tv.sweet.castdrm';
const CONTROLS_UI_PROFILE = Object.freeze({
  PENDING: 'pending',
  CUSTOM: 'custom',
  NATIVE: 'native',
});
const CONTROLS_PROFILE_RESOLVE_TIMEOUT_MS = 1400;
const SEEK_PREVIEW_WIDTH = 208;
const SEEK_PREVIEW_HEIGHT = 117;
const LOADER_DELAY_MS = 4000;
const IDLE_MIN_VISIBLE_MS = 1800;
const SEEK_COMMIT_DELAY_MS = 2500;
const RECORDING_BOUNDARY_ACK_MS = 8000;
const RECORDING_BOUNDARY_LOAD_MS = 15000;
// The existing web sender expires a remote preview after 1500 ms.
const SENDER_SEEK_PREVIEW_REFRESH_MS = 1000;
const SEEK_SETTLE_TIMEOUT_MS = 3500;
const PRESENTATION_START_TERMINAL_GUARD_MS = 4000;
const PLAYING_TERMINAL_GUARD_MS = 1000;
const NATIVE_HEADER_START_GRACE_MS = 4600;
const NATIVE_HEADER_WATCH_INTERVAL_MS = 120;
const SUBTITLE_STYLE_RETRY_DELAYS_MS = [0, 60, 140, 300, 600, 1000];
const TRACK_RESTORE_RETRY_DELAYS_MS = [0, 80, 180, 350, 700, 1200, 2000];
const LOCAL_SUBTITLE_SELECTION_LOCK_MS = 10000;
const statusElement = document.getElementById('receiver-status');
const loaderElement = document.getElementById('receiver-loader');
const loaderLabelElement = document.getElementById('receiver-loader-label');
const idleElement = document.getElementById('receiver-idle');
const playerElement = document.getElementById('receiver-player');
let requestedPlaybackRate = 1;
const RECEIVER_PLAYBACK_RATES = Object.freeze([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]);
const RECEIVER_PICTURE_MODES = Object.freeze(['fit', 'fill', 'fixed-width', 'fixed-height']);
let receiverPictureMode = 'fit';
let observedVideo = null;
let pictureResizeObserver = null;
const transitionElement = document.getElementById('receiver-transition');
const transitionArtworkElement = document.getElementById('receiver-transition-artwork');
const transitionTitleElement = document.getElementById('receiver-transition-title');
const transitionMetaElement = document.getElementById('receiver-transition-meta');
const transitionBadgeElement = document.getElementById('receiver-transition-badge');
const transitionSubtitleElement = document.getElementById('receiver-transition-subtitle');
const nativeHeaderElement = document.getElementById('receiver-native-header');
const nativeHeaderArtworkElement = document.getElementById('receiver-native-header-artwork');
const nativeHeaderTitleElement = document.getElementById('receiver-native-header-title');
const nativeHeaderSubtitleElement = document.getElementById('receiver-native-header-subtitle');
const pauseElement = document.getElementById('receiver-pause');
const pauseLabelElement = document.getElementById('receiver-pause-label');
const pauseTitleElement = document.getElementById('receiver-pause-title');
const pauseMetaElement = document.getElementById('receiver-pause-meta');
const pauseArtworkElement = document.getElementById('receiver-pause-artwork');
const channelInfoElement = document.getElementById('receiver-channel-info');
const channelArtworkElement = document.getElementById('receiver-channel-artwork');
const channelNameElement = document.getElementById('receiver-channel-name');
const channelEpgElement = document.getElementById('receiver-channel-epg');
const pauseProgressElement = document.getElementById('receiver-pause-progress-fill');
const pauseProgressTrackElement = document.getElementById('receiver-pause-progress');
const pauseTimelineElement = document.getElementById('receiver-pause-timeline');
const pauseLiveBadgeElement = document.getElementById('receiver-pause-live-badge');
const pauseTimeElement = document.getElementById('receiver-pause-time');
const pauseDurationElement = document.getElementById('receiver-pause-duration');
const playStateIconElement = document.getElementById('receiver-play-state-icon');
const playLabelElement = document.getElementById('receiver-play-label');
const controlElements = Array.from(document.querySelectorAll('[data-control]'));
const rewindLabelElement = document.getElementById('receiver-rewind-label');
const forwardLabelElement = document.getElementById('receiver-forward-label');
const audioLabelElement = document.getElementById('receiver-audio-label');
const subtitlesLabelElement = document.getElementById('receiver-subtitles-label');
const qualityLabelElement = document.getElementById('receiver-quality-label');
const qualityStateIconElement = document.getElementById('receiver-quality-state-icon');
const pictureLabelElement = document.getElementById('receiver-picture-label');
const speedLabelElement = document.getElementById('receiver-speed-label');
const speedValueElement = document.getElementById('receiver-speed-value');
const optionsElement = document.getElementById('receiver-options');
const optionsTitleElement = document.getElementById('receiver-options-title');
const optionsListElement = document.getElementById('receiver-options-list');
const optionsFooterElement = document.getElementById('receiver-options-footer');
const optionsCloseElement = document.getElementById('receiver-options-close');
const seekPreviewElement = document.getElementById('receiver-seek-preview');
const seekFrameElement = document.getElementById('receiver-seek-frame');
let seekImageElement = document.getElementById('receiver-seek-image');
const seekTimeElement = document.getElementById('receiver-seek-time');
const errorElement = document.getElementById('receiver-error');
const errorTitleElement = document.getElementById('receiver-error-title');
const errorMessageElement = document.getElementById('receiver-error-message');
const errorCodeElement = document.getElementById('receiver-error-code');
const endElement = document.getElementById('receiver-end');
const endArtworkElement = document.getElementById('receiver-end-artwork');
const endTitleElement = document.getElementById('receiver-end-title');
const endEpisodeElement = document.getElementById('receiver-end-episode');
const endMetaElement = document.getElementById('receiver-end-meta');
let idleTimer = null;
let idleRevealFrame = null;
let idleHideTimer = null;
let idleVisibleSince = 0;
let idleHideRequested = false;
let loaderDelayTimer = null;
let transitionTimer = null;
let nativeHeaderVisibilityTimer = null;
let nativeHeaderGraceTimer = null;
let nativeHeaderGraceUntil = 0;
let seekPreviewTimer = null;
let playbackHasError = false;
let playbackStopped = false;
let playbackEnded = false;
let currentPresentation = null;
let thumbnailCues = [];
let thumbnailRequestId = 0;
let thumbnailPlaylistRequest = null;
let pendingThumbnailPlaylist = '';
let thumbnailSprite = null;
let thumbnailRenderReported = false;
let thumbnailRenderKey = '';
let pendingThumbnailImage = null;
let controlsTimer = null;
let scrubHoldTimer = null;
let scrubReleaseTimer = null;
let senderSeekObserved = false;
const scrubPause = receiverCore.createScrubPause(isPlaybackPaused,
  () => playerManager.pause(), () => playerManager.play());
let scrubSenderId = null;
function finishPointerScrub() {
  scrubHoldTimer = clearTimer(scrubHoldTimer);
  scrubReleaseTimer = clearTimer(scrubReleaseTimer);
  scrubSenderId = null;
  scrubPause.finish('pointer');
}
let controlsGeneration = 0;
let closeAfterRemoteStop = null;
let menuSection = 'audio';
let menuSelection = 0;
let menuFocusArea = 'list';
let menuReturnControl = 'audio';
let pendingControlAfterLoad = null;
let receiverQualitySwitch = null; // independent of restoring focus when PLAYING
const QUALITY_MANUAL_RETRY_MS = 5000;
let showControlsOnNextPlayback = false;
let presentationTerminalGuardUntil = 0;
let audioTrackCatalog = [];
let subtitleTrackCatalog = [];
let pendingSeek = null;
let previewSeekPosition = null;
let seekRepeatCount = 0;
let seekCommitTimer = null;
let senderSeekPreviewTimer = null;
let seekSettleTimer = null;
let seekResetTimer = null;
let seekPreviewFrame = null;
let timelineBoundsCache = null;
let subtitleStyleApplyTimer = null;
let subtitleStyleApplyToken = 0;
let trackRestoreTimer = null;
let trackRestoreToken = 0;
const localSubtitleSelectionGuard =
  receiverCore.createSubtitleSelectionGuard(LOCAL_SUBTITLE_SELECTION_LOCK_MS);
let nativeOverlayObserver = null;
let nativeMetadataObserver = null;
let nativeMetadataRaf = null;
let controlsUiProfile = CONTROLS_UI_PROFILE.PENDING;
let controlsUiProfileResolveTimer = null;
let pausePresentationRenderKey = '';
let controlAvailabilityRenderKey = '';
let optionsRenderKey = '';
let pauseProgressRenderFrame = null;
let pauseProgressRenderKey = '';
let subtitleUiObservers = [];
let subtitleUiObservedRoots = new WeakSet();
const subtitleLayoutQueue = new Set();
const subtitleLiftUntil = new WeakMap();
let subtitleLayoutFrame = null;
let controlsFocusArea = 'timeline';
let controlSelection = 1;
let suppressBackKeyUp = false;
let suppressStopKeyUp = false;
let subtitleFontScale = 1;
let subtitleForegroundColor = '#FFFFFFFF';
let subtitleBackgroundColor = '#00000001';
let subtitleWindowColor = '#00000001';
let subtitleWindowType =
  cast.framework.messages.TextTrackWindowType.ROUNDED_CORNERS;
let subtitleEdgeType =
  cast.framework.messages.TextTrackEdgeType.DROP_SHADOW;
let subtitleEdgeColor = '#000000FF';
// The receiver owns TV-specific rendering values. Sender devices select the
// same semantic size and style presets through the custom Cast channel.
let subtitleStyleDirty = true;
let playbackPaused = false;
let subtitlesLifted = false;

const CONTROL_ORDER = ['rewind', 'play', 'forward', 'audio', 'subtitles', 'quality', 'picture', 'speed'];
const SUBTITLE_SIZE_OPTIONS = [
  {value: 0.75, labelKey: 'small', sampleClass: 'small'},
  {value: 1, labelKey: 'medium', sampleClass: 'medium'},
  {value: 1.25, labelKey: 'large', sampleClass: 'large'},
];
const SUBTITLE_STYLE_PRESETS = [
  {
    id: 'drop-shadow',
    labelKey: 'dropShadow',
    sampleClass: 'drop-shadow',
    foregroundColor: '#FFFFFFFF',
    backgroundColor: '#00000001',
    windowColor: '#00000001',
    windowType: cast.framework.messages.TextTrackWindowType.ROUNDED_CORNERS,
    edgeType: cast.framework.messages.TextTrackEdgeType.DROP_SHADOW,
    edgeColor: '#000000FF',
  },
  {
    id: 'dark',
    labelKey: 'dark',
    sampleClass: 'dark',
    foregroundColor: '#FFFFFFFF',
    backgroundColor: '#000000E6',
    windowColor: '#00000001',
    windowType: cast.framework.messages.TextTrackWindowType.ROUNDED_CORNERS,
    edgeType: cast.framework.messages.TextTrackEdgeType.NONE,
    edgeColor: '#00000000',
  },
  {
    id: 'contrast',
    labelKey: 'contrast',
    sampleClass: 'contrast',
    foregroundColor: '#FFF200FF',
    backgroundColor: '#000000E6',
    windowColor: '#00000001',
    windowType: cast.framework.messages.TextTrackWindowType.ROUNDED_CORNERS,
    edgeType: cast.framework.messages.TextTrackEdgeType.NONE,
    edgeColor: '#00000000',
  },
  {
    id: 'light',
    labelKey: 'light',
    sampleClass: 'light',
    foregroundColor: '#000000FF',
    backgroundColor: '#FFFFFFFF',
    windowColor: '#00000001',
    windowType: cast.framework.messages.TextTrackWindowType.ROUNDED_CORNERS,
    edgeType: cast.framework.messages.TextTrackEdgeType.NONE,
    edgeColor: '#00000000',
  },
];

function getNativePlayerOverlay() {
  const playerShadowRoot = playerElement?.shadowRoot;
  return playerShadowRoot?.querySelector('tv-overlay') || null;
}

function usesCustomControls() {
  return controlsUiProfile === CONTROLS_UI_PROFILE.CUSTOM;
}

function usesNativeControls() {
  return controlsUiProfile === CONTROLS_UI_PROFILE.NATIVE;
}

function detectCastDpadUi() {
  // Prefer positive platform capabilities. Keep touch and hybrid displays usable;
  // private module detection is only a fallback on older v2 implementations.
  try {
    const caps = globalThis.cast?.receiver?.CastReceiverManager?.getInstance()?.getDeviceCapabilities?.();
    if (caps?.touch_input_supported === true) return;
    if (caps?.dpad_input_supported === true && caps.touch_input_supported === false) {
      document.documentElement.setAttribute('data-cast-dpad-ui', '');
      return;
    }
  } catch (_) { /* Some OEMs do not expose capabilities until start. */ }
  // V2 uses the same <touch-controls> tag for TVs and touch displays.
  // Match Google's actual TV module, not a UA string, generic tag or SHOW request.
  const isTvModule = script => script?.tagName === 'SCRIPT' &&
    /^https:\/\/www\.gstatic\.com\/cast\/sdk\/libs\/receiver\/(?:partner\/)?[^/?#]+\/cast_receiver_controls_dpad_tv\.js(?:[?#].*)?$/.test(script.src);
  const onLoad = event => {
    if (!isTvModule(event.target)) return;
    document.documentElement.setAttribute('data-cast-dpad-ui', '');
    document.removeEventListener('load', onLoad, true);
  };
  document.addEventListener('load', onLoad, true);
  const existing = Array.from(document.scripts).find(isTvModule);
  if (existing) onLoad({target: existing});
}

function suppressNativePlayerOverlay() {
  if (!usesCustomControls()) {
    return;
  }
  const nativeOverlay = getNativePlayerOverlay();
  if (!nativeOverlay) {
    return;
  }

  // Keep CAF's overlay mounted because it participates in the receiver state
  // machine. Making only its pixels transparent avoids duplicate metadata,
  // progress and loading UI without touching the video or subtitle surfaces.
  nativeOverlay.style.setProperty('opacity', '0', 'important');
  nativeOverlay.style.setProperty('visibility', 'hidden', 'important');
  nativeOverlay.style.setProperty('pointer-events', 'none', 'important');
  nativeOverlay.setAttribute('aria-hidden', 'true');

  const overlayShadowRoot = nativeOverlay.shadowRoot;
  if (overlayShadowRoot && !overlayShadowRoot.getElementById('sweet-overlay-visibility')) {
    const style = document.createElement('style');
    style.id = 'sweet-overlay-visibility';
    style.textContent = [
      ':host {',
      '  opacity: 0 !important;',
      '  visibility: hidden !important;',
      '  pointer-events: none !important;',
      '}',
    ].join('\n');
    overlayShadowRoot.appendChild(style);
  }
}

function restoreNativePlayerOverlay() {
  nativeOverlayObserver?.disconnect();
  nativeOverlayObserver = null;
  const nativeOverlay = getNativePlayerOverlay();
  if (!nativeOverlay) {
    return;
  }
  nativeOverlay.style.removeProperty('opacity');
  nativeOverlay.style.removeProperty('visibility');
  nativeOverlay.style.removeProperty('pointer-events');
  nativeOverlay.removeAttribute('aria-hidden');
  nativeOverlay.shadowRoot
    ?.getElementById('sweet-overlay-visibility')
    ?.remove();
}

function clearNativeMetadataObserver() {
  nativeMetadataObserver?.disconnect();
  nativeMetadataObserver = null;
  if (nativeMetadataRaf !== null) {
    cancelAnimationFrame(nativeMetadataRaf);
    nativeMetadataRaf = null;
  }
}

function hideNativeMetadataHeader() {
  nativeHeaderVisibilityTimer = clearTimer(nativeHeaderVisibilityTimer);
  nativeHeaderGraceTimer = clearTimer(nativeHeaderGraceTimer);
  nativeHeaderGraceUntil = 0;
  setLayerVisible(nativeHeaderElement, false);
}

function nativeOverlayVisibility() {
  const nativeOverlay = getNativePlayerOverlay();
  if (!nativeOverlay) {
    return null;
  }
  const style = window.getComputedStyle(nativeOverlay);
  return style.display !== 'none'
    && style.visibility !== 'hidden'
    && Number(style.opacity || 1) > 0;
}

function nativeHeaderVisibilityMode(initial = false) {
  const hasPresentation = Boolean(currentPresentation && nativeHeaderElement);
  const overlayVisibility = nativeOverlayVisibility();
  if (receiverCore.nativeHeaderVisibilityMode) {
    return receiverCore.nativeHeaderVisibilityMode({
      hasPresentation,
      overlayVisibility,
      initial,
    });
  }
  if (!hasPresentation) {
    return 'hide';
  }
  if (overlayVisibility === true) {
    return 'follow';
  }
  return initial || overlayVisibility === null ? 'grace' : 'hide';
}

function keepNativeHeaderDuringOverlayStartup() {
  if (nativeHeaderGraceUntil > Date.now()) {
    return;
  }
  nativeHeaderVisibilityTimer = clearTimer(nativeHeaderVisibilityTimer);
  nativeHeaderGraceTimer = clearTimer(nativeHeaderGraceTimer);
  nativeHeaderGraceUntil = Date.now() + NATIVE_HEADER_START_GRACE_MS;
  nativeHeaderGraceTimer = setTimeout(() => {
    nativeHeaderGraceTimer = null;
    nativeHeaderGraceUntil = 0;
    if (!usesNativeControls() || !nativeHeaderElement?.classList.contains('visible')) {
      return;
    }
    if (nativeOverlayVisibility() === true) {
      watchNativeOverlayVisibility();
    } else {
      hideNativeMetadataHeader();
    }
  }, NATIVE_HEADER_START_GRACE_MS);
}

function watchNativeOverlayVisibility() {
  nativeHeaderVisibilityTimer = clearTimer(nativeHeaderVisibilityTimer);
  if (!usesNativeControls() || !nativeHeaderElement?.classList.contains('visible')) {
    return;
  }
  nativeHeaderVisibilityTimer = setTimeout(() => {
    const visibility = nativeOverlayVisibility();
    if (visibility === true) {
      watchNativeOverlayVisibility();
    } else if (nativeHeaderGraceUntil > Date.now()) {
      // WebOS has not exposed its native overlay yet. The grace timer will
      // decide whether the header should stay visible or be removed.
      return;
    } else {
      hideNativeMetadataHeader();
    }
  }, NATIVE_HEADER_WATCH_INTERVAL_MS);
}

function showNativeMetadataHeader({initial = false} = {}) {
  if (!usesNativeControls() || !currentPresentation || !nativeHeaderElement) {
    hideNativeMetadataHeader();
    return;
  }

  hideTransition();
  const presentation = receiverCore.nativeHeaderPresentation
    ? receiverCore.nativeHeaderPresentation(currentPresentation)
    : transitionPresentation();
  if (!presentation.title) {
    hideNativeMetadataHeader();
    return;
  }

  nativeHeaderElement.dataset.layout = presentation.layout || 'movie';
  if (nativeHeaderTitleElement) {
    nativeHeaderTitleElement.textContent = presentation.title;
  }
  if (nativeHeaderSubtitleElement) {
    nativeHeaderSubtitleElement.textContent = presentation.subtitle;
    nativeHeaderSubtitleElement.hidden = !presentation.subtitle;
  }
  renderPlaybackArtwork(nativeHeaderArtworkElement);
  setLayerVisible(nativeHeaderElement, true);
  const mode = nativeHeaderVisibilityMode(initial);
  if (mode === 'follow') {
    watchNativeOverlayVisibility();
  } else if (mode === 'grace') {
    keepNativeHeaderDuringOverlayStartup();
  } else {
    hideNativeMetadataHeader();
  }
}

function inspectNativeOverlayMutation() {
  nativeMetadataRaf = null;
  if (!usesNativeControls()) {
    return;
  }
  // WebOS mutates the player tree while its first native overlay frame is
  // still pending. Do not let those early mutations cancel the start grace.
  if (nativeHeaderGraceUntil > Date.now() && nativeOverlayVisibility() !== true) {
    return;
  }
  const mode = nativeHeaderVisibilityMode(false);
  if (mode === 'follow') {
    showNativeMetadataHeader();
  } else if (mode === 'grace') {
    keepNativeHeaderDuringOverlayStartup();
  } else {
    hideNativeMetadataHeader();
  }
}

function installNativeMetadataObserver() {
  clearNativeMetadataObserver();
  if (!usesNativeControls() || !currentPresentation) {
    return;
  }
  const playerShadowRoot = playerElement?.shadowRoot;
  if (!playerShadowRoot) {
    window.setTimeout(installNativeMetadataObserver, 250);
    return;
  }
  nativeMetadataObserver = new MutationObserver(() => {
    if (nativeMetadataRaf === null) {
      nativeMetadataRaf = requestAnimationFrame(inspectNativeOverlayMutation);
    }
  });
  nativeMetadataObserver.observe(playerShadowRoot, {
    attributes: true,
    childList: true,
    subtree: true,
    attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'],
  });
  showNativeMetadataHeader({initial: true});
}

function installNativePlayerOverlaySuppression() {
  if (!usesCustomControls()) {
    return;
  }
  const playerShadowRoot = playerElement?.shadowRoot;
  if (!playerShadowRoot) {
    window.setTimeout(installNativePlayerOverlaySuppression, 100);
    return;
  }
  if (usesCustomControls()) {
    suppressNativePlayerOverlay();
  }
  nativeOverlayObserver?.disconnect();
  nativeOverlayObserver = new MutationObserver(suppressNativePlayerOverlay);
  nativeOverlayObserver.observe(playerShadowRoot, {childList: true, subtree: true});
}

function setControlsUiProfile(profile) {
  if (controlsUiProfile === profile) {
    return;
  }
  controlsUiProfileResolveTimer = clearTimer(controlsUiProfileResolveTimer);
  controlsUiProfile = profile;
  document.documentElement.dataset.controlsProfile = profile;

  if (profile === CONTROLS_UI_PROFILE.NATIVE) {
    restoreNativePlayerOverlay();
    clearNativeMetadataObserver();
    hidePause();
    hideOptions();
    hideSeekPreview();
    hideLoader();
    showControlsOnNextPlayback = false;
    hideTransition();
    if (currentPresentation) {
      installNativeMetadataObserver();
    }
  } else if (profile === CONTROLS_UI_PROFILE.CUSTOM) {
    clearNativeMetadataObserver();
    hideNativeMetadataHeader();
    installNativePlayerOverlaySuppression();
    if (currentPresentation) {
      showInitialControlsIfReady(true);
    }
  }
  console.info('[SWEET Receiver] Controls profile:', profile);
}

function resolveControlsUiProfile() {
  // Use one receiver-owned UI. Keep the former policy available for A/B tests.
  if (new URLSearchParams(location.search).get('controls') !== 'auto') {
    setControlsUiProfile(CONTROLS_UI_PROFILE.CUSTOM);
    return;
  }
  document.documentElement.dataset.controlsProfile = CONTROLS_UI_PROFILE.PENDING;
  const controls = cast.framework.ui?.Controls?.getInstance?.();
  if (!controls?.hasMediaControlsOverlay) {
    setControlsUiProfile(CONTROLS_UI_PROFILE.CUSTOM);
    return;
  }
  controlsUiProfileResolveTimer = setTimeout(() => {
    controlsUiProfileResolveTimer = null;
    if (controlsUiProfile === CONTROLS_UI_PROFILE.PENDING) {
      console.warn('[SWEET Receiver] Native controls detection timed out');
      setControlsUiProfile(CONTROLS_UI_PROFILE.CUSTOM);
    }
  }, CONTROLS_PROFILE_RESOLVE_TIMEOUT_MS);

  let overlayProbe;
  try {
    overlayProbe = controls.hasMediaControlsOverlay();
  } catch (error) {
    console.warn('[SWEET Receiver] Cannot start native controls detection');
    setControlsUiProfile(CONTROLS_UI_PROFILE.CUSTOM);
    return;
  }
  Promise.resolve(overlayProbe)
    .then(hasNativeOverlay => {
      if (controlsUiProfile !== CONTROLS_UI_PROFILE.PENDING) {
        return;
      }
      setControlsUiProfile(hasNativeOverlay
        ? CONTROLS_UI_PROFILE.NATIVE
        : CONTROLS_UI_PROFILE.CUSTOM);
    })
    .catch(error => {
      console.warn('[SWEET Receiver] Cannot detect native controls overlay');
      if (controlsUiProfile === CONTROLS_UI_PROFILE.PENDING) {
        setControlsUiProfile(CONTROLS_UI_PROFILE.CUSTOM);
      }
    });
}

function visitOpenRoots(root, visitor) {
  if (!root) {
    return;
  }
  visitor(root);
  root.querySelectorAll?.('*').forEach(element => {
    if (element.shadowRoot) {
      visitOpenRoots(element.shadowRoot, visitor);
    }
  });
}

function subtitleTextShadow() {
  const edgeColor = subtitleCssColor(subtitleEdgeColor || '#000000FF');
  if (subtitleEdgeType === cast.framework.messages.TextTrackEdgeType.NONE) {
    return 'none';
  }
  if (subtitleEdgeType === cast.framework.messages.TextTrackEdgeType.OUTLINE) {
    return [
      `-0.055em -0.055em 0 ${edgeColor}`,
      `0.055em -0.055em 0 ${edgeColor}`,
      `-0.055em 0.055em 0 ${edgeColor}`,
      `0.055em 0.055em 0 ${edgeColor}`,
    ].join(', ');
  }
  if (subtitleEdgeType === cast.framework.messages.TextTrackEdgeType.RAISED) {
    return `-0.055em -0.055em 0 ${edgeColor}`;
  }
  if (subtitleEdgeType === cast.framework.messages.TextTrackEdgeType.DEPRESSED) {
    return `0.055em 0.055em 0 ${edgeColor}`;
  }
  return `0.075em 0.075em 0.11em ${edgeColor}`;
}

function subtitleCssColor(value) {
  const color = String(value || '').trim();
  const match = /^#([0-9a-f]{6})([0-9a-f]{2})$/i.exec(color);
  if (!match) {
    return color;
  }
  const rgb = match[1];
  const alpha = Number.parseInt(match[2], 16) / 255;
  return `rgba(${Number.parseInt(rgb.slice(0, 2), 16)}, `
    + `${Number.parseInt(rgb.slice(2, 4), 16)}, `
    + `${Number.parseInt(rgb.slice(4, 6), 16)}, ${alpha.toFixed(3)})`;
}

function subtitleFontSize() {
  return Math.max(3.1, Math.min(7.2, 4.4 * subtitleFontScale));
}

// Mirror ordinary dialogue only. Leave positioned captions, ruby and other
// authored markup to the native renderer so their layout isn't lost.
function dialogueText(tracks) {
  const lines = [];
  for (const track of Array.from(tracks || [])) {
    if (track.mode !== 'showing' || !['subtitles','captions'].includes(track.kind)) continue;
    for (const cue of Array.from(track.activeCues || [])) {
      if (typeof cue.text !== 'string' || cue.vertical || cue.region ||
          (cue.line != null && cue.line !== 'auto' && cue.line !== -1) ||
          (cue.position != null && cue.position !== 'auto' && cue.position !== 50) ||
          (cue.align && !['center','middle'].includes(cue.align)) ||
          (cue.size != null && cue.size !== 100) || /<[^>]+>/.test(cue.text)) return '';
      lines.push(cue.getCueAsHTML?.().textContent ?? cue.text);
    }
  }
  return lines.join('\n');
}

function installDialogueOverlay(root, video) {
  if (!video.textTracks || root.getElementById('sweet-dialogue')) return;
  const box = document.createElement('div'), label = document.createElement('span');
  box.id = 'sweet-dialogue';
  box.appendChild(label);
  root.appendChild(box);
  const bound = new WeakSet();
  function sync() {
    for (const track of Array.from(video.textTracks)) {
      if (!bound.has(track)) {
        bound.add(track);
        track.addEventListener?.('cuechange', sync);
      }
    }
    const text = video.ended || video.readyState < 1 ? '' : dialogueText(video.textTracks);
    if (label.textContent !== text) label.textContent = text;
    video.classList.toggle('sweet-dialogue-active', Boolean(text));
  }
  for (const name of ['change','addtrack','removetrack']) video.textTracks.addEventListener?.(name,sync);
  for (const name of ['loadedmetadata','emptied','ended','seeked','timeupdate']) video.addEventListener(name,sync);
  const panel = document.getElementById('receiver-pause-content');
  if (panel && typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => ensureSubtitleOverrideStyle(root)).observe(panel);
  }
  sync();
}

function ensureSubtitleOverrideStyle(root) {
  if (!(root === document || root instanceof ShadowRoot)) {
    return;
  }
  let style = root.getElementById?.('sweet-subtitle-renderer-style');
  if (!style) {
    style = document.createElement('style');
    style.id = 'sweet-subtitle-renderer-style';
    (root === document ? document.head : root).appendChild(style);
  }
  const foregroundColor = subtitleCssColor(subtitleForegroundColor);
  const backgroundColor = subtitleCssColor(subtitleBackgroundColor);
  const nativeVideo = root === playerElement?.shadowRoot && root.querySelector('video');
  let nativeRules = '';
  if (nativeVideo) {
    installDialogueOverlay(root, nativeVideo);
    const height = document.documentElement.clientHeight;
    const panel = subtitlesLifted && controlsAreVisible()
      ? document.getElementById('receiver-pause-content')?.getBoundingClientRect() : null;
    const inset = Math.max(height * 0.025, panel?.height ? height - panel.top + height * 0.012 : 0);
    nativeRules = `video::cue {color:${foregroundColor} !important; background-color:${backgroundColor} !important;
      text-shadow:${subtitleTextShadow()} !important; font-size:${subtitleFontSize().toFixed(2)}vh !important;
      font-family:Inter,Arial,sans-serif !important; line-height:1.22 !important;}
      video::-webkit-media-text-track-container {transform:translateY(-${Math.round(inset)}px) !important;
        transition:transform 180ms cubic-bezier(0.22,1,0.36,1);}
      video.sweet-dialogue-active::cue {color:transparent !important; background:transparent !important; text-shadow:none !important;}
      video.sweet-dialogue-active::-webkit-media-text-track-container {visibility:hidden !important;}
      #sweet-dialogue {position:absolute; left:5%; right:5%; bottom:${Math.round(inset)}px;
        text-align:center; pointer-events:none; white-space:pre-line; overflow-wrap:break-word;
        font:${subtitleFontSize().toFixed(2)}vh/1.22 Inter,Arial,sans-serif; transition:bottom 180ms ease-out;}
      #sweet-dialogue span {color:${foregroundColor}; background:${backgroundColor}; text-shadow:${subtitleTextShadow()};
        -webkit-box-decoration-break:clone; box-decoration-break:clone;}`;
  }
  const css = [
    nativeRules,
    '.shaka-text-container {',
    '  background: transparent !important;',
    '  background-color: transparent !important;',
    '}',
    '.shaka-text-container [data-sweet-fit-cue] {',
    '  top: calc(var(--sweet-cue-top) + var(--sweet-cue-offset)) !important;',
    '}',
    '.shaka-text-container * {',
    `  color: ${foregroundColor} !important;`,
    `  -webkit-text-fill-color: ${foregroundColor} !important;`,
    `  background: ${backgroundColor} !important;`,
    `  background-color: ${backgroundColor} !important;`,
    `  text-shadow: ${subtitleTextShadow()} !important;`,
    `  font-size: ${subtitleFontSize().toFixed(2)}vh !important;`,
    '  line-height: 1.22 !important;',
    '  font-family: Inter, Arial, sans-serif !important;',
    '}',
  ].join('\n');
  if (style.textContent !== css) style.textContent = css;
}

function styleSubtitleTextElement(element) {
  if (!(element instanceof HTMLElement)) {
    return;
  }
  const foregroundColor = subtitleCssColor(subtitleForegroundColor);
  const backgroundColor = subtitleCssColor(subtitleBackgroundColor);
  element.style.setProperty('color', foregroundColor, 'important');
  element.style.setProperty('text-shadow', subtitleTextShadow(), 'important');
  element.style.setProperty(
    '-webkit-text-fill-color',
    foregroundColor,
    'important');
  const hasText = Array.from(element.childNodes)
    .some(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
  const cueBackground = hasText ? backgroundColor : 'transparent';
  element.style.setProperty(
    'background-color',
    cueBackground,
    'important');
  element.style.setProperty(
    'background',
    cueBackground,
    'important');
  if (hasText) {
    element.style.setProperty(
      'font-size',
      `${subtitleFontSize().toFixed(2)}vh`,
      'important');
    element.style.setProperty('line-height', '1.22', 'important');
    element.style.setProperty(
      'font-family',
      'Inter, Arial, sans-serif',
      'important');
  }
}

// A horizontal WebVTT cue with line:95% can start near the bottom and
// grow DOWN off-screen as the receiver font wraps. Don't reposition normal
// flex cues or override Shaka's horizontal alignment, regions or font style.
function scheduleSubtitleLayout(container) {
  if (!container.childElementCount) return;
  subtitleLayoutQueue.add(container);
  if (subtitleLayoutFrame !== null) return;
  subtitleLayoutFrame = requestAnimationFrame(() => {
    subtitleLayoutFrame = null;
    const layers = Array.from(subtitleLayoutQueue);
    subtitleLayoutQueue.clear();
    const writes = [];
    let limit;
    for (const layer of layers) {
      if (!layer.isConnected) continue;
      for (const cue of layer.children) {
        const top = cue.style.top;
        if (cue.style.position !== 'absolute' || !top || top === 'auto' ||
            cue.classList.contains('shaka-text-region') ||
            (cue.style.writingMode || '').startsWith('vertical')) continue;
        if (limit === undefined) {
          const viewportHeight = document.documentElement.clientHeight;
          // A glyph touching the very last scanline may still be cropped by a TV.
          // Keep a small bottom inset, and a separate gap above our seek bar.
          limit = viewportHeight - Math.ceil(viewportHeight * 0.03);
          if (subtitlesLifted && controlsAreVisible()) {
            const panel = document.getElementById('receiver-pause-content');
            if (panel) limit = Math.min(limit, panel.getBoundingClientRect().top - Math.ceil(viewportHeight * 0.0125));
          }
        }
        const rect = cue.getBoundingClientRect();
        if (!rect.height) continue;
        const old = parseFloat(cue.style.getPropertyValue('--sweet-cue-offset')) || 0;
        const bottom = rect.bottom - old;
        const offset = bottom > limit
          ? Math.min(0, Math.max(Math.ceil(old - rect.top), Math.floor(limit - bottom)))
          : 0;
        if (offset !== old || (offset && top !== cue.style.getPropertyValue('--sweet-cue-top'))) {
          writes.push({cue, top, offset});
        }
        // Only while the existing control-bar lift is animating; never poll
        // from the media clock. Read all bounds before writing any offsets.
        if (performance.now() < (subtitleLiftUntil.get(layer) || 0)) scheduleSubtitleLayout(layer);
      }
    }
    for (const {cue, top, offset} of writes) {
      if (offset) {
        cue.style.setProperty('--sweet-cue-top', top);
        cue.style.setProperty('--sweet-cue-offset', offset + 'px');
        cue.setAttribute('data-sweet-fit-cue', '');
      } else {
        cue.removeAttribute('data-sweet-fit-cue');
        cue.style.removeProperty('--sweet-cue-top');
        cue.style.removeProperty('--sweet-cue-offset');
      }
    }
  });
}

function styleSubtitleContainer(container) {
  const height = document.documentElement.clientHeight;
  const bar = subtitlesLifted && controlsAreVisible() ? pauseTimelineElement?.getBoundingClientRect() : null;
  const safeBottom = height * 0.045;
  const anchor = bar?.height ? Math.min(height - safeBottom, bar.top - Math.max(8, height * 0.015)) : height - safeBottom;
  const parentBottom = container.offsetParent?.getBoundingClientRect().bottom || height;
  const bottom = Math.max(0, Math.round(parentBottom - anchor)) + 'px';
  if (container.style.bottom !== bottom) {
    container.style.setProperty('bottom', bottom, 'important');
    subtitleLiftUntil.set(container, performance.now() + 200);
  }
  if (!container.style.getPropertyValue('transition')) {
    container.style.setProperty(
      'transition',
      'bottom 180ms cubic-bezier(0.22, 1, 0.36, 1)',
      'important');
  }
  if (!container.style.getPropertyValue('will-change')) {
    container.style.setProperty('will-change', 'bottom', 'important');
  }
  styleSubtitleTextElement(container);
  container.querySelectorAll('*').forEach(styleSubtitleTextElement);
  scheduleSubtitleLayout(container);
}

function styleSubtitleContainersInRoot(root) {
  ensureSubtitleOverrideStyle(root);
  if (root.matches?.('.shaka-text-container')) {
    styleSubtitleContainer(root);
  }
  root.querySelectorAll?.('.shaka-text-container').forEach(styleSubtitleContainer);
}

function applySubtitleViewportPosition() {
  visitOpenRoots(document, styleSubtitleContainersInRoot);
}

function observeSubtitleUiRoot(root) {
  const observableRoot = root === document || root instanceof ShadowRoot;
  if (!observableRoot || subtitleUiObservedRoots.has(root)) {
    return;
  }
  subtitleUiObservedRoots.add(root);
  styleSubtitleContainersInRoot(root);
  const observer = new MutationObserver(mutations => {
    mutations.forEach(mutation => {
      const changedElement = mutation.target?.nodeType === Node.TEXT_NODE
        ? mutation.target.parentElement
        : mutation.target;
      const changedContainer = changedElement?.closest?.('.shaka-text-container');
      if (changedContainer) {
        styleSubtitleContainer(changedContainer);
      }
      mutation.addedNodes.forEach(node => {
        const element = node.nodeType === Node.ELEMENT_NODE
          ? node
          : node.parentElement;
        const activeContainer = element?.closest?.('.shaka-text-container');
        if (activeContainer) {
          styleSubtitleContainer(activeContainer);
        }
        if (node.nodeType !== Node.ELEMENT_NODE
            && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
          return;
        }
        visitOpenRoots(node, nestedRoot => {
          styleSubtitleContainersInRoot(nestedRoot);
          observeSubtitleUiRoot(nestedRoot);
        });
      });
    });
  });
  observer.observe(root, {childList: true, characterData: true, subtree: true});
  subtitleUiObservers.push(observer);
}

function setSubtitlesLifted(lifted) {
  const next = Boolean(lifted);
  if (subtitlesLifted === next) return;
  subtitlesLifted = next;
  document.documentElement.classList.toggle('subtitles-lifted', subtitlesLifted);
  applySubtitleViewportPosition();
}

function installSubtitleUiPositioning() {
  if (!playerElement?.shadowRoot) {
    window.setTimeout(installSubtitleUiPositioning, 100);
    return;
  }
  applySubtitleViewportPosition();
  subtitleUiObservers.forEach(observer => observer.disconnect());
  subtitleUiObservers = [];
  subtitleUiObservedRoots = new WeakSet();
  visitOpenRoots(document, observeSubtitleUiRoot);
}

// The site selects the receiver UI language. A legacy sender or an unrecognised
// language must yield English, even on a TV configured in another language.
let receiverLocale = 'en';
let displayedErrorCode = null;
const closeLabels = {en:'Close',sq:'Mbylle',bs:'Zatvorite',bg:'Затваряне',hr:'Zatvoriti',
  cs:'Zavřít',et:'Sulge',el:'Κλείσε',hu:'Bezárás',lv:'Aizvērt',lt:'Uždaryti',
  mk:'Затворете',pl:'Zamknij',ro:'Închide',ru:'Закрыть',sr:'Zatvorite',sk:'Zavrieť',
  sl:'Zapri',uk:'Закрити'};
const translations = {
  en: {
    connecting: 'Connecting to TV', loading: 'Loading', buffering: 'Buffering',
    cannotPlay: 'Unable to play', playbackError: 'Playback error',
    waiting: 'Waiting for a stream',
    tryAgain: 'Please try again or choose another video.',
    paused: 'Paused', finished: 'Playback finished', code: 'Code',
    audio: 'Audio', subtitles: 'Subtitles', quality: 'Quality', auto: 'Auto', off: 'Off',
    subtitleStyling: 'Subtitle styling',
    subtitleSize: 'Size', subtitleStyle: 'Style',
    small: 'Small', medium: 'Medium', large: 'Large',
    dropShadow: 'Drop shadow', dark: 'Dark', contrast: 'Contrast', light: 'Light',
    live: 'Live', recording: 'Recording', movie: 'Movie',
  },
  uk: {
    connecting: 'Підключення до телевізора', loading: 'Завантаження', buffering: 'Буферизація',
    cannotPlay: 'Не вдалося відтворити', playbackError: 'Помилка відтворення',
    waiting: 'Очікування трансляції',
    tryAgain: 'Спробуйте ще раз або виберіть інше відео.',
    paused: 'Пауза', finished: 'Відтворення завершено', code: 'Код',
    audio: 'Аудіо', subtitles: 'Субтитри', quality: 'Якість', auto: 'Авто', off: 'Вимкнено',
    subtitleStyling: 'Оформлення субтитрів',
    subtitleSize: 'Розмір', subtitleStyle: 'Стиль',
    small: 'Малий', medium: 'Середній', large: 'Великий',
    dropShadow: 'Ефект тіні', dark: 'Темний', contrast: 'Контрастний', light: 'Світлий',
    live: 'Наживо', recording: 'Запис', movie: 'Фільм',
  },
  ru: {
    connecting: 'Подключение к телевизору', loading: 'Загрузка', buffering: 'Буферизация',
    cannotPlay: 'Не удалось воспроизвести', playbackError: 'Ошибка воспроизведения',
    waiting: 'Ожидание трансляции',
    tryAgain: 'Попробуйте ещё раз или выберите другое видео.',
    paused: 'Пауза', finished: 'Просмотр завершён', code: 'Код',
    audio: 'Аудио', subtitles: 'Субтитры', quality: 'Качество', auto: 'Авто', off: 'Выключены',
    subtitleStyling: 'Оформление субтитров',
    subtitleSize: 'Размер', subtitleStyle: 'Стиль',
    small: 'Маленький', medium: 'Средний', large: 'Большой',
    dropShadow: 'Эффект тени', dark: 'Тёмный', contrast: 'Контрастный', light: 'Светлый',
    live: 'Прямой эфир', recording: 'Запись', movie: 'Фильм',
  },
  sk: {
    connecting: 'Pripájanie k televízoru', loading: 'Načítava sa', buffering: 'Ukladanie do vyrovnávacej pamäte',
    cannotPlay: 'Prehrávanie nie je možné', playbackError: 'Chyba prehrávania',
    waiting: 'Čaká sa na vysielanie',
    tryAgain: 'Skúste to znova alebo vyberte iné video.',
    paused: 'Pozastavené', finished: 'Prehrávanie sa skončilo', code: 'Kód',
    audio: 'Zvuk', subtitles: 'Titulky', quality: 'Kvalita', auto: 'Automaticky', off: 'Vypnuté',
    subtitleStyling: 'Vzhľad titulkov',
    subtitleSize: 'Veľkosť', subtitleStyle: 'Štýl',
    small: 'Malé', medium: 'Stredné', large: 'Veľké',
    dropShadow: 'Vrhaný tieň', dark: 'Tmavý', contrast: 'Kontrastný', light: 'Svetlý',
    live: 'Naživo', recording: 'Záznam', movie: 'Film',
  },
  cs: {
    connecting: 'Připojování k televizoru', loading: 'Načítání', buffering: 'Ukládání do vyrovnávací paměti',
    cannotPlay: 'Nelze přehrát', playbackError: 'Chyba přehrávání',
    waiting: 'Čekání na vysílání',
    tryAgain: 'Zkuste to znovu nebo vyberte jiné video.',
    paused: 'Pozastaveno', finished: 'Přehrávání skončilo', code: 'Kód',
    audio: 'Zvuk', subtitles: 'Titulky', quality: 'Kvalita', auto: 'Automaticky', off: 'Vypnuto',
    subtitleStyling: 'Vzhled titulků',
    subtitleSize: 'Velikost', subtitleStyle: 'Styl',
    small: 'Malé', medium: 'Střední', large: 'Velké',
    dropShadow: 'Vržený stín', dark: 'Tmavý', contrast: 'Kontrastní', light: 'Světlý',
    live: 'Živě', recording: 'Záznam', movie: 'Film',
  },
  hu: {
    connecting: 'Csatlakozás a TV-hez', loading: 'Betöltés', buffering: 'Pufferelés',
    cannotPlay: 'Nem játszható le', playbackError: 'Lejátszási hiba',
    waiting: 'Várakozás a közvetítésre',
    tryAgain: 'Próbálja újra, vagy válasszon másik videót.',
    paused: 'Szüneteltetve', finished: 'A lejátszás véget ért', code: 'Kód',
    audio: 'Hang', subtitles: 'Feliratok', quality: 'Minőség', auto: 'Automatikus', off: 'Kikapcsolva',
    subtitleStyling: 'Feliratok megjelenése',
    subtitleSize: 'Méret', subtitleStyle: 'Stílus',
    small: 'Kicsi', medium: 'Közepes', large: 'Nagy',
    dropShadow: 'Árnyékhatás', dark: 'Sötét', contrast: 'Kontrasztos', light: 'Világos',
    live: 'Élő', recording: 'Felvétel', movie: 'Film',
  },
  bg: {
    connecting: 'Свързване с телевизора', loading: 'Зареждане', buffering: 'Буфериране',
    cannotPlay: 'Възпроизвеждането е невъзможно', playbackError: 'Грешка при възпроизвеждане',
    waiting: 'Изчакване на предаването',
    tryAgain: 'Опитайте отново или изберете друго видео.',
    paused: 'Пауза', finished: 'Възпроизвеждането приключи', code: 'Код',
    audio: 'Аудио', subtitles: 'Субтитри', quality: 'Качество', auto: 'Автоматично', off: 'Изключени',
    subtitleStyling: 'Оформление на субтитрите',
    subtitleSize: 'Размер', subtitleStyle: 'Стил',
    small: 'Малък', medium: 'Среден', large: 'Голям',
    dropShadow: 'Ефект на сянка', dark: 'Тъмен', contrast: 'Контрастен', light: 'Светъл',
    live: 'На живо', recording: 'Запис', movie: 'Филм',
  },
  pl: {
    connecting: 'Łączenie z telewizorem', loading: 'Ładowanie', buffering: 'Buforowanie',
    cannotPlay: 'Nie można odtworzyć', playbackError: 'Błąd odtwarzania',
    waiting: 'Oczekiwanie na transmisję',
    tryAgain: 'Spróbuj ponownie lub wybierz inny film.',
    paused: 'Wstrzymano', finished: 'Odtwarzanie zakończone', code: 'Kod',
    audio: 'Dźwięk', subtitles: 'Napisy', quality: 'Jakość', auto: 'Auto', off: 'Wyłączone',
    subtitleStyling: 'Wygląd napisów',
    subtitleSize: 'Rozmiar', subtitleStyle: 'Styl',
    small: 'Mały', medium: 'Średni', large: 'Duży',
    dropShadow: 'Cień', dark: 'Ciemny', contrast: 'Kontrastowy', light: 'Jasny',
    live: 'Na żywo', recording: 'Nagranie', movie: 'Film',
  },
  ro: {
    connecting: 'Conectare la televizor', loading: 'Se încarcă', buffering: 'Se stochează în buffer',
    cannotPlay: 'Redarea nu este disponibilă', playbackError: 'Eroare de redare',
    waiting: 'Se așteaptă transmisia',
    tryAgain: 'Încercați din nou sau alegeți alt videoclip.',
    paused: 'În pauză', finished: 'Redarea s-a încheiat', code: 'Cod',
    audio: 'Audio', subtitles: 'Subtitrări', quality: 'Calitate', auto: 'Automat', off: 'Dezactivate',
    subtitleStyling: 'Aspect subtitrări',
    subtitleSize: 'Dimensiune', subtitleStyle: 'Stil',
    small: 'Mic', medium: 'Mediu', large: 'Mare',
    dropShadow: 'Efect de umbră', dark: 'Întunecat', contrast: 'Contrast', light: 'Deschis',
    live: 'În direct', recording: 'Înregistrare', movie: 'Film',
  },
  az: {
    connecting: 'Televizora qoşulur', loading: 'Yüklənir', buffering: 'Buferlənir',
    cannotPlay: 'Oxutmaq mümkün deyil', playbackError: 'Oxutma xətası',
    waiting: 'Yayım gözlənilir',
    tryAgain: 'Yenidən cəhd edin və ya başqa video seçin.',
    paused: 'Dayandırılıb', finished: 'Oxutma bitdi', code: 'Kod',
    audio: 'Səs', subtitles: 'Subtitrlər', quality: 'Keyfiyyət', auto: 'Avtomatik', off: 'Söndürülüb',
    subtitleStyling: 'Altyazı görünüşü',
    subtitleSize: 'Ölçü', subtitleStyle: 'Üslub',
    small: 'Kiçik', medium: 'Orta', large: 'Böyük',
    dropShadow: 'Kölgə effekti', dark: 'Tünd', contrast: 'Kontrastlı', light: 'Açıq',
    live: 'Canlı', recording: 'Yazı', movie: 'Film',
  },
  sq: {
    connecting: 'Po lidhet me televizorin', loading: 'Po ngarkohet', buffering: 'Po ruhet në tampon',
    cannotPlay: 'Nuk mund të luhet', playbackError: 'Gabim në riprodhim',
    waiting: 'Në pritje të transmetimit',
    tryAgain: 'Provo përsëri ose zgjidh një video tjetër.',
    paused: 'Në pauzë', finished: 'Riprodhimi përfundoi', code: 'Kodi',
    audio: 'Audio', subtitles: 'Titrat', quality: 'Cilësia', auto: 'Automatike', off: 'Fikur',
    subtitleStyling: 'Pamja e titrave',
    subtitleSize: 'Madhësia', subtitleStyle: 'Stili',
    small: 'I vogël', medium: 'Mesatar', large: 'I madh',
    dropShadow: 'Efekt hijeje', dark: 'I errët', contrast: 'Kontrast', light: 'I çelët',
    live: 'Drejtpërdrejt', recording: 'Regjistrim', movie: 'Film',
  },
  lv: {
    connecting: 'Savienojuma izveide ar televizoru', loading: 'Notiek ielāde', buffering: 'Buferizācija',
    cannotPlay: 'Neizdevās atskaņot', playbackError: 'Atskaņošanas kļūda',
    waiting: 'Gaida pārraidi',
    tryAgain: 'Mēģiniet vēlreiz vai izvēlieties citu video.',
    paused: 'Pauzēts', finished: 'Atskaņošana pabeigta', code: 'Kods',
    audio: 'Audio', subtitles: 'Subtitri', quality: 'Kvalitāte', auto: 'Automātiski', off: 'Izslēgti',
    subtitleStyling: 'Subtitru izskats',
    subtitleSize: 'Izmērs', subtitleStyle: 'Stils',
    small: 'Mazs', medium: 'Vidējs', large: 'Liels',
    dropShadow: 'Ēnas efekts', dark: 'Tumšs', contrast: 'Kontrastains', light: 'Gaišs',
    live: 'Tiešraide', recording: 'Ieraksts', movie: 'Filma',
  },
  et: {
    connecting: 'Teleriga ühendamine', loading: 'Laadimine', buffering: 'Puhverdamine',
    cannotPlay: 'Esitamine ebaõnnestus', playbackError: 'Esituse tõrge',
    waiting: 'Ülekande ootamine',
    tryAgain: 'Proovige uuesti või valige mõni muu video.',
    paused: 'Peatatud', finished: 'Esitus lõppes', code: 'Kood',
    audio: 'Heli', subtitles: 'Subtiitrid', quality: 'Kvaliteet', auto: 'Automaatne', off: 'Väljas',
    subtitleStyling: 'Subtiitrite välimus',
    subtitleSize: 'Suurus', subtitleStyle: 'Stiil',
    small: 'Väike', medium: 'Keskmine', large: 'Suur',
    dropShadow: 'Varjuefekt', dark: 'Tume', contrast: 'Kontrastne', light: 'Hele',
    live: 'Otse', recording: 'Salvestis', movie: 'Film',
  },
  el: {
    connecting: 'Σύνδεση με την τηλεόραση', loading: 'Φόρτωση', buffering: 'Προσωρινή αποθήκευση',
    cannotPlay: 'Δεν είναι δυνατή η αναπαραγωγή', playbackError: 'Σφάλμα αναπαραγωγής',
    waiting: 'Αναμονή μετάδοσης',
    tryAgain: 'Δοκιμάστε ξανά ή επιλέξτε άλλο βίντεο.',
    paused: 'Σε παύση', finished: 'Η αναπαραγωγή ολοκληρώθηκε', code: 'Κωδικός',
    audio: 'Ήχος', subtitles: 'Υπότιτλοι', quality: 'Ποιότητα', auto: 'Αυτόματο', off: 'Ανενεργοί',
    subtitleStyling: 'Εμφάνιση υποτίτλων',
    subtitleSize: 'Μέγεθος', subtitleStyle: 'Στυλ',
    small: 'Μικρό', medium: 'Μεσαίο', large: 'Μεγάλο',
    dropShadow: 'Εφέ σκιάς', dark: 'Σκούρο', contrast: 'Υψηλή αντίθεση', light: 'Ανοιχτό',
    live: 'Ζωντανά', recording: 'Εγγραφή', movie: 'Ταινία',
  },
  lt: {
    connecting: 'Jungiama prie televizoriaus', loading: 'Įkeliama', buffering: 'Buferizuojama',
    cannotPlay: 'Nepavyko paleisti', playbackError: 'Atkūrimo klaida',
    waiting: 'Laukiama transliacijos',
    tryAgain: 'Bandykite dar kartą arba pasirinkite kitą vaizdo įrašą.',
    paused: 'Pristabdyta', finished: 'Atkūrimas baigtas', code: 'Kodas',
    audio: 'Garsas', subtitles: 'Subtitrai', quality: 'Kokybė', auto: 'Automatiškai', off: 'Išjungti',
    subtitleStyling: 'Subtitrų išvaizda',
    subtitleSize: 'Dydis', subtitleStyle: 'Stilius',
    small: 'Mažas', medium: 'Vidutinis', large: 'Didelis',
    dropShadow: 'Šešėlio efektas', dark: 'Tamsus', contrast: 'Kontrastingas', light: 'Šviesus',
    live: 'Tiesiogiai', recording: 'Įrašas', movie: 'Filmas',
  },
  sr: {
    connecting: 'Povezivanje sa televizorom', loading: 'Učitavanje', buffering: 'Baferovanje',
    cannotPlay: 'Reprodukcija nije moguća', playbackError: 'Greška pri reprodukciji',
    waiting: 'Čekanje prenosa',
    tryAgain: 'Pokušajte ponovo ili izaberite drugi video.',
    paused: 'Pauzirano', finished: 'Reprodukcija je završena', code: 'Kod',
    audio: 'Zvuk', subtitles: 'Titlovi', quality: 'Kvalitet', auto: 'Automatski', off: 'Isključeni',
    subtitleStyling: 'Izgled titlova',
    subtitleSize: 'Veličina', subtitleStyle: 'Stil',
    small: 'Mali', medium: 'Srednji', large: 'Veliki',
    dropShadow: 'Efekat senke', dark: 'Tamni', contrast: 'Kontrastni', light: 'Svetli',
    live: 'Uživo', recording: 'Snimak', movie: 'Film',
  },
  mk: {
    connecting: 'Поврзување со телевизорот', loading: 'Се вчитува', buffering: 'Баферизација',
    cannotPlay: 'Не може да се репродуцира', playbackError: 'Грешка при репродукција',
    waiting: 'Се чека пренос',
    tryAgain: 'Обидете се повторно или изберете друго видео.',
    paused: 'Паузирано', finished: 'Репродукцијата заврши', code: 'Код',
    audio: 'Аудио', subtitles: 'Преводи', quality: 'Квалитет', auto: 'Автоматски', off: 'Исклучени',
    subtitleStyling: 'Изглед на преводите',
    subtitleSize: 'Големина', subtitleStyle: 'Стил',
    small: 'Мал', medium: 'Среден', large: 'Голем',
    dropShadow: 'Ефект на сенка', dark: '\u0422\u0435\u043c\u0435\u043d', contrast: 'Контрастен', light: 'Светол',
    live: 'Во живо', recording: 'Снимка', movie: 'Филм',
  },
  bs: {
    connecting: 'Povezivanje s televizorom', loading: 'Učitavanje', buffering: 'Baferovanje',
    cannotPlay: 'Reprodukcija nije moguća', playbackError: 'Greška pri reprodukciji',
    waiting: 'Čekanje prijenosa',
    tryAgain: 'Pokušajte ponovo ili odaberite drugi video.',
    paused: 'Pauzirano', finished: 'Reprodukcija je završena', code: 'Kod',
    audio: 'Zvuk', subtitles: 'Titlovi', quality: 'Kvalitet', auto: 'Automatski', off: 'Isključeni',
    subtitleStyling: 'Izgled titlova',
    subtitleSize: 'Veličina', subtitleStyle: 'Stil',
    small: 'Mali', medium: 'Srednji', large: 'Veliki',
    dropShadow: 'Efekat sjene', dark: 'Tamni', contrast: 'Kontrastni', light: 'Svijetli',
    live: 'Uživo', recording: 'Snimak', movie: 'Film',
  },
  sl: {
    connecting: 'Povezovanje s televizorjem', loading: 'Nalaganje', buffering: 'Medpomnjenje',
    cannotPlay: 'Predvajanje ni mogoče', playbackError: 'Napaka pri predvajanju',
    waiting: 'Čakanje na predvajanje',
    tryAgain: 'Poskusite znova ali izberite drug videoposnetek.',
    paused: 'Začasno ustavljeno', finished: 'Predvajanje je končano', code: 'Koda',
    audio: 'Zvok', subtitles: 'Podnapisi', quality: 'Kakovost', auto: 'Samodejno', off: 'Izklopljeni',
    subtitleStyling: 'Videz podnapisov',
    subtitleSize: 'Velikost', subtitleStyle: 'Slog',
    small: 'Majhen', medium: 'Srednji', large: 'Velik',
    dropShadow: 'Učinek sence', dark: 'Temen', contrast: 'Kontrasten', light: 'Svetel',
    live: 'V živo', recording: 'Posnetek', movie: 'Film',
  },
  hr: {
    connecting: 'Povezivanje s televizorom', loading: 'Učitavanje', buffering: 'Međuspremanje',
    cannotPlay: 'Reprodukcija nije moguća', playbackError: 'Pogreška pri reprodukciji',
    waiting: 'Čekanje prijenosa',
    tryAgain: 'Pokušajte ponovno ili odaberite drugi video.',
    paused: 'Pauzirano', finished: 'Reprodukcija je završena', code: 'Kôd',
    audio: 'Zvuk', subtitles: 'Titlovi', quality: 'Kvaliteta', auto: 'Automatski', off: 'Isključeni',
    subtitleStyling: 'Izgled titlova',
    subtitleSize: 'Veličina', subtitleStyle: 'Stil',
    small: 'Mali', medium: 'Srednji', large: 'Veliki',
    dropShadow: 'Efekt sjene', dark: 'Tamni', contrast: 'Kontrastni', light: 'Svijetli',
    live: 'Uživo', recording: 'Snimka', movie: 'Film',
  },
};

const seekControlLabels = {
  en: ['30 sec.\nbackward', '30 sec.\nforward'],
  uk: ['30 сек.\nназад', '30 сек.\nвперед'],
  ru: ['30 сек.\nназад', '30 сек.\nвперёд'],
  sk: ['30 s.\ndozadu', '30 s.\ndopredu'],
  cs: ['30 s.\ndozadu', '30 s.\ndopředu'],
  hu: ['30 mp.\nvissza', '30 mp.\nelőre'],
  bg: ['30 сек.\nназад', '30 сек.\nнапред'],
  pl: ['30 sek.\nwstecz', '30 sek.\nnaprzód'],
  ro: ['30 sec.\nînapoi', '30 sec.\nînainte'],
  az: ['30 san.\ngeriyə', '30 san.\nirəli'],
  sq: ['30 sek.\npas', '30 sek.\npara'],
  lv: ['30 sek.\natpakaļ', '30 sek.\nuz priekšu'],
  et: ['30 sek.\ntagasi', '30 sek.\nedasi'],
  el: ['30 δευ\nπίσω', '30 δευ\nμπροστά'],
  lt: ['30 sek.\natgal', '30 sek.\nį priekį'],
  sr: ['30 sek\nnazad', '30 sek\nnapred'],
  'sr-ME': ['30 sek.\nnazad', '30 sek.\nnapred'],
  mk: ['30 сек.\nнаназад', '30 сек.\nнапред'],
  bs: ['30 sek.\nnazad', '30 sek.\nnaprijed'],
  sl: ['30 sek.\nnazaj', '30 sek.\nnaprej'],
  hr: ['30 sek.\nnatrag', '30 sek.\nnaprijed'],
};

const playbackControlLabels = {
  en: ['Play', 'Pause'],
  uk: ['Відтворити', 'Пауза'],
  ru: ['Играть', 'Пауза'],
  sk: ['Prehrať', 'Pozastaviť'],
  cs: ['Přehrát', 'Pozastavit'],
  hu: ['Lejátszás', 'Szünet'],
  bg: ['Пусни', 'Пауза'],
  pl: ['Odtwórz', 'Pauza'],
  ro: ['Redare', 'Pauză'],
  az: ['Oynat', 'Fasilə'],
  sq: ['Luaj', 'Pauzë'],
  lv: ['Atskaņot', 'Pauze'],
  et: ['Esita', 'Peata'],
  el: ['Αναπαραγωγή', 'Παύση'],
  lt: ['Leisti', 'Pristabdyti'],
  sr: ['Pusti', 'Pauza'],
  mk: ['Пушти', 'Пауза'],
  bs: ['Pusti', 'Pauza'],
  sl: ['Predvajaj', 'Premor'],
  hr: ['Reproduciraj', 'Pauza'],
};

// Kept in the same locale set as the transport labels. Picture mode names
// describe the video frame, not the size of the TV controls.
const videoSettingKeys = ['speed', 'picture', 'fit', 'fill', 'fixed-width', 'fixed-height'];
const videoSettingLabels = {
  en: ['Speed', 'Screen size', 'Fit', 'Stretch', 'Fit to width', 'Fit to height'],
  uk: ['Швидкість', 'Розмір екрана', 'Вписати', 'Розтягнути', 'За шириною', 'За висотою'],
  ru: ['Скорость', 'Размер экрана', 'Вписать', 'Растянуть', 'По ширине', 'По высоте'],
  sk: ['Rýchlosť', 'Veľkosť obrazu', 'Prispôsobiť', 'Roztiahnuť', 'Podľa šírky', 'Podľa výšky'],
  cs: ['Rychlost', 'Velikost obrazu', 'Přizpůsobit', 'Roztáhnout', 'Podle šířky', 'Podle výšky'],
  hu: ['Sebesség', 'Képméret', 'Igazítás', 'Nyújtás', 'Szélességhez igazítás', 'Magassághoz igazítás'],
  bg: ['Скорост', 'Размер на екрана', 'Побиране', 'Разтягане', 'По ширина', 'По височина'],
  pl: ['Prędkość', 'Rozmiar obrazu', 'Dopasuj', 'Rozciągnij', 'Do szerokości', 'Do wysokości'],
  ro: ['Viteză', 'Dimensiune imagine', 'Încadrare', 'Întindere', 'După lățime', 'După înălțime'],
  az: ['Sürət', 'Ekran ölçüsü', 'Sığdır', 'Dart', 'Eninə görə', 'Hündürlüyünə görə'],
  sq: ['Shpejtësia', 'Madhësia e ekranit', 'Përshtat', 'Shtrij', 'Sipas gjerësisë', 'Sipas lartësisë'],
  lv: ['Ātrums', 'Attēla izmērs', 'Ietilpināt', 'Izstiept', 'Pēc platuma', 'Pēc augstuma'],
  et: ['Kiirus', 'Pildi suurus', 'Mahuta', 'Venita', 'Laiuse järgi', 'Kõrguse järgi'],
  el: ['Ταχύτητα', 'Μέγεθος εικόνας', 'Προσαρμογή', 'Τέντωμα', 'Κατά πλάτος', 'Κατά ύψος'],
  lt: ['Greitis', 'Vaizdo dydis', 'Sutalpinti', 'Ištempti', 'Pagal plotį', 'Pagal aukštį'],
  sr: ['Brzina', 'Veličina slike', 'Uklopi', 'Razvuci', 'Po širini', 'Po visini'],
  mk: ['Брзина', 'Големина на слика', 'Вклопи', 'Растегни', 'По ширина', 'По висина'],
  bs: ['Brzina', 'Veličina slike', 'Uklopi', 'Razvuci', 'Po širini', 'Po visini'],
  sl: ['Hitrost', 'Velikost slike', 'Prilagodi', 'Raztegni', 'Po širini', 'Po višini'],
  hr: ['Brzina', 'Veličina slike', 'Prilagodi', 'Rastegni', 'Po širini', 'Po visini'],
};

function formatReceiverSpeed(value) {
  return String(value) + '×';
}

function translate(key) {
  const language = receiverLocale.split('-')[0];
  const settingIndex = videoSettingKeys.indexOf(key);
  if (settingIndex >= 0) return (videoSettingLabels[language] || videoSettingLabels.en)[settingIndex];
  return (translations[language] || translations.en)[key] || translations.en[key];
}

function seekControlLabel(direction) {
  const language = receiverLocale.split('-')[0];
  const labels = seekControlLabels[receiverLocale] || seekControlLabels[language] || seekControlLabels.en;
  return labels[direction < 0 ? 0 : 1];
}

function playbackControlLabel(paused) {
  const language = receiverLocale.split('-')[0];
  const labels = playbackControlLabels[language] || playbackControlLabels.en;
  return labels[paused ? 0 : 1];
}

function qualityIconPath(maxHeight) {
  const height = Number(maxHeight);
  if (!Number.isFinite(height) || height < 0) {
    return 'assets/player/auto.svg';
  }
  if (height < 720) {
    return 'assets/player/sd.svg';
  }
  if (height < 1080) {
    return 'assets/player/hd.svg';
  }
  if (height < 1440) {
    return 'assets/player/fhd.svg';
  }
  if (height < 2160) {
    return 'assets/player/2k.svg';
  }
  return 'assets/player/4k.svg';
}

document.documentElement.lang = receiverLocale;

function setReceiverUiLanguage(value, refresh = false) {
  const next = receiverCore.resolveUiLanguage(value);
  if (next === receiverLocale) return;
  receiverLocale = next;
  document.documentElement.lang = next;
  optionsCloseElement?.setAttribute('aria-label', closeLabels[next.split('-')[0]] || closeLabels.en);
  if (!refresh || !currentPresentation) return;
  // Language alone must not trigger LOAD, a seek or a track selection.
  pausePresentationRenderKey = controlAvailabilityRenderKey = optionsRenderKey = '';
  updatePausePresentation();
  updateControlAvailability();
  updateControlLabels();
  if (isOptionsVisible()) renderOptions();
  if (transitionBadgeElement) transitionBadgeElement.textContent = presentationBadge();
  if (endMetaElement) endMetaElement.textContent = translate('finished');
  if (loaderLabelElement) loaderLabelElement.textContent = translate('loading');
  if (errorElement?.classList.contains('visible')) renderErrorText(displayedErrorCode);
}

function sendReceiverMessage(payload, senderId) {
  try {
    // Both Cast transports may return void on success. Explicit false means
    // there is no route for this action (e.g. the browser was closed).
    return context.sendCustomMessage(TRACKS_CHANNEL, senderId, payload) !== false;
  } catch (error) {
    console.warn('[SWEET Receiver] Cannot notify sender');
    return false;
  }
}

function showReceiverStatus(message, type = 'info') {
  if (!statusElement) {
    return;
  }
  statusElement.textContent = message;
  statusElement.classList.toggle('error', type === 'error');
  statusElement.classList.add('visible');
}

function hideReceiverStatus() {
  if (statusElement) {
    statusElement.classList.remove('visible');
    statusElement.classList.remove('error');
  }
}

function setLayerVisible(element, visible) {
  if (element && element.classList.contains('visible') !== visible) {
    element.classList.toggle('visible', visible);
    if (element === pauseElement) element.setAttribute('aria-hidden', String(!visible));
  }
}

function clearTimer(timer) {
  if (timer !== null) {
    clearTimeout(timer);
  }
  return null;
}

function formatTime(totalSeconds) {
  const value = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const seconds = value % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function formatClockTime(date = new Date()) {
  return [
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
  ].map(value => String(value).padStart(2, '0')).join(':');
}

function formatSeekTime(totalSeconds) {
  const value = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const seconds = value % 60;
  return [
    hours,
    minutes,
    seconds,
  ].map(part => String(part).padStart(2, '0')).join(':');
}

let recordingClockZone;
let recordingClockFormatter;
function formatTimelineTime(position) {
  const epoch = receiverCore.recordingClockEpoch?.(currentPresentation, position);
  if (epoch == null) return formatSeekTime(position);
  const zone = currentPresentation.epgTimeZone;
  if (zone !== recordingClockZone) {
    recordingClockZone = zone;
    try {
      recordingClockFormatter = new Intl.DateTimeFormat('en-GB', {
        timeZone: zone || undefined, hour: '2-digit', minute: '2-digit',
        second: '2-digit', hourCycle: 'h23',
      });
    } catch (_) {
      recordingClockFormatter = null;
    }
  }
  const date = new Date(epoch * 1000);
  return recordingClockFormatter?.format(date) ?? formatClockTime(date);
}

function secureMediaUrl(value) {
  return receiverCore.resourceUrl(value, document.baseURI, true);
}

function metadataImage(metadata) {
  const image = Array.isArray(metadata?.images) ? metadata.images[0] : null;
  return secureMediaUrl(image?.url || image || '');
}

function hasOwn(object, key) {
  return Boolean(object && Object.prototype.hasOwnProperty.call(object, key));
}

// Sender-owned playback information is intentionally namespaced. Some native
// Cast implementations render recognised top-level customData names (title,
// subtitle, channelTitle) in their own overlay. The Custom Receiver unwraps
// the data before using it, while native controls only receive artwork.
function sweetPlaybackData(value) {
  const data = value && typeof value === 'object' ? value : {};
  return data.sweetPlayback && typeof data.sweetPlayback === 'object'
    ? data.sweetPlayback
    : data;
}

function applyExplicitHlsPackaging(media, customData) {
  const packaging = receiverCore.resolveHlsPackaging
    ? receiverCore.resolveHlsPackaging(customData)
    : {
      segmentFormat: String(customData?.hlsSegmentFormat || '').toUpperCase(),
      videoSegmentFormat: String(customData?.hlsVideoSegmentFormat || '').toUpperCase(),
    };
  if (packaging?.segmentFormat === 'FMP4'
      && packaging.videoSegmentFormat === 'FMP4') {
    media.hlsSegmentFormat = cast.framework.messages.HlsSegmentFormat.FMP4;
    media.hlsVideoSegmentFormat = cast.framework.messages.HlsVideoSegmentFormat.FMP4;
    return true;
  }
  if (packaging?.segmentFormat === 'TS'
      && packaging.videoSegmentFormat === 'MPEG2_TS') {
    media.hlsSegmentFormat = cast.framework.messages.HlsSegmentFormat.TS;
    media.hlsVideoSegmentFormat = cast.framework.messages.HlsVideoSegmentFormat.MPEG2_TS;
    return true;
  }
  return false;
}

function contentKeyFor(media, customData = {}) {
  const explicitKey = customData.contentKey
    || customData.url
    || media?.contentId
    || media?.contentUrl;
  if (explicitKey) {
    return String(explicitKey);
  }
  const metadata = media?.metadata || {};
  return [
    metadata.title || customData.title || '',
    metadata.subtitle || customData.subtitle || '',
  ].join('|');
}

function normalizedMaxHeight(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : -1;
}

function sameTrackId(left, right) {
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
    return leftNumber === rightNumber;
  }
  return String(left) === String(right);
}

function normalizedQualityOptions(options) {
  const seen = new Set();
  const normalized = [];
  for (const option of Array.isArray(options) ? options : []) {
    const maxHeight = normalizedMaxHeight(option?.maxHeight);
    if (seen.has(maxHeight)) {
      continue;
    }
    seen.add(maxHeight);
    normalized.push({
      maxHeight,
      label: option?.label
        || (maxHeight > 0 ? `${maxHeight}p` : translate('auto')),
    });
  }
  return normalized;
}

function hasMultipleQualityOptions() {
  return receiverCore.hasMultipleVideoQualities?.(
    currentPresentation?.qualityOptions,
  ) === true;
}

function presentationFor(media, customData = {}) {
  const metadata = media?.metadata || {};
  // Standard MediaMetadata is deliberately artwork-only so native Cast
  // overlays do not render duplicated labels. Custom Receiver presentation
  // therefore takes its complete copy from customData.
  const title = customData.title || metadata.title || '';
  const contentKey = contentKeyFor(media, customData);
  const previousPresentation = currentPresentation?.contentKey === contentKey
    ? currentPresentation
    : null;
  const activeTracks = previousPresentation
    ? activeTrackSelection()
    : {audioId: -1, subtitleId: -1};
  const previousTracks = {
    audioId: activeTracks.audioId >= 0
      ? activeTracks.audioId
      : (previousPresentation?.selectedAudioId ?? -1),
    subtitleId: activeTracks.subtitleId >= 0
      ? activeTracks.subtitleId
      : (previousPresentation?.selectedSubtitleId ?? -1),
  };
  const requestedQualityOptions = normalizedQualityOptions(customData.qualityOptions);
  const qualityOptions = requestedQualityOptions.length > 0
    ? requestedQualityOptions
    : (previousPresentation?.qualityOptions || []).map(option => ({...option}));
  const maxHeight = hasOwn(customData, 'maxHeight')
    ? normalizedMaxHeight(customData.maxHeight)
    : (previousPresentation?.maxHeight ?? -1);
  return {
    contentKey,
    loadId: Number.isFinite(Number(customData.loadId))
      ? Number(customData.loadId)
      : null,
    title,
    subtitle: customData.seriesSubtitle
      || customData.subtitle
      || metadata.subtitle
      || previousPresentation?.subtitle
      || '',
    artworkUrl: secureMediaUrl(customData.artworkUrl || '')
      || metadataImage(metadata)
      || previousPresentation?.artworkUrl
      || '',
    isLive: media?.streamType === cast.framework.messages.StreamType.LIVE
      || customData.contentKind === 'live' || (hasOwn(customData, 'isLive')
        ? Boolean(customData.isLive) : Boolean(previousPresentation?.isLive)),
    isRecording: hasOwn(customData, 'isRecording')
      ? Boolean(customData.isRecording)
      : Boolean(previousPresentation?.isRecording),
    // Per LOAD: a reconnected/older sender must retain the old clamped seek.
    supportsRecordingBoundarySeek: customData.supportsRecordingBoundarySeek === true,
    isMovie: hasOwn(customData, 'isMovie')
      ? Boolean(customData.isMovie)
      : (previousPresentation?.isMovie ?? (!customData.isLive && !customData.isRecording)),
    isSeries: hasOwn(customData, 'isSeries')
      ? Boolean(customData.isSeries)
      : Boolean(previousPresentation?.isSeries),
    contentKind: String(
      customData.contentKind || previousPresentation?.contentKind || 'movie'),
    channelTitle: String(
      customData.channelTitle || previousPresentation?.channelTitle || ''),
    programmeTitle: String(
      customData.programmeTitle || previousPresentation?.programmeTitle || ''),
    programmeStart: Number(customData.programmeStart)
      || previousPresentation?.programmeStart
      || 0,
    epgTimeZone: String(customData.epgTimeZone || previousPresentation?.epgTimeZone || ''),
    programmeEnd: Number(customData.programmeEnd)
      || previousPresentation?.programmeEnd
      || 0,
    ...receiverCore.epgWindow(customData.epgItems,customData.activeEpgIndex,previousPresentation),
    thumbnailsPlaylistUrl: secureMediaUrl(customData.thumbnailsPlaylistUrl || '')
      || previousPresentation?.thumbnailsPlaylistUrl
      || '',
    thumbnailImageUrl: secureMediaUrl(customData.thumbnailImageUrl || '')
      || previousPresentation?.thumbnailImageUrl
      || '',
    thumbnailInterval: Number(customData.thumbnailInterval)
      || previousPresentation?.thumbnailInterval
      || 0,
    thumbnailCols: Number(customData.thumbnailCols)
      || previousPresentation?.thumbnailCols
      || 0,
    thumbnailRows: Number(customData.thumbnailRows)
      || previousPresentation?.thumbnailRows
      || 0,
    qualityOptions,
    maxHeight,
    initialAudioName: typeof customData.selectedAudioName === 'string' ? customData.selectedAudioName.trim() : '',
    appliedAudioId: -1,
    selectedAudioId: customData.selectedAudioId !== null
      && customData.selectedAudioId !== undefined
      && Number.isFinite(Number(customData.selectedAudioId))
      ? Number(customData.selectedAudioId)
      : previousTracks.audioId,
    selectedSubtitleId: customData.selectedSubtitleId !== null
      && customData.selectedSubtitleId !== undefined
      && Number.isFinite(Number(customData.selectedSubtitleId))
      ? Number(customData.selectedSubtitleId)
      : previousTracks.subtitleId,
  };
}

function suppressNativeOverlayText(media) {
  if (!usesNativeControls() || !media?.metadata) {
    return;
  }

  const metadata = receiverCore.nativeOverlayMetadata
    ? receiverCore.nativeOverlayMetadata(media.metadata)
    : {...media.metadata, title: '', subtitle: ''};
  Object.assign(media.metadata, metadata);
}

function renderPlaybackArtwork(element) {
  if (!element) return;
  const channel = currentPresentation?.isLive || currentPresentation?.isRecording;
  const url = channel && currentPresentation.artworkUrl;
  element.hidden = !url;
  if (url) element.src = url;
  else element.removeAttribute('src');
}

function renderChannelInfo() {
  const isLive = Boolean(currentPresentation?.isLive);
  const isRecording = Boolean(currentPresentation?.isRecording);
  const isChannel = isLive || isRecording;
  pauseElement?.classList.toggle('channel-presentation', isChannel);
  pauseElement?.classList.toggle('live-presentation', isLive);
  pauseElement?.classList.toggle('recording-presentation', isRecording);
  if (!channelInfoElement) {
    return;
  }
  channelInfoElement.hidden = !isChannel;
  if (!isChannel) {
    return;
  }
  if (channelNameElement) {
    channelNameElement.textContent =
      currentPresentation.channelTitle || currentPresentation.title;
  }
  if (channelArtworkElement) {
    channelArtworkElement.hidden = !currentPresentation.artworkUrl;
    if (currentPresentation.artworkUrl) {
      channelArtworkElement.src = currentPresentation.artworkUrl;
    }
  }
  if (!channelEpgElement) {
    return;
  }
  channelEpgElement.replaceChildren();
  channelEpgElement.hidden = isLive;
  if (isLive) {
    return;
  }
  // Only a recording can reach this point: live hides its EPG and VOD
  // hides this entire panel. Render exactly the current title.
  const items = currentPresentation.epgItems || [];
  const activeItem = items[currentPresentation.activeEpgIndex] || items[0];
  const programmeTitle = currentPresentation.programmeTitle || activeItem?.title;
  if (!programmeTitle) {
    channelEpgElement.hidden = true;
    return;
  }
  const row = document.createElement('div');
  row.className = 'receiver-channel-epg-row recording-title';
  const title = document.createElement('span');
  title.className = 'receiver-channel-epg-title';
  title.textContent = programmeTitle;
  row.append(title);
  channelEpgElement.append(row);
}

function pausePresentationKey() {
  const presentation = currentPresentation;
  if (!presentation) {
    return '';
  }
  return JSON.stringify({
    title: presentation.title,
    subtitle: presentationSecondaryText(presentation),
    artworkUrl: presentation.artworkUrl,
    channelTitle: presentation.channelTitle,
    programmeTitle: presentation.programmeTitle,
    isLive: presentation.isLive,
    isRecording: presentation.isRecording,
    activeEpgIndex: presentation.activeEpgIndex,
    epgItems: presentation.epgItems,
  });
}

function updatePausePresentation() {
  const nextKey = pausePresentationKey();
  if (!nextKey || nextKey === pausePresentationRenderKey) {
    return;
  }
  pausePresentationRenderKey = nextKey;
  if (pauseLabelElement) {
    pauseLabelElement.textContent = presentationSecondaryText();
  }
  if (pauseTitleElement) {
    pauseTitleElement.textContent = currentPresentation.title;
  }
  if (pauseMetaElement) {
    pauseMetaElement.textContent = presentationSecondaryText();
  }
  renderPlaybackArtwork(pauseArtworkElement);
  renderChannelInfo();
}

function presentationBadge(presentation = currentPresentation) {
  if (presentation?.isLive) {
    return translate('live');
  }
  if (presentation?.isRecording) {
    return translate('recording');
  }
  return translate('movie');
}

function presentationSecondaryText(presentation = currentPresentation) {
  if (presentation?.isSeries) return presentation.subtitle || '';
  if (!presentation || presentation.isMovie) {
    return '';
  }
  return presentation.subtitle || presentationBadge(presentation);
}

function transitionPresentation(presentation = currentPresentation) {
  if (!presentation) {
    return {title: '', subtitle: '', artworkUrl: ''};
  }
  const isChannel = presentation.isLive || presentation.isRecording;
  const channelTitle = String(presentation.channelTitle || '').trim();
  const programmeTitle = String(presentation.programmeTitle || '').trim();
  const mediaTitle = String(presentation.title || '').trim();
  const title = isChannel
    ? (channelTitle || mediaTitle)
    : mediaTitle;

  let subtitle = '';
  if (presentation.isRecording) {
    // A recording is identified by the channel, with the programme underneath.
    subtitle = programmeTitle || (mediaTitle !== title ? mediaTitle : '');
  } else if (presentation.isSeries) {
    // Only series have a secondary line: season and episode supplied by sender.
    subtitle = String(presentation.subtitle || '').trim();
  }
  return {title, subtitle, artworkUrl: presentation.artworkUrl || ''};
}

function hideTransition() {
  transitionTimer = clearTimer(transitionTimer);
  setLayerVisible(transitionElement, false);
}

function showTransition() {
  if (!currentPresentation || usesNativeControls()) {
    // Native receivers render their own metadata; the transition is custom UI.
    hideTransition();
    return;
  }
  transitionTimer = clearTimer(transitionTimer);
  const presentation = transitionPresentation();
  if (!presentation.title) {
    return;
  }
  if (transitionTitleElement) {
    transitionTitleElement.textContent = presentation.title;
  }
  if (transitionBadgeElement) {
    transitionBadgeElement.hidden = false;
    transitionBadgeElement.textContent = presentationBadge();
  }
  if (transitionSubtitleElement) {
    transitionSubtitleElement.textContent = currentPresentation.subtitle;
    transitionSubtitleElement.hidden = !currentPresentation.subtitle;
  }
  if (transitionMetaElement) {
    transitionMetaElement.hidden = false;
  }
  renderPlaybackArtwork(transitionArtworkElement);
  setLayerVisible(transitionElement, true);
}

function scheduleTransitionHide(delay = 1500) {
  transitionTimer = clearTimer(transitionTimer);
  transitionTimer = setTimeout(hideTransition, delay);
}

function hidePause() {
  controlsTimer = clearTimer(controlsTimer);
  hideOptions();
  setLayerVisible(pauseElement, false);
  setSubtitlesLifted(false);
  hideSeekPreview();
}

function ensureReceiverKeyFocus() {
  try {
    window.focus();
    if (document.body) {
      document.body.tabIndex = -1;
      document.body.focus({preventScroll: true});
    }
  } catch (_) {
    // Some embedded Cast browsers only support the legacy focus signature.
    try {
      document.body?.focus();
    } catch (_) {
      // The capture-phase window listener still remains the fallback.
    }
  }
}

function controlsAreVisible() {
  return Boolean(pauseElement?.classList.contains('visible'));
}

function renderControlsFocus() {
  pauseTimelineElement?.classList.toggle(
    'focused',
    controlsFocusArea === 'timeline' && !pauseTimelineElement.hidden);
  controlElements.forEach(element => {
    const index = CONTROL_ORDER.indexOf(element.dataset.control);
    element.classList.toggle(
      'focused',
      !element.hidden && controlsFocusArea === 'actions' && index === controlSelection);
  });
}

function controlElementFor(name) {
  return controlElements.find(element => element.dataset.control === name) || null;
}

function availableControlNames() {
  return CONTROL_ORDER.filter(name => !controlElementFor(name)?.hidden);
}

function timelineIsFocusable() {
  return Boolean(
      pauseTimelineElement
      && !pauseTimelineElement.hidden
      && !pauseTimelineElement.classList.contains('live'));
}

function setControlsFocus(area, selection = controlSelection) {
  const timelineAvailable = timelineIsFocusable();
  controlsFocusArea = area === 'actions' || !timelineAvailable ? 'actions' : 'timeline';
  if (controlsFocusArea === 'actions') {
    const requested = CONTROL_ORDER[
      Math.max(0, Math.min(CONTROL_ORDER.length - 1, selection))];
    const available = availableControlNames();
    const selectedName = available.includes(requested)
      ? requested
      : (available.includes('play') ? 'play' : available[0]);
    controlSelection = Math.max(0, CONTROL_ORDER.indexOf(selectedName));
  }
  renderControlsFocus();
}

function receiverSeekWindow() {
  return receiverCore.playbackSeekWindow(currentPresentation, playerManager.getDurationSec(),
    currentPresentation?.isRecording ? receiverVideo()?.seekable : null, playerManager.getCurrentTimeSec());
}

// Hold only the displayed timeline while hls.js replaces a track/buffer.
// Seeking and Cast status still use the real media clock.
let trackSwitchTimeline = null;
function rememberTrackTimeline() {
  const range = receiverSeekWindow(), position = playerManager.getCurrentTimeSec();
  if (range && Number.isFinite(position) && currentPresentation && !currentPresentation.isLive) {
    if (position === 0 && heldTrackTimeline()?.position > 1) return;
    trackSwitchTimeline = {range, position, content:currentPresentation.contentKey,
      generation:controlsGeneration, until:performance.now() + 8000};
  }
}
function heldTrackTimeline() {
  return trackSwitchTimeline && trackSwitchTimeline.content === currentPresentation?.contentKey
    && trackSwitchTimeline.generation === controlsGeneration && performance.now() < trackSwitchTimeline.until
    ? trackSwitchTimeline : null;
}

function updateControlAvailability() {
  const isLive = Boolean(currentPresentation?.isLive);
  const seekable = Boolean(receiverSeekWindow() || heldTrackTimeline()?.range);
  const availability = {
    rewind: seekable,
    play: true,
    forward: seekable,
    audio: audioTrackCatalog.length > 1,
    subtitles: subtitleTrackCatalog.length > 0,
    quality: hasMultipleQualityOptions(),
    picture: canChangeReceiverPictureMode(),
    speed: canChangeReceiverPlaybackRate(),
  };
  const nextRenderKey = JSON.stringify({
    availability,
    isLive,
    isRecording: Boolean(currentPresentation?.isRecording),
    seekable,
  });
  if (nextRenderKey === controlAvailabilityRenderKey) {
    return;
  }
  controlAvailabilityRenderKey = nextRenderKey;
  CONTROL_ORDER.forEach(name => {
    const element = controlElementFor(name);
    if (element) {
      element.hidden = !availability[name];
    }
  });
  if (pauseTimelineElement) {
    pauseTimelineElement.hidden = !seekable && !isLive;
    pauseTimelineElement.classList.toggle('live', isLive);
    pauseTimelineElement.classList.toggle(
      'recording', Boolean(currentPresentation?.isRecording));
  }
  if (pauseLiveBadgeElement) {
    pauseLiveBadgeElement.textContent = isLive
      ? translate('live')
      : (currentPresentation?.isRecording ? translate('recording') : '');
  }
  const settingControls = document.getElementById('receiver-setting-controls');
  if (settingControls) {
    settingControls.hidden = !availability.audio
      && !availability.subtitles
      && !availability.quality && !availability.picture && !availability.speed;
  }
  pauseElement?.classList.toggle('live-controls', isLive);
  pauseElement?.classList.toggle('transport-only', Boolean(settingControls?.hidden));
  if (controlsFocusArea === 'timeline' && !timelineIsFocusable()) {
    setControlsFocus('actions', CONTROL_ORDER.indexOf('play'));
  } else if (controlsFocusArea === 'actions') {
    const selectedControl = controlElementFor(CONTROL_ORDER[controlSelection]);
    if (selectedControl?.hidden) {
      setControlsFocus('actions', CONTROL_ORDER.indexOf('play'));
      return;
    }
    renderControlsFocus();
  } else {
    renderControlsFocus();
  }
}

function cacheTimelineBounds() {
  const bounds = pauseProgressTrackElement?.getBoundingClientRect();
  timelineBoundsCache = bounds?.width > 0
    ? {left: bounds.left, width: bounds.width}
    : null;
}

function scheduleControlsHide(delay = 2800) {
  controlsTimer = clearTimer(controlsTimer);
  if (scrubHoldTimer !== null) return;
  const generation = controlsGeneration;
  controlsTimer = setTimeout(() => {
    controlsTimer = null;
    if (generation !== controlsGeneration) {
      return;
    }
    if (isOptionsVisible()) {
      return;
    }
    const state = playerManager.getPlayerState();
    if (state === cast.framework.messages.PlayerState.PAUSED) {
      return;
    }
    if (state === cast.framework.messages.PlayerState.PLAYING) {
      hidePause();
      sendReceiverMessage({
        type: 'controls-status',
        state: 'hidden',
        reason: 'auto',
      });
      return;
    }
    scheduleControlsHide(700);
  }, delay);
}

function updatePauseProgress(positionOverride = null, range = receiverSeekWindow()) {
  const held = heldTrackTimeline();
  const clock = playerManager.getCurrentTimeSec();
  const hold = held && (!range || !Number.isFinite(clock) ||
    (held.qualityReload && clock + 1 < held.position) ||
    (clock === 0 && held.position > 1 && !receiverVideo()?.seeking));
  if (held?.qualityReload && !hold && (pendingSeek !== null ||
      playerManager.getPlayerState() === cast.framework.messages.PlayerState.PLAYING)) trackSwitchTimeline = null;
  if (hold) range = held.range;
  const isLive = Boolean(currentPresentation?.isLive);
  const hasPositionOverride = positionOverride !== null
    && Number.isFinite(Number(positionOverride));
  const actualPosition = hasPositionOverride
    ? Number(positionOverride)
    : hold ? held.position : clock;
  const isScrubbing = positionOverride !== null
    || pendingSeek !== null
    || previewSeekPosition !== null;
  const position = positionOverride !== null && Number.isFinite(Number(positionOverride))
    ? Number(positionOverride)
    : (pendingSeek !== null && Number.isFinite(Number(pendingSeek))
      ? Number(pendingSeek)
      : (previewSeekPosition !== null && Number.isFinite(Number(previewSeekPosition))
        ? Number(previewSeekPosition)
        : actualPosition));
  const boundedDuration = range ? range.end - range.start : 0;
  if (!isLive && pauseTimelineElement && pauseTimelineElement.hidden === Boolean(range)) {
    updateControlAvailability();
  }
  const liveStart = Number(currentPresentation?.programmeStart) || 0;
  const liveEnd = Number(currentPresentation?.programmeEnd) || 0;
  const liveNow = Date.now() / 1000;
  const percentage = isLive && liveEnd > liveStart
    ? Math.max(0, Math.min(100, ((liveNow - liveStart) / (liveEnd - liveStart)) * 100))
    : (boundedDuration > 0
      ? Math.max(0, Math.min(100, ((position - range.start) / boundedDuration) * 100))
      : 0);
  const roundedPercentage = Math.round(percentage * 10) / 10;
  const timeLabel = isLive
    ? formatClockTime()
    : (boundedDuration > 0 ? formatTimelineTime(position) : presentationBadge());
  const durationLabel = isLive
    ? ''
    : (boundedDuration > 0 ? formatTimelineTime(range.end) : '');
  const renderKey = [
    roundedPercentage,
    isLive,
    isScrubbing,
    timeLabel,
    durationLabel,
  ].join('|');
  if (renderKey === pauseProgressRenderKey) {
    return;
  }
  pauseProgressRenderKey = renderKey;
  if (pauseProgressElement) {
    pauseProgressElement.style.width = `${roundedPercentage}%`;
  }
  if (pauseProgressTrackElement) {
    pauseProgressTrackElement.style.setProperty('--progress', `${roundedPercentage}%`);
  }
  pauseTimelineElement?.classList.toggle('scrubbing', !isLive && isScrubbing);
  if (pauseTimeElement) {
    pauseTimeElement.textContent = timeLabel;
  }
  if (pauseDurationElement) {
    pauseDurationElement.hidden = isLive;
    pauseDurationElement.textContent = durationLabel;
  }
}

function schedulePauseProgressUpdate() {
  if (pauseProgressRenderFrame !== null) {
    return;
  }
  pauseProgressRenderFrame = requestAnimationFrame(() => {
    pauseProgressRenderFrame = null;
    updatePauseProgress();
  });
}

const rateIcons = {0.25:'ic_speed_0_25', 0.5:'ic_speed_0_5', 0.75:'ic_speed_0_75', 1:'ic_speed', 1.25:'ic_speed_1_25', 1.5:'ic_speed_1_5', 1.75:'ic_speed_1_75', 2:'ic_speed_2'};
const receiverBuild = document.querySelector('meta[name="sweet-receiver-build"]')?.content;
function setControlIcon(label, name) {
  const img = label?.parentElement?.querySelector('img');
  if (!img) return;
  img.hidden = !name;
  if (!name) return;
  const src = 'assets/player/' + name + '.svg?v=' + encodeURIComponent(receiverBuild || '');
  if (img.getAttribute('src') !== src) img.src = src;
}
function updateControlLabels() {
  const mode = getReceiverPictureMode();
  setControlIcon(pictureLabelElement, mode === 'fixed-width' ? 'ic_resize_mode_fixed_width' : mode === 'fixed-height' ? 'ic_resize_mode_fixed_height' : mode === 'fill' ? 'ic_resize_mode_fill' : 'ic_resize_mode');
  const rateIcon = rateIcons[getReceiverPlaybackRate()];
  setControlIcon(speedLabelElement, rateIcon);
  if (speedValueElement) speedValueElement.classList.toggle('icon-described', Boolean(rateIcon));
  if (pictureLabelElement) pictureLabelElement.textContent = translate(mode);
  if (speedLabelElement) speedLabelElement.textContent = translate('speed');
  if (speedValueElement) speedValueElement.textContent = formatReceiverSpeed(getReceiverPlaybackRate());
  if (rewindLabelElement) {
    rewindLabelElement.textContent = seekControlLabel(-1);
  }
  if (forwardLabelElement) {
    forwardLabelElement.textContent = seekControlLabel(1);
  }
  if (playLabelElement) {
    playLabelElement.textContent = playbackControlLabel(scrubPause.buttonPaused());
  }
  if (audioLabelElement) {
    audioLabelElement.textContent = translate('audio');
  }
  if (subtitlesLabelElement) {
    subtitlesLabelElement.textContent = translate('subtitles');
  }
  if (qualityLabelElement) {
    qualityLabelElement.textContent = translate('quality');
  }
  if (qualityStateIconElement) {
    qualityStateIconElement.src = qualityIconPath(currentPresentation?.maxHeight);
  }
}

function showPause(autoHide = false) {
  if (!usesCustomControls() || !currentPresentation || playbackHasError || playbackEnded) {
    return;
  }
  ensureReceiverKeyFocus();
  if (isOptionsVisible()) {
    setLayerVisible(pauseElement, false);
    setSubtitlesLifted(false);
    return;
  }
  const wasVisible = controlsAreVisible();
  if (idleElement && !idleElement.hidden) {
    hideIdle({immediate: true});
    // Removing "visible" still paints the splash during its fade-out.
    idleElement.hidden = true;
  }
  hideTransition();
  updatePausePresentation();
  updateControlAvailability();
  updatePauseProgress();
  updateControlLabels();
  if (playStateIconElement) {
    playStateIconElement.src = scrubPause.buttonPaused()
      ? 'assets/player/play.svg'
      : 'assets/player/pause.svg';
  }
  setLayerVisible(pauseElement, true);
  setSubtitlesLifted(true);
  if (!timelineBoundsCache) {
    requestAnimationFrame(cacheTimelineBounds);
  }
  if (!wasVisible) {
    setControlsFocus(
      timelineIsFocusable() ? 'timeline' : 'actions',
      CONTROL_ORDER.indexOf('play'));
  } else {
    renderControlsFocus();
  }
  controlsTimer = clearTimer(controlsTimer);
  if (autoHide) {
    scheduleControlsHide();
  }
}

function normalizedRgba(value) {
  return String(value || '').trim().toUpperCase();
}

function captureSubtitleStyle(style, markDirty = true) {
  if (!style) {
    return;
  }
  if (Number.isFinite(Number(style.fontScale))) {
    subtitleFontScale = Number(style.fontScale);
  }
  if (style.foregroundColor) {
    subtitleForegroundColor = normalizedRgba(style.foregroundColor);
  }
  if (style.backgroundColor) {
    subtitleBackgroundColor = normalizedRgba(style.backgroundColor);
  }
  if (style.windowColor) {
    subtitleWindowColor = normalizedRgba(style.windowColor);
  }
  if (style.windowType !== undefined && style.windowType !== null) {
    subtitleWindowType = style.windowType;
  }
  if (style.edgeType !== undefined && style.edgeType !== null) {
    subtitleEdgeType = style.edgeType;
  }
  if (style.edgeColor) {
    subtitleEdgeColor = normalizedRgba(style.edgeColor);
  }
  if (markDirty) {
    subtitleStyleDirty = true;
  }
}

function syncSubtitleStyleState() {
  if (subtitleStyleDirty) {
    return;
  }
  try {
    captureSubtitleStyle(
      playerManager.getTextTracksManager().getTextTracksStyle(),
      false);
  } catch (error) {
    console.warn('[SWEET Receiver] Subtitle style is not ready');
  }
}

function notifySubtitleStyleApplied() {
  sendReceiverMessage({
    type: 'subtitle-style-applied',
    contentKey: currentPresentation?.contentKey || '',
    fontScale: subtitleFontScale,
    foregroundColor: subtitleForegroundColor,
    backgroundColor: subtitleBackgroundColor,
    windowColor: subtitleWindowColor,
    windowType: subtitleWindowType,
    edgeType: subtitleEdgeType,
    edgeColor: subtitleEdgeColor,
  });
}

function buildReceiverSubtitleStyle() {
  const style = new cast.framework.messages.TextTrackStyle();
  style.fontScale = subtitleFontScale;
  style.foregroundColor = subtitleForegroundColor;
  style.backgroundColor = subtitleBackgroundColor;
  style.windowColor = subtitleWindowColor;
  style.windowType = subtitleWindowType;
  style.windowRoundedCornerRadius = 8;
  style.edgeType = subtitleEdgeType;
  style.edgeColor = subtitleEdgeColor;
  return style;
}

function applySubtitleStyle(markDirty = true, notifySender = markDirty) {
  if (markDirty) {
    // Keep the choice even when no text track is active yet. Some CAF
    // receivers reject styling until a subtitle track has been enabled.
    subtitleStyleDirty = true;
  }
  try {
    const manager = playerManager.getTextTracksManager();
    manager.setTextTrackStyle(buildReceiverSubtitleStyle());
    applySubtitleViewportPosition();
    // CAF/Shaka can recreate cue nodes on the next frame after the native
    // TextTrackStyle call. Re-apply the receiver theme after that update too.
    window.requestAnimationFrame(applySubtitleViewportPosition);
    if (notifySender) {
      notifySubtitleStyleApplied();
    }
  } catch (error) {
    console.warn('[SWEET Receiver] Cannot apply subtitle style');
  }
}

function applyReceiverOwnedSubtitleStyle() {
  let activeIds = [];
  try {
    activeIds = playerManager.getTextTracksManager().getActiveIds();
  } catch (error) {
    console.warn('[SWEET Receiver] Subtitle tracks are not ready');
  }
  applySubtitleStyle(false, false);
  if (activeIds.length > 0) {
    try {
      playerManager.getTextTracksManager().setActiveByIds(activeIds);
    } catch (error) {
      console.warn('[SWEET Receiver] Cannot preserve subtitle track');
    }
  }
  scheduleSubtitleStyleRestore(activeIds);
  notifySubtitleStyleApplied();
}

function cancelSubtitleStyleRestore() {
  subtitleStyleApplyTimer = clearTimer(subtitleStyleApplyTimer);
  subtitleStyleApplyToken += 1;
}

function scheduleSubtitleStyleRestore(expectedIds) {
  cancelSubtitleStyleRestore();
  const activeIds = Array.isArray(expectedIds) ? expectedIds : [];
  if (activeIds.length === 0 || !subtitleStyleDirty) {
    return;
  }
  const token = subtitleStyleApplyToken;
  let attempt = 0;
  const restore = () => {
    subtitleStyleApplyTimer = null;
    if (token !== subtitleStyleApplyToken) {
      return;
    }
    try {
      const manager = playerManager.getTextTracksManager();
      // CAF implementations may clear the active text track while applying a
      // style. Apply the style first and always make track restoration the
      // final operation. Later retries only verify the track so an async CAF
      // style update cannot leave subtitles disabled.
      if (attempt < 2) {
        applySubtitleStyle(false, false);
      }
      const enabledIds = manager.getActiveIds();
      const allExpectedTracksActive = activeIds.every(
        id => enabledIds.some(enabledId => sameTrackId(id, enabledId)));
      if (!allExpectedTracksActive) {
        manager.setActiveByIds(activeIds);
      }
    } catch (error) {
      console.warn('[SWEET Receiver] Subtitle activation is not ready');
    }
    attempt += 1;
    if (attempt < SUBTITLE_STYLE_RETRY_DELAYS_MS.length) {
      subtitleStyleApplyTimer = setTimeout(
        restore,
        SUBTITLE_STYLE_RETRY_DELAYS_MS[attempt]);
    }
  };
  subtitleStyleApplyTimer = setTimeout(
    restore,
    SUBTITLE_STYLE_RETRY_DELAYS_MS[attempt]);
}

function setActiveSubtitleIds(ids) {
  const activeIds = Array.isArray(ids) ? ids : [];
  const manager = playerManager.getTextTracksManager();
  if (currentPresentation) {
    currentPresentation.selectedSubtitleId = activeIds.length > 0
      ? Number(activeIds[0])
      : -1;
  }
  cancelSubtitleStyleRestore();
  if (activeIds.length > 0 && subtitleStyleDirty) {
    // Apply before activation as well: receivers differ in whether the text
    // renderer reads the current style before or after setActiveByIds().
    applySubtitleStyle(false);
  }
  manager.setActiveByIds(activeIds);
  scheduleSubtitleStyleRestore(activeIds);
}

function subtitlePresetIsSelected(preset) {
  return normalizedRgba(subtitleForegroundColor)
      === normalizedRgba(preset.foregroundColor)
    && normalizedRgba(subtitleBackgroundColor)
      === normalizedRgba(preset.backgroundColor)
    && normalizedRgba(subtitleWindowColor)
      === normalizedRgba(preset.windowColor)
    && subtitleWindowType === preset.windowType
    && subtitleEdgeType === preset.edgeType
    && normalizedRgba(subtitleEdgeColor)
      === normalizedRgba(preset.edgeColor);
}

function applySubtitlePreset(preset) {
  subtitleForegroundColor = preset.foregroundColor;
  subtitleBackgroundColor = preset.backgroundColor;
  subtitleWindowColor = preset.windowColor;
  subtitleWindowType = preset.windowType;
  subtitleEdgeType = preset.edgeType;
  subtitleEdgeColor = preset.edgeColor;
  subtitleStyleDirty = true;
  applyReceiverOwnedSubtitleStyle();
}

function applySenderSubtitleStyle(message) {
  const appearance = receiverCore.resolveSubtitleAppearance?.(message);
  if (!appearance) {
    return;
  }
  const size = SUBTITLE_SIZE_OPTIONS.find(option => option.sampleClass === appearance.size);
  const preset = SUBTITLE_STYLE_PRESETS.find(option => option.id === appearance.style);
  if (!size || !preset) {
    return;
  }
  subtitleFontScale = size.value;
  applySubtitlePreset(preset);
}

let lastReportedAudioId = -1;
let lastTrackCatalogSignature = '';
let nextAudioPoll = 0;
function confirmedAudioId() {
  try {
    const manager = playerManager.getAudioTracksManager();
    const id = receiverCore.trackIdOrNone(manager.getActiveId?.());
    return id >= 0 ? id : receiverCore.trackIdOrNone(manager.getActiveTrack?.()?.trackId);
  } catch (_) { return -1; }
}
function optionItems(section = menuSection) {
  if (section === 'audio') {
    const activeId = confirmedAudioId();
    const markedId = activeId >= 0 && audioTrackCatalog.some(track => sameTrackId(track.trackId, activeId))
      ? activeId : currentPresentation?.appliedAudioId;
    return audioTrackCatalog.map(track => ({
      id: track.trackId,
      kind: 'audio-track',
      label: track.name || track.language || String(track.trackId),
      selected: markedId >= 0 && sameTrackId(track.trackId, markedId),
    }));
  }
  if (section === 'subtitles') {
    const activeIds = playerManager.getTextTracksManager().getActiveIds();
    const requestedSubtitleId = Number(currentPresentation?.selectedSubtitleId);
    const selectedSubtitleIds = activeIds.length > 0
      ? activeIds
      : (Number.isFinite(requestedSubtitleId) && requestedSubtitleId >= 0
        ? [requestedSubtitleId]
        : []);
    return [
      {
        id: -1,
        kind: 'subtitle-track',
        label: translate('off'),
        selected: selectedSubtitleIds.length === 0,
      },
      ...subtitleTrackCatalog.map(track => ({
        id: track.trackId,
        kind: 'subtitle-track',
        label: track.name || track.language || String(track.trackId),
        selected: selectedSubtitleIds
          .some(activeId => sameTrackId(activeId, track.trackId)),
      })),
      {
        id: 'subtitle-styling',
        kind: 'subtitle-styling',
        label: translate('subtitleStyling'),
        icon: 'assets/player/settings_icon.svg',
      },
    ];
  }
  if (section === 'subtitle-style') {
    return [
      {
        id: 'subtitle-size-heading',
        kind: 'heading',
        label: translate('subtitleSize'),
        selectable: false,
      },
      ...SUBTITLE_SIZE_OPTIONS.map(option => ({
        id: `subtitle-size-${option.value}`,
        kind: 'subtitle-size',
        value: option.value,
        sampleClass: `size-${option.sampleClass}`,
        label: translate(option.labelKey),
        selected: Math.abs(subtitleFontScale - option.value) < 0.01,
      })),
      {
        id: 'subtitle-style-heading',
        kind: 'heading',
        label: translate('subtitleStyle'),
        selectable: false,
      },
      ...SUBTITLE_STYLE_PRESETS.map(option => ({
        id: `subtitle-preset-${option.id}`,
        kind: 'subtitle-preset',
        preset: option,
        sampleClass: option.sampleClass,
        label: translate(option.labelKey),
        selected: subtitlePresetIsSelected(option),
      })),
    ];
  }
  return (currentPresentation?.qualityOptions || []).map(option => ({
    id: option.maxHeight,
    kind: 'quality',
    label: option.maxHeight < 0 ? translate('auto') : option.label,
    selected: option.maxHeight === currentPresentation.maxHeight
      || (option.maxHeight < 0 && currentPresentation.maxHeight < 0),
  }));
}

function isSelectableOption(item) {
  return Boolean(item && item.selectable !== false && item.kind !== 'heading');
}

function nearestSelectableIndex(items, index, direction = 1) {
  if (items.length === 0) {
    return 0;
  }
  let next = Math.max(0, Math.min(items.length - 1, index));
  for (let attempts = 0; attempts < items.length; attempts += 1) {
    if (isSelectableOption(items[next])) {
      return next;
    }
    next = (next + direction + items.length) % items.length;
  }
  return 0;
}

function renderOptions() {
  const items = optionItems();
  menuSelection = Math.max(0, Math.min(menuSelection, Math.max(0, items.length - 1)));
  const title = translate(menuSection === 'subtitle-style' ? 'subtitleStyling' : menuSection);
  const renderKey = JSON.stringify({
    section: menuSection,
    title,
    items: items.map(item => ({
      id: item.id,
      kind: item.kind,
      label: item.label,
      selected: item.selected,
      sampleClass: item.sampleClass,
      icon: item.icon,
    })),
  });
  if (renderKey === optionsRenderKey) {
    updateOptionsFocus();
    return;
  }
  optionsRenderKey = renderKey;
  if (optionsTitleElement) {
    optionsTitleElement.textContent = title;
  }
  if (optionsListElement) {
    optionsListElement.textContent = '';
    if (optionsFooterElement) {
      optionsFooterElement.textContent = '';
      optionsFooterElement.classList.remove('visible');
    }
    optionsElement?.classList.remove('has-footer');
    items.forEach((item, index) => {
      const row = document.createElement('div');
      if (item.kind === 'heading') {
        row.className = 'receiver-option-row group';
        const heading = document.createElement('span');
        heading.className = 'receiver-option-label';
        heading.textContent = item.label;
        row.appendChild(heading);
        optionsListElement.appendChild(row);
        return;
      }
      row.className = [
        'receiver-option-row',
        item.kind === 'subtitle-styling' ? 'action' : '',
        menuFocusArea === 'list' && index === menuSelection ? 'focused' : '',
        item.selected ? 'active' : '',
      ].filter(Boolean).join(' ');
      row.dataset.optionIndex = String(index);
      if (item.icon) {
        const icon = document.createElement('img');
        icon.className = 'receiver-option-icon';
        icon.src = item.icon;
        icon.alt = '';
        row.appendChild(icon);
      }
      if (item.swatch) {
        const swatch = document.createElement('span');
        swatch.className = 'receiver-option-swatch';
        swatch.style.background = item.swatch.slice(0, 7);
        row.appendChild(swatch);
      }
      if (item.sampleClass) {
        const sample = document.createElement('span');
        sample.className = `receiver-option-sample ${item.sampleClass}`;
        sample.textContent = 'Aa';
        row.appendChild(sample);
      }
      const label = document.createElement('span');
      label.className = 'receiver-option-label';
      label.textContent = item.label;
      row.append(label);
      if (item.kind === 'subtitle-styling' && optionsFooterElement) {
        optionsFooterElement.appendChild(row);
        optionsFooterElement.classList.add('visible');
        optionsElement?.classList.add('has-footer');
      } else {
        optionsListElement.appendChild(row);
      }
    });
    requestAnimationFrame(updateOptionsFocus);
  }
}

function updateOptionsFocus() {
  optionsCloseElement?.classList.toggle('focused', menuFocusArea === 'close');
  const focusedRow = optionsElement?.querySelector(
    `.receiver-option-row[data-option-index="${menuSelection}"]`);
  optionsElement?.querySelectorAll('.receiver-option-row[data-option-index]')
    .forEach(row => row.classList.toggle(
      'focused',
      menuFocusArea === 'list' && row === focusedRow));
  focusedRow?.scrollIntoView({block: 'nearest'});
}

function showOptions(section = menuSection) {
  if (playbackEnded || !usesCustomControls() || !hasOptionsForSection(section)) {
    return false;
  }
  menuSection = section;
  menuReturnControl = section === 'subtitle-style' ? 'subtitles' : section;
  menuFocusArea = 'list';
  updateControlLabels();
  if (section === 'subtitles' || section === 'subtitle-style') {
    syncSubtitleStyleState();
  }
  const items = optionItems();
  const selectedIndex = items.findIndex(item => item.selected);
  menuSelection = nearestSelectableIndex(items, selectedIndex >= 0 ? selectedIndex : 0);
  renderOptions();
  controlsTimer = clearTimer(controlsTimer);
  hideSeekPreview();
  setLayerVisible(pauseElement, false);
  setSubtitlesLifted(false);
  optionsElement?.classList.add('visible');
  optionsElement?.setAttribute('aria-hidden', 'false');
  return true;
}

function hideOptions() {
  optionsElement?.classList.remove('visible');
  optionsElement?.setAttribute('aria-hidden', 'true');
  menuFocusArea = 'list';
  optionsRenderKey = '';
}

function hasOptionsForSection(section) {
  if (section === 'audio') {
    return audioTrackCatalog.length > 1;
  }
  if (section === 'subtitles' || section === 'subtitle-style') {
    return subtitleTrackCatalog.length > 0;
  }
  if (section === 'quality') {
    return hasMultipleQualityOptions();
  }
  return false;
}

function showSubtitleStyleOptions() {
  menuSection = 'subtitle-style';
  menuReturnControl = 'subtitles';
  menuFocusArea = 'list';
  syncSubtitleStyleState();
  const items = optionItems();
  const selectedIndex = items.findIndex(item => item.selected);
  menuSelection = nearestSelectableIndex(items, selectedIndex >= 0 ? selectedIndex : 0);
  renderOptions();
}

function returnToSubtitleTrackOptions() {
  menuSection = 'subtitles';
  menuReturnControl = 'subtitles';
  menuFocusArea = 'list';
  const items = optionItems();
  const stylingIndex = items.findIndex(item => item.kind === 'subtitle-styling');
  menuSelection = nearestSelectableIndex(items, stylingIndex >= 0 ? stylingIndex : 0);
  renderOptions();
}

function closeOptionsAndRestoreFocus(control = menuReturnControl, autoHide = true) {
  hideOptions();
  showPause(autoHide);
  setControlsFocus('actions', CONTROL_ORDER.indexOf(control));
}

function restorePendingControlAfterLoad(force = false) {
  if (!pendingControlAfterLoad || !currentPresentation) {
    return false;
  }
  if (pendingControlAfterLoad.contentKey !== currentPresentation.contentKey
      || Date.now() > pendingControlAfterLoad.expiresAt) {
    pendingControlAfterLoad = null;
    return false;
  }
  if (!pendingControlAfterLoad.loadObserved) {
    return false;
  }
  const state = playerManager.getPlayerState();
  const ready = state === cast.framework.messages.PlayerState.PLAYING
    || state === cast.framework.messages.PlayerState.PAUSED;
  if (!force && !ready) {
    return false;
  }
  const pending = pendingControlAfterLoad;
  pendingControlAfterLoad = null;
  showControlsOnNextPlayback = false;
  showPause(true);
  const control = controlElementFor(pending.control);
  setControlsFocus(
    'actions',
    CONTROL_ORDER.indexOf(control && !control.hidden ? pending.control : 'play'));
  return true;
}

function showInitialControlsIfReady(force = false) {
  if (!usesCustomControls()) {
    if (controlsUiProfile === CONTROLS_UI_PROFILE.NATIVE) {
      showControlsOnNextPlayback = false;
    }
    return false;
  }
  if (!showControlsOnNextPlayback
      || pendingControlAfterLoad
      || !currentPresentation
      || playbackHasError) {
    return false;
  }
  const state = playerManager.getPlayerState();
  const ready = state === cast.framework.messages.PlayerState.PLAYING
    || state === cast.framework.messages.PlayerState.PAUSED;
  if (!force && !ready) {
    return false;
  }
  showPause(true);
  if (!controlsAreVisible()) {
    return false;
  }
  showControlsOnNextPlayback = false;
  hideEnd();
  return true;
}

function isReplacementLoadActive() {
  return Boolean(
    pendingControlAfterLoad
    && pendingControlAfterLoad.loadObserved
    && currentPresentation
    && pendingControlAfterLoad.contentKey === currentPresentation.contentKey
    && Date.now() <= pendingControlAfterLoad.expiresAt);
}

function isPresentationStartTerminalEvent() {
  return Boolean(
    currentPresentation
    && presentationTerminalGuardUntil > 0
    && Date.now() <= presentationTerminalGuardUntil);
}

function activeTrackSelection() {
  try {
    const audioId = confirmedAudioId();
    const subtitleIds = playerManager.getTextTracksManager().getActiveIds();
    return {
      audioId: receiverCore.trackIdOrNone(audioId),
      subtitleId: Array.isArray(subtitleIds) && subtitleIds.length > 0
        ? Number(subtitleIds[0])
        : -1,
    };
  } catch (_) {
    return {audioId: -1, subtitleId: -1};
  }
}

function notifyTrackSelection() {
  // Notifications can run after a newer sender command. Never write an old
  // snapshot back into the selection used for seek and LOAD restoration.
  sendReceiverMessage({
    type: 'track-selection',
    contentKey: currentPresentation?.contentKey || '',
    loadId: currentPresentation?.loadId ?? null,
    subtitleId: currentPresentation?.selectedSubtitleId ?? -1,
    audioId: confirmedAudioId(),
  });
}

function requestReceiverQuality(height) {
  const p = currentPresentation;
  if (!p?.qualityOptions?.some(option => option.maxHeight === height)) return;
  const now = Date.now();
  const active = receiverQualitySwitch;
  if (active && now <= active.expiresAt && active.contentKey === p.contentKey
      && (active.retryAfter == null || now < active.retryAfter)) {
    // The sender discards a second request while preparing the first LOAD. If
    // it ignores the request/ack, only a new manual press may retry (no loop).
    active.latestHeight = height;
    return;
  }
  if (active && pendingControlAfterLoad === active) pendingControlAfterLoad = null;
  receiverQualitySwitch = null;
  if (height === p.maxHeight) return;
  if (playerManager.trySwitchQuality?.(height, p)) {
    p.maxHeight = height;
    p.locallyAppliedQuality = true;
    updateControlLabels();
    sendReceiverMessage({type:'quality-switched', contentKey:p.contentKey, loadId:p.loadId, maxHeight:height});
    return;
  }
  rememberTrackTimeline();
  const tracks = activeTrackSelection();
  receiverQualitySwitch = pendingControlAfterLoad = {
    control: 'quality', contentKey: p.contentKey, originLoadId: p.loadId,
    maxHeight: height, latestHeight: height, previousHeight: p.maxHeight,
    failedLoads: 0, timeline: heldTrackTimeline(), loadObserved: false,
    expiresAt: now + 60000, retryAfter: now + QUALITY_MANUAL_RETRY_MS,
  };
  const sent = sendReceiverMessage({
    type: 'quality-request', contentKey: p.contentKey, loadId: p.loadId,
    maxHeight: height, positionMs: Math.round(playerManager.getCurrentTimeSec() * 1000),
    audioId: tracks.audioId, subtitleId: tracks.subtitleId,
  });
  if (sent === false) receiverQualitySwitch = pendingControlAfterLoad = null;
}

function observeReceiverQualityLoad(data) {
  const tx = receiverQualitySwitch;
  if (!tx) return;
  const p = currentPresentation;
  const matches = Date.now() <= tx.expiresAt && tx.contentKey === p.contentKey && data.maxHeight === tx.maxHeight;
  if (!matches || data.qualityReplacement !== true
      || !Number.isFinite(p.loadId) || p.loadId === tx.originLoadId) {
    // A new title, an ordinary same-title restart, or a legacy untagged LOAD
    // must not inherit a queued choice from the previous request.
    receiverQualitySwitch = null;
    if (pendingControlAfterLoad === tx && !(matches && data.qualityReplacement === undefined)) pendingControlAfterLoad = null;
    return;
  }
  tx.targetLoadId = p.loadId;
  tx.retryAfter = null; // a real matching LOAD is in flight
  tx.ready = false;
  tx.resent = false;
  p.maxHeight = tx.previousHeight;
}

function confirmLocalQualityLoad() {
  const tx = receiverQualitySwitch;
  if (!tx || tx.ready || !Number.isFinite(tx.targetLoadId) || tx.targetLoadId !== currentPresentation?.loadId) return;
  tx.ready = true;
  tx.retryAfter = Date.now() + QUALITY_MANUAL_RETRY_MS;
  currentPresentation.maxHeight = tx.maxHeight;
  updateControlLabels();
  if (isOptionsVisible() && menuSection === 'quality') renderOptions();
}

function acknowledgeReceiverQuality(message) {
  const tx = receiverQualitySwitch;
  if (!tx?.ready || Date.now() > tx.expiresAt || !currentPresentation
      || tx.contentKey !== message.contentKey || tx.contentKey !== currentPresentation.contentKey
      || tx.targetLoadId !== message.loadId || currentPresentation.loadId !== message.loadId
      || message.maxHeight !== tx.maxHeight || playbackHasError || playbackEnded) return;
  receiverQualitySwitch = null;
  if (pendingControlAfterLoad === tx) restorePendingControlAfterLoad(true);
  if (tx.latestHeight !== tx.maxHeight) requestReceiverQuality(tx.latestHeight);
}

function resendReceiverQualityComplete(senderId) {
  // The sender installs activePlayback after loadMedia resolves. It can miss
  // the initial fallback or reconnect after a change made with the TV remote.
  const p = currentPresentation;
  if (senderId && p?.locallyAppliedQuality && !playbackEnded && !playbackHasError && !playbackStopped) {
    sendReceiverMessage({type:'quality-switched',contentKey:p.contentKey,loadId:p.loadId,maxHeight:p.maxHeight},senderId);
  }
  const tx = receiverQualitySwitch;
  if (!tx?.ready || tx.resent || Date.now() > tx.expiresAt || tx.targetLoadId !== currentPresentation?.loadId) return;
  tx.resent = true;
  sendReceiverMessage({ type: 'load-complete', contentKey: tx.contentKey, loadId: tx.targetLoadId });
}

function applySelectedOption() {
  const item = optionItems()[menuSelection];
  if (!isSelectableOption(item)) {
    return;
  }
  let returnControl = '';
  const generation = controlsGeneration;
  if (item.kind === 'audio-track') {
    rememberTrackTimeline();
    playerManager.getAudioTracksManager().setActiveById(item.id);
    if (currentPresentation) {
      currentPresentation.selectedAudioId = Number(item.id);
      currentPresentation.initialAudioName = '';
      currentPresentation.appliedAudioId = Number(item.id);
      currentPresentation.audioChosenDuringLoad = Boolean(playerManager.isLoadingTracks?.());
    }
    if (confirmedAudioId() === Number(item.id)) {
      notifyTrackSelection();
    } else {
      setTimeout(() => {
        if (generation === controlsGeneration) notifyTrackSelection();
      }, 0);
    }
    returnControl = 'audio';
  } else if (item.kind === 'subtitle-track') {
    rememberTrackTimeline();
    const subtitleId = item.id < 0 ? -1 : Number(item.id);
    if (currentPresentation) {
      currentPresentation.subtitleChosenDuringLoad = Boolean(playerManager.isLoadingTracks?.());
    }
    localSubtitleSelectionGuard.remember(subtitleId, controlsGeneration);
    setActiveSubtitleIds(subtitleId < 0 ? [] : [subtitleId]);
    // The site echoes its desired tracks on each catalog. Publish the choice
    // first so it can acknowledge the new subtitle and release the guard.
    notifyTrackSelection();
    scheduleTrackSelectionRestore();
    returnControl = 'subtitles';
  } else if (item.kind === 'subtitle-size') {
    subtitleFontScale = item.value;
    subtitleStyleDirty = true;
    applyReceiverOwnedSubtitleStyle();
  } else if (item.kind === 'subtitle-preset') {
    applySubtitlePreset(item.preset);
  } else if (item.kind === 'subtitle-styling') {
    showSubtitleStyleOptions();
    return;
  } else if (item.kind === 'quality') {
    requestReceiverQuality(item.id);
    closeOptionsAndRestoreFocus('quality');
    return;
  }
  if (returnControl) {
    closeOptionsAndRestoreFocus(returnControl);
    return;
  }
  renderOptions();
}

function hideError() {
  setLayerVisible(errorElement, false);
}

function showError(code) {
  hideLoader();
  hideTransition();
  hidePause();
  hideSeekPreview();
  displayedErrorCode = code;
  renderErrorText(code);
  setLayerVisible(errorElement, true);
}

function renderErrorText(code) {
  if (errorTitleElement) {
    errorTitleElement.textContent = translate('cannotPlay');
  }
  if (errorMessageElement) {
    errorMessageElement.textContent = translate('tryAgain');
  }
  if (errorCodeElement) {
    errorCodeElement.textContent = `${translate('code')}: ${code}`;
  }
}

function hideEnd() {
  setLayerVisible(endElement, false);
}

function showEnd() {
  showControlsOnNextPlayback = false;
  pendingControlAfterLoad = null;
  resetPresentationLayers(); // Cancel even a pending seek/track restore; don't resume the finished video.
  hideLoader();
  hideTransition();
  hideIdle({immediate: true});
  if (endArtworkElement) {
    endArtworkElement.hidden = !currentPresentation?.artworkUrl;
    if (currentPresentation?.artworkUrl) {
      endArtworkElement.src = currentPresentation.artworkUrl;
    }
  }
  if (endTitleElement) {
    endTitleElement.textContent = (currentPresentation?.isRecording && currentPresentation.programmeTitle)
      || currentPresentation?.title || '';
  }
  if (endEpisodeElement) {
    const episode = currentPresentation?.isSeries ? String(currentPresentation.subtitle || '').trim() : '';
    endEpisodeElement.textContent = episode;
    endEpisodeElement.hidden = !episode;
  }
  if (endMetaElement) {
    endMetaElement.textContent = translate('finished');
  }
  setLayerVisible(endElement, true);
}

function parseVttTime(value) {
  const parts = value.trim().split(':').map(Number);
  if (parts.some(part => !Number.isFinite(part))) {
    return Number.NaN;
  }
  if (parts.length === 3) {
    return (parts[0] * 3600) + (parts[1] * 60) + parts[2];
  }
  if (parts.length === 2) {
    return (parts[0] * 60) + parts[1];
  }
  return parts.length === 1 ? parts[0] : Number.NaN;
}

function parseThumbnailVtt(text, playlistUrl) {
  const cues = [];
  const blocks = String(text || '').replace(/\r/g, '').split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n').map(line => line.trim()).filter(Boolean);
    const timeLineIndex = lines.findIndex(line => line.includes('-->'));
    if (timeLineIndex < 0 || !lines[timeLineIndex + 1]) {
      continue;
    }
    const [startText, endText] = lines[timeLineIndex].split('-->').map(value => value.trim().split(/\s+/)[0]);
    const start = parseVttTime(startText);
    const end = parseVttTime(endText);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      continue;
    }
    const target = lines[timeLineIndex + 1];
    const cropMatch = target.match(/#xywh=(\d+),(\d+),(\d+),(\d+)/i);
    let imageUrl = target.split('#')[0];
    try {
      imageUrl = new URL(imageUrl, playlistUrl).href;
    } catch (_) {
      continue;
    }
    cues.push({
      start,
      end,
      imageUrl: secureMediaUrl(imageUrl),
      crop: cropMatch ? cropMatch.slice(1).map(Number) : null,
    });
  }
  return cues.sort((left, right) => left.start - right.start);
}

function prepareThumbnailCues(playlistUrl, sprite = null) {
  cancelThumbnailPlaylistRequest();
  pendingThumbnailImage = null;
  ++thumbnailRequestId;
  pendingThumbnailPlaylist = playlistUrl || '';
  thumbnailCues = [];
  thumbnailRenderReported = false;
  thumbnailRenderKey = '';
  thumbnailSprite = sprite?.imageUrl && sprite.interval > 0 && sprite.cols > 0 && sprite.rows > 0
    ? sprite
    : null;
  sendReceiverMessage({
    type: 'thumbnail-status',
    state: 'metadata',
    playlist: Boolean(playlistUrl),
    sprite: Boolean(thumbnailSprite),
    cueCount: 0,
  });
}

function cancelThumbnailPlaylistRequest() {
  if (!thumbnailPlaylistRequest) return;
  const {controller,timer} = thumbnailPlaylistRequest;
  thumbnailPlaylistRequest = null;
  clearTimeout(timer);
  controller.abort();
}

async function loadPendingThumbnailCues() {
  const playlistUrl = pendingThumbnailPlaylist;
  if (!playlistUrl) return;
  pendingThumbnailPlaylist = '';
  const requestId = thumbnailRequestId;
  const controller = new AbortController();
  const request = {controller,timer:setTimeout(()=>controller.abort(), 5000)};
  thumbnailPlaylistRequest = request;
  try {
    const response = await fetch(playlistUrl, {credentials: 'omit', signal:controller.signal});
    if (controller.signal.aborted || requestId !== thumbnailRequestId) return;
    if (!response.ok) {
      if (requestId !== thumbnailRequestId) {
        return;
      }
      sendReceiverMessage({
        type: 'thumbnail-status',
        state: 'playlist-error',
        playlist: true,
        sprite: Boolean(thumbnailSprite),
        cueCount: 0,
      });
      return;
    }
    const body = await receiverCore.readPreviewPlaylist(response, controller.signal);
    if (!controller.signal.aborted && requestId === thumbnailRequestId) {
      const {cues, sprite} = receiverCore.parseThumbnailManifest(body, response.url || playlistUrl, parseThumbnailVtt);
      thumbnailCues = cues;
      if (sprite) thumbnailSprite = sprite;
      if (Number.isFinite(previewSeekPosition)) showSeekPreview(previewSeekPosition, false, null, true);
      sendReceiverMessage({
        type: 'thumbnail-status',
        state: 'ready',
        playlist: true,
        sprite: Boolean(thumbnailSprite),
        cueCount: cues.length,
      });
    }
  } catch (_) {
    if (requestId !== thumbnailRequestId) {
      return;
    }
    sendReceiverMessage({
      type: 'thumbnail-status',
      state: 'playlist-error',
      playlist: true,
      sprite: Boolean(thumbnailSprite),
      cueCount: 0,
    });
    // A missing thumbnail preview must not affect playback.
  } finally {
    clearTimeout(request.timer);
    if (thumbnailPlaylistRequest === request) thumbnailPlaylistRequest = null;
  }
}

function thumbnailCueAt(positionSeconds) {
  const image = window.recordingPreviewAt?.(positionSeconds);
  if (image) return image;
  let low = 0;
  let high = thumbnailCues.length - 1;
  let cue = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const candidate = thumbnailCues[middle];
    if (positionSeconds < candidate.start) {
      high = middle - 1;
    } else if (positionSeconds >= candidate.end) {
      low = middle + 1;
    } else {
      cue = candidate;
      break;
    }
  }
  if (cue || !thumbnailSprite) {
    return cue;
  }
  const index = Math.max(0, Math.floor(positionSeconds / thumbnailSprite.interval));
  const totalFrames = thumbnailSprite.cols * thumbnailSprite.rows;
  const frame = Math.min(index, totalFrames - 1);
  return {
    start: frame * thumbnailSprite.interval,
    end: (frame + 1) * thumbnailSprite.interval,
    imageUrl: thumbnailSprite.imageUrl,
    spriteFrame: frame,
  };
}

function applyThumbnailCrop(cue) {
  let crop = cue.crop;
  if (!crop && Number.isFinite(cue.spriteFrame) && thumbnailSprite) {
    const frameWidth = seekImageElement.naturalWidth / thumbnailSprite.cols;
    const frameHeight = seekImageElement.naturalHeight / thumbnailSprite.rows;
    const column = cue.spriteFrame % thumbnailSprite.cols;
    const row = Math.floor(cue.spriteFrame / thumbnailSprite.cols);
    crop = [column * frameWidth, row * frameHeight, frameWidth, frameHeight];
  }
  crop = crop || [0, 0, seekImageElement.naturalWidth, seekImageElement.naturalHeight];
  const [x, y, width, height] = crop;
  if (!width || !height) {
    seekFrameElement.hidden = true;
    seekImageElement.style.display = 'none';
    return false;
  }
  const scale = Math.min(SEEK_PREVIEW_WIDTH / width, SEEK_PREVIEW_HEIGHT / height);
  seekFrameElement.style.width = `${Math.round(width * scale)}px`;
  seekFrameElement.style.height = `${Math.round(height * scale)}px`;
  seekImageElement.style.width = `${Math.round(seekImageElement.naturalWidth * scale)}px`;
  seekImageElement.style.height = `${Math.round(seekImageElement.naturalHeight * scale)}px`;
  seekImageElement.style.left = `${Math.round(-x * scale)}px`;
  seekImageElement.style.top = `${Math.round(-y * scale)}px`;
  seekImageElement.style.display = 'block';
  seekFrameElement.hidden = false;
  if (!thumbnailRenderReported) {
    thumbnailRenderReported = true;
    sendReceiverMessage({
      type: 'thumbnail-status',
      state: 'rendered',
      playlist: thumbnailCues.length > 0,
      sprite: Boolean(thumbnailSprite),
      cueCount: thumbnailCues.length,
    });
  }
  return true;
}

function renderThumbnailCue(cue) {
  if (!currentPresentation?.isRecording) return renderStandardThumbnailCue(cue);
  if (!seekImageElement || !seekFrameElement) return false;
  const visible = Boolean(thumbnailRenderKey) && !seekFrameElement.hidden;
  if (!cue?.imageUrl) {
    pendingThumbnailImage = null;
    return visible;
  }
  const cropKey = Array.isArray(cue.crop) ? cue.crop.join(',') : cue.spriteFrame;
  const key = cue.imageUrl + '|' + (cropKey ?? 'full');
  if (seekImageElement.dataset.sourceUrl === cue.imageUrl && seekImageElement.complete && seekImageElement.naturalWidth) {
    pendingThumbnailImage = null;
    if (visible && thumbnailRenderKey === key) return true;
    thumbnailRenderKey = key;
    return applyThumbnailCrop(cue);
  }
  if (pendingThumbnailImage?.url === cue.imageUrl) {
    Object.assign(pendingThumbnailImage, {cue, key});
    return visible;
  }
  const request = {url:cue.imageUrl, cue, key, generation:thumbnailRequestId};
  pendingThumbnailImage = request;
  const image = new Image();
  image.id = 'receiver-seek-image';
  image.alt = '';
  image.dataset.sourceUrl = cue.imageUrl;
  image.onload = async () => {
    try { await image.decode?.(); } catch (_) { /* A loaded JPEG may still be drawable. */ }
    if (pendingThumbnailImage !== request || request.generation !== thumbnailRequestId) return;
    pendingThumbnailImage = null;
    if (!Number.isFinite(previewSeekPosition) || !image.naturalWidth) return;
    seekImageElement.replaceWith(image);
    seekImageElement = image;
    thumbnailRenderKey = request.key;
    applyThumbnailCrop(request.cue);
    showSeekPreview(previewSeekPosition, false, null, true);
  };
  image.onerror = () => {
    if (pendingThumbnailImage !== request || request.generation !== thumbnailRequestId) return;
    pendingThumbnailImage = null;
    if (!thumbnailRenderReported) {
      thumbnailRenderReported = true;
      sendReceiverMessage({type:'thumbnail-status',state:'image-error',playlist:thumbnailCues.length > 0,
        sprite:Boolean(thumbnailSprite),cueCount:thumbnailCues.length});
    }
  };
  image.src = cue.imageUrl;
  return visible;
}

function renderStandardThumbnailCue(cue) {
  if (!seekImageElement || !seekFrameElement) {
    return false;
  }
  if (!cue?.imageUrl) {
    thumbnailRenderKey = '';
    seekFrameElement.hidden = true;
    seekImageElement.style.display = 'none';
    return false;
  }
  const cropKey = Array.isArray(cue.crop) ? cue.crop.join(',') : cue.spriteFrame;
  const renderKey = `${cue.imageUrl}|${cropKey ?? 'full'}`;
  if (thumbnailRenderKey === renderKey && seekImageElement.style.display !== 'none') {
    return true;
  }
  thumbnailRenderKey = renderKey;
  seekFrameElement.hidden = true;
  seekImageElement.style.display = 'none';
  seekImageElement.onload = () => {
    if (thumbnailRenderKey !== renderKey || !applyThumbnailCrop(cue)) {
      return;
    }
    // The time label is meaningful only together with an actual preview frame.
    if (Number.isFinite(previewSeekPosition)) {
      showSeekPreview(previewSeekPosition, false, null, true);
    }
  };
  seekImageElement.onerror = () => {
    if (thumbnailRenderKey !== renderKey) {
      return;
    }
    thumbnailRenderKey = '';
    seekFrameElement.hidden = true;
    seekImageElement.style.display = 'none';
    seekPreviewElement?.classList.remove('visible');
    if (!thumbnailRenderReported) {
      thumbnailRenderReported = true;
      sendReceiverMessage({
        type: 'thumbnail-status',
        state: 'image-error',
        playlist: thumbnailCues.length > 0,
        sprite: Boolean(thumbnailSprite),
        cueCount: thumbnailCues.length,
      });
    }
  };
  if (seekImageElement.dataset.sourceUrl === cue.imageUrl
      && seekImageElement.complete && seekImageElement.naturalWidth > 0) {
    return applyThumbnailCrop(cue);
  }
  seekImageElement.dataset.sourceUrl = cue.imageUrl;
  seekImageElement.src = cue.imageUrl;
  return false;
}

function showSeekPreview(positionSeconds, autoHide = false, rangeOverride = null, refreshOnly = false) {
  if (playbackEnded || !usesCustomControls()) {
    return;
  }
  void loadPendingThumbnailCues();
  if (isOptionsVisible()) {
    hideOptions();
    showPause(true);
  }
  const position = Math.max(0, Number(positionSeconds) || 0);
  previewSeekPosition = position;
  if (!refreshOnly) {
    seekPreviewTimer = clearTimer(seekPreviewTimer);
    if (autoHide && scrubHoldTimer === null) seekPreviewTimer = setTimeout(hideSeekPreview, 1300);
  }
  const range = rangeOverride || receiverSeekWindow();
  updatePauseProgress(position, range);
  if (seekTimeElement) {
    seekTimeElement.textContent = formatTimelineTime(position);
  }
  const hasThumbnail = renderThumbnailCue(thumbnailCueAt(position));
  if (seekPreviewElement) {
    if (!hasThumbnail) {
      seekPreviewElement.classList.remove('visible');
      return;
    }
    if (range) {
      const ratio = Math.max(0, Math.min(1, (position - range.start) / (range.end - range.start)));
      const timelineBounds = timelineBoundsCache;
      if (timelineBounds?.width > 0) {
        const previewHalfWidth = (SEEK_PREVIEW_WIDTH / 2) + 12;
        const timelineX = timelineBounds.left + (timelineBounds.width * ratio);
        const clampedX = Math.max(
          previewHalfWidth,
          Math.min(window.innerWidth - previewHalfWidth, timelineX));
        seekPreviewElement.style.left = `${clampedX}px`;
      } else {
        seekPreviewElement.style.left = `${Math.max(10, Math.min(90, ratio * 100))}%`;
      }
    } else {
      seekPreviewElement.style.left = '50%';
    }
    seekPreviewElement.classList.add('visible');
  }
}

function hideSeekPreview() {
  pendingThumbnailImage = null;
  if (currentPresentation?.isRecording) thumbnailRenderKey = '';
  seekPreviewTimer = clearTimer(seekPreviewTimer);
  if (seekPreviewFrame !== null) {
    cancelAnimationFrame(seekPreviewFrame);
    seekPreviewFrame = null;
  }
  previewSeekPosition = null;
  if (seekPreviewElement) {
    seekPreviewElement.classList.remove('visible');
  }
  if (usesCustomControls() && controlsAreVisible()) {
    updatePauseProgress();
  }
}

function resetPresentationLayers(keepQualityBar = false) {
  clearRecordingBoundarySeek();
  if (currentPresentation) delete currentPresentation.boundaryStartFromEndMs;
  scrubPause.reset();
  scrubSenderId = null;
  scrubReleaseTimer = clearTimer(scrubReleaseTimer);
  senderSeekObserved = false;
  scrubHoldTimer = clearTimer(scrubHoldTimer);
  pendingSeek = null;
  previewSeekPosition = null;
  if (seekPreviewFrame !== null) {
    cancelAnimationFrame(seekPreviewFrame);
    seekPreviewFrame = null;
  }
  seekCommitTimer = clearTimer(seekCommitTimer);
  senderSeekPreviewTimer = clearTimer(senderSeekPreviewTimer);
  seekSettleTimer = clearTimer(seekSettleTimer);
  seekResetTimer = clearTimer(seekResetTimer);
  cancelSubtitleStyleRestore();
  cancelTrackSelectionRestore();
  seekRepeatCount = 0;
  timelineBoundsCache = null;
  pausePresentationRenderKey = '';
  controlAvailabilityRenderKey = '';
  pauseProgressRenderKey = '';
  optionsRenderKey = '';
  if (pauseProgressRenderFrame !== null) {
    cancelAnimationFrame(pauseProgressRenderFrame);
    pauseProgressRenderFrame = null;
  }
  pauseTimelineElement?.classList.remove('scrubbing');
  hideError();
  hideEnd();
  hideNativeMetadataHeader();
  if (keepQualityBar) {
    closeOptionsAndRestoreFocus('quality', false);
  } else {
    hidePause();
  }
  hideSeekPreview();
  hideReceiverStatus();
}

function showLoader(label = translate('loading')) {
  // The official CAF overlay owns the loading state on native-control devices.
  if (playbackEnded || controlsUiProfile === CONTROLS_UI_PROFILE.NATIVE) {
    return;
  }
  if (loaderLabelElement && loaderLabelElement.textContent !== label) {
    loaderLabelElement.textContent = label;
  }
  if (!loaderElement || loaderElement.classList.contains('visible')
      || loaderDelayTimer !== null) {
    return;
  }
  loaderDelayTimer = setTimeout(() => {
    loaderDelayTimer = null;
    syncLoaderIdleLayout();
    loaderElement.classList.add('visible');
  }, LOADER_DELAY_MS);
}

function hideLoader() {
  loaderDelayTimer = clearTimer(loaderDelayTimer);
  if (loaderElement) {
    loaderElement.classList.remove('visible', 'with-idle-logo');
  }
}

function syncLoaderIdleLayout() {
  if (!loaderElement) {
    return;
  }
  loaderElement.classList.toggle(
      'with-idle-logo',
      Boolean(idleElement?.classList.contains('visible')),
  );
}

function showIdle() {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (idleHideTimer !== null) {
    clearTimeout(idleHideTimer);
    idleHideTimer = null;
  }
  idleVisibleSince = 0;
  idleHideRequested = false;
  hideTransition();
  hidePause();
  hideSeekPreview();
  hideEnd();
  if (idleElement) {
    if (idleRevealFrame !== null) {
      cancelAnimationFrame(idleRevealFrame);
      idleRevealFrame = null;
    }

    // Do not add the visible state in the same render frame as receiver start.
    // CAF otherwise paints the logo at full opacity and skips the fade-in.
    idleElement.classList.remove('visible');
    idleElement.hidden = false;
    void idleElement.offsetWidth;
    idleRevealFrame = requestAnimationFrame(() => {
      idleRevealFrame = requestAnimationFrame(() => {
        idleRevealFrame = null;
        idleElement.classList.add('visible');
        syncLoaderIdleLayout();
        idleVisibleSince = Date.now();
        if (idleHideRequested) {
          idleHideRequested = false;
          hideIdle();
        }
      });
    });
  }
}

function enterStoppedState() {
  if (playbackStopped && !currentPresentation) return;
  receiverQualitySwitch = null;
  cancelThumbnailPlaylistRequest();
  pendingThumbnailPlaylist = '';
  ++thumbnailRequestId;
  playbackStopped = true;
  playbackEnded = false;
  presentationTerminalGuardUntil = 0;
  pendingControlAfterLoad = null;
  currentPresentation = null;
  requestedPlaybackRate = 1;
  receiverPictureMode = 'fit';
  observeReceiverVideo(null);
  hideLoader();
  resetPresentationLayers();
  showIdle();
  sendReceiverMessage({
    type: 'controls-status',
    state: 'hidden',
    reason: 'stop',
  });
}

function stopPlaybackFromRemote() {
  if (playbackStopped && !currentPresentation) return;
  const generation = controlsGeneration;
  // CAF resets its clock during stop; take the handoff position beforehand.
  if (currentPresentation && !currentPresentation.isLive) {
    const position = playerManager.getCurrentTimeSec();
    if (Number.isFinite(position) && position >= 0) sendReceiverMessage({
      type: 'return-position',
      contentKey: currentPresentation.contentKey,
      loadId: currentPresentation.loadId,
      positionMs: Math.round(position * 1000),
    });
  }
  enterStoppedState();
  try {
    playerManager.stop();
  } catch (error) {
    console.warn('[SWEET Receiver] Cannot stop playback');
  }
  closeAfterRemoteStop = setTimeout(() => {
    closeAfterRemoteStop = null;
    if (generation !== controlsGeneration || !playbackStopped || currentPresentation) return;
    try {
      context.stop();
    } catch (error) {
      console.warn('[SWEET Receiver] Cannot close receiver');
    }
  }, 120);
}

function hideIdle({immediate = false} = {}) {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (!idleElement) {
    return;
  }

  const hide = () => {
    if (idleRevealFrame !== null) {
      cancelAnimationFrame(idleRevealFrame);
      idleRevealFrame = null;
    }
    idleHideTimer = null;
    idleVisibleSince = 0;
    idleHideRequested = false;
    idleElement.classList.remove('visible');
    // Keep the loader hidden until the idle-logo fade has completely finished.
    setTimeout(syncLoaderIdleLayout, 430);
  };

  if (immediate) {
    if (idleHideTimer !== null) {
      clearTimeout(idleHideTimer);
      idleHideTimer = null;
    }
    hide();
    return;
  }

  if (idleRevealFrame !== null
      || !idleElement.classList.contains('visible')
      || idleVisibleSince === 0) {
    idleHideRequested = true;
    return;
  }

  const remaining = IDLE_MIN_VISIBLE_MS - (Date.now() - idleVisibleSince);
  if (remaining <= 0) {
    hide();
    return;
  }

  if (idleHideTimer !== null) {
    clearTimeout(idleHideTimer);
  }
  idleHideTimer = setTimeout(hide, remaining);
}

function scheduleIdle() {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
  }
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (!playbackHasError) {
      hideLoader();
      hideReceiverStatus();
      showIdle();
    }
  }, 450);
}

function toTrackPayload(track) {
  return {
    id: track.trackId,
    name: track.name || '',
    language: track.language || '',
  };
}

function sendTrackCatalog(onlyIfChanged = false) {
  try {
    if (!currentPresentation || playerManager.isLoadingTracks?.()) return;
    audioTrackCatalog = playerManager.getAudioTracksManager().getTracks();
    subtitleTrackCatalog = playerManager.getTextTracksManager().getTracks();
    const audioTracks = audioTrackCatalog.map(toTrackPayload);
    const subtitleTracks = subtitleTrackCatalog.map(toTrackPayload);
    const activeTracks = activeTrackSelection();
    const requestedSubtitleId = Number(currentPresentation?.selectedSubtitleId);
    const reportedAudioId = confirmedAudioId();
    lastReportedAudioId = reportedAudioId;
    const reportedSubtitleId = activeTracks.subtitleId >= 0
      ? activeTracks.subtitleId
      : (Number.isFinite(requestedSubtitleId) && requestedSubtitleId >= 0
          && subtitleTrackCatalog.some(
            track => sameTrackId(track.trackId, requestedSubtitleId))
        ? requestedSubtitleId
        : -1);
    const signature = JSON.stringify([controlsGeneration, audioTracks, subtitleTracks, reportedAudioId, reportedSubtitleId]);
    if (onlyIfChanged && signature === lastTrackCatalogSignature) return;
    lastTrackCatalogSignature = signature;
    updateControlAvailability();
    updateControlLabels();
    if (isOptionsVisible()
        && (menuSection === 'audio'
          || menuSection === 'subtitles'
          || menuSection === 'subtitle-style')) {
      renderOptions();
    }
    sendReceiverMessage({
      type: 'tracks',
      contentKey: currentPresentation?.contentKey || '',
      loadId: currentPresentation?.loadId ?? null,
      audio: audioTracks,
      subtitles: subtitleTracks,
      audioId: reportedAudioId,
      subtitleId: reportedSubtitleId,
    });
  } catch (error) {
    console.warn('[SWEET Receiver] Track catalog is not ready');
  }
}

function cancelTrackSelectionRestore() {
  trackRestoreTimer = clearTimer(trackRestoreTimer);
  trackRestoreToken += 1;
}

function restoreRequestedTrackSelection() {
  if (!currentPresentation) {
    return true;
  }
  if (playerManager.isLoadingTracks?.()) return false;
  try {
    const audioManager = playerManager.getAudioTracksManager();
    const textManager = playerManager.getTextTracksManager();
    let ready = true;
    let requestedAudioId = Number(currentPresentation.selectedAudioId);
    if (currentPresentation.initialAudioName) {
      const name = currentPresentation.initialAudioName.toLowerCase();
      const matches = audioManager.getTracks().filter(track => track.name?.trim().toLowerCase() === name);
      if (matches.length === 1) {
        requestedAudioId = receiverCore.trackIdOrNone(matches[0].trackId);
      } else if (!matches.some(track => sameTrackId(track.trackId, requestedAudioId))) {
        // Web and CAF IDs are not necessarily in the same namespace.
        requestedAudioId = -1;
        ready = false;
      }
    }
    if (!currentPresentation.initialAudioName && requestedAudioId < 0) {
      const tracks = audioManager.getTracks();
      const activeId = confirmedAudioId();
      // When casting before the local player starts it may not have a track
      // list yet. Keep CAF's active track, otherwise apply the site's first-row default.
      requestedAudioId = tracks.some(track => sameTrackId(track.trackId, activeId))
        ? activeId : receiverCore.trackIdOrNone(tracks[0]?.trackId);
      if (requestedAudioId < 0) ready = false;
    }
    const requestedSubtitleId = Number(currentPresentation.selectedSubtitleId);

    if (Number.isFinite(requestedAudioId) && requestedAudioId >= 0) {
      if (audioManager.getTrackById(requestedAudioId)) {
        if (confirmedAudioId() !== requestedAudioId) {
          audioManager.setActiveById(requestedAudioId);
        }
        currentPresentation.appliedAudioId = requestedAudioId;
        currentPresentation.selectedAudioId = requestedAudioId;
        currentPresentation.initialAudioName = '';
      } else {
        ready = false;
      }
    }

    const activeSubtitleIds = textManager.getActiveIds();
    if (Number.isFinite(requestedSubtitleId) && requestedSubtitleId >= 0) {
      if (textManager.getTrackById(requestedSubtitleId)) {
        if (!activeSubtitleIds.some(id => sameTrackId(id, requestedSubtitleId))) {
          setActiveSubtitleIds([requestedSubtitleId]);
        } else {
          scheduleSubtitleStyleRestore([requestedSubtitleId]);
        }
      } else {
        // Do not disable the currently active subtitle while CAF is still
        // rebuilding its track managers after seek or replacement LOAD.
        ready = false;
      }
    } else if (activeSubtitleIds.length > 0) {
      setActiveSubtitleIds([]);
    }
    return ready;
  } catch (error) {
    console.warn('[SWEET Receiver] Requested tracks are not ready');
    return false;
  }
}

function scheduleTrackSelectionRestore() {
  cancelTrackSelectionRestore();
  if (!currentPresentation) {
    return;
  }
  const token = trackRestoreToken;
  let attempt = 0;
  const restore = () => {
    trackRestoreTimer = null;
    if (token !== trackRestoreToken || !currentPresentation) {
      return;
    }
    const ready = restoreRequestedTrackSelection();
    if (ready) {
      sendTrackCatalog();
      return;
    }
    attempt += 1;
    if (attempt < TRACK_RESTORE_RETRY_DELAYS_MS.length) {
      trackRestoreTimer = setTimeout(
        restore,
        TRACK_RESTORE_RETRY_DELAYS_MS[attempt]);
    }
  };
  trackRestoreTimer = setTimeout(
    restore,
    TRACK_RESTORE_RETRY_DELAYS_MS[attempt]);
}

function applyTrackSelection(message) {
  rememberTrackTimeline();
  if (hasOwn(message, 'audioId')) {
    const audioId = receiverCore.trackIdOrNone(message.audioId);
    if (audioId >= 0) {
      playerManager.getAudioTracksManager().setActiveById(audioId);
      if (currentPresentation) {
        currentPresentation.selectedAudioId = audioId;
        currentPresentation.appliedAudioId = audioId;
        currentPresentation.initialAudioName = '';
        currentPresentation.audioChosenDuringLoad = Boolean(playerManager.isLoadingTracks?.());
      }
    }
  }
  if (hasOwn(message, 'subtitleId')) {
    const normalizedSubtitleId = receiverCore.trackIdOrNone(message.subtitleId);
    if (localSubtitleSelectionGuard.shouldIgnore(normalizedSubtitleId, controlsGeneration)) {
      console.info(
        '[SWEET Receiver] Ignoring stale sender subtitle selection',
        normalizedSubtitleId);
    } else {
      if (currentPresentation) {
        currentPresentation.subtitleChosenDuringLoad = Boolean(playerManager.isLoadingTracks?.());
      }
      setActiveSubtitleIds(normalizedSubtitleId >= 0 ? [normalizedSubtitleId] : []);
    }
  }
  updateControlAvailability();
  updateControlLabels();
  if (isOptionsVisible()) {
    renderOptions();
  }
  notifyTrackSelection();
}

function applyQualityCatalog(message) {
  if (!currentPresentation) {
    return;
  }
  const contentKey = String(message?.contentKey || '');
  if (contentKey && contentKey !== currentPresentation.contentKey) {
    return;
  }
  if (message.loadId != null && message.loadId !== currentPresentation.loadId) return;
  const qualityOptions = normalizedQualityOptions(message?.options);
  if (qualityOptions.length === 0) {
    return;
  }
  currentPresentation.qualityOptions = qualityOptions;
  // The old load may still publish its Auto selection while the sender is
  // preparing the requested replacement. Keep its catalog, not its selection.
  const awaitingLocalLoad = receiverQualitySwitch && !receiverQualitySwitch.ready
    && receiverQualitySwitch.targetLoadId === currentPresentation.loadId;
  if (hasOwn(message, 'maxHeight') && !currentPresentation.locallyAppliedQuality && !awaitingLocalLoad && !(pendingControlAfterLoad?.control === 'quality'
      && Date.now() <= pendingControlAfterLoad.expiresAt)) {
    currentPresentation.maxHeight = normalizedMaxHeight(message.maxHeight);
  }
  updateControlAvailability();
  updateControlLabels();
  if (isOptionsVisible() && menuSection === 'quality') {
    renderOptions();
  }
}

function messageMatchesCurrentContent(message) {
  return receiverCore.messageMatchesPlayback(message, currentPresentation);
}

function receiverVideo() {
  return receiverCore.findReceiverVideo(playerElement);
}

function getReceiverPlaybackRates() { return RECEIVER_PLAYBACK_RATES; }
function getReceiverPictureModes() { return RECEIVER_PICTURE_MODES; }
function getReceiverPictureMode() { return receiverPictureMode; }
function getReceiverPlaybackRate() {
  const rate = receiverVideo()?.playbackRate;
  return receiverCore.resolveRequestedRate(currentPresentation,
    Number.isFinite(rate) && rate >= 0.25 && rate <= 2 ? rate : requestedPlaybackRate);
}
function canChangeReceiverPlaybackRate() {
  return receiverCore.allowsPlaybackRate(currentPresentation) && Boolean(receiverVideo());
}
function canChangeReceiverPictureMode() {
  return Boolean(currentPresentation && receiverVideo());
}

function reportPlaybackRate(event) {
  if (!currentPresentation || !receiverVideo()) return;
  if (event?.type === 'ratechange' && receiverVideo().readyState === 0) return;
  updateControlLabels();
  sendReceiverMessage({
    type: 'playback-rate-changed',
    contentKey: currentPresentation?.contentKey || '',
    loadId: currentPresentation?.loadId ?? null,
    playbackRate: getReceiverPlaybackRate(),
  });
}

function applyRequestedPlaybackRate() {
  const media = receiverVideo();
  if (!media || !currentPresentation) return false;
  const applied = receiverCore.applyPlaybackRate(media, requestedPlaybackRate);
  if (!applied) requestedPlaybackRate = getReceiverPlaybackRate();
  reportPlaybackRate();
  return applied;
}

function setReceiverPlaybackRate(rate) {
  if (!canChangeReceiverPlaybackRate() || !Number.isFinite(rate) || rate < 0.25 || rate > 2) return false;
  requestedPlaybackRate = rate;
  return applyRequestedPlaybackRate();
}

function applyReceiverPictureMode() {
  const video = receiverVideo();
  if (!video || !currentPresentation) return false;
  const fit = receiverCore.pictureObjectFit(receiverPictureMode, video.videoWidth, video.videoHeight,
      video.clientWidth, video.clientHeight);
  video.style.objectFit = fit;
  return video.style.objectFit === fit;
}

function observeReceiverVideo(next) {
  if (next === observedVideo) return;
  if (observedVideo) {
    observedVideo.removeEventListener('loadedmetadata', applyReceiverPictureMode);
    observedVideo.removeEventListener('loadedmetadata', restoreRateAfterReattach);
    observedVideo.removeEventListener('durationchange', applyRecordingBoundaryStart);
    observedVideo.removeEventListener('durationchange', refreshPausedRecordingTimeline);
    observedVideo.removeEventListener('progress', refreshPausedRecordingTimeline);
    observedVideo.removeEventListener('canplay', applyRecordingBoundaryStart);
    observedVideo.removeEventListener('resize', applyReceiverPictureMode);
    observedVideo.removeEventListener('ratechange', reportPlaybackRate);
    pictureResizeObserver?.disconnect();
    window.removeEventListener('resize', applyReceiverPictureMode);
  }
  observedVideo = next;
  if (!next) return;
  next.addEventListener('loadedmetadata', applyReceiverPictureMode);
  next.addEventListener('loadedmetadata', restoreRateAfterReattach);
  next.addEventListener('durationchange', applyRecordingBoundaryStart);
  next.addEventListener('durationchange', refreshPausedRecordingTimeline);
  next.addEventListener('progress', refreshPausedRecordingTimeline);
  next.addEventListener('canplay', applyRecordingBoundaryStart);
  next.addEventListener('resize', applyReceiverPictureMode);
  next.addEventListener('ratechange', reportPlaybackRate);
  if (typeof ResizeObserver === 'function') {
    if (!pictureResizeObserver) pictureResizeObserver = new ResizeObserver(applyReceiverPictureMode);
    pictureResizeObserver.observe(next);
  }
  window.addEventListener('resize', applyReceiverPictureMode);
}

function restoreRateAfterReattach() {
  // MSE detach resets playbackRate to 1 without a new Cast LOAD.
  if (currentPresentation && observedVideo?.readyState >= 1 && observedVideo.playbackRate !== requestedPlaybackRate)
    applyRequestedPlaybackRate();
}

function refreshPausedRecordingTimeline() {
  // A paused archive can extend its seekable range without a timeupdate.
  if (currentPresentation?.isRecording && usesCustomControls() && controlsAreVisible()
      && playerManager.getPlayerState() === cast.framework.messages.PlayerState.PAUSED) {
    schedulePauseProgressUpdate();
  }
}

function setReceiverPictureMode(mode) {
  if (!canChangeReceiverPictureMode() || !RECEIVER_PICTURE_MODES.includes(mode)) return false;
  receiverPictureMode = mode;
  return applyReceiverPictureMode();
}

function isOptionsVisible() {
  return Boolean(optionsElement?.classList.contains('visible'));
}

function moveMenuSelection(direction) {
  const items = optionItems();
  if (items.length === 0) {
    return;
  }
  let next = menuSelection;
  menuFocusArea = 'list';
  for (let attempts = 0; attempts < items.length; attempts += 1) {
    next = (next + direction + items.length) % items.length;
    if (isSelectableOption(items[next])) {
      menuSelection = next;
      updateOptionsFocus();
      return;
    }
  }
}

function focusedControlName() {
  const selected = CONTROL_ORDER[controlSelection] || 'play';
  return controlElementFor(selected)?.hidden ? 'play' : selected;
}

function showOptionsForControl(control) {
  return showOptions(control);
}


function cycleReceiverSetting(control) {
  const picture = control === 'picture';
  if (!(picture ? canChangeReceiverPictureMode() : canChangeReceiverPlaybackRate())) return;
  const choices = picture ? getReceiverPictureModes() : getReceiverPlaybackRates();
  if (!choices.length) return;
  const current = picture ? getReceiverPictureMode() : getReceiverPlaybackRate();
  const value = choices[(choices.indexOf(current) + 1) % choices.length];
  const applied = picture ? setReceiverPictureMode(value) : setReceiverPlaybackRate(value);
  if (!applied) return;
  updateControlLabels();
  showPause(true);
}

function activateFocusedControl() {
  const control = focusedControlName();
  if (control === 'rewind') {
    previewRemoteSeek(-1);
  } else if (control === 'play') {
    togglePlayback();
  } else if (control === 'forward') {
    previewRemoteSeek(1);
  } else if (control === 'speed' || control === 'picture') {
    cycleReceiverSetting(control);
  } else {
    showOptionsForControl(control);
  }
}

function seekStepSeconds() {
  seekResetTimer = clearTimer(seekResetTimer);
  seekRepeatCount += 1;
  const accelerated = seekRepeatCount > 11
    ? Math.min(180, 30 + ((seekRepeatCount - 11) * 4))
    : 30;
  seekResetTimer = setTimeout(() => {
    seekRepeatCount = 0;
    seekResetTimer = null;
  }, 400);
  return accelerated;
}

// Keep the unclamped gesture separate from the preview of the current file.
// Only the sender owns EPG navigation, access checks and the next stream URL.
const recordingBoundarySeek = {rawTarget:null, request:null, timer:null, sequence:0};

function clearRecordingBoundarySeek() {
  recordingBoundarySeek.timer = clearTimer(recordingBoundarySeek.timer);
  recordingBoundarySeek.rawTarget = null;
  recordingBoundarySeek.request = null;
}

function recordingSeekBoundary(target, range) {
  const p = currentPresentation;
  if (!range || p?.supportsRecordingBoundarySeek !== true || !p.isRecording || p.isLive
      || !p.contentKey || !Number.isSafeInteger(p.loadId) || !Number.isFinite(target)) return null;
  if (target <= range.start && range.start === 0) return {direction:-1, offsetMs:Math.round(-target * 1000) || 0};
  if (target < range.end) return null;
  // An individual buffered/seekable interval can end at a gap in an archive.
  // Only the actual file end or the growing recording's final edge counts.
  const duration = playerManager.getDurationSec();
  if (p.programmeEnd > Date.now() / 1000 || !Number.isFinite(duration)) {
    const ranges = receiverVideo()?.seekable;
    if (!ranges?.length || Math.abs(ranges.end(ranges.length - 1) - range.end) > 0.1) return null;
  } else if (Math.abs(duration - range.end) > 0.1) return null;
  return {direction:1, offsetMs:Math.round((target - range.end) * 1000)};
}

function takeRecordingBoundaryStart(data) {
  const req = recordingBoundarySeek.request;
  const ms = data.recordingBoundaryStartOffsetFromEndMs;
  return req?.direction === -1 && data.isRecording === true && req.requestId === data.recordingBoundaryRequestId
    && Boolean(data.contentKey) && req.contentKey !== data.contentKey
    && Number.isSafeInteger(ms) && ms === req.offsetMs ? ms : null;
}

function applyRecordingBoundaryStart() {
  const p = currentPresentation;
  if (!Number.isSafeInteger(p?.boundaryStartFromEndMs) || p.boundaryStartFromEndMs < 0
      || !p.isRecording || p.isLive || playerManager.isLoadingTracks?.()) return;
  const duration = playerManager.getDurationSec();
  if (!Number.isFinite(duration) || duration <= 0) return;
  // end-0 must not immediately dispatch EOS and send the viewer back again.
  const ms = p.boundaryStartFromEndMs;
  const target = Math.max(0, duration - (ms === 0 ? 1 : ms / 1000));
  delete p.boundaryStartFromEndMs;
  try {
    playerManager.seek(target);
  } catch (_) {
    // A CAF engine can become seekable only at canplay.
    if (p === currentPresentation) p.boundaryStartFromEndMs = ms;
  }
}

function requestRecordingBoundarySeek(boundary, range) {
  const p = currentPresentation;
  const req = {type:'recording-boundary-seek', contentKey:p.contentKey, loadId:p.loadId,
    requestId:Date.now().toString(36) + ':' + (++recordingBoundarySeek.sequence), ...boundary,
    paused:scrubPause.buttonPaused(), positionMs:Math.round(playerManager.getCurrentTimeSec() * 1000),
    durationMs:Math.round(range.end * 1000)};
  recordingBoundarySeek.request = req;
  recordingBoundarySeek.timer = setTimeout(cancelSupersededRemoteSeek, RECORDING_BOUNDARY_ACK_MS);
  if (sendReceiverMessage(req) === false) {
    cancelSupersededRemoteSeek();
    scheduleControlsHide();
  }
}

function handleRecordingBoundaryReply(message) {
  const req = recordingBoundarySeek.request;
  if (!req || req.requestId !== message.requestId || req.contentKey !== message.contentKey
      || req.loadId !== message.loadId || typeof message.accepted !== 'boolean') return;
  if (!message.accepted) {
    cancelSupersededRemoteSeek();
    scheduleControlsHide();
  } else if (!req.acknowledged) {
    req.acknowledged = true;
    recordingBoundarySeek.timer = clearTimer(recordingBoundarySeek.timer);
    recordingBoundarySeek.timer = setTimeout(cancelSupersededRemoteSeek, RECORDING_BOUNDARY_LOAD_MS);
  }
}

function relayPendingRemoteSeek() {
  senderSeekPreviewTimer = clearTimer(senderSeekPreviewTimer);
  if (seekCommitTimer === null || !currentPresentation || !Number.isFinite(pendingSeek)) return;
  sendReceiverMessage({
    type: 'receiver-seek-preview', contentKey: currentPresentation.contentKey,
    loadId: currentPresentation.loadId, positionMs: Math.round(pendingSeek * 1000),
  });
  senderSeekPreviewTimer = setTimeout(relayPendingRemoteSeek, SENDER_SEEK_PREVIEW_REFRESH_MS);
}

function cancelSupersededRemoteSeek() {
  if (pendingSeek === null && seekCommitTimer === null && seekSettleTimer === null && !recordingBoundarySeek.request) return;
  clearRecordingBoundarySeek();
  seekCommitTimer = clearTimer(seekCommitTimer);
  senderSeekPreviewTimer = clearTimer(senderSeekPreviewTimer);
  seekSettleTimer = clearTimer(seekSettleTimer);
  seekResetTimer = clearTimer(seekResetTimer);
  seekRepeatCount = 0;
  pendingSeek = null;
  hideSeekPreview(); // also cancels a preview frame queued by the old gesture
  scrubPause.finish('remote');
}

function previewRemoteSeek(direction) {
  if (recordingBoundarySeek.request) return; // a new LOAD, decline or timeout releases the gesture
  const range = receiverSeekWindow();
  if (!range) {
    return;
  }
  if (currentPresentation) delete currentPresentation.boundaryStartFromEndMs;
  scrubPause.begin('remote');
  // The new gesture owns pendingSeek immediately, including its debounce
  // window. The previous request's settle timeout must not erase that target.
  seekSettleTimer = clearTimer(seekSettleTimer);
  const current = recordingBoundarySeek.rawTarget ?? pendingSeek ?? playerManager.getCurrentTimeSec();
  const target = current + direction * seekStepSeconds();
  recordingBoundarySeek.rawTarget = recordingSeekBoundary(target, range) ? target : null;
  pendingSeek = Math.max(range.start, Math.min(range.end, target));
  if (!controlsAreVisible()) {
    showPause();
  }
  if (seekPreviewFrame === null) {
    seekPreviewFrame = requestAnimationFrame(() => {
      seekPreviewFrame = null;
      showSeekPreview(pendingSeek, false, range);
      relayPendingRemoteSeek();
    });
  }
  seekCommitTimer = clearTimer(seekCommitTimer);
  seekCommitTimer = setTimeout(() => {
    const target = recordingBoundarySeek.rawTarget ?? pendingSeek;
    seekCommitTimer = null;
    senderSeekPreviewTimer = clearTimer(senderSeekPreviewTimer);
    const latest = receiverSeekWindow();
    if (!latest || !Number.isFinite(target)) {
      // An empty seekable range during a buffer replacement invalidates the
      // whole gesture, including any overrun retained for the next key.
      cancelSupersededRemoteSeek();
      scheduleControlsHide();
      return;
    }
    const boundary = recordingSeekBoundary(target, latest);
    if (boundary) {
      requestRecordingBoundarySeek(boundary, latest);
      return;
    }
    recordingBoundarySeek.rawTarget = null;
    // The recording may have grown past the preview edge during debounce.
    // Use the committed position for settling and any immediate follow-up.
    pendingSeek = Math.max(latest.start, Math.min(latest.end, target));
    playerManager.seek(pendingSeek);
    scrubPause.finish('remote');
    scheduleControlsHide();
    seekSettleTimer = clearTimer(seekSettleTimer);
    seekSettleTimer = setTimeout(() => {
      pendingSeek = null;
      seekSettleTimer = null;
      hideSeekPreview();
      scheduleTrackSelectionRestore();
      if (controlsAreVisible()) {
        updatePauseProgress();
      }
    }, SEEK_SETTLE_TIMEOUT_MS);
  }, SEEK_COMMIT_DELAY_MS);
}

function setPlaybackPausedFromRemote(paused) {
  if (scrubPause.buttonPaused() !== paused) {
    playbackPaused = paused;
    if (!scrubPause.setPausedIntent(paused)) {
      scrubPause.reset();
      if (paused) playerManager.pause();
      else playerManager.play();
    }
  }
  showPause(true);
}

function togglePlayback() {
  setPlaybackPausedFromRemote(!scrubPause.buttonPaused());
}

function isPlaybackPaused() {
  const state = playerManager.getPlayerState();
  if (state === cast.framework.messages.PlayerState.PAUSED) {
    return true;
  }
  if (state === cast.framework.messages.PlayerState.PLAYING
      || state === cast.framework.messages.PlayerState.BUFFERING) {
    return false;
  }
  return playbackPaused;
}

function isBackKeyEvent(event) {
  const key = event.key || '';
  const code = event.keyCode;
  return key === 'Escape'
    || key === 'Backspace'
    || key === 'GoBack'
    || key === 'BrowserBack'
    || code === 4
    || code === 8
    || code === 27
    || code === 461
    || code === 10009;
}

function receiverRemoteKeyCodeName(event) {
  return (event.code !== 'Unidentified' && event.code) || event.keyIdentifier || event.code || '';
}

function receiverRemoteKeyPlatform(code) {
  if (![19, 66, 85, 86, 89, 90, 126, 127].includes(code)) return '';
  const nav = globalThis.navigator;
  return [nav?.userAgent, nav?.platform, nav?.userAgentData?.platform].filter(Boolean).join(' ');
}

function consumeRemoteKey(event) {
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation?.();
}

// Some remotes also dispatch the release to platform playback controls.
// Consume only releases whose press our overlay actually handled.
const handledNavigationKeys = new Set();
const physicalKey = event => event.keyCode || event.which
  || (event.code !== 'Unidentified' && event.code) || event.key;
window.addEventListener('blur', () => handledNavigationKeys.clear());

function handleReceiverKey(event) {
  if (event.target?.id === 'sweet-harness-panel' || event.isComposing
      || event.ctrlKey || event.altKey || event.metaKey || event.target?.isContentEditable
      || event.target?.closest?.('input,textarea,select,[role="textbox"]')) return;
  const key = event.key || '';
  const eventCode = receiverRemoteKeyCodeName(event);
  const code = Number(event.keyCode || event.which || 0);
  const platformHint = receiverRemoteKeyPlatform(code);
  // Chromecast built-in devices may expose either browser key codes or the
  // original Android TV DPAD codes.
  const left = key === 'ArrowLeft'
    || key === 'Left'
    || eventCode === 'ArrowLeft'
    || code === 21
    || code === 37;
  const right = key === 'ArrowRight'
    || key === 'Right'
    || eventCode === 'ArrowRight'
    || code === 22
    || code === 39;
  const up = key === 'ArrowUp'
    || key === 'Up'
    || eventCode === 'ArrowUp'
    || code === 19
    || code === 38;
  const down = key === 'ArrowDown'
    || key === 'Down'
    || eventCode === 'ArrowDown'
    || code === 20
    || code === 40;
  const enter = key === 'Enter'
    || key === ' '
    || key === 'Spacebar'
    || key === 'Accept'
    || key === 'Select'
    || key === 'OK'
    || eventCode === 'Enter'
    || eventCode === 'NumpadEnter'
    || code === 13
    || code === 23
    || (code === 66 && receiverCore.isRawAndroidRemoteKey(key, eventCode, platformHint))
    || code === 160;
  const back = isBackKeyEvent(event);
  const transport = receiverCore.remotePlaybackCommand(key, eventCode, code, platformHint);
  const stop = transport === 'stop';
  const playbackCommand = stop ? null : transport;
  const seekKey = receiverCore.remoteSeekDirection(key, eventCode, code, platformHint);
  if (seekKey && usesCustomControls() && currentPresentation && !playbackStopped &&
      !playbackEnded && !playbackHasError && receiverSeekWindow()) {
    handledNavigationKeys.add(physicalKey(event));
    consumeRemoteKey(event);
    if (!isOptionsVisible()) {
      showPause(false);
      setControlsFocus('timeline');
      previewRemoteSeek(seekKey);
    }
    return;
  }

  if (!(left || right || up || down || enter || back || playbackCommand || stop)) {
    return;
  }

  // Platforms with an official CAF media-controls overlay keep ownership of
  // remote keys, focus and media-button semantics. The custom UI is only a
  // fallback for receivers without that layer.
  if (!usesCustomControls()) {
    // LG/WebOS does not consistently expose the actual visibility of its CAF
    // overlay. Re-show the header whenever the viewer opens native controls
    // with the remote; the grace period bridges the platform's delayed paint.
    if (back || stop) {
      hideNativeMetadataHeader();
    } else {
      showNativeMetadataHeader({initial: true});
    }
    return;
  }

  // A held Back can generate more keydowns after its first one hid the UI.
  // Only a new physical press may exit; holding Stop must not schedule extra exits either.
  if ((back || stop) && event.repeat) {
    consumeRemoteKey(event);
    return;
  }
  if (playbackEnded && !back && !stop) {
    // The end card has no navigation targets. Do not seek behind it or
    // reveal invisible controls that would eat the first Back.
    handledNavigationKeys.add(physicalKey(event));
    consumeRemoteKey(event);
    return;
  }
  // OK opens controls/selects one option; a held press must not activate
  // the *new* focus on its repeats. Transport seek buttons still accelerate.
  if (playbackCommand) {
    if (!currentPresentation || playbackStopped || playbackEnded || playbackHasError) return;
    handledNavigationKeys.add(physicalKey(event));
    consumeRemoteKey(event);
    if (!event.repeat) {
      if (playbackCommand === 'toggle') togglePlayback();
      else setPlaybackPausedFromRemote(playbackCommand === 'pause');
    }
    return;
  }
  if (event.repeat && enter && !(controlsAreVisible()
      && !isOptionsVisible() && controlsFocusArea === 'actions'
      && ['rewind', 'forward'].includes(focusedControlName()))) {
    handledNavigationKeys.add(physicalKey(event));
    consumeRemoteKey(event);
    return;
  }
  if (back && !isOptionsVisible() && !controlsAreVisible()) {
    // The first Back hides custom controls. A subsequent Back must leave the
    // receiver instead of trapping the user in the Cast application.
    consumeRemoteKey(event);
    suppressBackKeyUp = true;
    stopPlaybackFromRemote();
    return;
  }
  if (left || right || up || down || enter) handledNavigationKeys.add(physicalKey(event));
  consumeRemoteKey(event);

  if (stop) {
    suppressStopKeyUp = true;
    stopPlaybackFromRemote();
    return;
  }

  if (isOptionsVisible()) {
    if (menuFocusArea === 'close') {
      if (enter) {
        closeOptionsAndRestoreFocus();
      } else if (back) {
        suppressBackKeyUp = back;
        if (menuSection === 'subtitle-style') {
          returnToSubtitleTrackOptions();
        } else {
          closeOptionsAndRestoreFocus();
        }
      } else if (right || up || down) {
        menuFocusArea = 'list';
        if (up) {
          const items = optionItems();
          menuSelection = nearestSelectableIndex(items, items.length - 1, -1);
        }
        renderOptions();
      }
    } else if (up || down) {
      moveMenuSelection(up ? -1 : 1);
    } else if (left) {
      menuFocusArea = 'close';
      renderOptions();
    } else if (enter) {
      applySelectedOption();
    } else if (back) {
      suppressBackKeyUp = back;
      if (menuSection === 'subtitle-style') {
        returnToSubtitleTrackOptions();
      } else {
        closeOptionsAndRestoreFocus();
      }
    }
    return;
  }

  if (back) {
    suppressBackKeyUp = true;
    hidePause();
    return;
  }

  if (!controlsAreVisible()) {
    if (enter) {
      showPause(true);
      setControlsFocus('actions', CONTROL_ORDER.indexOf('play'));
      return;
    }
    if (left || right) {
      showPause(false);
      if (timelineIsFocusable()) {
        setControlsFocus('timeline');
        previewRemoteSeek(left ? -1 : 1);
      } else {
        setControlsFocus('actions', CONTROL_ORDER.indexOf('play'));
        showPause(true);
      }
      return;
    }
    showPause(true);
    if (up || down) {
      setControlsFocus('actions', CONTROL_ORDER.indexOf('play'));
      return;
    }
  }

  if (controlsFocusArea === 'timeline') {
    if (left || right) {
      previewRemoteSeek(left ? -1 : 1);
    } else if (down) {
      setControlsFocus('actions', 1);
      showPause(true);
    } else if (enter) {
      togglePlayback();
    } else if (up) {
      showPause(true);
    }
    return;
  }

  if (left || right) {
    const direction = left ? -1 : 1;
    const available = availableControlNames();
    const currentName = focusedControlName();
    const currentIndex = Math.max(0, available.indexOf(currentName));
    const nextName = available[
      (currentIndex + direction + available.length) % available.length];
    setControlsFocus('actions', CONTROL_ORDER.indexOf(nextName));
    showPause(true);
  } else if (up) {
    if (timelineIsFocusable()) {
      setControlsFocus('timeline');
    }
    showPause(true);
  } else if (down) {
    if (!showOptionsForControl(focusedControlName())) {
      showPause(true);
    }
  } else if (enter) {
    activateFocusedControl();
  }
}

function handleReceiverKeyUp(event) {
  if (event.target?.id === 'sweet-harness-panel') return;
  if (!usesCustomControls()) {
    return;
  }
  if (handledNavigationKeys.delete(physicalKey(event))) {
    consumeRemoteKey(event);
    return;
  }
  if (suppressBackKeyUp && isBackKeyEvent(event)) {
    consumeRemoteKey(event);
    suppressBackKeyUp = false;
  }
  const code = Number(event.keyCode || event.which || 0);
  if (suppressStopKeyUp && receiverCore.remotePlaybackCommand(event.key, receiverRemoteKeyCodeName(event),
      code, receiverRemoteKeyPlatform(code)) === 'stop') {
    consumeRemoteKey(event);
    suppressStopKeyUp = false;
  }
}

// Some TV remotes generate pointer clicks instead of D-pad/OK events.
let lastMouseActivity = -Infinity;
function revealPointerControls(event) {
  if (!usesCustomControls() || !currentPresentation || playbackHasError || isOptionsVisible() ||
      event.target?.closest?.('#sweet-harness-panel, [data-control]')) return;
  if (event.type === 'mousemove') {
    const now = performance.now();
    if (now - lastMouseActivity < 150) return;
    lastMouseActivity = now;
  }
  if (controlsAreVisible()) scheduleControlsHide();
  else showPause(true);
}
window.addEventListener('mousemove', revealPointerControls, true);
window.addEventListener('click', revealPointerControls, true);
optionsListElement?.addEventListener('click', event => {
  const row = event.target.closest?.('[data-option-index]');
  if (!row || !isOptionsVisible()) return;
  menuSelection = Number(row.dataset.optionIndex);
  menuFocusArea = 'list';
  applySelectedOption();
});
optionsCloseElement?.addEventListener('click', () => {
  if (isOptionsVisible()) closeOptionsAndRestoreFocus();
});
for (const name of CONTROL_ORDER) {
  const control = controlElementFor(name);
  control?.addEventListener('click', () => {
    if (!usesCustomControls() || !controlsAreVisible() || control.hidden || isOptionsVisible()) return;
    setControlsFocus('actions', CONTROL_ORDER.indexOf(name));
    activateFocusedControl();
  });
}

window.addEventListener('keydown', handleReceiverKey, true);
window.addEventListener('keyup', handleReceiverKeyUp, true);
window.addEventListener('resize', () => {
  requestAnimationFrame(applySubtitleViewportPosition);
  timelineBoundsCache = null;
  visitOpenRoots(document, root =>
    root.querySelectorAll('.shaka-text-container').forEach(scheduleSubtitleLayout));
  if (controlsAreVisible()) {
    requestAnimationFrame(cacheTimelineBounds);
  }
});

// HLS needs explicit segment packaging on a number of Cast implementations.
// Clear streams relayed by the sender are MPEG-TS; SWEET Widevine HLS uses
// CMAF/fMP4 SAMPLE-AES segments.
playerManager.setMessageInterceptor(cast.framework.messages.MessageType.LOAD, loadRequest => {
  nextAudioPoll = 0;
  const media = loadRequest.media;
  const mediaSettings = sweetPlaybackData(media?.customData);
  const requestSettings = sweetPlaybackData(loadRequest.customData);
  const customData = receiverCore.normalizePlaybackSettings(requestSettings, mediaSettings);
  const boundaryStart = takeRecordingBoundaryStart(customData);
  if (recordingBoundarySeek.request?.requestId && customData.recordingBoundaryRequestId === recordingBoundarySeek.request.requestId
      && customData.contentKey && customData.contentKey !== recordingBoundarySeek.request.contentKey) {
    // The viewer may press Play/Pause after the request but before the new LOAD.
    loadRequest.autoplay = !scrubPause.buttonPaused();
  }
  if (customData.isRecording === true) {
    // Archive playback can arrive in a LIVE transport envelope, including
    // when the programme is still being recorded. It has a seekable window.
    if (media) media.streamType = cast.framework.messages.StreamType.BUFFERED;
  }
  setReceiverUiLanguage(hasOwn(mediaSettings, 'uiLanguage') ? mediaSettings.uiLanguage : requestSettings.uiLanguage);
  const previousKey = currentPresentation?.contentKey;
  closeAfterRemoteStop = clearTimer(closeAfterRemoteStop);
  observeReceiverVideo(null);
  controlsGeneration += 1;
  ensureReceiverKeyFocus();
  playbackStopped = false;
  playbackEnded = false;
  playbackPaused = loadRequest.autoplay === false;
  showControlsOnNextPlayback = true;
  currentPresentation = presentationFor(media, customData);
  observeReceiverQualityLoad(customData);
  if (customData.subtitleAppearance) applySenderSubtitleStyle(customData.subtitleAppearance);
  if (!currentPresentation.isLive && (currentPresentation.isSeries || currentPresentation.isRecording)
      && media?.customData && typeof media.customData === 'object' && !Array.isArray(media.customData)) {
    // CAF may omit media on subsequent statuses. Only media carrying this exact
    // LOAD marker may establish its session; sender loadIds can repeat on reconnect.
    const tag = Date.now().toString(36) + ':' + controlsGeneration;
    media.customData = {...media.customData, sweetReceiverTerminalLoad: tag};
    currentPresentation.terminalStatus = {tag, sessionId: null, itemId: null, earlyEndSeen: false};
  }
  if (previousKey !== currentPresentation.contentKey) receiverPictureMode = 'fit';
  requestedPlaybackRate = receiverCore.resolveRequestedRate(currentPresentation,
      Number(customData.playbackRate ?? loadRequest.playbackRate ??
        (previousKey === currentPresentation.contentKey ? requestedPlaybackRate : 1)));
  // LoadRequest's legal rate starts at 0.5. Restore lower sender rates on the
  // underlying video at LOAD_COMPLETE, and never leak a VOD rate into live.
  loadRequest.playbackRate = Math.max(0.5, requestedPlaybackRate);
  // Preserve the complete presentation above native controls, but ensure
  // WebOS does not render its own duplicate title/subtitle below the timeline.
  suppressNativeOverlayText(media);
  presentationTerminalGuardUntil =
    Date.now() + PRESENTATION_START_TERMINAL_GUARD_MS;
  controlsFocusArea = 'actions';
  controlSelection = CONTROL_ORDER.indexOf('play');
  menuSection = 'audio';
  menuSelection = 0;
  menuFocusArea = 'list';
  menuReturnControl = 'audio';
  if (pendingControlAfterLoad
      && pendingControlAfterLoad.contentKey !== currentPresentation.contentKey) {
    pendingControlAfterLoad = null;
  } else if (pendingControlAfterLoad) {
    pendingControlAfterLoad.loadObserved = true;
    const saved = pendingControlAfterLoad.timeline;
    if (saved && Date.now() <= pendingControlAfterLoad.expiresAt) {
      trackSwitchTimeline = {...saved, generation:controlsGeneration, qualityReload:true,
        until:performance.now() + 45000};
    }
  }
  const replacingQuality = isReplacementLoadActive();
  if (!replacingQuality) {
    audioTrackCatalog = [];
    subtitleTrackCatalog = [];
  }
  resetPresentationLayers(usesCustomControls() && replacingQuality);
  if (boundaryStart !== null) currentPresentation.boundaryStartFromEndMs = boundaryStart;
  updateControlAvailability();
  // Keep the receiver intro visible until playback really begins.
  if (usesNativeControls()) {
    showNativeMetadataHeader({initial: true});
    installNativeMetadataObserver();
  } else {
    hideTransition();
  }
  prepareThumbnailCues(currentPresentation.thumbnailsPlaylistUrl, {
    imageUrl: currentPresentation.thumbnailImageUrl,
    interval: currentPresentation.thumbnailInterval,
    cols: currentPresentation.thumbnailCols,
    rows: currentPresentation.thumbnailRows,
  });
  if (customData.isLive) {
    media.streamType = cast.framework.messages.StreamType.LIVE;
    media.duration = -1;
  }
  if (media?.contentType?.toLowerCase().includes('mpegurl')) {
    const hasExplicitHlsPackaging = applyExplicitHlsPackaging(media, customData);
    if (!hasExplicitHlsPackaging && !customData.licenseUrl && customData.relayHlsThroughPhone) {
      // Sender-relayed HLS uses MPEG-TS. Direct provider playlists use packaging
      // explicitly detected by the sender; CAF autodetection remains the fallback.
      media.hlsSegmentFormat = cast.framework.messages.HlsSegmentFormat.TS;
      media.hlsVideoSegmentFormat = cast.framework.messages.HlsVideoSegmentFormat.MPEG2_TS;
    }
  }
  return loadRequest;
});

// CAF-native senders can set a rate without using SWEET's custom namespace.
// Enforce the live policy on that path too, before CAF acts on the request.
if (cast.framework.messages.MessageType.SET_PLAYBACK_RATE) {
  playerManager.setMessageInterceptor(cast.framework.messages.MessageType.SET_PLAYBACK_RATE, request => {
    requestedPlaybackRate = receiverCore.resolveRequestedRate(currentPresentation, request.playbackRate);
    request.playbackRate = requestedPlaybackRate;
    return request;
  });
}

if (cast.framework.messages.MessageType.EDIT_TRACKS_INFO) playerManager.setMessageInterceptor(
  cast.framework.messages.MessageType.EDIT_TRACKS_INFO,
  request => {
    if (request?.textTrackStyle) {
      request.textTrackStyle = buildReceiverSubtitleStyle();
      const presentation = currentPresentation;
      setTimeout(() => {
        if (!presentation || currentPresentation !== presentation) return;
        applySubtitleStyle(false, false);
        scheduleSubtitleStyleRestore(
          playerManager.getTextTracksManager().getActiveIds());
        notifySubtitleStyleApplied();
      }, 0);
    }
    return request;
  });

playerManager.setMediaPlaybackInfoHandler?.((loadRequest, playbackConfig) => {
  playbackHasError = false;
  playbackStopped = false;
  playbackEnded = false;
  hideError();
  hideEnd();
  showLoader();
  const customDrm = sweetPlaybackData(
    loadRequest.media?.customData || loadRequest.customData || {});
  const drm = customDrm.licenseUrl!=null||customDrm.certificateUrl!=null||customDrm.licenseHeaders!=null
    ? {...customDrm,...window.SweetReceiverDrm.config(customDrm,window.SweetReceiverDrmOrigins)} : customDrm;

  // A PlaybackConfig can be reused between loads. Clear the DRM-specific
  // values first so a clear channel cannot inherit a prior movie's license.
  playbackConfig.licenseUrl = undefined;
  playbackConfig.protectionSystem = undefined;
  playbackConfig.licenseRequestHandler = undefined;
  playbackConfig.shakaConfig = receiverCore.createShakaPlaybackConfig(
      drm, () => new shaka.abr.SimpleAbrManager());
  playbackConfig.enableUITextDisplayer = true;

  if (drm.licenseUrl) {
    playbackConfig.licenseUrl = drm.licenseUrl;
    playbackConfig.protectionSystem = cast.framework.ContentProtection.WIDEVINE;
    // CAF maps licenseUrl for the legacy player. With Shaka HLS enabled, also
    // provide the EME key-system mapping explicitly: live Widevine HLS uses
    // the same signed license endpoint as VOD, but is initialized by Shaka.
    playbackConfig.shakaConfig = {
      ...playbackConfig.shakaConfig,
      drm: {
        servers: {
          'com.widevine.alpha': drm.licenseUrl,
        },
      },
    };
  }

  return playbackConfig;
});

function getErrorDetails(event) {
  const details = {};
  // SDK Error/data/stack objects can include headers, request bodies and signed URLs.
  for (const key of ['errorCode', 'detailedErrorCode', 'playerErrorCode', 'severity']) {
    const n = event?.[key];
    if (Number.isSafeInteger(n) && n >= 0 && n <= 65535) details[key] = n;
  }
  return details;
}

// Keep errors observable on a physical receiver without displaying stream URLs
// or credentials. This distinguishes receiver configuration failures from
// server-side authorization or media failures.
playerManager.addEventListener(cast.framework.events.EventType.ERROR, event => {
  const code = receiverCore.safePlaybackCode(event.detailedErrorCode
    || event.errorCode
    || event.playerErrorCode
    || event.error?.code
    || event.reason
    || 'unknown');
  const details = getErrorDetails(event);
  console.error('[SWEET Receiver] Playback error', code);
  receiverQualitySwitch = null; // a sender retry must not replay old button presses
  playbackHasError = true;
  playbackEnded = false;
  if (recordingBoundarySeek.request || recordingBoundarySeek.rawTarget !== null) {
    scrubPause.reset(); // a failed source must not resume when its handoff expires
    cancelSupersededRemoteSeek();
  }
  if (currentPresentation) delete currentPresentation.boundaryStartFromEndMs;
  if (isReplacementLoadActive()
      && Number(pendingControlAfterLoad?.failedLoads || 0) < 1) {
    pendingControlAfterLoad.failedLoads = 1;
  } else {
    pendingControlAfterLoad = null;
  }
  hideIdle({immediate: true});
  showError(code);
  sendReceiverMessage({
    type: 'receiver-error',
    contentKey: currentPresentation?.contentKey || '',
    loadId: currentPresentation?.loadId ?? null,
    code: String(code),
    details,
  }, event.senderId);
});

if (cast.framework.events.EventType.SWEET_TRACKS_UPDATED) {
  playerManager.addEventListener(cast.framework.events.EventType.SWEET_TRACKS_UPDATED, () => sendTrackCatalog(true));
}
if (cast.framework.events.EventType.SWEET_QUALITY_APPLIED) {
  playerManager.addEventListener(cast.framework.events.EventType.SWEET_QUALITY_APPLIED, event => {
    const p = currentPresentation;
    if (!p || !Number.isFinite(event.height) || event.height <= 0 ||
        (event.contentKey && p.contentKey !== event.contentKey) ||
        (event.loadId != null && p.loadId !== event.loadId)) return;
    p.maxHeight = event.height;
    p.locallyAppliedQuality = true;
    updateControlLabels();
    sendReceiverMessage({type:'quality-switched',contentKey:p.contentKey,loadId:p.loadId,maxHeight:event.height});
  });
}
playerManager.addEventListener(cast.framework.events.EventType.PLAYER_LOAD_COMPLETE, event => {
  confirmLocalQualityLoad();
  // Replacement matches describe the previous LOAD. A choice made while
  // loading supersedes only that track, not its audio/subtitle counterpart.
  if (currentPresentation && event?.replaceAudioId) {
    if (!currentPresentation.audioChosenDuringLoad) {
      currentPresentation.selectedAudioId = receiverCore.trackIdOrNone(event.matchedAudio);
      currentPresentation.initialAudioName = '';
    }
  }
  if (currentPresentation && !currentPresentation.subtitleChosenDuringLoad && (event?.off || event?.replaceSubtitleId)) {
    currentPresentation.selectedSubtitleId = event.off ? -1 : receiverCore.trackIdOrNone(event.matchedSubtitle);
  }
  if (event?.replaceAudioId || event?.off || event?.replaceSubtitleId) restoreRequestedTrackSelection();
  observeReceiverVideo(receiverVideo());
  applyRecordingBoundaryStart();
  applyReceiverPictureMode();
  applyRequestedPlaybackRate();
  playbackHasError = false;
  ensureReceiverKeyFocus();
  scheduleTrackSelectionRestore();
  if (subtitleStyleDirty) {
    applySubtitleStyle(false);
  } else {
    syncSubtitleStyleState();
  }
  if (usesCustomControls()) {
    suppressNativePlayerOverlay();
  }
  hideLoader();
  hideReceiverStatus();
  if (usesNativeControls()) {
    showNativeMetadataHeader({initial: true});
    installNativeMetadataObserver();
  } else {
    hideTransition();
  }
  sendTrackCatalog();
  sendReceiverMessage({
    type: 'load-complete',
    contentKey: currentPresentation?.contentKey || '',
    loadId: currentPresentation?.loadId ?? null,
  });
  showInitialControlsIfReady();
});

function handleMediaFinished(event) {
  // MediaFinishedEvent itself contains no session or media identity.
  // The hls.js adapter can separately confirm the *current* element ended.
  if (event.confirmedElementEnd && currentPresentation && !playbackHasError && !playbackStopped) {
    finishPresentation(event.endedReason, event.currentMediaTime);
    return;
  }
  if (isReplacementLoadActive()) return;
  if (isPresentationStartTerminalEvent()) {
    if (currentPresentation?.terminalStatus && event.endedReason === cast.framework.events.EndedReason.END_OF_STREAM) {
      // A matching status can be delivered after the guard expires.
      currentPresentation.terminalStatus.earlyEndSeen = true;
    }
    return;
  }
  finishPresentation(event.endedReason, event.currentMediaTime);
}

function handleMediaTerminalStatus(event) {
  const binding = currentPresentation?.terminalStatus;
  const status = event.mediaStatus;
  if (!binding || !status || !Number.isSafeInteger(status.mediaSessionId) || status.mediaSessionId <= 0) return;
  const sessionId = status.mediaSessionId;
  const itemId = status.currentItemId ?? null;
  if (status.media) {
    if (status.media.customData?.sweetReceiverTerminalLoad !== binding.tag) {
      if (binding.sessionId === sessionId) binding.sessionId = null;
      return;
    }
    if (binding.sessionId !== null && binding.sessionId !== sessionId) return;
    binding.sessionId = sessionId;
    binding.itemId = itemId;
  }
  if (binding.sessionId !== sessionId || binding.itemId !== itemId
      || status.playerState !== 'IDLE' || status.idleReason !== 'FINISHED'
      || status.extendedStatus?.playerState === 'LOADING' || status.loadingItemId != null
      || playbackHasError || isReplacementLoadActive()
      || (!isPresentationStartTerminalEvent() && !binding.earlyEndSeen)) return;
  finishPresentation(cast.framework.events.EndedReason.END_OF_STREAM, status.currentTime);
}

function finishPresentation(endedReason, eventTime) {
  const endedNaturally = endedReason === cast.framework.events.EndedReason.END_OF_STREAM;
  if (endedNaturally && currentPresentation?.naturalEndReported) return;
  const notifyPlaybackEnded = receiverCore.shouldNotifyPlaybackEnded?.({
    endedReason,
    endOfStreamReason: cast.framework.events.EndedReason.END_OF_STREAM,
    hasPlaybackError: playbackHasError,
    hasPresentation: Boolean(currentPresentation),
    isRecording: Boolean(currentPresentation?.isRecording),
    isSeries: Boolean(currentPresentation?.isSeries),
  }) === true;

  if (notifyPlaybackEnded) {
    currentPresentation.naturalEndReported = true; // both CAF notifications may arrive
    const position = Number.isFinite(eventTime) && eventTime >= 0 ? eventTime : playerManager.getCurrentTimeSec();
    sendReceiverMessage({
      type: 'playback-ended',
      contentKey: currentPresentation?.contentKey || '',
      loadId: currentPresentation?.loadId ?? null,
      positionMs: Math.round(position * 1000),
    });
  }
  // Keep the completion card until the sender actually supplies the next item.
  // A last recording (or a sleeping/disconnected sender) has no follow-up LOAD.
  if (endedNaturally && !playbackHasError && !currentPresentation?.isLive
      && (currentPresentation?.isMovie || currentPresentation?.isSeries || currentPresentation?.isRecording)) {
    currentPresentation.naturalEndReported = true;
    playbackEnded = true;
    showEnd();
    return;
  }
  enterStoppedState();
}

playerManager.addEventListener(cast.framework.events.EventType.REQUEST_STOP, event => {
  if (!event?.confirmedTransportStop && (isReplacementLoadActive() || isPresentationStartTerminalEvent())) {
    return;
  }
  enterStoppedState();
});

playerManager.addEventListener(cast.framework.events.EventType.BUFFERING, event => {
  if (event.isBuffering) {
    showLoader();
  } else {
    hideLoader();
  }
});

function handlePlaybackPause() {
  playbackPaused = true;
  hideLoader();
  if (playbackEnded) {
    hidePause();
    return;
  }
  if (usesNativeControls()) {
    inspectNativeOverlayMutation();
    return;
  }
  if (playbackStopped
      || playerManager.getPlayerState() === cast.framework.messages.PlayerState.IDLE) {
    hidePause();
    showIdle();
    return;
  }
  showPause();
}

function handlePlaybackPlaying() {
  if (playbackEnded) {
    const video = receiverVideo();
    if (!video || video.paused || video.ended || video.readyState < 2) return;
    // A genuine sender-initiated replay may reuse a still-attached source.
    if (currentPresentation) currentPresentation.naturalEndReported = false;
  }
  if (currentPresentation && receiverVideo() !== observedVideo) {
    observeReceiverVideo(receiverVideo());
    applyReceiverPictureMode();
    applyRequestedPlaybackRate();
  }
  ensureReceiverKeyFocus();
  playbackPaused = false;
  playbackStopped = false;
  playbackEnded = false;
  hideIdle({immediate: true});
  if (presentationTerminalGuardUntil > 0) {
    presentationTerminalGuardUntil = Math.min(
        presentationTerminalGuardUntil,
        Date.now() + PLAYING_TERMINAL_GUARD_MS);
  }
  scheduleTrackSelectionRestore();
  hideLoader();
  if (usesNativeControls()) {
    inspectNativeOverlayMutation();
    hideEnd();
    return;
  }
  if (restorePendingControlAfterLoad(true)) {
    hideEnd();
    return;
  }
  if (showInitialControlsIfReady(true)) {
    return;
  }
  if (isOptionsVisible()) {
    setLayerVisible(pauseElement, false);
    setSubtitlesLifted(false);
  } else if (pauseElement?.classList.contains('visible')) {
    showPause(true);
  } else {
    hidePause();
  }
  hideEnd();
}

playerManager.addEventListener(
    cast.framework.events.EventType.MEDIA_FINISHED, handleMediaFinished);
if (cast.framework.events.EventType.MEDIA_STATUS) {
  playerManager.addEventListener(cast.framework.events.EventType.MEDIA_STATUS, handleMediaTerminalStatus);
}
playerManager.addEventListener(
    cast.framework.events.EventType.PAUSE, handlePlaybackPause);
playerManager.addEventListener(
    cast.framework.events.EventType.PLAYING, handlePlaybackPlaying);

if (cast.framework.events.EventType.TIME_UPDATE) {
  playerManager.addEventListener(cast.framework.events.EventType.TIME_UPDATE, () => {
    if (currentPresentation && performance.now() >= nextAudioPoll) {
      nextAudioPoll = performance.now() + 2000;
      if (confirmedAudioId() !== lastReportedAudioId) sendTrackCatalog();
    }
    if (pendingSeek !== null && !recordingBoundarySeek.request) {
      const actualPosition = playerManager.getCurrentTimeSec();
      if (receiverCore.seekHasSettled(pendingSeek, seekCommitTimer !== null, actualPosition)) {
        pendingSeek = null;
        seekSettleTimer = clearTimer(seekSettleTimer);
        hideSeekPreview();
        scheduleTrackSelectionRestore();
      }
    }
    if (playerManager.getPlayerState() === cast.framework.messages.PlayerState.PLAYING) {
      if (loaderDelayTimer !== null || loaderElement?.classList.contains('visible')) {
        hideLoader();
      }
      if (!restorePendingControlAfterLoad()) {
        showInitialControlsIfReady();
      }
    }
    if (usesCustomControls() && pauseElement?.classList.contains('visible')) {
      schedulePauseProgressUpdate();
    }
  });
}

playerManager.addEventListener(cast.framework.events.EventType.REQUEST_SEEK, event => {
  trackSwitchTimeline = null;
  const position = event.requestData?.currentTime;
  if (usesCustomControls() && Number.isFinite(position)) {
    if (currentPresentation) delete currentPresentation.boundaryStartFromEndMs;
    cancelSupersededRemoteSeek();
    if (scrubHoldTimer !== null) senderSeekObserved = true;
    if (scrubReleaseTimer !== null) finishPointerScrub();
    showPause(true);
    showSeekPreview(position, true);
  }
});

if (cast.framework.events.EventType.SWEET_SENDER_DISCONNECTED) {
  playerManager.addEventListener(cast.framework.events.EventType.SWEET_SENDER_DISCONNECTED, event => {
    if (playbackEnded || playbackHasError || playbackStopped) return;
    if (event.wasOwner) {
      // Do not cancel a replacement already loading on the TV.
      if (receiverQualitySwitch && !receiverQualitySwitch.loadObserved) {
        if (pendingControlAfterLoad === receiverQualitySwitch) pendingControlAfterLoad = null;
        receiverQualitySwitch = null;
      }
      if (recordingBoundarySeek.request) {
        cancelSupersededRemoteSeek();
        scheduleControlsHide();
      }
    }
    if (scrubSenderId && event.senderId === scrubSenderId) {
      finishPointerScrub();
      hideSeekPreview();
      scheduleControlsHide();
    }
  });
}

context.addCustomMessageListener(TRACKS_CHANNEL, event => {
  try {
    const message = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
    if (message?.type === 'request-tracks') {
      sendTrackCatalog();
      reportPlaybackRate();
      // loadMedia can resolve on the sender after our first load-complete was
      // broadcast. It requests tracks after installing the new active load.
      resendReceiverQualityComplete(event.senderId);
    } else if (!messageMatchesCurrentContent(message)) {
      return;
    } else if (message?.type === 'recording-boundary-seek-result') {
      handleRecordingBoundaryReply(message);
    } else if (message?.type === 'set-ui-language') {
      if (message.contentKey === currentPresentation?.contentKey && Number.isFinite(message.loadId)
          && message.loadId === currentPresentation?.loadId && hasOwn(message, 'uiLanguage')) {
        setReceiverUiLanguage(message.uiLanguage, true);
      }
    } else if (message?.type === 'set-playback-rate') {
      if (message.contentKey !== currentPresentation?.contentKey
          || message.loadId !== currentPresentation?.loadId
          || !Number.isFinite(message.playbackRate)
          || message.playbackRate < 0.25 || message.playbackRate > 2) {
        return;
      }
      if (!setReceiverPlaybackRate(message.playbackRate)) reportPlaybackRate();
    } else if (message?.type === 'select-tracks') {
      applyTrackSelection(message);
    } else if (message?.type === 'subtitle-style') {
      applySenderSubtitleStyle(message);
    } else if (message?.type === 'quality-catalog') {
      applyQualityCatalog(message);
    } else if (message?.type === 'quality-applied') {
      acknowledgeReceiverQuality(message);
    } else if (message?.type === 'scrub-hold' && !playbackEnded && usesCustomControls()) {
      const wasHeld = scrubHoldTimer !== null;
      if (wasHeld && scrubSenderId && scrubSenderId !== event.senderId) return;
      scrubHoldTimer = clearTimer(scrubHoldTimer);
      if (message.held === true) {
        scrubSenderId = event.senderId || null;
        if (!wasHeld) {
          scrubReleaseTimer = clearTimer(scrubReleaseTimer);
          senderSeekObserved = false;
          scrubPause.begin('pointer');
          // Transfer pause ownership first: taking over a TV seek must not
          // briefly resume the video while the sender is still dragging.
          cancelSupersededRemoteSeek();
        }
        seekPreviewTimer = clearTimer(seekPreviewTimer);
        // Renewed even for a stationary pointer. Recover if the sender disappears.
        scrubHoldTimer = setTimeout(() => {
          finishPointerScrub();
          hideSeekPreview();
          scheduleControlsHide();
        }, 12000);
        if (!wasHeld) showPause(false);
      } else if (wasHeld) {
        if (message.expectSeek === true && !senderSeekObserved) {
          // The media SEEK and the custom release can arrive in either order.
          scrubReleaseTimer = setTimeout(finishPointerScrub, 2000);
        } else finishPointerScrub();
        // RELEASE and media SEEK travel separately. Don't paint the old clock
        // between them; REQUEST_SEEK will refresh the preview at the target.
        seekPreviewTimer = clearTimer(seekPreviewTimer);
        seekPreviewTimer = setTimeout(hideSeekPreview, 1300);
        scheduleControlsHide();
      }
    } else if (message?.type === 'seek-preview' && usesCustomControls()) {
      if (message.visible === false) {
        hideSeekPreview();
        scheduleControlsHide(1800);
      } else {
        showPause(true);
        showSeekPreview(Number(message.positionMs) / 1000, true);
      }
    } else if (message?.type === 'show-options' && usesCustomControls()) {
      showPause();
      showOptions(message.section || 'audio');
    }
  } catch (error) {
    console.warn('[SWEET Receiver] Invalid custom message');
  }
});

detectCastDpadUi();
if (context.transportKind === 'cast-v2') {
  // Its message bus was registered above; engines are configured by onLoad.
  context.start();
} else {
  const options = new cast.framework.CastReceiverOptions();
  options.useShakaForHls = true;
  options.customNamespaces = {[TRACKS_CHANNEL]: cast.framework.system.MessageType.JSON};
  context.start(options);
}

resolveControlsUiProfile();
installSubtitleUiPositioning();
hideLoader();
showIdle();
window.sweetReceiverReady = true;
