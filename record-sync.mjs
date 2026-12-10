import { randomBytes } from 'node:crypto';

const transfers = new Map();
const maxBytes = 1024 * 1024;
const lifetime = 10 * 60 * 1000;
const isLocal = address => /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)/.test(address);

export async function recordSync(req, res, path, port, reply, pagesOrigin) {
  const origin = req.headers.origin;
  const isPages = origin === pagesOrigin || origin === `${pagesOrigin}/`;
  const address = req.socket.remoteAddress.replace(/^::ffff:/, '');
  const localRequest = !process.env.RENDER && !req.headers.forwarded && !req.headers['x-forwarded-for'] &&
    (isLocal(address) || address === '::1');
  if (!isPages && !localRequest) return reply(res, 403, { error: '同步链接无效。' });
  if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') {
    return reply(res, 405, { error: '同步请求无效。' });
  }

  const now = Date.now();
  for (const [token, transfer] of transfers) {
    if (transfer.expires <= now) transfers.delete(token);
  }
  const token = path.match(/^\/api\/record-sync\/([a-f0-9]{32})$/)?.[1];
  if (token) {
    const transfer = transfers.get(token);
    if (!transfer) return reply(res, 404, { error: '同步链接已过期或已使用，请重新生成。' });
    // Keep the snapshot available until the recipient confirms it was saved.
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > maxBytes) return reply(res, 413, { error: '同步请求超过 1 MB。' });
        chunks.push(chunk);
      }
      const acknowledgement = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (acknowledgement?.saved === true) {
        transfers.delete(token);
        return reply(res, 200, {});
      }
      const request = JSON.parse(JSON.stringify(acknowledgement));
      if (request?.action !== 'receive') return reply(res, 400, { error: '同步请求无效。' });
      return reply(res, 200, transfer.backup);
    } catch {
      return reply(res, 400, { error: '同步请求无效。' });
    }
  }
  if (path !== '/api/record-sync') return reply(res, 404, { error: '找不到同步链接。' });
  if (transfers.size >= 12) return reply(res, 429, { error: '当前同步链接过多，请稍后重试。' });

  if (req.method !== 'POST') return reply(res, 405, { error: '同步请求无效。' });

  let size = 0;
  const chunks = [];
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > maxBytes) {
        req.resume();
        return reply(res, 413, { error: '记录文件超过 1 MB。' });
      }
      chunks.push(chunk);
    }
    const backup = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (backup?.format !== 'pianke-records' || backup.version !== 1 ||
        !Array.isArray(backup.history) || !Array.isArray(backup.favorites)) throw new Error();
    if (transfers.size >= 12) return reply(res, 429, { error: '当前同步链接过多，请稍后重试。' });
    const code = randomBytes(16).toString('hex');
    const expires = Date.now() + lifetime;
    transfers.set(code, { backup, expires });
    const timer = setTimeout(() => transfers.delete(code), lifetime);
    timer.unref();
    const link = process.env.RENDER
      ? `https://shilei2015.github.io/NOViP/#sync=${code}`
      : `http://localhost:${port}/#sync=${code}`;
    return reply(res, 201, { links: [link] });
  } catch {
    return reply(res, 400, { error: '记录文件格式无效。' });
  }
}
