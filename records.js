const transferButton = byId('transfer-records');
const transferDialog = document.createElement('dialog');
transferDialog.className = 'transfer-dialog';
transferDialog.setAttribute('aria-labelledby', 'transfer-heading');
transferDialog.innerHTML = `
  <h2 id="transfer-heading">记录迁移</h2>
  <p>将最近观看、播放进度和收藏在线同步到另一台设备。</p>
  <div class="transfer-actions">
    <button class="secondary" type="button" id="records-send">生成同步二维码</button>
  </div>
  <div id="records-links" hidden>
    <p>接收设备扫码打开链接即可自动合并记录。同步链接在 10 分钟后失效。</p>
    <div id="records-link-list"></div>
  </div>
  <p id="transfer-status" role="status" hidden></p>
  <form method="dialog"><button class="secondary">关闭</button></form>
`;
document.body.append(transferDialog);

const transferStatus = byId('transfer-status');
const sendRecords = byId('records-send');

function showTransferStatus(message) {
  transferStatus.textContent = message;
  transferStatus.hidden = !message;
}

function recordBackup() {
  return { format: 'pianke-records', version: 1, history: readHistory(), favorites: readRecords(favoritesKey) };
}

async function syncRequest(path = '', data) {
  const syncOrigin = location.hostname.endsWith('.github.io') ? 'https://novip-web.onrender.com' : location.origin;
  const response = await fetch(new URL('/api/record-sync' + path, syncOrigin), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data ?? { action: 'receive' }),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || '在线同步服务暂时不可用，请稍后重试。');
  return result;
}

transferButton.addEventListener('click', () => transferDialog.showModal());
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
      label.textContent = '在线同步二维码';
      const qr = document.createElement('img');
      qr.className = 'sync-qr';
      qr.alt = '扫码自动接收记录';
      qr.width = 180;
      qr.height = 180;
      qr.src = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(link)}`;
      const field = document.createElement('input');
      field.type = 'text';
      field.readOnly = true;
      field.value = link;
      field.setAttribute('aria-label', '在线同步链接');
      field.addEventListener('focus', () => field.select());
      card.append(label, qr, field);
      return card;
    });
    byId('records-link-list').replaceChildren(...cards);
    linksPanel.hidden = false;
    showTransferStatus('');
  } catch (error) {
    showTransferStatus(error instanceof TypeError
      ? '无法连接在线同步服务，请稍后重试。'
      : error.message);
  } finally {
    sendRecords.disabled = false;
  }
});

let receivingToken = '';
async function receiveTransfer(token) {
  if (receivingToken === token) return;
  receivingToken = token;
  showTransferStatus('正在接收并合并记录…');
  try {
    const path = '/' + token;
    mergeRecords(await syncRequest(path));
    history.replaceState(history.state, '', location.pathname + location.search);
    showTransferStatus('已自动接收并合并记录。');
    await syncRequest(path, { saved: true });
  } catch (error) {
    showTransferStatus(error.message + ' 请重新打开同步链接重试。');
  } finally {
    receivingToken = '';
  }
}

function showIncomingTransfer() {
  const token = location.hash.match(/^#sync=([a-f0-9]{32})$/)?.[1];
  if (!token) return;
  if (!transferDialog.open) transferDialog.showModal();
  receiveTransfer(token);
}

addEventListener('hashchange', showIncomingTransfer);
showIncomingTransfer();
