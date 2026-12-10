import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import serve from 'serve-handler';
import { recordSync } from './record-sync.mjs';
import { searchPlatforms, platformShow, resolvePlatform } from './platform-catalog.mjs';
import { mergeShows, searchResults } from './search-results.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const detailUrl = 'https://api.wsyzy.net/api.php/provide/vod/';
const suggestUrl = 'https://wsyzy.cc/index.php/ajax/suggest';
const pagesOrigin = process.env.PAGES_ORIGIN || 'https://shilei2015.github.io';
const cache = new Map();

function upstream(base, params) {
  const url = new URL(base);
  url.search = new URLSearchParams(params);
  const key = url.href;
  const saved = cache.get(key);
  if (saved?.until > Date.now()) return saved.request;
  const request = fetch(url, { signal: AbortSignal.timeout(8500) }).then(response => {
    if (!response.ok) throw new Error(`Catalog HTTP ${response.status}`);
    return response.json();
  }).then(data => {
    if (!Array.isArray(data.list)) throw new Error('Invalid catalog response');
    return data;
  }).catch(error => {
    if (cache.get(key)?.request === request) cache.delete(key);
    throw error;
  });
  cache.set(key, { until: Date.now() + 180_000, request });
  if (cache.size > 160) cache.delete(cache.keys().next().value);
  return request;
}

function normalize(row) {
  if (!row.vod_name || !row.vod_id) return null;
  const names = String(row.vod_play_from || '').split('$$$');
  const sources = String(row.vod_play_url || '').split('$$$').map((line, index) => {
    const episodes = line.split('#').flatMap(entry => {
      const separator = entry.indexOf('$');
      const url = entry.slice(separator + 1).trim();
      if (!/^https?:\/\/[^\s]+\.(m3u8|mp4|webm)(?:[?#][^\s]*)?$/i.test(url)) return [];
      return [{ title: separator > 0 ? entry.slice(0, separator).trim() : '正片', url }];
    });
    const name = names[index] === 'wsym3u8' ? '无损云' : `线路 ${index + 1}`;
    return { id: `${names[index] || 'stream'}-${index}`, name, kind: 'native', episodes };
  }).filter(source => source.episodes.length);
  if (!sources.length) return null;
  return {
    id: `ws-${row.vod_id}`,
    title: row.vod_name.replaceAll('$', ' / '),
    label: row.type_name || '无损云',
    platforms: ['无损云'],
    year: row.vod_year || '',
    note: row.vod_remarks || '',
    poster: /^https?:\/\//i.test(row.vod_pic) ? row.vod_pic : '',
    sources,
  };
}

async function searchCloud(query) {
  const result = await upstream(suggestUrl, { mid: 1, wd: query });
  const ids = result.list.slice(0, 20).map(item => item.id).filter(id => /^\d+$/.test(id));
  if (!ids.length) return [];
  const data = await upstream(detailUrl, { ac: 'detail', ids: ids.join(',') });
  return data.list.map(normalize).filter(Boolean);
}

async function searchCatalog(query, onPartial) {
  const results = await Promise.allSettled([searchCloud, searchPlatforms].map(async search => {
    const shows = await search(query);
    if (onPartial && shows.length) {
      onPartial({ shows: searchResults(shows, query) });
      onPartial = undefined;
    }
    return shows;
  }));
  const names = ['云片库', '平台搜索'];
  return {
    shows: searchResults(results.flatMap(result => result.status === 'fulfilled' ? result.value : []), query),
    unavailable: names.filter((name, index) => results[index].status === 'rejected'),
  };
}

async function streamSearch(res, query) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform' });
  res.flushHeaders();
  const data = await searchCatalog(query, partial => {
    if (!res.destroyed) res.write(JSON.stringify(partial) + '\n');
  });
  if (!res.destroyed) res.end(JSON.stringify({ ...data, complete: true }) + '\n');
}

async function loadShow(id, query, preview = false) {
  if (id.startsWith('platform-')) return platformShow(id, query, preview);
  const data = await upstream(detailUrl, { ac: 'detail', ids: id.slice(3) });
  return data.list.map(normalize).find(show => show?.id === id);
}

async function searchShow(id, query, preview = false) {
  if (!query) return loadShow(id, query, preview);
  if (preview) {
    const show = await loadShow(id, query, true);
    return show && { ...mergeShows([show], query), id, grouped: true };
  }
  let group;
  try {
    const data = await searchCatalog(query);
    group = data.shows.find(show => show.id === id || show.members?.some(member => member.id === id));
  } catch { /* The requested source can still load when another search provider fails. */ }
  if (!group?.members) {
    const show = await loadShow(id, group?.lookupQuery || query);
    return show && { ...show, grouped: true, lookupQuery: query };
  }
  const results = await Promise.allSettled(group.members.map(member => loadShow(member.id, member.lookupQuery)));
  const available = results.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
  if (!available.length) throw new Error('Search sources unavailable');
  return {
    ...mergeShows(available, query), id, members: group.members, grouped: true,
    sourceWarning: results.some(result => result.status === 'rejected' || !result.value)
      ? '部分片源暂时无法加载，已显示可用来源。' : '',
  };
}

function reply(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

const port = Number(process.env.PORT || 8766);
createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;
  if (path === '/api/record-sync' || path.startsWith('/api/record-sync/')) {
    res.setHeader('Vary', 'Origin');
    if (req.headers.origin === pagesOrigin) {
      res.setHeader('Access-Control-Allow-Origin', pagesOrigin);
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    try {
      return await recordSync(req, res, path, req.socket.localPort, reply, pagesOrigin);
    } catch {
      return reply(res, 500, { error: '同步服务暂时不可用。' });
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, { error: '只支持 GET 和 HEAD。' });
  const preview = url.searchParams.get('preview') === '1';
  if (path.startsWith('/api/')) {
    res.setHeader('Vary', 'Origin');
    if (req.headers.origin === pagesOrigin) res.setHeader('Access-Control-Allow-Origin', pagesOrigin);
  }
  try {
    if (path === '/api/search') {
      const wd = (url.searchParams.get('q') || '').trim().slice(0, 100);
      if (!wd) return reply(res, 200, { shows: [] });
      if (req.method === 'GET' && url.searchParams.get('stream') === '1') return await streamSearch(res, wd);
      const data = await searchCatalog(wd);
      if (data.unavailable.length === 2) throw new Error('Search unavailable');
      return reply(res, 200, data);
    }
    const searchId = path.match(/^\/api\/search\/show\/(ws-\d{1,10}|platform-[a-zA-Z0-9]{1,40})$/)?.[1];
    if (searchId) {
      const query = (url.searchParams.get('q') || '').trim().slice(0, 100);
      const show = await searchShow(searchId, query, preview);
      return show ? reply(res, 200, { show }) : reply(res, 404, { error: '找不到这部影片。' });
    }
    const platformId = path.match(/^\/api\/platform\/show\/(platform-[a-zA-Z0-9]{1,40})$/)?.[1];
    if (platformId) {
      const query = (url.searchParams.get('q') || '').trim().slice(0, 100);
      const show = await platformShow(platformId, query, preview);
      return show ? reply(res, 200, { show }) : reply(res, 404, { error: '找不到这部平台影片。' });
    }
    if (path === '/api/platform/resolve') {
      const query = (url.searchParams.get('q') || '').trim().slice(0, 100);
      const show = await resolvePlatform(url.searchParams.get('url'), query, preview);
      return show ? reply(res, 200, { show }) : reply(res, 400, { error: '无法识别这个平台播放链接。' });
    }
    const id = path.match(/^\/api\/show\/([0-9]{1,10})$/)?.[1];
    if (id) {
      const data = await upstream(detailUrl, { ac: 'detail', ids: id });
      const show = data.list.map(normalize).find(Boolean);
      return show ? reply(res, 200, { show }) : reply(res, 404, { error: '片库中找不到这部影片。' });
    }
    if (path === '/sw.js') res.setHeader('Cache-Control', 'no-cache');
    if (path === '/manifest.webmanifest') res.setHeader('Content-Type', 'application/manifest+json');
    if (/^\/(?:|(?:index|watch|recent|favorites|search|library|receive)\.html|styles\.css|manifest\.webmanifest|(?:sw|app|catalog|collection|search|share|shared|records)\.js|assets\/[a-zA-Z0-9_.-]+)$/.test(path)) {
      if (path === '/') req.url = '/index.html';
      return await serve(req, res, { public: root, cleanUrls: false, directoryListing: false });
    }
    reply(res, 404, { error: '找不到这个页面。' });
  } catch (error) {
    console.error(error.message);
    if (!res.headersSent) reply(res, 502, { error: '片库暂时无法访问，请稍后重试。' });
    else res.end();
  }
}).listen(port, '0.0.0.0', () => console.log(`片刻 http://localhost:${port}`));
