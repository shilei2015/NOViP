const searchForm = byId('search-form');
const queryInput = byId('query');
const searchResults = byId('search-results');
const platformMenuButton = byId('platform-menu-button');
const platformMenu = byId('platform-menu');
const platformBrowser = byId('platform-browser');
const platformFrame = byId('platform-frame');
const platformOpenExternal = byId('platform-open-external');
const platformHandoffButton = byId('platform-handoff-button');
const platformUrlForm = byId('platform-url-form');
const platformUrlInput = byId('platform-url');
const platformHandoffStatus = byId('platform-handoff-status');
const platforms = [
  { key: 'tencent', name: '腾讯视频', icon: '腾', domain: 'qq.com', home: 'https://v.qq.com/' },
  { key: 'iqiyi', name: '爱奇艺', icon: '爱', domain: 'iqiyi.com', home: 'https://www.iqiyi.com/' },
  { key: 'youku', name: '优酷', icon: '优', domain: 'youku.com', home: 'https://www.youku.com/' },
  { key: 'bilibili', name: '哔哩哔哩', icon: '哔', domain: 'bilibili.com', home: 'https://www.bilibili.com/' },
  { key: 'mgtv', name: '芒果 TV', icon: '芒', domain: 'mgtv.com', home: 'https://www.mgtv.com/' },
];
let searchRequest;
const searchSnapshotKey = 'pianke.search-results.v1';

function renderPlatformMenu() {
  platformMenu.replaceChildren(...platforms.map(platform => {
    const button = document.createElement('button');
    button.className = 'platform-menu-item';
    button.type = 'button';
    const badge = document.createElement('span');
    badge.className = 'source-badge';
    badge.dataset.platform = platform.key;
    badge.textContent = platform.icon;
    button.append(badge, linkText(platform.name, '打开平台主页'));
    button.addEventListener('click', () => openPlatform(platform));
    return button;
  }));
}

function openPlatform(platform) {
  byId('platform-browser-title').textContent = platform.name;
  platformOpenExternal.href = platform.home;
  platformFrame.title = `${platform.name}主页`;
  platformFrame.src = platform.home;
  platformUrlInput.value = '';
  platformUrlForm.hidden = true;
  platformHandoffStatus.hidden = true;
  platformMenu.hidden = true;
  platformMenuButton.setAttribute('aria-expanded', 'false');
  platformBrowser.showModal();
}

function sendPlatformLinkToSearch(value) {
  const url = webUrl(value.trim());
  if (!url || !platformUrl(url.href)) {
    platformHandoffStatus.textContent = '请粘贴支持平台的播放页链接。';
    platformHandoffStatus.hidden = false;
    platformUrlInput.focus();
    return;
  }
  const query = url.href;
  platformBrowser.close();
  queryInput.value = query;
  history.replaceState(null, '', searchUrl(query));
  search(query, { submit: true });
}

platformMenuButton.addEventListener('click', () => {
  const open = platformMenu.hidden;
  if (open) renderPlatformMenu();
  platformMenu.hidden = !open;
  platformMenuButton.setAttribute('aria-expanded', String(open));
});
document.addEventListener('click', event => {
  if (platformMenu.hidden || platformMenu.contains(event.target) || platformMenuButton.contains(event.target)) return;
  platformMenu.hidden = true;
  platformMenuButton.setAttribute('aria-expanded', 'false');
});
byId('platform-browser-close').addEventListener('click', () => platformBrowser.close());
platformBrowser.addEventListener('click', event => {
  if (event.target === platformBrowser) platformBrowser.close();
});
platformBrowser.addEventListener('close', () => { platformFrame.src = 'about:blank'; });
platformHandoffButton.addEventListener('click', () => {
  try {
    const url = platformFrame.contentWindow.location.href;
    if (url !== 'about:blank' && platformUrl(url)) {
      sendPlatformLinkToSearch(url);
      return;
    }
  } catch { /* Platform pages are cross-origin and protect their current URL. */ }
  platformUrlForm.hidden = false;
  platformHandoffStatus.textContent = '浏览器会隔离平台页面，无法自动读取地址。请先在平台打开要看的影片，复制播放页网址，再粘贴到这里。';
  platformHandoffStatus.hidden = false;
  platformUrlInput.focus();
});
platformUrlForm.addEventListener('submit', event => {
  event.preventDefault();
  sendPlatformLinkToSearch(platformUrlInput.value);
});

async function searchCatalog(query, signal, onPartial) {
  const url = new URL('/api/search', catalogOrigin);
  url.search = new URLSearchParams({ q: query, stream: '1' });
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('Search unavailable');
  if (!response.headers.get('Content-Type')?.includes('application/x-ndjson')) return response.json();

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error('Incomplete search response');
      const lines = (pending + decoder.decode(value, { stream: true })).split('\n');
      pending = lines.pop();
      for (const line of lines) {
        const data = JSON.parse(line);
        if (data.complete) return data;
        onPartial(data);
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

function sourceLink(url, title, description, platform) {
  const link = document.createElement('a');
  link.className = 'source-link';
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const badge = document.createElement('span');
  badge.className = 'source-badge';
  badge.setAttribute('aria-hidden', 'true');
  badge.textContent = platform?.icon || '↗';
  if (platform) badge.dataset.platform = platform.key;
  const external = icon('external');
  external.classList.add('link-icon');
  link.append(badge, linkText(title, description), external);
  return link;
}

function renderSearchResults(query, { heading, message = '', shows = [], links = [], refresh = false, provisional = false }) {
  byId('results').hidden = false;
  byId('result-heading').textContent = heading;
  const status = byId('result-message');
  status.textContent = message;
  status.hidden = !message;
  const focused = document.activeElement?.dataset.showId;
  const cards = shows.map(show => playResult(show, { from: 'search', query, refresh, provisional }));
  searchResults.replaceChildren(...cards);
  if (focused) cards.find((card, index) => card.dataset.showId === focused ||
    shows[index].members?.some(member => member.id === focused))?.focus({ preventScroll: true });
  if (links.length) {
    const sources = document.createElement('div');
    sources.className = 'source-grid';
    sources.append(...links.map(link => sourceLink(link.url, link.title, link.description, link.platform)));
    searchResults.append(sources);
  }
}

async function search(query, { submit = false, resume } = {}) {
  searchRequest?.abort();
  const request = new AbortController();
  searchRequest = request;
  if (!resume) searchResults.replaceChildren();
  byId('results').hidden = !query;
  if (!query) return;

  function showResults(result, pending = false) {
    if (request.signal.aborted) return;
    renderSearchResults(query, result);
    writeSession(searchSnapshotKey, { query, result, pending });
  }

  const url = webUrl(query);
  if (url && mediaType(url)) {
    const show = makeDirectShow(url);
    if (submit) {
      const href = watchRoute(url.href, { from: 'search' });
      prepareWatch(href, show);
      location.assign(href);
    } else {
      showResults({ heading: '视频链接', shows: [show] });
    }
    return;
  }
  if (platformUrl(query)) {
    const heading = '平台播放链接';
    renderSearchResults(query, { heading, message: '正在读取播放列表…' });
    try {
      const params = new URLSearchParams({ url: url.href });
      let show;
      let refresh = true;
      try {
        ({ show } = await fetchCatalog(`/api/platform/resolve?${params}&preview=1`, request.signal));
      } catch {
        ({ show } = await fetchCatalog(`/api/platform/resolve?${params}`, request.signal));
        refresh = false;
      }
      if (request.signal.aborted) return;
      if (submit) {
        const href = watchRoute(show.id, {
          from: 'search', query: url.href, lookupQuery: show.lookupQuery || show.title,
          grouped: show.members?.length > 1,
        });
        prepareWatch(href, show, refresh);
        location.assign(href);
        return;
      }
      showResults({ heading, shows: [show], refresh });
    } catch {
      if (request.signal.aborted) return;
      showResults({ heading, message: '暂时无法读取播放列表，可打开原网页观看。',
        links: [{ url: url.href, title: url.hostname, description: '打开原网页' }] });
    }
    return;
  }
  if (url) {
    const platform = platforms.find(item => url.hostname === item.domain || url.hostname.endsWith(`.${item.domain}`));
    showResults({ heading: '视频链接', message: '打开原网页观看',
      links: [{ url: url.href, title: platform?.name || url.hostname, description: url.hostname, platform }] });
    return;
  }
  if (/^[\w+.-]+:\/\//.test(query)) {
    showResults({ heading: '视频链接', message: '请输入有效的 HTTP 或 HTTPS 链接。' });
    return;
  }
  const heading = '搜索结果';
  if (!resume) renderSearchResults(query, { heading, message: `正在搜索「${query}」…` });
  let data;
  let partial = resume;
  try {
    data = await searchCatalog(query, request.signal, ({ shows }) => {
      if (partial) return;
      partial = { heading, shows, refresh: true, provisional: true, message: '正在补充其他来源…' };
      showResults(partial, true);
    });
  } catch { /* Offer search links if the catalog cannot be reached. */ }
  if (request.signal.aborted) return;
  if (partial && !data?.shows.length && (!data || data.unavailable?.length)) {
    showResults({ ...partial, message: '部分搜索来源暂时无法访问，已保留当前结果。' });
    return;
  }
  const unavailable = data?.unavailable || [];
  if (data?.shows.length) {
    showResults({ heading, shows: data.shows, refresh: true,
      message: unavailable.length ? `${unavailable.join('、')}暂时无法搜索，已显示其他来源的结果。` : '' });
    return;
  }
  showResults({ heading,
    message: !data || unavailable.length ? '部分搜索来源暂时无法访问，可到平台继续搜索。' : `暂未找到「${query}」。`,
    links: platforms.map(platform => ({ url: platform.home,
      title: platform.name, description: '打开平台主页', platform })),
  });
}

searchForm.addEventListener('submit', event => {
  event.preventDefault();
  queryInput.blur();
  const query = queryInput.value.trim();
  if (!mediaTypeFromValue(query)) history.replaceState(null, '', searchUrl(query));
  search(query, { submit: true });
});
queryInput.addEventListener('input', () => {
  if (queryInput.value.trim()) return;
  history.replaceState(null, '', searchUrl());
  search('');
});

const initialQuery = (new URLSearchParams(location.search).get('q') || '').trim();
queryInput.value = initialQuery;
const snapshot = readSession(searchSnapshotKey);
if (initialQuery && snapshot?.query === initialQuery && performance.getEntriesByType('navigation')[0]?.type === 'back_forward') {
  renderSearchResults(initialQuery, snapshot.result);
  window.scrollTo(0, history.state?.scrollY || 0);
  if (snapshot.pending) search(initialQuery, { resume: snapshot.result });
} else {
  search(initialQuery);
}
addEventListener('pageshow', event => {
  if (!event.persisted) return;
  const query = new URLSearchParams(location.search).get('q');
  const saved = readSession(searchSnapshotKey);
  if (saved?.pending && saved.query === query) search(query, { resume: saved.result });
});
keepScroll();
