const video = byId('video');
const player = byId('player');
const playSurface = byId('play-surface');
const togglePlayButton = byId('toggle-play');
const progress = byId('seek');
const autoplay = byId('autoplay');
const episodeList = byId('episodes');
const playerMessage = byId('player-message');
const embedPlayer = byId('embed-player');
const embedSpeed = byId('embed-speed');
const retrySource = byId('retry-source');
const watchSource = byId('watch-source');
const moreEpisodes = byId('more-episodes');
const tencentOrigin = 'https://v.qq.com';
const sourceOptions = byId('source-options');
const episodeRanges = byId('episode-ranges');
const episodesPerRange = 24;
const watchParams = new URLSearchParams(location.search);
const favoriteToggle = byId('favorite-toggle');
let active;
let gesture;
let suppressClick = false;
let embedInstance = 0;
let embedGesture;
let hls;
let hlsScript;
let episodeRange = 0;

try { autoplay.checked = localStorage.getItem('pianke.autoplay') !== 'off'; } catch { /* Use the default. */ }
autoplay.addEventListener('change', () => writeStorage('pianke.autoplay', autoplay.checked ? 'on' : 'off'));

function tencentEpisodeUrl(show, vid) {
  return `${tencentOrigin}/x/cover/${show.coverId}/${vid}.html`;
}

function saveProgress(force = false) {
  if (!active?.started) return;
  const position = active.frame ? active.position : video.ended ? 0 : video.currentTime;
  if (!force && Math.abs(position - active.lastSaved) < 2) return;
  active.lastSaved = position;
  const { show, source, index } = active;
  const episode = source.episodes[index];
  const record = {
    id: show.id, source: source.id, episode: index, episodeTitle: episode.title,
    position, title: show.title, poster: show.poster || '',
  };
  const watchHistory = [record, ...readHistory().filter(item => item.id !== record.id)].slice(0, 20);
  writeStorage(historyKey, JSON.stringify(watchHistory));
}

function renderProgress() {
  progress.value = String(video.currentTime);
  byId('time').textContent = `${displayTime(video.currentTime)} / ${displayTime(video.duration)}`;
}

function renderPlayState() {
  const playing = !video.paused && !video.ended;
  byId('big-play').hidden = playing;
  playSurface.setAttribute('aria-label', playing ? '暂停' : '播放');
  togglePlayButton.setAttribute('aria-label', playing ? '暂停' : '播放');
  togglePlayButton.querySelector('use').setAttribute('href', iconHref(playing ? 'pause' : 'play'));
}

function showPlayerMessage(message) {
  playerMessage.textContent = message;
  playerMessage.hidden = !message;
}

function playVideo() {
  const request = active;
  if (!request || video.error) return;
  video.play().catch(error => {
    if (active !== request || error.name === 'AbortError' || video.error) return;
    showPlayerMessage(error.name === 'NotAllowedError' ? '轻点画面继续播放。' : '视频暂时无法播放。');
  });
}

function togglePlayback() {
  if (video.paused || video.ended) playVideo();
  else video.pause();
}

function sendEmbed(type, action, ...value) {
  if (!active?.embedReady) return;
  const seq = active.instance;
  active.frame.contentWindow.postMessage({ type, action, seq, value }, tencentOrigin);
}

function mountEmbed(show, episode, position) {
  const frame = document.createElement('iframe');
  frame.title = `${show.title} · ${episode.title}`;
  frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
  frame.allowFullscreen = true;
  const url = new URL('/txp/iframe/player.html', tencentOrigin);
  active.frame = frame;
  active.instance = `pianke-${++embedInstance}`;
  active.position = position;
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
  frame.title = `${show.title} · ${episode.title} · ${active.source.name}`;
  frame.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
  frame.allowFullscreen = true;
  frame.sandbox = 'allow-scripts allow-same-origin allow-presentation';
  const episodeUrl = tencentEpisodeUrl(show, episode.vid);
  const url = new URL(active.source.url);
  url.search = new URLSearchParams({ url: episodeUrl, autoplay: '1' });
  frame.src = url;
  watchSource.href = episodeUrl;
  active.frame = frame;
  active.position = 0;
  embedPlayer.replaceChildren(frame);
  // Cross-origin resolver players do not report media time to this page.
  active.started = true;
  saveProgress(true);
}

retrySource.addEventListener('click', () => {
  if (!active?.frame) return;
  const { show, source, index, position } = active;
  selectEpisode(show, source, index, { position, play: true });
});

window.addEventListener('message', event => {
  const frame = active?.frame;
  if (!frame || event.source !== frame.contentWindow || event.origin !== new URL(frame.src).origin) return;
  if (active.source.id === 'aibox') {
    const data = event.data;
    const episodeUrl = tencentEpisodeUrl(active.show, active.source.episodes[active.index].vid);
    if (data?.source === 'yingji-player' && data.version === 1 && data.type === 'ended'
      && data.ended === true && data.episode?.episode_id === episodeUrl) {
      finishEpisode();
    }
    return;
  }
  if (active.source.kind !== 'tencent') return;
  const { type, action, args, playerSpecifyId, seq, value } = event.data || {};
  if (type === 'send' && action === 'getPlaybackRate' && seq === active.instance) {
    if (embedGesture && Number.isFinite(value) && value > 0) embedGesture.rate = value;
    return;
  }
  if (playerSpecifyId !== active.instance) return;
  if (type === 'ready') {
    active.embedReady = true;
    for (const name of ['VIDEO_PLAYING', 'VIDEO_PAUSE', 'VIDEO_END', 'VIDEO_AUTOPLAY_BLOCKED', 'timeupdate', 'error']) {
      sendEmbed('listen', name);
    }
    return;
  }
  if (type !== 'listen') return;
  if (action === 'VIDEO_PLAYING') {
    active.started = true;
    embedSpeed.disabled = false;
    showPlayerMessage('');
    saveProgress(true);
  }
  if (action === 'VIDEO_PAUSE' || action === 'error') {
    restoreEmbedSpeed();
    embedSpeed.disabled = true;
    saveProgress(true);
    if (action === 'error') showPlayerMessage('腾讯播放器暂时无法播放，可打开原站观看。');
  }
  if (action === 'VIDEO_AUTOPLAY_BLOCKED') showPlayerMessage('轻点腾讯播放器继续播放。');
  if (action === 'timeupdate' && active.started && Number.isFinite(args?.[0]?.currentTime)) {
    active.position = args[0].currentTime;
    saveProgress();
  }
  if (action === 'VIDEO_END' && active.started) finishEpisode();
});

function finishEpisode() {
  if (!active) return;
  if (active.frame) {
    active.position = 0;
    restoreEmbedSpeed();
    embedSpeed.disabled = true;
  }
  saveProgress(true);
  const { show, source, index } = active;
  if (autoplay.checked && index + 1 < source.episodes.length) {
    selectEpisode(show, source, index + 1, { play: true });
  }
}

function restoreEmbedSpeed() {
  if (!embedGesture) return;
  clearTimeout(embedGesture.timer);
  if (embedGesture.fast) sendEmbed('send', 'setPlaybackRate', embedGesture.rate);
  embedGesture = null;
  embedSpeed.removeAttribute('data-held');
  embedSpeed.querySelector('span').textContent = '按住 2×';
}

embedSpeed.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || !active?.embedReady) return;
  embedSpeed.setPointerCapture(event.pointerId);
  const press = { id: event.pointerId, rate: 1 };
  embedGesture = press;
  sendEmbed('send', 'getPlaybackRate');
  press.timer = setTimeout(() => {
    if (embedGesture !== press) return;
    press.fast = true;
    sendEmbed('send', 'setPlaybackRate', 2);
    embedSpeed.dataset.held = '';
    embedSpeed.querySelector('span').textContent = '2× 播放中';
  }, 350);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  embedSpeed.addEventListener(type, event => {
    if (embedGesture?.id === event.pointerId) restoreEmbedSpeed();
  });
}
embedSpeed.addEventListener('contextmenu', event => event.preventDefault());

function unloadPlayer() {
  restoreSpeed();
  restoreEmbedSpeed();
  active = null;
  embedPlayer.replaceChildren();
  hls?.destroy();
  hls = null;
  video.pause();
  if (video.hasAttribute('src')) {
    video.removeAttribute('src');
    video.load();
  }
}

function loadHls() {
  hlsScript ??= new Promise(resolve => {
    const script = document.createElement('script');
    if (isGitHubPages) {
      script.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.6.13/dist/hls.min.js';
      script.integrity = 'sha384-z+tuLqMWl1/cPv7O+39RO0EURSNvorimpcCaMgeNwU+qFBx+AlUIl7jaAwg0cYil';
      script.crossOrigin = 'anonymous';
    } else {
      script.src = './vendor/hls.js';
    }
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

async function selectEpisode(show, source, index, { position = 0, play = false } = {}) {
  saveProgress(true);
  const changedSource = active?.source !== source;
  unloadPlayer();
  const episode = source.episodes[index];
  active = { show, source, index, resumePosition: position, started: false, lastSaved: 0 };
  byId('watch-source-label').textContent = source.name;
  showPlayerMessage('');
  const native = source.kind === 'native';
  player.hidden = !native;
  embedPlayer.hidden = native;
  byId('embed-actions').hidden = native;
  retrySource.hidden = source.kind !== 'resolver';
  embedSpeed.hidden = source.kind !== 'tencent';
  const nextRange = Math.floor(index / episodesPerRange);
  if (changedSource || episodeRange !== nextRange) {
    episodeRange = nextRange;
    renderEpisodeOptions(show, source);
  }
  updateEpisodeSelection();
  if (!native) {
    embedSpeed.disabled = true;
    if (source.kind === 'tencent') mountEmbed(show, episode, position);
    else mountResolver(show, episode);
    return;
  }
  progress.disabled = true;
  progress.value = '0';
  byId('time').textContent = '0:00 / –:––';
  video.poster = episode.poster || '';
  renderPlayState();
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
  autoplay.closest('label').hidden = !canSelectEpisode || (source.kind === 'resolver' && source.id !== 'aibox');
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
      image.src = episode.poster;
      image.alt = '';
      button.append(image);
    }
    const text = document.createElement('span');
    const prefix = episode.number || position + 1;
    text.textContent = /^第\s*\d+\s*集$/.test(episode.title) ? episode.title : `${prefix} · ${episode.title}`;
    button.append(text);
    button.addEventListener('click', () => {
      if (active?.index !== position || source.kind === 'resolver' || video.error) selectEpisode(show, source, position, { play: true });
      else if (source.kind === 'native') playVideo();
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
  moreEpisodes.hidden = !show.more || source.episodes.length >= show.more.lastEpisode;
  if (!moreEpisodes.hidden) {
    moreEpisodes.href = `${tencentOrigin}/x/cover/${show.coverId}.html`;
    moreEpisodes.querySelector('span').textContent = '在腾讯视频查看全部集数';
  }
}

function switchSource(show, source) {
  if (!active || active.source.id === source.id) return;
  const current = active.source.episodes[active.index];
  const matching = source.episodes.findIndex(episode => current.vid ? episode.vid === current.vid : searchKey(episode.title) === searchKey(current.title));
  if (matching < 0 && (current.vid || active.index >= source.episodes.length)) {
    showPlayerMessage('这条片源没有当前集，请选择其他片源。');
    return;
  }
  const index = matching >= 0 ? matching : active.index;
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
  const { id, title, label, poster } = active.show;
  const saved = !readRecords(favoritesKey).some(item => item.id === id);
  const status = byId('favorite-status');
  status.hidden = setFavorite({ id, title, label, poster }, saved);
  renderFavorite();
});
window.addEventListener('pageshow', renderFavorite);
window.addEventListener('storage', event => {
  if (event.key === favoritesKey || event.key === null) renderFavorite();
});

function showWatch(show) {
  const record = readHistory().find(item => item.id === show.id);
  const sources = sourcesFor(show);
  const source = sources.find(item => item.id === record?.source) || sources[0];
  const index = Number.isInteger(record?.episode) && source.episodes[record.episode] ? record.episode : 0;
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
  if (from === 'recent') {
    back.href = './recent.html';
    backLabel.textContent = '返回最近观看';
  } else if (from === 'favorites') {
    back.href = './favorites.html';
    backLabel.textContent = '返回我的收藏';
  } else {
    back.href = libraryUrl({ category: watchParams.get('category'), query });
    backLabel.textContent = query ? '返回搜索结果' : '返回片库';
  }
  const status = byId('watch-status');
  const id = watchParams.get('id');
  let show = catalogById.get(id);
  const assetId = id?.match(/^ws-(\d{1,10})$/)?.[1];
  if (!show && assetId) {
    if (isGitHubPages) {
      status.textContent = '这部影片需要连接无损云片库。';
      return;
    }
    try {
      ({ show } = await fetchCatalog(`/api/show/${assetId}`));
    } catch {
      status.textContent = '暂时无法打开这部影片。';
      return;
    }
  }
  if (!show && (!id || id === 'direct')) {
    const url = id === 'direct'
      ? readHistory().find(record => mediaTypeFromValue(record.id))?.id
      : new URLSearchParams(location.hash.slice(1)).get('url');
    if (mediaTypeFromValue(url)) show = makeDirectShow(new URL(url));
  }
  if (!show) {
    status.textContent = '找不到要播放的影片。';
    return;
  }
  status.hidden = true;
  byId('watch-view').hidden = false;
  showWatch(show);
}

function restoreSpeed() {
  if (gesture) clearTimeout(gesture.timer);
  gesture = null;
  video.playbackRate = 1;
  byId('speed-indicator').hidden = true;
}

playSurface.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  suppressClick = false;
  if (video.paused || video.ended) return;
  const press = { id: event.pointerId, x: event.clientX, y: event.clientY };
  gesture = press;
  playSurface.setPointerCapture(press.id);
  press.timer = setTimeout(() => {
    if (gesture !== press || video.paused || video.ended) return;
    video.playbackRate = 2;
    byId('speed-indicator').hidden = false;
    suppressClick = true;
  }, 350);
});
playSurface.addEventListener('pointermove', event => {
  if (gesture?.id !== event.pointerId) return;
  if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) <= 12) return;
  suppressClick = true;
  restoreSpeed();
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  playSurface.addEventListener(type, event => {
    if (gesture?.id === event.pointerId) restoreSpeed();
  });
}
playSurface.addEventListener('click', event => {
  if (!suppressClick || event.detail === 0) togglePlayback();
});
playSurface.addEventListener('contextmenu', event => event.preventDefault());
window.addEventListener('blur', () => {
  restoreSpeed();
  restoreEmbedSpeed();
});
window.addEventListener('pagehide', () => saveProgress(true));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  restoreSpeed();
  restoreEmbedSpeed();
  saveProgress(true);
});

togglePlayButton.addEventListener('click', togglePlayback);
progress.addEventListener('input', () => { video.currentTime = Number(progress.value); });
video.addEventListener('durationchange', () => {
  const seekable = Number.isFinite(video.duration) && video.duration > 0;
  progress.disabled = !seekable;
  if (seekable) progress.max = String(video.duration);
  renderProgress();
});
video.addEventListener('loadedmetadata', () => {
  const position = active?.resumePosition;
  if (position > 0 && position < video.duration - 0.25) video.currentTime = position;
});
video.addEventListener('timeupdate', () => {
  renderProgress();
  saveProgress();
});
video.addEventListener('playing', () => {
  if (!active || active.frame) return;
  active.started = true;
  showPlayerMessage('');
  renderPlayState();
  saveProgress(true);
});
video.addEventListener('pause', () => {
  restoreSpeed();
  renderPlayState();
  saveProgress(true);
});
video.addEventListener('ended', () => {
  renderPlayState();
  if (!active?.frame) finishEpisode();
});
video.addEventListener('error', () => {
  if (!active || !video.error) return;
  showPlayerMessage('视频暂时无法加载，可重试或切换片源。');
  renderPlayState();
});
byId('fullscreen').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.fullscreenEnabled && player.requestFullscreen) await player.requestFullscreen();
    else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
    else showPlayerMessage('当前浏览器不支持全屏。');
  } catch {
    showPlayerMessage('暂时无法进入全屏。');
  }
});

openWatchPage();
