const byId = id => document.getElementById(id);
const catalogById = new Map(catalog.map(show => [show.id, show]));
const isGitHubPages = location.hostname.endsWith('.github.io');
const catalogOrigin = isGitHubPages ? 'https://novip-web.onrender.com' : location.origin;
const historyKey = 'pianke.watch.v1';
const favoritesKey = 'pianke.favorites.v1';
const categories = {
  all: '全部', movies: '电影', series: '电视剧', anime: '动漫',
  variety: '综艺', shorts: '短剧', docs: '纪录片',
};

function webUrl(value) {
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return url;
  } catch {
    return null;
  }
  return null;
}

function mediaType(url) {
  if (/\.m3u8$/i.test(url.pathname)) return 'hls';
  if (/\.(mp4|m4v|webm|ogv|ogg)$/i.test(url.pathname)) return 'video';
  return null;
}

function mediaTypeFromValue(value) {
  const url = typeof value === 'string' ? webUrl(value) : null;
  return url && mediaType(url);
}

function platformUrl(value) {
  const url = typeof value === 'string' ? webUrl(value) : null;
  if (!url || url.port) return null;
  const hosts = ['v.qq.com', 'm.v.qq.com', 'www.iqiyi.com', 'm.iqiyi.com', 'v.youku.com', 'm.youku.com',
    'www.bilibili.com', 'm.bilibili.com', 'www.mgtv.com', 'm.mgtv.com', 'www.le.com', 'tv.sohu.com'];
  return hosts.includes(url.hostname) && url.pathname !== '/' ? url : null;
}

function catalogId(id) {
  return typeof id === 'string' && (catalogById.has(id) || /^(?:ws-\d{1,10}|platform-[a-zA-Z0-9]{1,40})$/.test(id));
}

function readRecords(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(saved)) {
      return saved.filter(record => record && (catalogId(record.id) || mediaTypeFromValue(record.id) || platformUrl(record.id)));
    }
  } catch { /* Older or unavailable storage starts with an empty list. */ }
  return [];
}

function readHistory() {
  return readRecords(historyKey);
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function setFavorite(record, saved) {
  const favorites = readRecords(favoritesKey).filter(item => item.id !== record.id);
  if (saved) favorites.unshift(record);
  return writeStorage(favoritesKey, JSON.stringify(favorites));
}

function libraryUrl({ category } = {}) {
  const params = new URLSearchParams();
  if (category && category !== 'all' && Object.hasOwn(categories, category)) params.set('category', category);
  return `./library.html${params.size ? `?${params}` : ''}`;
}

function searchUrl(query = '') {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  return `./search.html${params.size ? `?${params}` : ''}`;
}

function watchRoute(id, { from, category, query, lookupQuery, grouped } = {}) {
  const params = new URLSearchParams();
  if (catalogId(id) || id === 'direct') params.set('id', id);
  if (from) params.set('from', from);
  if (category && category !== 'all') params.set('category', category);
  if (query) params.set('q', query);
  if (lookupQuery) params.set('lookup', lookupQuery);
  if (grouped) params.set('grouped', '1');
  const hash = mediaTypeFromValue(id) || platformUrl(id) ? `#${new URLSearchParams({ url: id })}` : '';
  return `./watch.html${params.size ? `?${params}` : ''}${hash}`;
}

function searchKey(value) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

function iconHref(name) {
  return `./assets/icons.svg?v=20261207.10#i-${name}`;
}

function icon(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  const use = document.createElementNS(namespace, 'use');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', iconHref(name));
  svg.append(use);
  return svg;
}

function linkText(title, description) {
  const group = document.createElement('span');
  group.className = 'link-text';
  const strong = document.createElement('strong');
  strong.textContent = title;
  const small = document.createElement('small');
  small.textContent = description;
  group.append(strong, small);
  return group;
}

function makeDirectShow(url) {
  let filename = url.pathname.split('/').pop();
  try { filename = decodeURIComponent(filename); } catch { /* Keep the encoded name. */ }
  const title = filename.replace(/\.[^.]+$/, '') || url.hostname;
  return { id: url.href, title, label: url.hostname, episodes: [{ title, url: url.href }] };
}

async function fetchCatalog(path, signal) {
  const response = await fetch(new URL(path, catalogOrigin), { signal });
  if (!response.ok) throw new Error('Catalog unavailable');
  return response.json();
}

function sourcesFor(show) {
  const sources = show.sources || [{ id: 'default', name: show.label, kind: 'native', episodes: show.episodes }];
  return sources.filter(source => source.kind !== 'tencent');
}

function displayTime(seconds) {
  if (!Number.isFinite(seconds)) return '–:––';
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

function playResult(show, { from, category, query } = {}) {
  const result = document.createElement('a');
  result.className = 'movie-card';
  result.href = watchRoute(show.id, { from, category, query, lookupQuery: show.lookupQuery, grouped: show.members?.length > 1 });
  const art = document.createElement('span');
  art.className = 'movie-art';
  if (show.poster) {
    const image = document.createElement('img');
    image.referrerPolicy = 'no-referrer';
    image.src = show.poster;
    image.alt = '';
    image.loading = 'lazy';
    image.addEventListener('error', () => image.remove(), { once: true });
    art.append(image);
  }
  const action = document.createElement('span');
  action.className = 'result-play';
  action.append(icon('play'));
  art.append(action);
  const subtitle = [show.note || show.label, show.year].filter(Boolean).join(' · ');
  const text = linkText(show.title, subtitle);
  if (from === 'search' && show.platforms?.length) {
    const platforms = document.createElement('span');
    platforms.className = 'result-platforms';
    platforms.textContent = show.platforms.join(' / ');
    text.append(platforms);
  }
  result.append(art, text);
  return result;
}

function recordCard(record, { isContinue = false, favorite = false, from, category } = {}) {
  const known = catalogById.get(record.id) || (mediaTypeFromValue(record.id) && makeDirectShow(new URL(record.id)));
  const item = document.createElement('a');
  item.className = 'history-item';
  item.href = watchRoute(record.id, { from, category, lookupQuery: record.lookupQuery, grouped: record.grouped });
  const sources = known && sourcesFor(known);
  const source = sources && (sources.find(source => source.id === record.source) || sources[0]);
  const episode = source?.episodes[record.episode];
  const poster = record.poster || episode?.poster || known?.poster;
  if (poster) {
    const image = document.createElement('img');
    image.referrerPolicy = 'no-referrer';
    image.src = poster;
    image.alt = '';
    item.append(image);
  }
  const title = record.title || known?.title || '最近观看';
  const subtitle = favorite ? record.label || known?.label || '' :
    [record.episodeTitle || episode?.title, record.position > 0 ? displayTime(record.position) : ''].filter(Boolean).join(' · ');
  const arrow = icon(isContinue ? 'play' : 'arrow');
  arrow.classList.add('link-icon');
  item.append(linkText(isContinue ? `继续观看 · ${title}` : title, subtitle), arrow);
  return item;
}
