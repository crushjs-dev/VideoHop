'use strict';
(() => {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const [player, video, seek, volume, speedMenu] = ['player', 'video', 'seek', 'volume', 'speed-menu'].map($);
  const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3];
  const HIDE_AFTER_MS = 2500;
  let speed = 1;
  let lastSaved = 0;
  let hideTimer;
  let frame;

  // ---- Messages from the extension ----

  function status(text, { progress, busy = true } = {}) {
    player.classList.remove('loaded');
    $('bar').hidden = $('big-play').hidden = $('buffering').hidden = true;
    $('status').hidden = false;
    $('spinner').hidden = !busy;
    $('status-text').textContent = text;
    $('progress').hidden = progress === undefined;
    if (progress !== undefined) $('progress').value = progress;
  }

  function load({ url, time, autoplay }) {
    video.src = url;
    video.addEventListener('loadedmetadata', () => {
      // An unsupported picture is dropped without an error event.
      if (!video.videoWidth) return fail('The picture format is not supported.');
      if (time < video.duration - 5) video.currentTime = time;
      video.playbackRate = speed;
      player.classList.add('loaded');
      $('status').hidden = true;
      $('bar').hidden = $('big-play').hidden = false;
      render();
      wake();
      if (autoplay) play();
    }, { once: true });
  }

  function fail(reason) {
    status('Trying another format...');
    vscode.postMessage({ type: 'failed', reason });
  }

  window.addEventListener('message', ({ data }) => {
    if (data.type === 'load') load(data);
    else if (data.type === 'status') status(data.text, { progress: data.progress });
    else if (data.type === 'error') status(data.text, { busy: false });
    else if (data.type === 'notice') {
      $('notice').textContent = data.text;
      $('notice').hidden = false;
    }
  });

  function savePosition() {
    lastSaved = Date.now();
    vscode.postMessage({ type: 'position', time: video.ended ? 0 : video.currentTime });
  }

  // ---- Drawing ----

  function clock(seconds) {
    const s = Math.floor(Number.isFinite(seconds) ? seconds : 0);
    const pad = (n) => String(n).padStart(2, '0');
    const h = Math.floor(s / 3600);
    const m = Math.floor(s / 60) % 60;
    return `${h ? `${h}:${pad(m)}` : m}:${pad(s % 60)}`;
  }

  function render() {
    const { currentTime, duration, buffered } = video;
    if (!duration) return;
    let end = 0;
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) <= currentTime + 0.1) end = Math.max(end, buffered.end(i));
    }
    seek.value = currentTime / duration;
    seek.style.setProperty('--fill', `${(currentTime / duration) * 100}%`);
    seek.style.setProperty('--buffered', `${(end / duration) * 100}%`);
    seek.setAttribute('aria-valuetext', clock(currentTime));
    $('current').textContent = clock(currentTime);
    $('duration').textContent = clock(duration);
  }

  // Redraw every frame while playing so the timeline glides instead of ticking.
  function tick() {
    render();
    frame = video.paused ? undefined : requestAnimationFrame(tick);
  }

  function flash(text) {
    $('flash').textContent = text;
    $('flash').classList.remove('go');
    void $('flash').offsetWidth; // Restarts the animation.
    $('flash').classList.add('go');
  }

  function wake() {
    player.classList.add('controls-on');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!video.paused && speedMenu.hidden && !$('bar').matches(':hover, :has(:focus-visible)')) {
        player.classList.remove('controls-on');
      }
    }, HIDE_AFTER_MS);
  }

  // ---- Actions ----

  const play = () => video.play().catch(() => {}); // A new source or an autoplay block rejects this; the play button stays visible.
  const togglePlay = () => (video.paused ? play() : video.pause());
  function skip(seconds) {
    video.currentTime = Math.min(video.duration || 0, Math.max(0, video.currentTime + seconds));
    flash(`${seconds > 0 ? '+' : '-'}${Math.abs(seconds)}s`);
  }
  function setVolume(value) {
    video.volume = Math.min(1, Math.max(0, value));
    video.muted = video.volume === 0;
  }
  function toggleMute() {
    if (video.volume === 0) setVolume(0.5);
    else video.muted = !video.muted;
  }
  function nudgeVolume(step) {
    setVolume((video.muted ? 0 : video.volume) + step);
    flash(`Volume ${Math.round(video.volume * 100)}%`);
  }
  function setSpeed(value) {
    video.playbackRate = speed = value;
    $('speed').textContent = `${value}x`;
    for (const item of speedMenu.children) item.setAttribute('aria-checked', String(Number(item.dataset.speed) === value));
  }
  function stepSpeed(step) {
    setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, SPEEDS.indexOf(speed) + step))]);
    flash(`${speed}x`);
  }
  function toggleLoop() {
    video.loop = !video.loop;
    $('loop').setAttribute('aria-pressed', String(video.loop));
    flash(video.loop ? 'Repeat on' : 'Repeat off');
  }
  const togglePip = () =>
    (document.pictureInPictureElement ? document.exitPictureInPicture() : video.requestPictureInPicture())
      .catch((err) => flash(err.message));
  function toggleFullscreen() {
    const before = innerHeight;
    vscode.postMessage({ type: 'fullscreen' });
    // Once macOS has finished animating: taller means we entered, narrow means Zen Mode added side margins.
    setTimeout(() => {
      if (innerHeight > before && innerWidth < screen.width * 0.8) vscode.postMessage({ type: 'fillWidth' });
    }, 1000);
  }
  function openSpeedMenu(open) {
    speedMenu.hidden = !open;
    $('speed').setAttribute('aria-expanded', String(open));
    if (open) speedMenu.querySelector('[aria-checked="true"]').focus();
    wake();
  }

  // ---- Wiring ----

  for (const value of [...SPEEDS].reverse()) {
    const item = document.createElement('button');
    item.dataset.speed = value;
    item.textContent = value === 1 ? 'Normal' : `${value}x`;
    item.setAttribute('role', 'menuitemradio');
    item.addEventListener('click', () => {
      setSpeed(value);
      openSpeedMenu(false);
      $('speed').focus();
    });
    speedMenu.append(item);
  }
  setSpeed(1);
  $('pip').hidden = !document.pictureInPictureEnabled;

  video.addEventListener('play', () => {
    player.classList.add('playing');
    $('play').setAttribute('aria-label', 'Pause');
    wake();
    frame ??= requestAnimationFrame(tick);
  });
  video.addEventListener('pause', () => {
    player.classList.remove('playing');
    $('play').setAttribute('aria-label', 'Play');
    wake();
    savePosition();
  });
  video.addEventListener('ended', savePosition);
  video.addEventListener('timeupdate', () => {
    if (!video.paused && Date.now() - lastSaved > 3000) savePosition();
  });
  for (const name of ['progress', 'seeked', 'durationchange']) video.addEventListener(name, render);
  video.addEventListener('waiting', () => ($('buffering').hidden = false));
  for (const name of ['playing', 'canplay', 'seeked']) video.addEventListener(name, () => ($('buffering').hidden = true));
  video.addEventListener('volumechange', () => {
    const level = video.muted ? 0 : video.volume;
    player.classList.toggle('muted', level === 0);
    $('mute').setAttribute('aria-label', level === 0 ? 'Unmute' : 'Mute');
    volume.value = level;
    volume.style.setProperty('--fill', `${level * 100}%`);
  });
  volume.style.setProperty('--fill', '100%');
  video.addEventListener('error', () => fail(video.error?.message));
  video.addEventListener('click', () => (speedMenu.hidden ? togglePlay() : openSpeedMenu(false)));
  video.addEventListener('dblclick', () => toggleFullscreen());

  seek.addEventListener('input', () => {
    if (!video.duration) return;
    video.currentTime = seek.value * video.duration;
    render();
  });
  $('timeline').addEventListener('pointermove', (e) => {
    const box = seek.getBoundingClientRect();
    const at = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    $('hover-time').hidden = false;
    $('hover-time').textContent = clock(at * video.duration);
    $('hover-time').style.left = `${Math.min(box.width - 24, Math.max(24, at * box.width))}px`;
  });
  $('timeline').addEventListener('pointerleave', () => ($('hover-time').hidden = true));
  volume.addEventListener('input', () => setVolume(Number(volume.value)));

  $('play').addEventListener('click', togglePlay);
  $('big-play').addEventListener('click', play);
  $('back').addEventListener('click', () => skip(-10));
  $('forward').addEventListener('click', () => skip(10));
  $('mute').addEventListener('click', toggleMute);
  $('speed').addEventListener('click', () => openSpeedMenu(speedMenu.hidden));
  $('loop').addEventListener('click', toggleLoop);
  $('pip').addEventListener('click', togglePip);
  $('fullscreen').addEventListener('click', toggleFullscreen);
  player.addEventListener('pointermove', wake);
  player.addEventListener('pointerleave', wake);

  const keys = {
    ' ': togglePlay, k: togglePlay, j: () => skip(-10), l: () => skip(10),
    arrowleft: () => skip(-5), arrowright: () => skip(5),
    arrowup: () => nudgeVolume(0.05), arrowdown: () => nudgeVolume(-0.05),
    m: toggleMute, r: toggleLoop, p: togglePip, f: toggleFullscreen,
    '[': () => stepSpeed(-1), ']': () => stepSpeed(1),
  };
  document.addEventListener('keydown', (e) => {
    if ($('bar').hidden || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!speedMenu.hidden) {
      const move = { ArrowDown: 'nextElementSibling', ArrowUp: 'previousElementSibling' }[e.key];
      if (move) document.activeElement[move]?.focus();
      if (e.key === 'Escape') {
        openSpeedMenu(false);
        $('speed').focus();
      }
      if (move) e.preventDefault();
      return;
    }
    wake();
    if (e.key === ' ' && e.target.tagName === 'BUTTON') return; // Space presses the focused button.
    if (e.target === volume && e.key.startsWith('Arrow')) return;
    const action = keys[e.key.toLowerCase()];
    if (!action) return;
    e.preventDefault();
    action();
  });

  vscode.postMessage({ type: 'ready' });
})();
