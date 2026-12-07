const searchForm = byId('search-form');
const queryInput = byId('query');
const searchResults = byId('search-results');
const libraryGrid = byId('movie-grid');
const libraryStatus = byId('library-status');
const libraryMore = byId('library-more');
const categoryBar = byId('categories');
const platforms = [
  { key: 'tencent', name: '腾讯视频', icon: '腾', domain: 'qq.com', search: 'https://v.qq.com/x/search/?q=' },
  { key: 'iqiyi', name: '爱奇艺', icon: '爱', domain: 'iqiyi.com', search: 'https://www.iqiyi.com/so/q_' },
  { key: 'youku', name: '优酷', icon: '优', domain: 'youku.com', search: 'https://so.youku.com/search_video/q_' },
  { key: 'bilibili', name: '哔哩哔哩', icon: '哔', domain: 'bilibili.com', search: 'https://search.bilibili.com/all?keyword=' },
];
let libraryRequest;
let searchRequest;
const homeParams = new URLSearchParams(location.search);
const requestedCategory = homeParams.get('category');
let category = Object.hasOwn(categories, requestedCategory) ? requestedCategory : 'all';
let libraryPage = 0;
let selectedSearch = '';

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

function playResult(show, query = '') {
  const result = document.createElement('a');
  result.className = 'movie-card';
  result.href = watchRoute(show.id, { category, query });
  const art = document.createElement('span');
  art.className = 'movie-art';
  if (show.poster) {
    const image = document.createElement('img');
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
  result.append(art, linkText(show.title, subtitle));
  return result;
}

function renderCategories() {
  categoryBar.replaceChildren(...Object.entries(categories).map(([id, title]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = title;
    button.setAttribute('aria-pressed', String(id === category));
    button.addEventListener('click', () => {
      if (id === category && libraryPage) return;
      category = id;
      history.replaceState(null, '', libraryUrl({ category }));
      renderContinue();
      loadLibrary();
    });
    return button;
  }));
}

async function loadLibrary(append = false) {
  libraryRequest?.abort();
  if (!append) {
    libraryPage = 0;
    libraryGrid.replaceChildren(...catalog.filter(show => category === 'all' || show.category === category).map(playResult));
    renderCategories();
    byId('library-heading').textContent = category === 'all' ? '全部影片' : categories[category];
  }
  if (isGitHubPages) {
    byId('library-provider').textContent = '内置片库';
    libraryStatus.textContent = libraryGrid.children.length ? '' : '暂无影片。';
    libraryStatus.hidden = !libraryStatus.textContent;
    return;
  }
  const request = new AbortController();
  libraryRequest = request;
  const next = libraryPage + 1;
  libraryMore.disabled = true;
  libraryStatus.hidden = false;
  libraryStatus.textContent = '正在加载影片…';
  try {
    const data = await fetchCatalog(`/api/library?category=${category}&page=${next}`, request.signal);
    if (request.signal.aborted) return;
    const ids = new Set([...libraryGrid.children].map(element => element.getAttribute('href')));
    const cards = data.shows.map(show => playResult(show));
    libraryGrid.append(...cards.filter(card => !ids.has(card.getAttribute('href'))));
    libraryPage = next;
    libraryMore.hidden = !data.more;
    libraryMore.textContent = '加载更多';
    libraryStatus.textContent = libraryGrid.children.length ? '' : '暂无影片。';
  } catch {
    if (request.signal.aborted) return;
    libraryStatus.textContent = '片库暂时无法访问。';
    libraryMore.textContent = '重试';
    libraryMore.hidden = false;
  } finally {
    if (!request.signal.aborted) {
      libraryMore.disabled = false;
      libraryStatus.hidden = !libraryStatus.textContent;
    }
  }
}

libraryMore.addEventListener('click', () => loadLibrary(libraryPage > 0));

async function search(query, { submit = false } = {}) {
  searchRequest?.abort();
  const request = new AbortController();
  searchRequest = request;
  const results = byId('results');
  const message = byId('result-message');
  const heading = byId('result-heading');
  const library = byId('library');
  selectedSearch = query;
  searchResults.replaceChildren();
  results.hidden = !query;
  library.hidden = Boolean(query);
  renderContinue();
  if (!query) return;

  const url = webUrl(query);
  if (url && mediaType(url)) {
    if (submit) location.assign(watchRoute(url.href, { category }));
    else {
      heading.textContent = '视频链接';
      message.hidden = true;
      searchResults.append(playResult(makeDirectShow(url)));
    }
    return;
  }
  message.hidden = false;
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
  const key = searchKey(query);
  const matches = catalog.filter(show => [show.title, ...show.aliases].some(name => searchKey(name).includes(key)));
  heading.textContent = '搜索结果';
  searchResults.append(...matches.map(show => playResult(show, query)));
  let unavailable = false;
  if (!isGitHubPages) {
    message.textContent = matches.length ? '' : `正在搜索「${query}」…`;
    message.hidden = Boolean(matches.length);
    try {
      const data = await fetchCatalog(`/api/search?q=${encodeURIComponent(query)}`, request.signal);
      if (request.signal.aborted) return;
      searchResults.append(...data.shows.map(show => playResult(show, query)));
    } catch {
      if (request.signal.aborted) return;
      unavailable = true;
    }
  }
  if (searchResults.children.length) {
    message.hidden = true;
    return;
  }
  message.hidden = false;
  message.textContent = unavailable ? '片库暂时无法搜索。' : `片库暂无「${query}」。`;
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
  if (!direct) history.replaceState(null, '', libraryUrl({ category, query }));
  search(query, { submit: true });
});
queryInput.addEventListener('input', () => {
  if (queryInput.value.trim()) return;
  history.replaceState(null, '', libraryUrl({ category }));
  search('');
});

function renderContinue() {
  const watchHistory = readHistory();
  byId('continue-section').hidden = Boolean(selectedSearch) || !watchHistory.length;
  byId('continue-card').replaceChildren(...(watchHistory[0] ? [recordCard(watchHistory[0], { isContinue: true, category })] : []));
}

function openLegacyPage() {
  if (location.hash === '#recent') {
    location.replace('./recent.html');
    return true;
  }
  const id = location.hash.match(/^#watch-(.+)$/)?.[1];
  if (catalogId(id) || id === 'direct') {
    location.replace(watchRoute(id));
    return true;
  }
  return false;
}

if (!openLegacyPage()) {
  const query = (homeParams.get('q') || '').trim();
  queryInput.value = query;
  search(query);
  loadLibrary();
}
window.addEventListener('pageshow', renderContinue);
