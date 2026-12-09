const isFavoritesPage = Boolean(byId('favorites-list'));
const recordKey = isFavoritesPage ? favoritesKey : historyKey;
const list = byId(isFavoritesPage ? 'favorites-list' : 'history-list');
const empty = byId(isFavoritesPage ? 'favorites-empty' : 'history-empty');
const manage = byId('manage-records');
const actions = byId('record-actions');
const selectAll = byId('select-all-records');
const remove = byId('remove-records');
const status = byId('record-status');
const selected = new Set();
list.classList.toggle('favorite-list', isFavoritesPage);
let managing = false;
let records = [];

function updateSelection() {
  byId('record-count').textContent = `已选 ${selected.size} 项`;
  selectAll.checked = records.length > 0 && records.every(record => selected.has(record.id));
  selectAll.indeterminate = selected.size > 0 && !selectAll.checked;
  remove.disabled = selected.size === 0;
}

function renderCollection() {
  records = readRecords(recordKey);
  const ids = new Set(records.map(record => record.id));
  for (const id of selected) {
    if (!ids.has(id)) selected.delete(id);
  }
  if (!records.length) managing = false;
  manage.hidden = records.length === 0;
  empty.hidden = records.length > 0;
  manage.textContent = managing ? '完成' : '管理';
  manage.setAttribute('aria-expanded', String(managing));
  actions.hidden = !managing;
  list.replaceChildren(...records.map(record => {
    const card = recordCard(record, { favorite: isFavoritesPage, from: isFavoritesPage ? 'favorites' : 'recent', selectable: managing });
    if (!managing) return card;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = selected.has(record.id);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selected.add(record.id);
      else selected.delete(record.id);
      updateSelection();
    });
    card.prepend(checkbox);
    return card;
  }));
  updateSelection();
}

manage.addEventListener('click', () => {
  managing = !managing;
  selected.clear();
  status.hidden = true;
  renderCollection();
});

selectAll.addEventListener('change', () => {
  selected.clear();
  if (selectAll.checked) records.forEach(record => selected.add(record.id));
  for (const [index, checkbox] of [...list.querySelectorAll('input')].entries()) {
    checkbox.checked = selected.has(records[index].id);
  }
  updateSelection();
});

remove.addEventListener('click', () => {
  const current = readRecords(recordKey);
  const remaining = current.filter(record => !selected.has(record.id));
  const removed = current.length - remaining.length;
  if (removed && !writeStorage(recordKey, JSON.stringify(remaining))) {
    status.textContent = '浏览器暂时无法保存修改，请重试。';
    status.hidden = false;
    return;
  }
  selected.clear();
  renderCollection();
  status.textContent = isFavoritesPage ? `已取消 ${removed} 项收藏。` : `已删除 ${removed} 条观看记录。`;
  status.hidden = !removed;
  (managing ? selectAll : manage.hidden ? empty.querySelector('a') : manage).focus();
});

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
    destination = searchUrl();
  } else {
    return false;
  }
  location.replace(destination);
  return true;
}

window.addEventListener('pageshow', renderCollection);
window.addEventListener('storage', event => {
  if (event.key === recordKey || event.key === null) renderCollection();
});
if (!openLegacyHomePage()) renderCollection();
