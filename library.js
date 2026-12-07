const libraryGrid = byId('movie-grid');
const libraryStatus = byId('library-status');
const libraryMore = byId('library-more');
const categoryBar = byId('categories');
const requestedCategory = new URLSearchParams(location.search).get('category');
let category = Object.hasOwn(categories, requestedCategory) ? requestedCategory : 'all';
let libraryPage = 0;
let libraryRequest;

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
      loadLibrary();
    });
    return button;
  }));
}

async function loadLibrary(append = false) {
  libraryRequest?.abort();
  if (!append) {
    libraryPage = 0;
    libraryGrid.replaceChildren();
    libraryMore.hidden = true;
    renderCategories();
    byId('library-heading').textContent = category === 'all' ? '全部影片' : categories[category];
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
    const cards = data.shows.map(show => playResult(show, { from: 'library', category }));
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

loadLibrary();
