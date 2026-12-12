// Runs after the DOM exists, independently of Cast's external script.
(() => {
  const build = document.querySelector('meta[name="sweet-receiver-build"]').content;
  const path = file => file + '?v=' + encodeURIComponent(build);
  const insert = (src, integrity) => new Promise((resolve, reject) => {
    const script = document.createElement('script');
    let done = false;
    const finish = ok => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      script.onerror = script.onload = null;
      if (!ok) script.remove();
      ok ? resolve() : reject(new Error('SCRIPT_LOAD_FAILED'));
    };
    const timer = setTimeout(() => finish(false), 15000);
    if (integrity) script.integrity = integrity;
    script.src = src;
    script.onload = () => finish(true);
    script.onerror = () => finish(false);
    document.head.append(script);
  });
  let pendingHls;
  window.sweetLoadHls = () => {
    if (!pendingHls) pendingHls = insert(path('experiments/hls-movie/hls.sweet-1.7.3.js'),
      'sha384-3E9l11Aog2P1AQVmI4xCCwF0/mx6ddBaLNB0UtgkRmMGv8dV7kyrfx5AsTSDwBis')
      .then(() => { if (!window.Hls) throw new Error('HLS_LIBRARY_UNAVAILABLE'); })
      .catch(error => { pendingHls = null; throw error; });
    return pendingHls;
  };
  function showFailure(code) {
    const lang = (navigator.language || '').split('-')[0];
    const messages = {
      uk:['Не вдалося запустити Cast','Перезапустіть трансляцію або повторіть спробу.','Повторити'],
      ru:['Не удалось запустить Cast','Перезапустите трансляцию или повторите попытку.','Повторить'],
      pl:['Nie udało się uruchomić Cast','Uruchom transmisję ponownie lub spróbuj jeszcze raz.','Spróbuj ponownie'],
      en:['Could not start Cast','Restart casting or try again.','Retry'],
    };
    const [title, message, retry] = messages[lang] || messages.en;
    const error = document.getElementById('receiver-error');
    document.getElementById('receiver-error-title').textContent = title;
    document.getElementById('receiver-error-message').textContent = message;
    document.getElementById('receiver-error-code').textContent = code;
    error.classList.add('visible');
    error.setAttribute('aria-hidden','false');
    const button = document.createElement('button');
    button.textContent = retry;
    button.className = 'bootstrap-retry';
    button.onclick = () => location.reload();
    document.getElementById('receiver-error-content').append(button);
    button.focus();
  }
  (async () => {
    let code = 'CAST_SDK_UNAVAILABLE';
    try {
      const files = ['receiver-core.js','receiver-drm.js','experiments/hls-movie/trace.js',
        'experiments/dash/adapter.js','experiments/hls-movie/runtime.js','receiver.js'];
      const sdk = insert('https://www.gstatic.com/cast/sdk/libs/receiver/2.0.0/cast_receiver.js');
      for (const file of files) {
        const hint = document.createElement('link');
        hint.rel = 'preload'; hint.as = 'script'; hint.href = path(file);
        document.head.append(hint);
      }
      await sdk;
      if (!window.cast?.receiver?.CastReceiverManager || !window.cast.receiver.MediaManager) throw Error();
      code = 'RECEIVER_START_FAILED';
      for (const file of files) {
        await insert(path(file));
        if (file === 'receiver-core.js' && !window.SweetReceiverCore?.safePlaybackCode ||
            file === 'receiver-drm.js' && !window.SweetReceiverDrm?.license ||
            file.endsWith('/trace.js') && !window.movieRepairPlaylist ||
            file.endsWith('/adapter.js') && !window.createSweetDash ||
            file.endsWith('/runtime.js') && !window.cast.framework?.CastReceiverContext) throw Error();
      }
      if (!window.sweetReceiverReady) throw Error();
    } catch (_) { showFailure(code); }
  })();
})();
