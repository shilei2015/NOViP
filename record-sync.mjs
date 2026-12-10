import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';

const transfers = new Map();
const maxBytes = 1024 * 1024;
const lifetime = 10 * 60 * 1000;
const isLocal = address => /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)/.test(address);

export async function recordSync(req, res, path, port, reply) {
  const address = req.socket.remoteAddress.replace(/^::ffff:/, '');
  if (process.env.RENDER || req.headers.forwarded || req.headers['x-forwarded-for'] ||
      (!isLocal(address) && address !== '::1')) {
    return reply(res, 403, { error: '请通过局域网访问片刻。' });
  }
  if (req.method !== 'POST' || req.headers['sec-fetch-site'] === 'cross-site' ||
      req.headers['content-type'] !== 'application/json') {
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
    if (path === req.url) return reply(res, 200, transfer.backup);
    if (req.url.endsWith('?saved=1')) {
      transfers.delete(token);
      return reply(res, 200, {});
    }
    return reply(res, 400, { error: '同步请求无效。' });
  }
  if (path !== '/api/record-sync') return reply(res, 404, { error: '找不到同步链接。' });
  if (transfers.size >= 12) return reply(res, 429, { error: '当前同步链接过多，请稍后重试。' });

  const hosts = [...new Set(Object.values(networkInterfaces()).flat()
    .filter(item => item.family === 'IPv4' && !item.internal && isLocal(item.address))
    .map(item => item.address))];
  if (!hosts.length) return reply(res, 503, { error: '没有找到局域网 IPv4 地址。' });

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
    const links = hosts.map(host => `http://${host}:${port}/#sync=${code}`);
    return reply(res, 201, { links });
  } catch {
    return reply(res, 400, { error: '记录文件格式无效。' });
  }
}
