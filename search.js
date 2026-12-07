const searchForm = byId('search-form');
const queryInput = byId('query');
const searchResults = byId('search-results');
const platforms = [
  { key: 'tencent', name: '腾讯视频', icon: '腾', domain: 'qq.com', search: 'https://v.qq.com/x/search/?q=' },
  { key: 'iqiyi', name: '爱奇艺', icon: '爱', domain: 'iqiyi.com', search: 'https://www.iqiyi.com/so/q_' },
  { key: 'youku', name: '优酷', icon: '优', domain: 'youku.com', search: 'https://so.youku.com/search_video/q_' },
  { key: 'bilibili', name: '哔哩哔哩', icon: '哔', domain: 'bilibili.com', search: 'https://search.bilibili.com/all?keyword=' },
  { key: 'mgtv', name: '芒果 TV', icon: '芒', domain: 'mgtv.com', search: 'https://so.mgtv.com/so?k=' },
];
let searchRequest;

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

async function search(query, { submit = false } = {}) {
  searchRequest?.abort();
  const request = new AbortController();
  searchRequest = request;
  const results = byId('results');
  const message = byId('result-message');
  const heading = byId('result-heading');
  searchResults.replaceChildren();
  results.hidden = !query;
  if (!query) return;

  const url = webUrl(query);
  if (url && mediaType(url)) {
    if (submit) location.assign(watchRoute(url.href, { from: 'search' }));
    else {
      heading.textContent = '视频链接';
      message.hidden = true;
      searchResults.append(playResult(makeDirectShow(url), { from: 'search', query }));
    }
    return;
  }
  message.hidden = false;
  if (platformUrl(query)) {
    heading.textContent = '平台播放链接';
    message.textContent = '正在读取播放列表…';
    try {
      const known = catalog.find(show => show.coverId && url.pathname.includes('/' + show.coverId));
      const params = new URLSearchParams({ url: url.href });
      if (known) params.set('q', known.title);
      const { show } = await fetchCatalog(`/api/platform/resolve?${params}`, request.signal);
      if (request.signal.aborted) return;
      message.hidden = true;
      searchResults.append(playResult(show, { from: 'search', query }));
    } catch {
      if (request.signal.aborted) return;
      message.textContent = '暂时无法读取播放列表，可打开原网页观看。';
      searchResults.append(sourceLink(url.href, url.hostname, '打开原网页'));
    }
    return;
  }
  if (url) {
    heading.textContent = '视频链接';
    const platform = platforms.find(item => url.hostname === item.domain || url.hostname.endsWith(`.${item.domain}`));
    message.textContent = '打开原网页观看';
    searchResults.append(sourceLink(url.href, platform?.name || url.hostname, url.hostname, platform));
    return;
  }
  if (/^[\w+.-]+:\/\//.test(query)) {
    heading.textContent = '视频链接';
    message.textContent = '请输入有效的 HTTP 或 HTTPS 链接。';
    return;
  }
  heading.textContent = '搜索结果';
  message.textContent = `正在搜索「${query}」…`;
  let unavailable = false;
  let unavailableSources = [];
  try {
    const data = await fetchCatalog(`/api/search?q=${encodeURIComponent(query)}`, request.signal);
    if (request.signal.aborted) return;
    unavailableSources = data.unavailable || [];
    searchResults.append(...data.shows.map(show => playResult(show, { from: 'search', query })));
  } catch {
    if (request.signal.aborted) return;
    unavailable = true;
  }
  if (searchResults.children.length) {
    message.hidden = !unavailableSources.length;
    message.textContent = unavailableSources.length ? `${unavailableSources.join('、')}暂时无法搜索，已显示其他来源的结果。` : '';
    return;
  }
  message.hidden = false;
  message.textContent = unavailable || unavailableSources.length ? '部分搜索来源暂时无法访问，可到平台继续搜索。' : `暂未找到「${query}」。`;
  const sources = document.createElement('div');
  sources.className = 'source-grid';
  for (const platform of platforms) {
    sources.append(sourceLink(platform.search + encodeURIComponent(query), platform.name, '到平台搜索', platform));
  }
  searchResults.append(sources);
}

searchForm.addEventListener('submit', event => {
  event.preventDefault();
  const query = queryInput.value.trim();
  const direct = mediaTypeFromValue(query);
  if (!direct) history.replaceState(null, '', searchUrl(query));
  search(query, { submit: true });
});
queryInput.addEventListener('input', () => {
  if (queryInput.value.trim()) return;
  history.replaceState(null, '', searchUrl());
  search('');
});

const initialQuery = (new URLSearchParams(location.search).get('q') || '').trim();
queryInput.value = initialQuery;
search(initialQuery);
