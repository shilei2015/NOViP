const transferButton = byId('transfer-records');
const transferDialog = document.createElement('dialog');
transferDialog.className = 'transfer-dialog';
transferDialog.setAttribute('aria-labelledby', 'transfer-heading');
transferDialog.innerHTML = `
  <h2 id="transfer-heading">记录迁移</h2>
  <p>迁移最近观看、播放进度和收藏。</p>
  <div class="transfer-actions">
    <button class="secondary" type="button" id="records-export">导出文件</button>
    <button class="secondary" type="button" id="records-import">导入文件</button>
    <input type="file" id="records-file" accept=".json,application/json" hidden>
    <button class="secondary" type="button" id="records-send">生成局域网链接</button>
    <button class="secondary" type="button" id="records-receive" hidden>接收并合并</button>
  </div>
  <div id="records-links" hidden>
    <p>两台设备需要连接同一局域网。电脑有多个网卡时会显示多个地址，请选择能被另一台设备访问的二维码或链接。链接在 10 分钟后失效。</p>
    <div id="records-link-list"></div>
  </div>
  <p id="transfer-status" role="status" hidden></p>
  <form method="dialog"><button class="secondary">关闭</button></form>
`;
document.body.append(transferDialog);

const transferStatus = byId('transfer-status');
const transferFile = byId('records-file');
const sendRecords = byId('records-send');
const receiveRecords = byId('records-receive');
const recordFields = ['title', 'label', 'source', 'episodeTitle', 'episodeUrl', 'lookupQuery'];

function showTransferStatus(message) {
  transferStatus.textContent = message;
  transferStatus.hidden = !message;
}

function recordBackup() {
  return { format: 'pianke-records', version: 1, history: readHistory(), favorites: readRecords(favoritesKey) };
}

function cleanRecord(record) {
  if (!record || !(catalogId(record.id) || mediaTypeFromValue(record.id) || platformUrl(record.id))) {
    throw new Error('文件中存在无效的记录。');
  }
  const clean = { id: record.id };
  for (const field of recordFields) {
    if (typeof record[field] === 'string') clean[field] = record[field];
  }
  if (typeof record.poster === 'string' && webUrl(record.poster)) clean.poster = record.poster;
  if (typeof record.grouped === 'boolean') clean.grouped = record.grouped;
  if (Number.isInteger(record.episode) && record.episode >= 0) clean.episode = record.episode;
  if (Number.isFinite(record.position) && record.position >= 0) clean.position = record.position;
  if (Number.isSafeInteger(record.updatedAt) && record.updatedAt > 0) clean.updatedAt = record.updatedAt;
  return clean;
}

function mergeRecords(backup) {
  if (backup?.format !== 'pianke-records' || backup.version !== 1 ||
      !Array.isArray(backup.history) || !Array.isArray(backup.favorites)) {
    throw new Error('请选择片刻导出的记录文件。');
  }
  const saved = new Map();
  for (const [key, incoming] of [[historyKey, backup.history], [favoritesKey, backup.favorites]]) {
    const merged = new Map(readRecords(key).map(record => [record.id, record]));
    for (const item of incoming) {
      const record = cleanRecord(item);
      const existing = merged.get(record.id);
      if (!existing || (record.updatedAt || 0) > (existing.updatedAt || 0)) merged.set(record.id, record);
    }
    const records = [...merged.values()];
    if (key === historyKey) records.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    saved.set(key, JSON.stringify(records));
  }
  const previousHistory = localStorage.getItem(historyKey);
  if (!writeStorage(historyKey, saved.get(historyKey))) throw new Error('浏览器存储空间不足。');
  if (!writeStorage(favoritesKey, saved.get(favoritesKey))) {
    if (previousHistory === null) localStorage.removeItem(historyKey);
    else localStorage.setItem(historyKey, previousHistory);
    throw new Error('浏览器存储空间不足。');
  }
  renderCollection();
}

async function syncRequest(path = '', data) {
  const response = await fetch('./api/record-sync' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data ?? {}),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || '局域网同步服务不可用。');
  return result;
}

transferButton.addEventListener('click', () => transferDialog.showModal());
byId('records-export').addEventListener('click', () => {
  const file = new Blob([JSON.stringify(recordBackup(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `pianke-records-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
byId('records-import').addEventListener('click', () => transferFile.click());
transferFile.addEventListener('change', async () => {
  const file = transferFile.files[0];
  transferFile.value = '';
  if (!file) return;
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error('记录文件超过 5 MB。');
    mergeRecords(JSON.parse(await file.text()));
    showTransferStatus('已导入并合并记录。');
  } catch (error) {
    showTransferStatus(error instanceof SyntaxError ? '无法读取 JSON 记录文件。' : error.message);
  }
});
sendRecords.addEventListener('click', async () => {
  const linksPanel = byId('records-links');
  sendRecords.disabled = true;
  linksPanel.hidden = true;
  showTransferStatus('正在生成同步链接…');
  try {
    const { links } = await syncRequest('', recordBackup());
    const cards = links.map((link, index) => {
      const card = document.createElement('div');
      card.className = 'sync-link-card';
      const label = document.createElement('strong');
      label.textContent = links.length > 1 ? `局域网地址 ${index + 1}` : '局域网同步地址';
      const qr = document.createElement('img');
      qr.className = 'sync-qr';
      qr.alt = '扫码打开局域网同步页面';
      qr.width = 180;
      qr.height = 180;
      qr.src = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(link)}`;
      const field = document.createElement('input');
      field.type = 'text';
      field.readOnly = true;
      field.value = link;
      field.setAttribute('aria-label', '局域网同步链接');
      field.addEventListener('focus', () => field.select());
      card.append(label, qr, field);
      return card;
    });
    byId('records-link-list').replaceChildren(...cards);
    linksPanel.hidden = false;
    showTransferStatus('');
  } catch (error) {
    showTransferStatus(error.message);
  } finally {
    sendRecords.disabled = false;
  }
});

function showIncomingTransfer() {
  receiveRecords.hidden = !/^#sync=[a-f0-9]{32}$/.test(location.hash);
  if (receiveRecords.hidden) return;
  showTransferStatus('接收后将合并到当前浏览器的观看记录和收藏。');
  if (!transferDialog.open) transferDialog.showModal();
}

addEventListener('hashchange', showIncomingTransfer);
showIncomingTransfer();

receiveRecords.addEventListener('click', async () => {
  const token = location.hash.match(/^#sync=([a-f0-9]{32})$/)?.[1];
  if (!token) return;
  receiveRecords.disabled = true;
  try {
    const path = '/' + token;
    mergeRecords(await syncRequest(path));
    receiveRecords.hidden = true;
    history.replaceState(history.state, '', location.pathname + location.search);
    showTransferStatus('已接收并合并记录。');
    await syncRequest(path + '?saved=1');
  } catch (error) {
    showTransferStatus(receiveRecords.hidden ? '已合并记录。同步链接将在到期后失效。' : error.message);
  } finally {
    receiveRecords.disabled = false;
  }
});
