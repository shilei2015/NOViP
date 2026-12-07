function renderHistory() {
  const records = readHistory();
  byId('history-list').replaceChildren(...records.map(record => recordCard(record, { from: 'recent' })));
  byId('history-empty').hidden = records.length > 0;
}

function renderFavorites() {
  const records = readRecords(favoritesKey);
  const list = byId('favorites-list');
  const status = byId('favorites-status');
  list.replaceChildren(...records.map((record, index) => {
    const row = document.createElement('div');
    row.className = 'favorite-row';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary';
    remove.textContent = '取消收藏';
    remove.setAttribute('aria-label', `取消收藏 ${record.title}`);
    remove.addEventListener('click', () => {
      if (!setFavorite(record, false)) {
        status.textContent = '浏览器暂时无法保存收藏。';
        status.hidden = false;
        return;
      }
      renderFavorites();
      const buttons = list.querySelectorAll('button');
      (buttons[Math.min(index, buttons.length - 1)] || byId('favorites-empty').querySelector('a')).focus();
    });
    row.append(recordCard(record, { favorite: true, from: 'favorites' }), remove);
    return row;
  }));
  status.hidden = true;
  byId('favorites-empty').hidden = records.length > 0;
}

const isFavoritesPage = Boolean(byId('favorites-list'));
const renderCollection = isFavoritesPage ? renderFavorites : renderHistory;

function openLegacyHomePage() {
  if (isFavoritesPage) return false;
  const params = new URLSearchParams(location.search);
  const id = location.hash.match(/^#watch-(.+)$/)?.[1];
  let destination;
  if (catalogId(id) || id === 'direct') {
    destination = watchRoute(id);
  } else if (params.has('q')) {
    destination = searchUrl(params.get('q').trim());
  } else if (params.has('category')) {
    destination = libraryUrl({ category: params.get('category') });
  } else {
    return false;
  }
  location.replace(destination);
  return true;
}

window.addEventListener('pageshow', renderCollection);
window.addEventListener('storage', event => {
  if (event.key === (isFavoritesPage ? favoritesKey : historyKey) || event.key === null) renderCollection();
});
if (!openLegacyHomePage()) renderCollection();
