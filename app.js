const video = byId('video');
const player = byId('player');
const playSurface = byId('play-surface');
const togglePlayButton = byId('toggle-play');
const progress = byId('seek');
const playbackTime = byId('time');
const autoplay = byId('autoplay');
const episodeList = byId('episodes');
const playerMessage = byId('player-message');
const embedPlayer = byId('embed-player');
const speedIndicator = byId('speed-indicator');
const fullscreen = byId('fullscreen');
const retrySource = byId('retry-source');
const watchSource = byId('watch-source');
const moreEpisodes = byId('more-episodes');
const tencentOrigin = 'https://v.qq.com';
const aiboxResolverUrl = 'https://aibox.eu.org/';
const sourceOptions = byId('source-options');
const episodeRanges = byId('episode-ranges');
const episodesPerRange = 24;
const watchParams = new URLSearchParams(location.search);
const favoriteToggle = byId('favorite-toggle');
const nextEpisode = byId('next-episode');
const rateButton = byId('playback-rate');
const ratePanel = byId('rate-panel');
const qualityButton = byId('quality-button');
const qualityPanel = byId('quality-panel');
const playerLoading = byId('player-loading');
const chooseEpisode = byId('choose-episode');
const playerEpisodes = byId('player-episodes');
const episodePanel = byId('episode-panel');
const episodePanelParent = episodePanel.parentElement;
const seekPreview = byId('seek-preview');
const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
let playbackRate = 1;
try {
  const saved = Number(localStorage.getItem('pianke.rate'));
  if (playbackRates.includes(saved)) playbackRate = saved;
} catch { /* Use the default speed. */ }

// Keep one interaction layer for direct video and controllable embeds.
Artplayer.LOG_VERSION = false;
Artplayer.RECONNECT_TIME_MAX = 0;
const art = new Artplayer({
  container: '#native-player', url: '', proxy: () => video,
  theme: '#a5e8cb', lang: 'zh-cn', hotkey: false, gesture: false,
  fastForward: false, playsInline: true, mutex: false,
});
let active;
let gesture;
let suppressClick = false;
let embedInstance = 0;
let controlsTimer;
let tapTimer;
let lastTap;
let surfacePointer;
let embedStatusTimer;
let loadingTimer;
let switchTimer;
let playbackRequest = 0;
let popupFocus;
let controlsPointerDown = false;
let hls;
let hlsScript;
let episodeRange = 0;

try { autoplay.checked = localStorage.getItem('pianke.autoplay') !== 'off'; } catch { /* Use the default. */ }
autoplay.addEventListener('change', () => writeStorage('pianke.autoplay', autoplay.checked ? 'on' : 'off'));

function tencentEpisodeUrl(show, vid) {
  return `${tencentOrigin}/x/cover/${show.coverId}/${vid}.html`;
}

function episodePageUrl(show, episode) {
  return episode.url || tencentEpisodeUrl(show, episode.vid);
}

function episodeUrlKey(value) {
  const url = platformUrl(value);
  if (url && ['www.iqiyi.com', 'm.iqiyi.com'].includes(url.hostname) && /^\/[vwp]_[a-z0-9]+\.html$/i.test(url.pathname)) {
    return 'iqiyi:' + url.pathname;
  }
  return value;
}

function episodeNumber(episode) {
  return Number(episode.title?.match(/^(?:第\s*)?(\d+)\s*(?:集|\s|$)/)?.[1]) || episode.number;
}

function episodeDisplayTitle(episode) {
  if (episode.subtitle) return `${episode.number} · ${episode.subtitle}`;
  if (/^\d+$/.test(episode.title) && Number(episode.title) === episode.number) return `第 ${episode.number} 集`;
  return episode.title;
}

function saveProgress(force = false) {
  if (!active?.started) return;
  const position = active.frame ? active.position : video.ended ? 0 : video.currentTime;
  if (!force && Math.abs(position - active.lastSaved) < 2) return;
  active.lastSaved = position;
  const { show, source, index } = active;
  const episode = source.episodes[index];
  const record = {
    id: show.id, source: source.id, episode: index, episodeTitle: episodeDisplayTitle(episode),
    episodeUrl: episodePageUrl(show, episode),
    position, title: show.title, poster: show.poster || '', lookupQuery: show.lookupQuery,
    grouped: show.grouped,
  };
  const watchHistory = [record, ...readHistory().filter(item => item.id !== record.id)].slice(0, 20);
  writeStorage(historyKey, JSON.stringify(watchHistory));
}

function renderProgress() {
  if (!active) return;
  const { position, duration } = mediaProgress();
  const seekable = Number.isFinite(duration) && duration > 0;
  progress.disabled = !seekable;
  progress.max = seekable ? String(duration) : '1';
  progress.value = seekable ? String(position) : '0';
  playbackTime.textContent = `${displayTime(position)} / ${displayTime(duration)}`;
  progress.setAttribute('aria-valuetext', playbackTime.textContent);
}

function isPlaying() {
  if (active?.source.kind === 'native') return !video.paused && !video.ended && !video.error;
  return active?.playing === true;
}

function labelPlayerButton(button, label, iconName) {
  button.setAttribute('aria-label', label);
  button.title = label;
  button.querySelector('use').setAttribute('href', iconHref(iconName));
}

function renderPlayState() {
  const playing = isPlaying();
  const label = playing ? '暂停' : '播放';
  byId('big-play').hidden = playing || active?.loading || active?.source.kind === 'resolver';
  byId('big-play').disabled = active?.source.kind === 'tencent' && !active.embedReady;
  labelPlayerButton(togglePlayButton, label, playing ? 'pause' : 'play');
  togglePlayButton.disabled = active?.source.kind === 'tencent' && !active.embedReady;
  rateButton.disabled = active?.source.kind === 'tencent' && !active.embedReady;
  showControls();
}

function setLoading(loading, label = '正在缓冲…') {
  if (!active) return;
  if (loading && active.loadingTimedOut) return;
  const changed = active.loading !== loading;
  active.loading = loading;
  player.dataset.loading = String(loading);
  playerLoading.hidden = !loading;
  byId('loading-label').textContent = label;
  if (!loading) clearTimeout(loadingTimer);
  else if (changed) {
    const request = active;
    loadingTimer = setTimeout(() => {
      if (active !== request) return;
      active.loadingTimedOut = true;
      setLoading(false);
      showPlayerMessage('加载时间较长，可重试或切换片源。');
    }, 25000);
  }
  if (changed) renderPlayState();
}

function showPlayerMessage(message) {
  if (message) {
    setLoading(false);
    if (active) active.loadingTimedOut = true;
  }
  playerMessage.textContent = message;
  playerMessage.hidden = !message;
  if (message) showControls();
}

function playVideo() {
  const request = active;
  if (!request || video.error) return;
  video.play().catch(error => {
    if (active !== request || error.name === 'AbortError' || video.error) return;
    showPlayerMessage(error.name === 'NotAllowedError' ? '点击播放按钮继续播放。' : '视频暂时无法播放。');
  });
}

function togglePlayback() {
  if (!active || active.source.kind === 'resolver') return;
  showControls();
  active.loadingTimedOut = false;
  if (active?.source.kind === 'tencent') sendEmbed('send', isPlaying() ? 'pause' : 'play');
  else if (isPlaying()) video.pause();
  else playVideo();
}

function sendEmbed(type, action, value = [], seq = active?.instance) {
  if (!active?.embedReady) return;
  active.frame.contentWindow?.postMessage({ type, action, seq, value }, tencentOrigin);
}

function queryEmbed(action) {
  sendEmbed('send', action, [], active.requestId);
}

function pollEmbed() {
  if (active?.source.kind !== 'tencent' || !active.embedReady || document.hidden) return;
  if (active.awaitingVid) queryEmbed('getVid');
  else {
    for (const action of ['getPlayerState', 'getCurrentTime', 'getDuration', 'getVideoSize']) queryEmbed(action);
  }
}

function startEmbedPolling() {
  clearInterval(embedStatusTimer);
  pollEmbed();
  embedStatusTimer = setInterval(pollEmbed, 800);
}

function mountEmbed(show, episode, position) {
  const frame = document.createElement('iframe');
  frame.title = `${show.title} · ${episodeDisplayTitle(episode)}`;
  frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
  frame.allowFullscreen = true;
  const url = new URL('/txp/iframe/player.html', tencentOrigin);
  active.frame = frame;
  active.instance = `pianke-${++embedInstance}`;
  active.awaitingVid = true;
  url.search = new URLSearchParams({
    vid: episode.vid,
    autoplay: 'true',
    starttime: String(position),
    origin: location.origin,
    playerSpecifyId: active.instance,
  });
  frame.src = url;
  watchSource.href = tencentEpisodeUrl(show, episode.vid);
  embedPlayer.replaceChildren(frame);
}

function mountResolver(show, episode) {
  const frame = document.createElement('iframe');
  frame.title = `${show.title} · ${episodeDisplayTitle(episode)} · ${active.source.name}`;
  frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
  frame.allowFullscreen = true;
  frame.sandbox = 'allow-scripts allow-same-origin allow-presentation';
  const episodeUrl = episodePageUrl(show, episode);
  const url = new URL(active.source.url);
  url.search = new URLSearchParams({ url: episodeUrl, autoplay: '1' });
  frame.src = url;
  watchSource.href = episodeUrl;
  active.frame = frame;
  embedPlayer.replaceChildren(frame);
  frame.addEventListener('load', () => {
    if (active?.frame !== frame) return;
    if (active.source.url === aiboxResolverUrl) {
      clearInterval(embedStatusTimer);
      requestResolverStatus();
      embedStatusTimer = setInterval(requestResolverStatus, 1500);
    } else setLoading(false);
  });
}

retrySource.addEventListener('click', () => {
  if (!active) return;
  const { show, source, index } = active;
  let position = active.position;
  if (source.kind === 'native') position = video.ended ? 0 : video.currentTime || active.resumePosition;
  selectEpisode(show, source, index, { position, play: true, reload: true });
});

window.addEventListener('message', event => {
  const frame = active?.frame;
  if (!frame || event.source !== frame.contentWindow || event.origin !== new URL(frame.src).origin) return;
  if (active.source.url === aiboxResolverUrl) {
    receiveResolverStatus(event.data);
    return;
  }
  if (active.source.kind !== 'tencent') return;
  const { type, action, args, playerSpecifyId, seq, value } = event.data || {};
  if (type === 'send') {
    if (seq !== active.requestId) return;
    if (action === 'getVid' && value === active.source.episodes[active.index].vid) {
      active.awaitingVid = false;
      clearTimeout(switchTimer);
      pollEmbed();
    }
    if (active.awaitingVid) return;
    if (action === 'getDuration' && Number.isFinite(value) && value > 0) {
      active.duration = value;
      renderProgress();
    }
    if (action === 'getCurrentTime' && Number.isFinite(value)) {
      active.position = value;
      renderProgress();
      saveProgress();
    }
    if (action === 'getVideoSize' && Number.isFinite(value?.height)) {
      active.videoHeight = value.height;
      renderQuality();
    }
    if (action === 'getPlayerState') {
      if (value === 1) markEmbedPlaying();
      if (value === 3 || value === -1) setLoading(true);
      if (value === 2) { active.playing = false; setLoading(false); renderPlayState(); }
    }
    return;
  }
  if (playerSpecifyId !== active.instance) return;
  if (type === 'ready') {
    if (active.embedReady) return;
    active.embedReady = true;
    for (const name of ['VIDEO_DURATION_CHANGE', 'VIDEO_PLAYING', 'VIDEO_PAUSE', 'VIDEO_END', 'VIDEO_AUTOPLAY_BLOCKED', 'VIDEO_LOAD_START', 'VIDEO_BUFFERING', 'VIDEO_SEEKING', 'VIDEO_SEEKED', 'VIDEO_CANPLAY', 'timeupdate', 'error']) {
      sendEmbed('listen', name);
    }
    sendEmbed('send', 'setPlaybackRate', [playbackRate]);
    startEmbedPolling();
    renderPlayState();
    return;
  }
  if (type !== 'listen') return;
  if (active.awaitingVid) { queryEmbed('getVid'); return; }
  if (action === 'VIDEO_DURATION_CHANGE') queryEmbed('getDuration');
  if (['VIDEO_LOAD_START', 'VIDEO_BUFFERING', 'VIDEO_SEEKING'].includes(action)) setLoading(true);
  if (action === 'VIDEO_CANPLAY' || action === 'VIDEO_SEEKED') setLoading(false);
  if (action === 'VIDEO_PLAYING') markEmbedPlaying();
  if (action === 'VIDEO_PAUSE' || action === 'VIDEO_AUTOPLAY_BLOCKED' || action === 'error') {
    active.playing = false;
    restoreSpeed();
    if (active.started || action !== 'VIDEO_PAUSE') setLoading(false);
    renderPlayState();
    saveProgress(true);
    if (action === 'error') showPlayerMessage('腾讯播放器暂时无法播放，可打开原站观看。');
    if (action === 'VIDEO_AUTOPLAY_BLOCKED') showPlayerMessage('点击播放按钮继续播放。');
  }
  if (action === 'timeupdate' && Number.isFinite(args?.[0]?.currentTime)) {
    active.position = args[0].currentTime;
    renderProgress();
    saveProgress();
  }
  if (action === 'VIDEO_END' && active.started) finishEpisode();
});

function markEmbedPlaying() {
  const started = !active.started;
  const changed = !active.playing;
  active.playing = true;
  active.finished = false;
  active.started = true;
  active.loadingTimedOut = false;
  setLoading(false);
  showPlayerMessage('');
  if (changed) renderPlayState();
  if (started) saveProgress(true);
}

function finishEpisode() {
  if (!active || active.finished) return;
  active.finished = true;
  restoreSpeed();
  if (active.frame) {
    active.playing = false;
    active.seekPreview = undefined;
    active.position = 0;
    renderProgress();
  }
  renderPlayState();
  saveProgress(true);
  const { show, source, index } = active;
  if (autoplay.checked && index + 1 < source.episodes.length) {
    selectEpisode(show, source, index + 1, { play: true });
  }
}

function unloadPlayer() {
  restoreSpeed();
  cancelSurfaceGesture();
  closePlayerPopup();
  clearTimeout(controlsTimer);
  clearTimeout(tapTimer);
  lastTap = null;
  clearInterval(embedStatusTimer);
  clearTimeout(loadingTimer);
  clearTimeout(switchTimer);
  active = null;
  embedPlayer.replaceChildren();
  hls?.destroy();
  hls = null;
  video.pause();
  video.playbackRate = 1;
  if (video.hasAttribute('src')) {
    video.removeAttribute('src');
    video.load();
  }
}

function loadHls() {
  hlsScript ??= new Promise(resolve => {
    const script = document.createElement('script');
    script.src = './assets/hls.js';
    script.addEventListener('load', resolve, { once: true });
    script.addEventListener('error', () => {
      script.remove();
      hlsScript = undefined;
      resolve();
    }, { once: true });
    document.head.append(script);
  });
  return hlsScript;
}

async function selectEpisode(show, source, index, { position = 0, play = false, reload = false } = {}) {
  saveProgress(true);
  const changedSource = active?.source !== source;
  const previous = active;
  const resolverToken = previous?.resolverTokens?.get(index);
  const resolverNext = index === previous?.index + 1 && previous.resolverHasNext;
  const reuse = !reload && !changedSource && previous?.frame &&
    (source.kind === 'tencent' && previous.embedReady ||
      source.url === aiboxResolverUrl && previous.resolverReady && (resolverToken || resolverNext));
  if (reuse) {
    restoreSpeed();
    cancelSurfaceGesture();
    closePlayerPopup();
    clearTimeout(loadingTimer);
    clearTimeout(switchTimer);
    clearTimeout(tapTimer);
    lastTap = null;
  } else unloadPlayer();
  const episode = source.episodes[index];
  const title = episodeDisplayTitle(episode);
  active = { show, source, index, position, resumePosition: position, started: false, lastSaved: 0, shouldPlay: play, requestId: `play-${++playbackRequest}` };
  if (reuse) {
    Object.assign(active, {
      frame: previous.frame, instance: previous.instance, embedReady: previous.embedReady,
      resolverReady: previous.resolverReady, resolverTokens: previous.resolverTokens,
    });
    active.frame.title = `${show.title} · ${title}`;
  }
  player.dataset.platformControls = 'false';
  byId('return-controls').hidden = true;
  byId('watch-source-label').textContent = source.name;
  showPlayerMessage('');
  const native = source.kind === 'native';
  const embedded = source.kind === 'resolver';
  const manualEpisodes = embedded && source.url !== aiboxResolverUrl && source.episodes.length > 1;
  player.dataset.embedded = String(embedded);
  byId('next-episode-label').hidden = !manualEpisodes;
  let playbackHelp = embedded ? '播放和倍速请使用画面内控件。' : '双击播放 / 暂停 · 横向拖动调整进度 · 长按 3 倍速';
  if (manualEpisodes) {
    playbackHelp = '当前片源需要手动点击「下一集」。';
    const autoplaySource = sourcesFor(show).find(item => item.kind === 'native' && item.episodes.length > 1);
    if (autoplaySource) playbackHelp += `如需自动连播，可切换到「${autoplaySource.name}」。`;
  }
  byId('gesture-help').textContent = playbackHelp;
  byId('player-title').textContent = `${show.title} · ${title}`;
  setLoading(true, `正在加载 ${title}…`);
  byId('native-player').hidden = !native;
  video.playbackRate = playbackRate;
  const controllable = native || source.kind === 'tencent';
  video.hidden = !native;
  playSurface.hidden = !controllable;
  byId('big-play').hidden = !controllable;
  rateButton.hidden = !controllable;
  embedPlayer.hidden = native;
  watchSource.hidden = native;
  const providerName = source.name.split(' · ')[0];
  watchSource.setAttribute('aria-label', `在${providerName}原站观看`);
  watchSource.title = `在${providerName}原站观看`;
  byId('player-progress').hidden = !controllable;
  togglePlayButton.hidden = !controllable;
  renderRate();
  renderQuality();
  if (controllable) renderProgress();
  renderPlayState();
  const nextRange = Math.floor(index / episodesPerRange);
  if (changedSource || episodeRange !== nextRange) {
    episodeRange = nextRange;
    renderEpisodeOptions(show, source);
  }
  updateEpisodeSelection();
  if (!native) {
    if (reuse) {
      watchSource.href = episodePageUrl(show, episode);
      if (source.kind === 'tencent') {
        active.awaitingVid = true;
        sendEmbed('send', 'play', [{ vid: episode.vid }, { startTime: position }]);
        startEmbedPolling();
      } else {
        active.pendingEpisodeUrl = episodePageUrl(show, episode);
        active.pendingResolverToken = resolverToken;
        active.frame.contentWindow?.postMessage({
          source: 'yingji-host', version: 1,
          type: resolverToken ? 'playerepisodechange' : 'playernext', token: resolverToken, position,
        }, new URL(active.frame.src).origin);
      }
      const request = active;
      switchTimer = setTimeout(() => {
        if (active !== request) return;
        selectEpisode(show, source, index, { position, play: true, reload: true });
      }, 8000);
    } else if (source.kind === 'tencent') mountEmbed(show, episode, position);
    else mountResolver(show, episode);
    return;
  }
  video.poster = episode.poster || show.poster || '';
  art.loading.show = false;
  video.autoplay = play;
  if (mediaTypeFromValue(episode.url) === 'hls') {
    const request = active;
    if (!window.Hls) await loadHls();
    if (active !== request) return;
    if (window.Hls?.isSupported()) {
      hls = new window.Hls();
      hls.on(window.Hls.Events.ERROR, (event, details) => {
        if (active !== request || !details.fatal) return;
        showPlayerMessage('当前片源暂时无法播放，可重试或切换片源。');
      });
      for (const event of [window.Hls.Events.MANIFEST_PARSED, window.Hls.Events.LEVEL_SWITCHED]) {
        hls.on(event, () => { if (active === request) renderQuality(); });
      }
      hls.loadSource(episode.url);
      hls.attachMedia(video);
      return;
    }
    if (!video.canPlayType('application/vnd.apple.mpegurl')) {
      showPlayerMessage('当前浏览器无法播放这条 HLS 线路。');
      return;
    }
  }
  video.src = episode.url;
  if (play) playVideo();
}

function renderEpisodeOptions(show, source) {
  const canSelectEpisode = source.episodes.length > 1;
  byId('episode-heading').parentElement.hidden = !canSelectEpisode;
  autoplay.closest('label').hidden = !canSelectEpisode || source.kind === 'resolver';
  episodeList.hidden = !canSelectEpisode;
  const rangeCount = Math.ceil(source.episodes.length / episodesPerRange);
  episodeRanges.hidden = rangeCount < 2;
  episodeRanges.replaceChildren(...Array.from({ length: rangeCount < 2 ? 0 : rangeCount }, (_, range) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${range * episodesPerRange + 1}–${Math.min((range + 1) * episodesPerRange, source.episodes.length)}`;
    button.setAttribute('aria-pressed', String(range === episodeRange));
    button.addEventListener('click', () => {
      episodeRange = range;
      renderEpisodeOptions(show, source);
      updateEpisodeSelection();
      episodeRanges.children[range]?.focus({ preventScroll: true });
    });
    return button;
  }));
  const start = episodeRange * episodesPerRange;
  const visible = canSelectEpisode ? source.episodes.slice(start, start + episodesPerRange) : [];
  const buttons = visible.map((episode, offset) => {
    const position = start + offset;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'episode';
    if (episode.poster) {
      const image = document.createElement('img');
      image.referrerPolicy = 'no-referrer';
      image.src = episode.poster;
      image.alt = '';
      button.append(image);
    }
    const text = document.createElement('span');
    const prefix = episode.number || position + 1;
    const title = episodeDisplayTitle(episode);
    text.textContent = episode.subtitle || /^第\s*\d+\s*集$/.test(title) ? title : `${prefix} · ${title}`;
    button.append(text);
    button.addEventListener('click', () => {
      if (active?.index !== position || source.kind === 'resolver' || video.error) selectEpisode(show, source, position, { play: true });
      else {
        togglePlaybackIfPaused();
        closePlayerPopup(true);
      }
    });
    return button;
  });
  episodeList.replaceChildren(...buttons);
  episodeList.scrollTop = 0;
}

function updateEpisodeSelection() {
  const { show, source, index } = active;
  byId('episode-panel').hidden = source.episodes.length < 2 && sourcesFor(show).length < 2;
  for (const [offset, button] of [...episodeList.children].entries()) {
    button.setAttribute('aria-pressed', String(episodeRange * episodesPerRange + offset === index));
  }
  for (const button of sourceOptions.children) {
    button.setAttribute('aria-pressed', String(button.dataset.source === source.id));
  }
  nextEpisode.hidden = source.episodes.length < 2;
  nextEpisode.disabled = index + 1 >= source.episodes.length;
  chooseEpisode.hidden = source.episodes.length < 2;
  moreEpisodes.hidden = !show.episodesIncomplete && (!show.more || source.episodes.length >= show.more.lastEpisode);
  if (!moreEpisodes.hidden) {
    moreEpisodes.href = show.coverId ? `${tencentOrigin}/x/cover/${show.coverId}.html` : episodePageUrl(show, source.episodes[0]);
    moreEpisodes.querySelector('span').textContent = '在原站查看全部集数';
  }
}

function switchSource(show, source) {
  if (!active || active.source.id === source.id) return;
  const current = active.source.episodes[active.index];
  let matching = source.episodes.findIndex(episode => episodeUrlKey(episodePageUrl(show, episode)) === episodeUrlKey(episodePageUrl(show, current)) || searchKey(episode.title) === searchKey(current.title));
  const number = episodeNumber(current);
  if (matching < 0 && number) matching = source.episodes.findIndex(episode => episodeNumber(episode) === number);
  if (matching < 0 && active.source.episodes.length === 1 && source.episodes.length === 1) matching = 0;
  if (matching < 0) {
    showPlayerMessage('这条片源没有当前集，请选择其他片源。');
    return;
  }
  const index = matching;
  const position = active.frame ? active.position : video.currentTime;
  selectEpisode(show, source, index, { position, play: true });
}

function renderFavorite() {
  const saved = readRecords(favoritesKey).some(item => item.id === active?.show.id);
  favoriteToggle.setAttribute('aria-pressed', String(saved));
  favoriteToggle.querySelector('span').textContent = saved ? '已收藏' : '收藏';
}

favoriteToggle.addEventListener('click', () => {
  if (!active) return;
  const { id, title, label, poster, lookupQuery, grouped } = active.show;
  const saved = !readRecords(favoritesKey).some(item => item.id === id);
  const status = byId('favorite-status');
  status.hidden = setFavorite({ id, title, label, poster, lookupQuery, grouped }, saved);
  renderFavorite();
});
window.addEventListener('pageshow', renderFavorite);
window.addEventListener('storage', event => {
  if (event.key === favoritesKey || event.key === null) renderFavorite();
});

function showWatch(show) {
  const record = readHistory().find(item => item.id === show.id || show.members?.some(member => member.id === item.id));
  const saved = readRecords(favoritesKey).find(item => item.id === show.id || show.members?.some(member => member.id === item.id));
  show = { ...show, id: record?.id || saved?.id || show.id };
  const sources = sourcesFor(show);
  const source = sources.find(item => item.id === record?.source || item.id === 'qq-' + record?.source ||
    item.ownerId === record?.id && (item.originalId === record?.source || item.originalId === 'qq-' + record?.source)) || sources[0];
  const requestedIndex = source.episodes.findIndex(episode => episodeUrlKey(episodePageUrl(show, episode)) === episodeUrlKey(show.initialEpisodeUrl));
  let index = -1;
  if (record?.episodeUrl) {
    index = source.episodes.findIndex(episode => episodeUrlKey(episodePageUrl(show, episode)) === episodeUrlKey(record.episodeUrl));
  } else if (Number.isInteger(record?.episode) && source.episodes[record.episode]) {
    index = record.episode;
  }
  if (index < 0 && record) {
    const number = episodeNumber({ title: record.episodeTitle, number: record.episode + 1 });
    index = source.episodes.findIndex(episode => episodeNumber(episode) === number);
  }
  // Older pasted links saved their only entry as “正片”, even for a later episode.
  if (index < 0 || record?.episodeTitle === '正片' && requestedIndex >= 0) index = Math.max(0, requestedIndex);
  byId('watch-title').textContent = show.title;
  document.title = `${show.title} · 片刻`;
  const showSourceOptions = sources.length > 1;
  byId('source-panel').hidden = !showSourceOptions;
  sourceOptions.replaceChildren(...(showSourceOptions ? sources : []).map(item => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.source = item.id;
    button.textContent = item.name;
    button.addEventListener('click', () => switchSource(show, item));
    return button;
  }));
  const position = Number.isFinite(record?.position) ? Math.max(record.position, 0) : 0;
  selectEpisode(show, source, index, { position, play: true });
  renderFavorite();
}

async function openWatchPage() {
  const back = byId('watch-back');
  const backLabel = back.querySelector('span');
  const from = watchParams.get('from');
  const query = watchParams.get('q');
  if (from === 'favorites') {
    back.href = './favorites.html';
    backLabel.textContent = '返回我的收藏';
  } else if (from === 'search' || (!from && query)) {
    back.href = searchUrl(query);
    backLabel.textContent = '返回搜索结果';
  } else if (from === 'library' || (!from && watchParams.has('category'))) {
    back.href = libraryUrl({ category: watchParams.get('category') });
    backLabel.textContent = '返回片库';
  } else {
    back.href = './';
    backLabel.textContent = '返回最近观看';
  }
  const status = byId('watch-status');
  const id = watchParams.get('id');
  let show = catalogById.get(id);
  const record = [...readHistory(), ...readRecords(favoritesKey)].find(item => item.id === id);
  if (!show && (watchParams.get('grouped') === '1' || record?.grouped) && catalogId(id)) {
    const lookupQuery = watchParams.get('lookup') || record?.lookupQuery || query || record?.title || '';
    try {
      ({ show } = await fetchCatalog(`/api/search/show/${id}?${new URLSearchParams({ q: lookupQuery })}`));
    } catch {
      status.textContent = '暂时无法读取影片片源，可返回搜索结果重试。';
      return;
    }
  }
  if (catalogById.has(id) && show?.coverId) {
    try {
      const { show: resolved } = await fetchCatalog(`/api/platform/resolve?${new URLSearchParams({ url: `${tencentOrigin}/x/cover/${show.coverId}.html` })}`);
      show = { ...resolved, id: show.id };
    } catch {
      status.textContent = '暂时无法读取平台播放列表，可返回搜索结果重试。';
      return;
    }
  }
  const assetId = id?.match(/^ws-(\d{1,10})$/)?.[1];
  if (!show && assetId) {
    try {
      ({ show } = await fetchCatalog(`/api/show/${assetId}`));
    } catch {
      status.textContent = '暂时无法打开这部影片。';
      return;
    }
  }
  if (!show && /^platform-[a-zA-Z0-9]{1,40}$/.test(id)) {
    const record = [...readHistory(), ...readRecords(favoritesKey)].find(item => item.id === id);
    const lookupQuery = watchParams.get('lookup') || record?.lookupQuery || query || record?.title || '';
    const params = new URLSearchParams({ q: lookupQuery });
    try {
      ({ show } = await fetchCatalog(`/api/platform/show/${id}?${params}`));
    } catch {
      status.textContent = '暂时无法读取平台播放列表，可返回搜索结果重试。';
      return;
    }
  }
  if (!show && (!id || id === 'direct')) {
    const url = id === 'direct'
      ? readHistory().find(record => mediaTypeFromValue(record.id))?.id
      : new URLSearchParams(location.hash.slice(1)).get('url');
    if (mediaTypeFromValue(url)) show = makeDirectShow(new URL(url));
    else if (platformUrl(url)) {
      try {
        ({ show } = await fetchCatalog(`/api/platform/resolve?${new URLSearchParams({ url })}`));
      } catch {
        status.textContent = '暂时无法读取平台播放列表。';
        return;
      }
    }
  }
  if (!show) {
    status.textContent = '找不到要播放的影片。';
    return;
  }
  status.textContent = show.sourceWarning || '';
  status.hidden = !show.sourceWarning;
  byId('watch-view').hidden = false;
  showWatch(show);
}

function mediaProgress() {
  if (!active) return { position: 0, duration: NaN };
  return {
    position: active.seekPreview ?? (active.frame ? active.position : video.currentTime),
    duration: active.frame ? active.duration : video.duration,
  };
}

function seekTo(position) {
  const { duration } = mediaProgress();
  if (!Number.isFinite(duration) || duration <= 0) return;
  const target = Math.max(0, Math.min(position, duration));
  if (active.source.kind === 'native') video.currentTime = target;
  if (active.source.kind === 'tencent') sendEmbed('send', 'seekTo', [target]);
  active.seekPreview = undefined;
  renderProgress();
  saveProgress(true);
}

function applyRate(rate) {
  if (active?.source.kind === 'tencent') sendEmbed('send', 'setPlaybackRate', [rate]);
  if (active?.source.kind === 'native') video.playbackRate = rate;
}

function renderRate() {
  rateButton.textContent = `${playbackRate}×`;
  for (const button of ratePanel.children) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.rate) === playbackRate));
  }
}

function renderQuality() {
  const native = active?.source.kind === 'native';
  qualityButton.hidden = !native && active?.source.kind !== 'tencent';
  const height = native ? video.videoHeight : active?.videoHeight;
  qualityButton.textContent = height > 0 ? `${height}p` : '清晰度';
}

qualityButton.addEventListener('click', () => {
  const native = active?.source.kind === 'native';
  const levels = native ? hls?.levels || [] : [];
  const options = [];
  if (levels.length > 1) {
    options.push({ label: '自动', selected: hls.autoLevelEnabled, level: -1 });
    levels.forEach((level, index) => {
      const height = level.height > 0 ? `${level.height}p` : `线路 ${index + 1}`;
      const duplicates = levels.filter(item => item.height === level.height).length > 1;
      const bitrate = duplicates && level.bitrate ? ` · ${(level.bitrate / 1e6).toFixed(1)} Mbps` : '';
      options.push({ label: height + bitrate, selected: !hls.autoLevelEnabled && hls.currentLevel === index, level: index });
    });
  }
  qualityPanel.replaceChildren();
  if (options.length) {
    for (const option of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = option.label;
      button.setAttribute('aria-pressed', String(option.selected));
      button.addEventListener('click', () => {
        hls.currentLevel = option.level;
        closePlayerPopup(true);
      });
      qualityPanel.append(button);
    }
  } else {
    const message = document.createElement('p');
    message.textContent = native
      ? '当前片源由浏览器按原有清晰度播放，未提供可切换的清晰度列表。'
      : '清晰度保持腾讯播放器的当前设置，可使用画面内菜单调整。';
    qualityPanel.append(message);
  }
  if (!native) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '使用腾讯播放器控件';
    button.addEventListener('click', () => {
      closePlayerPopup();
      player.dataset.platformControls = 'true';
      byId('return-controls').hidden = false;
    });
    qualityPanel.append(button);
  }
  openPlayerPopup(qualityButton, qualityPanel);
});
byId('return-controls').addEventListener('click', () => {
  player.dataset.platformControls = 'false';
  byId('return-controls').hidden = true;
  sendEmbed('send', 'setPlaybackRate', [playbackRate]);
  showControls();
});

function showControls() {
  player.classList.remove('controls-hidden');
  scheduleControlsHide();
}

function scheduleControlsHide() {
  clearTimeout(controlsTimer);
  if (active?.source.kind === 'resolver' || active?.loading || !isPlaying() || !ratePanel.hidden || !qualityPanel.hidden || !playerEpisodes.hidden || surfacePointer || gesture || controlsPointerDown) return;
  controlsTimer = setTimeout(hideControls, 3000);
}

function hideControls() {
  if (!ratePanel.hidden || !qualityPanel.hidden || !playerEpisodes.hidden) return;
  const focused = document.activeElement;
  if (byId('player-controls').contains(focused) || focused === byId('big-play')) {
    player.focus({ preventScroll: true });
  }
  player.classList.add('controls-hidden');
  clearTimeout(controlsTimer);
}

function closePlayerPopup(restoreFocus = false) {
  ratePanel.hidden = true;
  qualityPanel.hidden = true;
  playerEpisodes.hidden = true;
  rateButton.setAttribute('aria-expanded', 'false');
  qualityButton.setAttribute('aria-expanded', 'false');
  chooseEpisode.setAttribute('aria-expanded', 'false');
  episodePanelParent.append(episodePanel);
  if (restoreFocus) popupFocus?.focus({ preventScroll: true });
  scheduleControlsHide();
}

function openPlayerPopup(button, popup) {
  clearTimeout(tapTimer);
  lastTap = null;
  const wasOpen = !popup.hidden;
  closePlayerPopup();
  showControls();
  if (wasOpen) return;
  popupFocus = button;
  popup.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  clearTimeout(controlsTimer);
  if (popup === playerEpisodes) byId('episode-panel-host').append(episodePanel);
  popup.querySelector('[aria-pressed="true"], button')?.focus({ preventScroll: true });
}

ratePanel.replaceChildren(...playbackRates.map(rate => {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.rate = rate;
  button.textContent = `${rate}×`;
  button.addEventListener('click', () => {
    restoreSpeed();
    playbackRate = rate;
    writeStorage('pianke.rate', String(rate));
    applyRate(rate);
    renderRate();
    closePlayerPopup(true);
  });
  return button;
}));
rateButton.addEventListener('click', () => openPlayerPopup(rateButton, ratePanel));
chooseEpisode.addEventListener('click', () => openPlayerPopup(chooseEpisode, playerEpisodes));
byId('close-episodes').addEventListener('click', () => closePlayerPopup(true));
nextEpisode.addEventListener('click', () => {
  if (!active || nextEpisode.disabled) return;
  selectEpisode(active.show, active.source, active.index + 1, { play: true });
});
function togglePlaybackIfPaused() {
  if (!isPlaying()) togglePlayback();
}
byId('big-play').addEventListener('click', togglePlaybackIfPaused);
togglePlayButton.addEventListener('click', togglePlayback);

function restoreSpeed() {
  if (!gesture) return;
  const { timer, fast, rate } = gesture;
  gesture = null;
  clearTimeout(timer);
  if (fast) applyRate(rate);
  speedIndicator.hidden = true;
  scheduleControlsHide();
}

function startSpeedHold() {
  if (gesture || !isPlaying()) return;
  const press = { rate: playbackRate };
  gesture = press;
  clearTimeout(controlsTimer);
  press.timer = setTimeout(() => {
    if (gesture !== press || !isPlaying()) return;
    press.fast = true;
    applyRate(3);
    speedIndicator.hidden = false;
    suppressClick = true;
  }, 400);
}

function cancelSurfaceGesture() {
  surfacePointer = null;
  restoreSpeed();
  seekPreview.hidden = true;
  if (active) active.seekPreview = undefined;
  renderProgress();
}

playSurface.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || !active) return;
  suppressClick = false;
  const { position, duration } = mediaProgress();
  surfacePointer = { id: event.pointerId, x: event.clientX, y: event.clientY, position, duration };
  playSurface.setPointerCapture(event.pointerId);
  startSpeedHold();
  clearTimeout(controlsTimer);
});
playSurface.addEventListener('pointermove', event => {
  const pointer = surfacePointer;
  if (!pointer || pointer.id !== event.pointerId) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  if (!pointer.seeking && Math.hypot(dx, dy) < 12) return;
  suppressClick = true;
  restoreSpeed();
  if (!pointer.seeking && Math.abs(dy) > Math.abs(dx)) {
    cancelSurfaceGesture();
    return;
  }
  if (!Number.isFinite(pointer.duration) || pointer.duration <= 0) return;
  pointer.seeking = true;
  const span = Math.min(pointer.duration, 120);
  const width = playSurface.getBoundingClientRect().width || 1;
  active.seekPreview = Math.max(0, Math.min(pointer.duration, pointer.position + dx / width * span));
  const delta = Math.round(active.seekPreview - pointer.position);
  seekPreview.textContent = `${displayTime(active.seekPreview)} / ${displayTime(pointer.duration)}  ${delta >= 0 ? '+' : '−'}${Math.abs(delta)} 秒`;
  seekPreview.hidden = false;
  renderProgress();
});
playSurface.addEventListener('pointerup', event => {
  if (surfacePointer?.id !== event.pointerId) return;
  const seeking = surfacePointer.seeking;
  const position = active?.seekPreview;
  surfacePointer = null;
  restoreSpeed();
  if (seeking) seekTo(position);
  seekPreview.hidden = true;
  scheduleControlsHide();
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  playSurface.addEventListener(type, () => {
    if (!surfacePointer) return;
    suppressClick = true;
    cancelSurfaceGesture();
    scheduleControlsHide();
  });
}
playSurface.addEventListener('click', event => {
  if (suppressClick) return;
  const now = Date.now();
  const previous = lastTap;
  clearTimeout(tapTimer);
  if (previous && now - previous.time < 300 && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) < 32) {
    lastTap = null;
    togglePlayback();
    return;
  }
  lastTap = { time: now, x: event.clientX, y: event.clientY };
  tapTimer = setTimeout(() => {
    lastTap = null;
    if (!ratePanel.hidden || !qualityPanel.hidden || !playerEpisodes.hidden) closePlayerPopup(true);
    else if (player.classList.contains('controls-hidden')) showControls();
    else hideControls();
  }, 300);
});
playSurface.addEventListener('contextmenu', event => event.preventDefault());
player.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    closePlayerPopup(true);
    if (player.classList.contains('web-fullscreen')) toggleFullscreen();
    return;
  }
  if (event.target.closest('button, input, a')) return;
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    togglePlayback();
  }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    seekTo(mediaProgress().position + (event.key === 'ArrowRight' ? 10 : -10));
    showControls();
  }
});
player.addEventListener('pointermove', event => {
  if (event.pointerType === 'mouse' && !surfacePointer) showControls();
});
player.addEventListener('focusin', showControls);
byId('player-controls').addEventListener('pointerdown', () => {
  clearTimeout(tapTimer);
  lastTap = null;
  controlsPointerDown = true;
  showControls();
});
window.addEventListener('pointerup', () => {
  controlsPointerDown = false;
  scheduleControlsHide();
});
window.addEventListener('pointercancel', () => {
  controlsPointerDown = false;
  scheduleControlsHide();
});
window.addEventListener('blur', cancelSurfaceGesture);
window.addEventListener('pagehide', () => saveProgress(true));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  cancelSurfaceGesture();
  saveProgress(true);
});
progress.addEventListener('input', () => {
  if (!active) return;
  active.seekPreview = Number(progress.value);
  renderProgress();
  showControls();
});
progress.addEventListener('change', () => {
  if (active?.seekPreview !== undefined) seekTo(active.seekPreview);
});
progress.addEventListener('pointercancel', () => {
  if (!active) return;
  active.seekPreview = undefined;
  renderProgress();
});

// The resolver's public host protocol exposes status, seek, episodes and panels.
// Playback and speed stay with its own UI until it exposes those commands.
function requestResolverStatus() {
  if (active?.source.url !== aiboxResolverUrl || document.hidden) return;
  active.frame.contentWindow?.postMessage({ source: 'yingji-host', version: 1, type: 'playerstatusrequest' }, new URL(active.frame.src).origin);
}

function receiveResolverStatus(data) {
  if (data?.source !== 'yingji-player' || data.version !== 1) return;
  let episodeChanged = false;
  if (Number.isFinite(data.ts)) {
    if (data.ts < (active.resolverTimestamp || 0)) return;
    active.resolverTimestamp = data.ts;
  }
  const episodeUrl = data.episode?.episode_id || data.current_episode?.episode_id || data.episode_id;
  let token = webUrl(episodeUrl) ? episodeUrl : data.token;
  const knownToken = [...(active.resolverTokens || [])].find(([, value]) => value === data.current_episode?.token || value === data.token);
  if (!webUrl(token) && knownToken && active.source.episodes[knownToken[0]]) {
    token = episodePageUrl(active.show, active.source.episodes[knownToken[0]]);
  }
  if (active.pendingResolverToken && [data.current_episode?.token, data.token].includes(active.pendingResolverToken)) {
    token = active.pendingEpisodeUrl;
  }
  if (typeof token === 'string') {
    if (active.pendingEpisodeUrl && episodeUrlKey(token) !== episodeUrlKey(active.pendingEpisodeUrl)) return;
    const index = active.source.episodes.findIndex(episode => episodeUrlKey(episodePageUrl(active.show, episode)) === episodeUrlKey(token));
    if (index < 0) return;
    active.resolverReady = true;
    if (active.pendingEpisodeUrl) {
      active.pendingEpisodeUrl = undefined;
      active.pendingResolverToken = undefined;
      clearTimeout(switchTimer);
    }
    if (index !== active.index) {
      saveProgress(true);
      episodeChanged = true;
      active.index = index;
      active.position = 0;
      active.started = false;
      active.finished = false;
      episodeRange = Math.floor(index / episodesPerRange);
      renderEpisodeOptions(active.show, active.source);
      updateEpisodeSelection();
      const title = episodeDisplayTitle(active.source.episodes[index]);
      byId('player-title').textContent = `${active.show.title} · ${title}`;
      active.frame.title = `${active.show.title} · ${title} · ${active.source.name}`;
    }
  } else return;
  if ('has_next_episode' in data) active.resolverHasNext = data.has_next_episode === true;
  active.resolverTokens ??= new Map();
  const current = data.current_episode;
  if (current?.token) active.resolverTokens.set(active.index, current.token);
  if (current?.next_episode_token) active.resolverTokens.set(active.index + 1, current.next_episode_token);
  if (current?.previous_episode_token) active.resolverTokens.set(active.index - 1, current.previous_episode_token);
  const state = data.playback || data;
  if (Number.isFinite(state.position)) active.position = Math.max(0, state.position);
  if (Number.isFinite(state.duration)) active.duration = state.duration;
  if (active.resumePosition > 0 && active.duration > active.resumePosition) {
    active.frame.contentWindow?.postMessage({
      source: 'yingji-host', version: 1, type: 'playerseek', position: active.resumePosition,
    }, new URL(active.frame.src).origin);
    active.resumePosition = 0;
  }
  active.playing = state.paused === false && !state.ended;
  const ready = state.ready_state >= 3 || data.type === 'playing' ||
    state.ready_state === undefined && active.playing && state.duration > 0;
  if (ready || ['error', 'autoplayblocked'].includes(data.type)) setLoading(false);
  if (active.playing) active.started = true;
  if (active.started) saveProgress(episodeChanged);
  if (data.type === 'ended' && data.ended === true && active.started) finishEpisode();
}

video.addEventListener('durationchange', () => {
  if (active?.source.kind === 'native') renderProgress();
});
video.addEventListener('loadedmetadata', () => {
  if (active?.source.kind !== 'native') return;
  video.playbackRate = playbackRate;
  renderQuality();
  const position = active.resumePosition;
  active.resumePosition = 0;
  if (position > 0 && position < video.duration - 0.25) video.currentTime = position;
  if (active.shouldPlay) playVideo();
});
video.addEventListener('timeupdate', () => {
  if (active?.source.kind !== 'native') return;
  renderProgress();
  saveProgress();
});
video.addEventListener('playing', () => {
  if (active?.source.kind !== 'native' || video.paused) return;
  active.started = true;
  active.finished = false;
  active.loadingTimedOut = false;
  setLoading(false);
  showPlayerMessage('');
  renderPlayState();
  saveProgress(true);
});
video.addEventListener('pause', () => {
  if (active?.source.kind !== 'native' || !video.paused) return;
  restoreSpeed();
  if (active.started) setLoading(false);
  renderPlayState();
  saveProgress(true);
});
video.addEventListener('ended', () => {
  if (active?.source.kind === 'native' && video.ended) finishEpisode();
});
video.addEventListener('error', () => {
  if (active?.source.kind !== 'native' || !video.error) return;
  restoreSpeed();
  showPlayerMessage('视频暂时无法加载，可重试或切换片源。');
  renderPlayState();
});
for (const event of ['waiting', 'seeking']) {
  video.addEventListener(event, () => {
    if (active?.source.kind === 'native' && !video.ended) setLoading(true);
  });
}
video.addEventListener('canplay', () => {
  if (active?.source.kind === 'native') setLoading(false);
});
video.addEventListener('resize', () => {
  if (active?.source.kind === 'native') renderQuality();
});
function renderFullscreen() {
  const expanded = document.fullscreenElement === player || player.classList.contains('web-fullscreen');
  labelPlayerButton(fullscreen, expanded ? '退出全屏' : '全屏', expanded ? 'exit-screen' : 'screen');
  showControls();
}
document.addEventListener('fullscreenchange', renderFullscreen);
async function toggleFullscreen() {
  closePlayerPopup();
  try {
    if (player.classList.contains('web-fullscreen')) {
      player.classList.remove('web-fullscreen');
      document.body.classList.remove('player-expanded');
    } else if (document.fullscreenElement === player) await document.exitFullscreen();
    else if (document.fullscreenEnabled && player.requestFullscreen) await player.requestFullscreen();
    else {
      player.classList.add('web-fullscreen');
      document.body.classList.add('player-expanded');
    }
    renderFullscreen();
  } catch {
    player.classList.add('web-fullscreen');
    document.body.classList.add('player-expanded');
    renderFullscreen();
  }
}
fullscreen.addEventListener('click', toggleFullscreen);

openWatchPage();
