const video = byId('video');
const player = byId('player');
const playSurface = byId('play-surface');
const togglePlayButton = byId('toggle-play');
const progress = byId('seek');
const seekControl = byId('seek-control');
const playbackTime = byId('time');
const loadSpeed = byId('load-speed');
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
const watchDetails = document.querySelector('.watch-details');
const seekPreview = byId('seek-preview');
const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const landscapeOrientation = matchMedia('(orientation: landscape)');
const touchDevice = navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches;
let playbackRate = 1;
try {
  const saved = Number(localStorage.getItem('pianke.rate'));
  if (playbackRates.includes(saved)) playbackRate = saved;
} catch { /* Use the default speed. */ }

let active;
let gesture;
let suppressClick = false;
let controlsTimer;
let tapTimer;
let lastTap;
let surfacePointer;
let embedStatusTimer;
let loadingTimer;
let waitingTimer;
let switchTimer;
let popupFocus;
let detailsScrollTop = 0;
let controlsPointerDown = false;
let hls;
let hlsScript;
let episodeRange = 0;
let renderedEpisodeSource;
let changingFullscreen = false;
let automaticFullscreen = false;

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
  if (url && ['v.qq.com', 'm.v.qq.com'].includes(url.hostname)) {
    const vid = url.pathname.match(/^\/x\/(?:cover\/[a-zA-Z0-9]{5,40}\/|page\/)([a-zA-Z0-9]{11})\.html$/)?.[1] ||
      url.searchParams.get('vid');
    if (/^[a-zA-Z0-9]{11}$/.test(vid)) return 'qq:' + vid;
  }
  if (url && ['www.iqiyi.com', 'm.iqiyi.com'].includes(url.hostname) && /^\/[vwp]_[a-z0-9]+\.html$/i.test(url.pathname)) {
    return 'iqiyi:' + url.pathname;
  }
  if (url) {
    const { hostname, pathname } = url;
    if (hostname.endsWith('.youku.com')) {
      const id = pathname.match(/^\/(?:alipay_video|video|v_show)\/id_([a-zA-Z0-9_+=%-]+)\.html$/)?.[1];
      if (id) return 'youku:' + id.replace(/%3D/ig, '=').replace(/%2B/ig, '+');
    }
    if (hostname.endsWith('.bilibili.com') && /^\/bangumi\/play\/(?:ep|ss)\d+\/?$/.test(pathname)) {
      return 'bilibili:' + pathname.replace(/\/$/, '');
    }
    if (hostname.endsWith('.mgtv.com') && /^\/b\/\d+\/\d+\.html$/.test(pathname)) return 'mgtv:' + pathname;
    if (hostname.endsWith('.sohu.com') && pathname.startsWith('/v/')) return 'sohu:' + pathname;
    if (hostname.endsWith('.le.com')) {
      const id = pathname.match(/^\/(?:ptv\/vplay\/|vplay_)(\d+)\.html$/)?.[1];
      if (id) return 'letv:' + id;
    }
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
    grouped: show.grouped, updatedAt: Date.now(),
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
  seekControl.style.setProperty('--played', seekable ? percent(position, duration) : '0%');
  renderBuffered();
  playbackTime.textContent = `${displayTime(position)} / ${displayTime(duration)}`;
  progress.setAttribute('aria-valuetext', playbackTime.textContent);
}

function percent(position, duration) {
  return Math.max(0, Math.min(100, position / duration * 100)) + '%';
}

function renderBuffered() {
  const duration = video.duration;
  const stops = [];
  if (active?.source.kind === 'native' && Number.isFinite(duration) && duration > 0) {
    const ranges = video.buffered;
    for (let index = 0; index < ranges.length; index++) {
      const start = percent(ranges.start(index), duration);
      const end = percent(ranges.end(index), duration);
      stops.push('transparent ' + start, 'var(--buffer-color) ' + start + ' ' + end, 'transparent ' + end);
    }
  }
  seekControl.style.setProperty('--buffered', stops.length ? 'linear-gradient(to right, ' + stops.join(', ') + ')' : 'none');
}

function isPlaying() {
  return active?.source.kind === 'native' && !video.paused && !video.ended && !video.error;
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
  labelPlayerButton(togglePlayButton, label, playing ? 'pause' : 'play');
  showControls();
}

function setLoading(loading, label = '正在缓冲…') {
  if (!active || active.loading === loading || loading && active.loadingTimedOut) return;
  active.loading = loading;
  playerLoading.hidden = !loading;
  playerLoading.classList.toggle('rebuffering', loading && active.started);
  if (!loading) clearTimeout(loadingTimer);
  else {
    byId('loading-label').textContent = label;
    const request = active;
    loadingTimer = setTimeout(() => {
      if (active !== request) return;
      active.loadingTimedOut = true;
      setLoading(false);
      showPlayerMessage('加载时间较长，可重试或切换片源。');
    }, 25000);
  }
  renderPlayState();
}

function formatLoadSpeed(bitsPerSecond) {
  const kilobytesPerSecond = bitsPerSecond / 8_000;
  if (kilobytesPerSecond >= 1_000) return `${(kilobytesPerSecond / 1_000).toFixed(1)} MB/s`;
  return `${Number(kilobytesPerSecond.toFixed(1))} KB/s`;
}

function renderLoadSpeed() {
  const mediaSpeed = active?.loadSpeed;
  const networkSpeed = navigator.connection?.downlink * 1_000_000;
  if (mediaSpeed > 0) loadSpeed.textContent = `加载速度 ${formatLoadSpeed(mediaSpeed)}`;
  else if (networkSpeed > 0) loadSpeed.textContent = `加载速度 ${formatLoadSpeed(networkSpeed)}（估算）`;
  else loadSpeed.textContent = '加载速度 —';
}

navigator.connection?.addEventListener('change', renderLoadSpeed);

if (window.PerformanceObserver?.supportedEntryTypes.includes('resource')) {
  const observer = new PerformanceObserver(list => {
    if (active?.source.kind !== 'native' || hls || mediaTypeFromValue(video.currentSrc) === 'hls') return;
    for (const entry of list.getEntries()) {
      const elapsed = entry.responseEnd - entry.responseStart;
      if (entry.name === video.currentSrc && entry.initiatorType === 'video' && entry.startTime >= active.openedAt &&
          elapsed > 0 && entry.transferSize > 0 && entry.encodedBodySize > 0) {
        active.loadSpeed = entry.encodedBodySize * 8_000 / elapsed;
        renderLoadSpeed();
      }
    }
  });
  observer.observe({ type: 'resource' });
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
  if (isPlaying()) video.pause();
  else playVideo();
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
  if (active.source.url === aiboxResolverUrl && active.resumePosition > 0) {
    // Let the resolver apply the start position before its first play attempt.
    const start = Math.floor(active.resumePosition);
    active.resumePosition = start <= 86400 ? start : 0;
    if (active.resumePosition) {
      url.searchParams.set('t', active.resumePosition);
      active.promptForResume = true;
    }
  }
  frame.src = url;
  watchSource.href = episodeUrl;
  active.frame = frame;
  embedPlayer.replaceChildren(frame);
  frame.addEventListener('load', () => {
    if (active?.frame !== frame) return;
    setLoading(false);
    if (active.source.url === aiboxResolverUrl) {
      clearInterval(embedStatusTimer);
      requestResolverStatus();
      embedStatusTimer = setInterval(requestResolverStatus, 1500);
    }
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
  if (active?.source.url !== aiboxResolverUrl || !frame || event.source !== frame.contentWindow || event.origin !== new URL(frame.src).origin) return;
  receiveResolverStatus(event.data);
});

function finishEpisode() {
  if (!active || active.finished) return;
  active.finished = true;
  restoreSpeed();
  if (active.frame) active.position = 0;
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
  clearTimeout(waitingTimer);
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
    source.url === aiboxResolverUrl && previous.resolverReady && (resolverToken || resolverNext);
  if (reuse) {
    restoreSpeed();
    cancelSurfaceGesture();
    closePlayerPopup();
    clearTimeout(loadingTimer);
    clearTimeout(waitingTimer);
    clearTimeout(switchTimer);
    clearTimeout(tapTimer);
    lastTap = null;
  } else unloadPlayer();
  const episode = source.episodes[index];
  const title = episodeDisplayTitle(episode);
  active = {
    show, source, index, position, resumePosition: position, started: false,
    lastSaved: position, lastTimeUpdate: position, shouldPlay: play, openedAt: performance.now(),
  };
  if (reuse) {
    Object.assign(active, {
      frame: previous.frame,
      resolverReady: previous.resolverReady, resolverTokens: previous.resolverTokens,
    });
    active.frame.title = `${show.title} · ${title}`;
  }
  byId('watch-source-label').textContent = source.name;
  showPlayerMessage('');
  const native = source.kind === 'native';
  const embedded = source.kind === 'resolver';
  player.dataset.embedded = String(embedded);
  byId('gesture-help').textContent = embedded ? '播放和倍速请使用画面内控件。' :
    '双击播放 / 暂停 · 横向拖动调整进度 · 长按 3 倍速';
  byId('player-title').textContent = `${show.title} · ${title}`;
  renderLoadSpeed();
  setLoading(!reuse, `正在加载 ${title}…`);
  byId('native-player').hidden = !native;
  video.playbackRate = playbackRate;
  playSurface.hidden = !native;
  rateButton.hidden = !native;
  embedPlayer.hidden = native;
  watchSource.hidden = native;
  const providerName = source.name.split(' · ')[0];
  watchSource.setAttribute('aria-label', `在${providerName}原站观看`);
  watchSource.title = `在${providerName}原站观看`;
  byId('player-progress').hidden = !native;
  togglePlayButton.hidden = !native;
  if (native) renderProgress();
  const request = active;
  setTimeout(() => {
    if (active !== request) return;
    renderRate();
    renderQuality();
    renderPlayState();
    const nextRange = Math.floor(active.index / episodesPerRange);
    if (active.source !== renderedEpisodeSource || episodeRange !== nextRange) {
      episodeRange = nextRange;
      renderEpisodeOptions(active.show, active.source);
    }
    updateEpisodeSelection();
  }, 0);
  if (!native) {
    if (reuse) {
      watchSource.href = episodePageUrl(show, episode);
      active.pendingEpisodeUrl = episodePageUrl(show, episode);
      active.pendingResolverToken = resolverToken;
      active.frame.contentWindow?.postMessage({
        source: 'yingji-host', version: 1,
        type: resolverToken ? 'playerepisodechange' : 'playernext', token: resolverToken, position,
      }, new URL(active.frame.src).origin);
      switchTimer = setTimeout(() => {
        if (active !== request) return;
        selectEpisode(active.show, active.source, active.index, { position, play: true, reload: true });
      }, 8000);
    } else mountResolver(show, episode);
    return;
  }
  video.autoplay = play;
  if (mediaTypeFromValue(episode.url) === 'hls') {
    const mediaSource = window.ManagedMediaSource || window.MediaSource || window.WebKitMediaSource;
    // A browser may report HLS support but fail to play some playlists natively.
    if (!window.Hls && mediaSource) await loadHls();
    if (active !== request) return;
    if (window.Hls?.isSupported()) {
      hls = new window.Hls();
      hls.on(window.Hls.Events.FRAG_LOADED, (_event, data) => {
        if (active !== request || typeof data.frag.sn !== 'number') return;
        const { loaded, loading: { start, end } } = data.part?.stats ?? data.frag.stats;
        if (loaded > 0 && end > start) {
          active.loadSpeed = loaded * 8_000 / (end - start);
          renderLoadSpeed();
        }
      });
      hls.on(window.Hls.Events.ERROR, (event, details) => {
        if (active !== request || !details.fatal) return;
        showPlayerMessage('当前片源暂时无法播放，可重试或切换片源。');
      });
      for (const event of [window.Hls.Events.MANIFEST_PARSED, window.Hls.Events.LEVEL_SWITCHED]) {
        hls.on(event, () => { if (active === request) renderQuality(); });
      }
      for (const event of [window.Hls.Events.BUFFER_APPENDED, window.Hls.Events.BUFFER_FLUSHED]) {
        hls.on(event, () => { if (active === request) renderBuffered(); });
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
  renderedEpisodeSource = source;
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
      image.loading = 'lazy';
      image.fetchPriority = 'low';
      image.src = episode.poster;
      image.alt = '';
      button.append(image);
    }
    const text = document.createElement('span');
    const prefix = episode.number || position + 1;
    const title = episodeDisplayTitle(episode);
    text.textContent = episode.subtitle || /^第\s*\d+\s*集$/.test(title) || episode.vid && !episode.number ? title : `${prefix} · ${title}`;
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
}

function updateEpisodeSelection() {
  const { show, source, index } = active;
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
  episodePanel.hidden = source.episodes.length < 2 && sourcesFor(show).length < 2 && moreEpisodes.hidden;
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

function watchSelection(show) {
  const showKey = episodeUrlKey(show.id);
  const matchesShow = item => episodeUrlKey(item.id) === showKey || show.members?.some(member => member.id === item.id);
  const record = readHistory().find(matchesShow);
  const saved = readRecords(favoritesKey).find(matchesShow);
  show = { ...show, id: record?.id || saved?.id || show.id };
  const sources = sourcesFor(show);
  const savedSourceId = record?.source?.replace(/(^|[-:])789$/, '$1aibox');
  const savedSource = savedSourceId && sources.find(item => item.id === savedSourceId || item.id === 'qq-' + savedSourceId ||
    !item.ownerId && savedSourceId === show.id + ':' + item.id ||
    item.ownerId === record.id && (item.originalId === savedSourceId || item.originalId === 'qq-' + savedSourceId));
  const source = savedSource || sources[0];
  const requestedIndex = source.episodes.findIndex(episode => episodeUrlKey(episodePageUrl(show, episode)) === episodeUrlKey(show.initialEpisodeUrl));
  let index = -1;
  if (record?.episodeUrl) {
    index = source.episodes.findIndex(episode => episodeUrlKey(episodePageUrl(show, episode)) === episodeUrlKey(record.episodeUrl));
  } else if (Number.isInteger(record?.episode) && source.episodes[record.episode]) {
    index = record.episode;
  }
  const missingResume = Boolean(record && (index < 0 || record.source && !savedSource));
  if (index < 0 && record) {
    const number = episodeNumber({ title: record.episodeTitle, number: record.episode + 1 });
    index = source.episodes.findIndex(episode => episodeNumber(episode) === number);
  }
  // Older pasted links saved their only entry as “正片”, even for a later episode.
  if (index < 0 || record?.episodeTitle === '正片' && requestedIndex >= 0) index = Math.max(0, requestedIndex);
  const position = Number.isFinite(record?.position) ? Math.max(record.position, 0) : 0;
  return { show, source, index, position, missingResume };
}

function renderWatchDetails(show) {
  const sources = sourcesFor(show);
  byId('watch-title').textContent = show.title;
  document.title = `${show.title} · 片刻`;
  const showSourceOptions = sources.length > 1;
  byId('source-panel').hidden = !showSourceOptions;
  sourceOptions.replaceChildren(...(showSourceOptions ? sources : []).map(item => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.source = item.id;
    button.setAttribute('aria-pressed', String(active?.source.id === item.id));
    button.textContent = item.name;
    button.addEventListener('click', () => switchSource(show, item));
    return button;
  }));
  renderFavorite();
  const status = byId('watch-detail-status');
  status.textContent = show.sourceWarning || '';
  status.hidden = !show.sourceWarning;
}

function showWatch({ show, source, index, position }) {
  byId('watch-view').hidden = false;
  byId('watch-status').hidden = true;
  selectEpisode(show, source, index, { position, play: true });
  syncLandscapeFullscreen();
  setTimeout(() => {
    if (active?.show === show) renderWatchDetails(show);
  }, 0);
}

function updateWatchDetails(details) {
  const { show, source, index } = active;
  const updatedShow = { ...details, id: show.id };
  const sources = sourcesFor(updatedShow);
  let updatedSource = sources.find(item => item.kind === source.kind && item.url === source.url &&
    (item.id === source.id || (item.originalId || item.id) === (source.originalId || source.id) &&
      (item.ownerId || details.id) === (source.ownerId || show.id)));
  const episodeKey = episode => episodeUrlKey(episodePageUrl(show, episode));
  const current = source.episodes[index];
  let updatedIndex = updatedSource?.episodes.findIndex(episode => episodeKey(episode) === episodeKey(current));
  if (updatedSource && updatedIndex < 0 && show.initialEpisodeUrl && details.initialEpisodeUrl &&
      episodeKey(current) === episodeUrlKey(show.initialEpisodeUrl)) {
    updatedIndex = updatedSource.episodes.findIndex(episode => episodeKey(episode) === episodeUrlKey(details.initialEpisodeUrl));
    if (updatedIndex >= 0 && active.frame) active.resolverEpisodeAlias = current.url;
  }
  if (updatedSource?.kind === 'resolver' && updatedIndex < 0) {
    const episodes = [...updatedSource.episodes, {
      ...current, title: '当前链接', number: undefined,
    }];
    updatedIndex = updatedSource.episodes.length;
    updatedSource = { ...updatedSource, episodes };
    updatedShow.sources = sources.map(item => item.id === updatedSource.id ? updatedSource : item);
  }
  if (updatedIndex >= 0) {
    // Preserve the active video/frame and any pending HLS or resolver work.
    const remappedTokens = new Map();
    for (const [oldIndex, token] of active.resolverTokens || []) {
      const oldEpisode = source.episodes[oldIndex];
      const newIndex = oldEpisode ? updatedSource.episodes.findIndex(episode => episodeKey(episode) === episodeKey(oldEpisode)) :
        updatedIndex + oldIndex - index;
      if (newIndex >= 0) remappedTokens.set(newIndex, token);
    }
    Object.assign(active, { show: updatedShow, source: updatedSource, index: updatedIndex, resolverTokens: remappedTokens });
  } else {
    updatedShow.sources = [source, ...sources.filter(item => item !== updatedSource && item.id !== source.id)];
    active.show = updatedShow;
  }
  renderWatchDetails(updatedShow);
  const title = updatedShow.title + ' · ' + episodeDisplayTitle(active.source.episodes[active.index]);
  byId('player-title').textContent = title;
  if (active.frame) active.frame.title = title + ' · ' + active.source.name;
  episodeRange = Math.floor(active.index / episodesPerRange);
  renderEpisodeOptions(updatedShow, active.source);
  updateEpisodeSelection();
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
    back.href = searchUrl();
    backLabel.textContent = '返回搜片';
  } else {
    back.href = './';
    backLabel.textContent = '返回最近观看';
  }
  const preview = takeWatchPreview();
  if (preview?.back) history.replaceState({ ...history.state, watchBack: preview.back }, '');
  if (history.state?.watchBack) {
    back.href = history.state.watchBack;
    back.addEventListener('click', event => {
      if (!normalLinkClick(event)) return;
      event.preventDefault();
      history.back();
    });
  }
  const status = byId('watch-status');
  const id = watchParams.get('id');
  const knownShow = catalogById.get(id);
  const record = [...readHistory(), ...readRecords(favoritesKey)].find(item => item.id === id);
  const grouped = watchParams.get('grouped') === '1' || record?.grouped;
  const lookup = watchParams.get('lookup') || record?.lookupQuery || query || record?.title || '';
  const assetId = id?.match(/^ws-(\d{1,10})$/)?.[1];
  const platformId = /^platform-[a-zA-Z0-9]{1,40}$/.test(id);
  const url = id === 'direct'
    ? readHistory().find(item => mediaTypeFromValue(item.id))?.id
    : new URLSearchParams(location.hash.slice(1)).get('url');
  let initialShow = preview?.show || (knownShow?.episodes.length ? knownShow : null);
  if (!initialShow && !knownShow && (!id || id === 'direct') && mediaTypeFromValue(url)) {
    initialShow = makeDirectShow(new URL(url));
  }
  let detailPath;
  let previewPath;
  let selection;
  if (platformId || (grouped && assetId)) {
    const route = grouped ? '/api/search/show/' : '/api/platform/show/';
    const params = new URLSearchParams({ q: lookup });
    detailPath = route + id + '?' + params;
    previewPath = detailPath + '&preview=1';
  } else if (assetId) {
    detailPath = '/api/show/' + assetId;
  } else if (knownShow?.coverId || (!id || id === 'direct') && platformUrl(url)) {
    const page = knownShow?.coverId ? tencentOrigin + '/x/cover/' + knownShow.coverId + '.html' : url;
    detailPath = '/api/platform/resolve?' + new URLSearchParams({ url: page, q: lookup });
    previewPath = detailPath + '&preview=1';
  }
  try {
    if (!initialShow && previewPath) {
      try { ({ show: initialShow } = await fetchCatalog(previewPath)); }
      catch { /* The full endpoint may still have enough data to play. */ }
    }
    if (initialShow) {
      const completeGroup = initialShow.members?.length > 1;
      if (grouped || knownShow) initialShow = { ...initialShow, id: knownShow?.id || initialShow.id, grouped, lookupQuery: lookup || initialShow.lookupQuery };
      selection = watchSelection(initialShow);
      const needsDetails = detailPath && (!preview?.show || selection.missingResume ||
        grouped && !completeGroup || preview.refresh && (grouped || platformId || !id));
      if (!needsDetails || !selection.missingResume) showWatch(selection);
      if (!needsDetails) return;
    }
    if (!detailPath) {
      status.textContent = '找不到要播放的影片。';
      return;
    }
    const { show } = await fetchCatalog(detailPath);
    if (active) updateWatchDetails(show);
    else showWatch(watchSelection({ ...show, id: selection?.show.id || knownShow?.id || show.id }));
  } catch {
    if (active) {
      active.show.sourceWarning = '部分片源或选集暂时无法加载，已保留当前播放。';
      const detailStatus = byId('watch-detail-status');
      detailStatus.textContent = active.show.sourceWarning;
      detailStatus.hidden = false;
    } else {
      status.textContent = '暂时无法打开这部影片，可返回后重试。';
    }
  }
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
  active.seekPreview = undefined;
  renderProgress();
  saveProgress(true);
}

function applyRate(rate) {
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
  qualityButton.hidden = !native;
  qualityButton.textContent = video.videoHeight > 0 ? `${video.videoHeight}p` : '清晰度';
}

qualityButton.addEventListener('click', () => {
  const levels = hls?.levels || [];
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
    message.textContent = '当前片源由浏览器按原有清晰度播放，未提供可切换的清晰度列表。';
    qualityPanel.append(message);
  }
  openPlayerPopup(qualityButton, qualityPanel);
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
  if (episodePanel.parentElement !== episodePanelParent) {
    episodePanelParent.append(episodePanel);
    watchDetails.scrollTop = detailsScrollTop;
  }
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
  if (popup === playerEpisodes) {
    detailsScrollTop = watchDetails.scrollTop;
    byId('episode-panel-host').append(episodePanel);
  }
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

// The resolver's host protocol exposes status, episodes and panels.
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
    const key = episodeUrlKey(token);
    const index = key === episodeUrlKey(active.resolverEpisodeAlias) ? active.index :
      active.source.episodes.findIndex(episode => episodeUrlKey(episodePageUrl(active.show, episode)) === key);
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
      active.resumePosition = 0;
      active.lastSaved = 0;
      active.promptForResume = false;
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
  if (Number.isFinite(state.duration)) active.duration = state.duration;
  if (active.resumePosition > 0) {
    const reached = Number.isFinite(state.position) && state.position >= active.resumePosition - 1;
    const pastEnd = active.duration > 0 && active.resumePosition >= active.duration;
    const playingEarlier = state.paused === false && state.position >= 10;
    if (!reached && !pastEnd && !playingEarlier) return;
    active.resumePosition = 0;
  }
  const priorPosition = active.position;
  if (Number.isFinite(state.position)) active.position = Math.max(0, state.position);
  if (state.paused === false && !state.ended) {
    setLoading(false);
    active.resumePausedAt = undefined;
    if (!active.promptForResume || active.position > priorPosition && active.position > active.lastSaved) {
      active.started = true;
      active.promptForResume = false;
      if (active.resumePromptShown) showPlayerMessage('');
      active.resumePromptShown = false;
    }
  } else if (active.promptForResume && state.paused && !state.ended && active.duration > 0 &&
      !document.hidden && !active.resumePromptShown) {
    active.resumePausedAt ??= performance.now();
    if (performance.now() - active.resumePausedAt >= 1500) {
      showPlayerMessage(`已定位到 ${displayTime(active.position)}，点画面内的播放键继续。`);
      active.resumePromptShown = true;
    }
  }
  if (active.started) saveProgress(episodeChanged);
  if (data.type === 'ended' && data.ended === true && active.started) finishEpisode();
}

video.addEventListener('durationchange', () => {
  if (active?.source.kind === 'native') renderProgress();
});
video.addEventListener('progress', renderBuffered);
video.addEventListener('emptied', renderBuffered);
video.addEventListener('loadedmetadata', () => {
  if (active?.source.kind !== 'native') return;
  video.playbackRate = playbackRate;
  renderQuality();
  const position = active.resumePosition;
  active.resumePosition = 0;
  if (position > 0 && position < video.duration - 0.25) video.currentTime = position;
  active.lastTimeUpdate = video.currentTime;
  if (active.shouldPlay) playVideo();
});
video.addEventListener('timeupdate', () => {
  if (active?.source.kind !== 'native') return;
  const advanced = video.currentTime > active.lastTimeUpdate;
  active.lastTimeUpdate = video.currentTime;
  if (advanced && !video.paused && !video.seeking) {
    setLoading(false);
  }
  renderProgress();
  saveProgress();
});
video.addEventListener('playing', () => {
  if (active?.source.kind !== 'native' || video.paused) return;
  clearTimeout(waitingTimer);
  active.lastTimeUpdate = video.currentTime;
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
  clearTimeout(waitingTimer);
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
function delayWaitingIndicator() {
  if (active?.source.kind !== 'native' || active.loading || video.paused || video.ended) return;
  clearTimeout(waitingTimer);
  const request = active;
  const position = video.currentTime;
  waitingTimer = setTimeout(() => {
    if (active !== request || video.paused || video.ended || video.currentTime > position) return;
    if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) setLoading(true);
  }, 650);
}
video.addEventListener('waiting', delayWaitingIndicator);
video.addEventListener('seeking', delayWaitingIndicator);
video.addEventListener('canplay', () => {
  if (active?.source.kind !== 'native') return;
  clearTimeout(waitingTimer);
  setLoading(false);
});
video.addEventListener('seeked', () => {
  if (active?.source.kind !== 'native' || video.paused || video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return;
  clearTimeout(waitingTimer);
  setLoading(false);
});
video.addEventListener('resize', () => {
  if (active?.source.kind === 'native') renderQuality();
});
function renderFullscreen() {
  const expanded = isPlayerFullscreen();
  labelPlayerButton(fullscreen, expanded ? '退出全屏' : '全屏', expanded ? 'exit-screen' : 'screen');
  showControls();
}
document.addEventListener('fullscreenchange', renderFullscreen);
function isPlayerFullscreen() {
  return document.fullscreenElement === player || player.classList.contains('web-fullscreen');
}

function setWebFullscreen(expanded) {
  player.classList.toggle('web-fullscreen', expanded);
  renderFullscreen();
}

async function toggleFullscreen() {
  if (changingFullscreen) return;
  changingFullscreen = true;
  closePlayerPopup();
  try {
    if (player.classList.contains('web-fullscreen')) {
      automaticFullscreen = false;
      setWebFullscreen(false);
    } else if (document.fullscreenElement === player) {
      await document.exitFullscreen().catch(renderFullscreen);
    } else if (document.fullscreenEnabled && player.requestFullscreen) {
      await player.requestFullscreen().catch(() => setWebFullscreen(true));
    } else {
      setWebFullscreen(true);
    }
  } finally {
    changingFullscreen = false;
  }
}

function syncLandscapeFullscreen() {
  if (!touchDevice || !active) return;
  if (landscapeOrientation.matches && !isPlayerFullscreen() && !changingFullscreen) {
    automaticFullscreen = true;
    closePlayerPopup();
    setWebFullscreen(true);
  } else if (!landscapeOrientation.matches && automaticFullscreen) {
    automaticFullscreen = false;
    closePlayerPopup();
    setWebFullscreen(false);
  }
}

landscapeOrientation.addEventListener('change', syncLandscapeFullscreen);
fullscreen.addEventListener('click', toggleFullscreen);

openWatchPage();
