const searchPath = '/trpc.videosearch.mobile_search.MultiTerminalSearch/MbSearch?vversion_platform=2';
const episodesPath = '/trpc.videosearch.search_cgi.http/load_playsource_list_info';
const apiOrigin = 'https://pbaccess.video.qq.com';
const providers = [
  { id: 'qq', name: '腾讯视频', hosts: ['v.qq.com', 'm.v.qq.com'] },
  { id: 'qiyi', name: '爱奇艺', hosts: ['www.iqiyi.com', 'm.iqiyi.com'] },
  { id: 'youku', name: '优酷', hosts: ['v.youku.com', 'm.youku.com'] },
  { id: 'bilibili', name: '哔哩哔哩', hosts: ['www.bilibili.com', 'm.bilibili.com'] },
  { id: 'mgtv', name: '芒果 TV', hosts: ['www.mgtv.com', 'm.mgtv.com'] },
  { id: 'letv', name: '乐视视频', hosts: ['www.le.com', 'm.le.com'] },
  { id: 'sohu', name: '搜狐视频', hosts: ['tv.sohu.com', 'm.tv.sohu.com'] },
];
const requests = new Map();
const shows = new Map();
const tencentCoverPath = /^\/x\/cover\/([a-zA-Z0-9]{5,40})(?:\/([a-zA-Z0-9]{11}))?\.html$/;
const iqiyiVideoPath = /^\/[vwp]_[a-z0-9]+\.html$/i;
const youkuVideoPath = /^\/(?:alipay_video|video|v_show)\/id_([a-zA-Z0-9_+=-]+)\.html$/;
const bilibiliSeasonPath = /^\/bangumi\/play\/(ep|ss)(\d+)\/?$/;
const mangoVideoPath = /^\/b\/(\d+)\/(\d+)\.html$/;
const sohuVideoPath = /^\/v\/[a-zA-Z0-9_+=-]+\.html$/;
const letvVideoPath = /^\/(?:ptv\/vplay\/|vplay_)(\d+)\.html$/;
const tencentVideoPath = /^\/x\/page\/([a-zA-Z0-9]{11})\.html$/;

function tencentPage(coverId, vid) {
  const path = coverId ? `/x/cover/${coverId}${vid ? '/' + vid : ''}` : `/x/page/${vid}`;
  return new URL(`https://v.qq.com${path}.html`);
}

function cached(map, key, load) {
  const saved = map.get(key);
  if (saved?.until > Date.now()) return saved.request;
  const request = Promise.resolve().then(load).catch(error => {
    if (map.get(key)?.request === request) map.delete(key);
    throw error;
  });
  map.set(key, { until: Date.now() + 180_000, request });
  if (map.size > 160) map.delete(map.keys().next().value);
  return request;
}

async function requestPlatform(path, params, post = false) {
  const url = new URL(path, apiOrigin);
  if (!post) url.search = new URLSearchParams(params);
  return cached(requests, url.href + (post ? JSON.stringify(params) : ''), async () => {
    const response = await fetch(url, {
      method: post ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0',
        Referer: 'https://v.qq.com/', Origin: 'https://v.qq.com',
      },
      body: post ? JSON.stringify(params) : undefined,
      signal: AbortSignal.timeout(8500),
    });
    if (!response.ok) throw new Error('Platform search unavailable');
    const { ret, data } = await response.json();
    if (ret || !data || data.errcode || data.errorCode || data.normalList?.errcode || data.normalList?.errorCode) {
      throw new Error('Invalid platform search response');
    }
    return data;
  });
}

export function platformUrl(value) {
  try {
    let url = new URL(value);
    if (url.hostname === 'v.qq.com' && url.pathname === '/search_redirect.html') {
      url = new URL(url.searchParams.get('url'));
    }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    const provider = providers.find(item => item.hosts.includes(url.hostname));
    if (!provider) return null;
    url.protocol = 'https:';
    if (url.hostname === 'v.qq.com' || url.hostname === 'm.v.qq.com') {
      const cover = url.pathname.match(tencentCoverPath);
      const mobile = url.hostname === 'm.v.qq.com' && ['/x/m/play', '/play.html'].includes(url.pathname);
      const cid = mobile ? url.searchParams.get('cid') : '';
      const video = url.searchParams.get('vid');
      const coverId = cover?.[1] || (/^[a-zA-Z0-9]{5,40}$/.test(cid) ? cid : '');
      const vid = cover?.[2] || url.pathname.match(tencentVideoPath)?.[1] ||
        ((mobile || cover) && /^[a-zA-Z0-9]{11}$/.test(video) ? video : '');
      if (coverId || vid) return tencentPage(coverId, vid);
    }
    const path = url.pathname;
    const youkuId = provider.id === 'youku' && decodeURIComponent(path).match(youkuVideoPath)?.[1];
    const letvId = provider.id === 'letv' && path.match(letvVideoPath)?.[1];
    if (youkuId) return new URL(`https://v.youku.com/v_show/id_${youkuId}.html`);
    if (letvId) return new URL(`https://www.le.com/ptv/vplay/${letvId}.html`);
    if (provider.id === 'qiyi' && iqiyiVideoPath.test(path)) {
      const page = new URL(path, 'https://www.iqiyi.com');
      for (const key of ['shareId', 'positiveId']) {
        if (url.searchParams.has(key)) page.searchParams.set(key, url.searchParams.get(key));
      }
      return page;
    }
    if (provider.id === 'bilibili' && bilibiliSeasonPath.test(path) ||
        provider.id === 'mgtv' && mangoVideoPath.test(path) ||
        provider.id === 'sohu' && sohuVideoPath.test(path)) {
      return new URL(path.replace(/\/$/, ''), 'https://' + provider.hosts[0]);
    }
    return url;
  } catch {
    return null;
  }
}

function episodeKey(url) {
  const page = platformUrl(url);
  if (!page) return '';
  if (page.hostname === 'v.qq.com') {
    const vid = page.pathname.match(tencentCoverPath)?.[2] || page.pathname.match(tencentVideoPath)?.[1];
    if (vid) return 'qq:' + vid;
  }
  if (iqiyiVideoPath.test(page.pathname) && page.hostname === 'www.iqiyi.com') return page.origin + page.pathname;
  return page.href;
}

function plainText(value) {
  return String(value || '').replace(/<[^>]*>/g, '').replaceAll('&amp;', '&').replaceAll('&quot;', '"').trim();
}

function episodeList(site) {
  return (site.episodeInfoList || []).flatMap((item, index) => {
    const url = platformUrl(item.url);
    if (!url) return [];
    const vid = url.hostname === 'v.qq.com' ? url.pathname.match(/\/([a-zA-Z0-9]{11})\.html$/)?.[1] : undefined;
    const title = plainText(item.title) || '正片';
    const number = Number((title.match(/第\s*(\d+)\s*集/) || title.match(/^(\d+)(?:\s|$)/))?.[1]);
    return [{ title, url: url.href, vid, poster: item.imgUrl || '',
      number: number || (vid ? undefined : index + 1), duration: Number(item.duration) || 0 }];
  });
}

function distinctTencentEpisodes(episodes) {
  const byEpisode = new Map();
  for (const episode of episodes) {
    const key = episode.number || episode.url;
    const saved = byEpisode.get(key);
    if (!saved || episode.duration > saved.duration) byEpisode.set(key, episode);
  }
  return [...byEpisode.values()].sort((a, b) => (a.number || Infinity) - (b.number || Infinity));
}

function bilibiliEpisodeId(episode) {
  return episode.url.match(/^https:\/\/(?:www|m)\.bilibili\.com\/bangumi\/play\/ep(\d+)\/?(?:[?#]|$)/)?.[1];
}

function bilibiliSeason(id, key = 'ep_id') {
  return cached(requests, `bilibili:${key}:${id}`, async () => {
    const url = new URL('https://api.bilibili.com/pgc/view/web/season');
    url.searchParams.set(key, id);
    const response = await fetch(url, {
      headers: { Referer: 'https://www.bilibili.com/', 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) throw new Error('Bilibili episode titles unavailable');
    const { code, result } = await response.json();
    if (code !== 0 || !Array.isArray(result?.episodes)) throw new Error('Invalid Bilibili season response');
    return result;
  });
}

function sourceOptions(site, episodes) {
  if (!episodes.length) return [];
  const provider = providers.find(item => item.hosts.includes(new URL(episodes[0].url).hostname));
  const name = provider?.name || plainText(site.showName);
  const id = provider?.id || site.enName;
  episodes = [...new Map(episodes.map(episode => [episodeKey(episode.url), episode])).values()];
  if (id === 'qq') episodes = distinctTencentEpisodes(episodes);
  return [
    { id: id + '-aibox', name: name + ' · 臻享解析', kind: 'resolver', url: 'https://aibox.eu.org/', episodes },
  ];
}

async function requestIqiyi(path, params = {}) {
  const url = new URL(path, 'https://pcw-api.iqiyi.com');
  url.search = new URLSearchParams(params);
  return cached(requests, url.href, async () => {
    const response = await fetch(url, {
      headers: { Referer: 'https://www.iqiyi.com/', 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(8500),
    });
    if (!response.ok) throw new Error('iQiyi metadata unavailable');
    const { code, data } = await response.json();
    if (code !== 'A00000' || !data || typeof data !== 'object') throw new Error('Invalid iQiyi metadata');
    return data;
  });
}

async function iqiyiShow(url) {
  const slug = iqiyiVideoPath.test(url.pathname) && url.pathname.slice(3, -5);
  if (!slug) return null;
  // iQiyi's public play page converts its base-36 URL identifier to a TV ID.
  // BigInt keeps the XOR intact beyond JavaScript's 32-bit bitwise range.
  let encoded = 0n;
  for (const digit of slug.toLowerCase()) encoded = encoded * 36n + BigInt(parseInt(digit, 36));
  let tvId = encoded ^ 0x75706971676cn;
  if (tvId < 900000n) tvId = 100n * (tvId + 900000n);
  const sharedId = url.searchParams.get('shareId') || url.searchParams.get('positiveId');
  const decodedId = sharedId && Buffer.from(sharedId, 'base64').toString('utf8');
  if (/^[1-9]\d{0,16}$/.test(decodedId)) tvId = BigInt(decodedId);
  const video = await requestIqiyi('/video/video/baseinfo/' + tvId);
  const currentUrl = platformUrl(video.playUrl);
  if (!currentUrl || !/\biqiyi\.com$/.test(currentUrl.hostname)) return null;
  const isSeries = video.contentType === 1 && Number(video.videoCount) > 1 && video.albumId;
  const title = plainText(isSeries ? video.albumName || video.name : video.name || video.albumName);
  const rows = new Map([[episodeKey(currentUrl.href), video]]);
  let incomplete = false;
  let total = Number(video.videoCount) || 1;
  if (isSeries) {
    try {
      const params = { aid: String(video.albumId), size: 100 };
      const first = await requestIqiyi('/albums/album/avlistinfo', { ...params, page: 1 });
      for (const item of first.epsodelist || []) {
        const page = platformUrl(item.playUrl);
        if (page?.hostname === currentUrl.hostname) rows.set(episodeKey(page.href), item);
      }
      total = Math.max(total, Number(first.total) || 0);
      const pages = Math.ceil(total / 100);
      for (let start = 2; start <= pages; start += 4) {
        const batch = Array.from({ length: Math.min(4, pages - start + 1) }, (_, index) => start + index);
        const results = await Promise.allSettled(batch.map(page => requestIqiyi('/albums/album/avlistinfo', { ...params, page })));
        for (const result of results) {
          if (result.status !== 'fulfilled') { incomplete = true; continue; }
          for (const item of result.value.epsodelist || []) {
            const page = platformUrl(item.playUrl);
            if (page?.hostname === currentUrl.hostname) rows.set(episodeKey(page.href), item);
          }
        }
      }
    } catch { incomplete = true; }
    if (rows.size < total) incomplete = true;
  }
  const episodes = [...rows.entries()].map(([page, item], index) => ({
    url: page, number: Number(item.order) || index + 1,
    title: plainText(item.subtitle || item.shortTitle || item.name) || `第 ${index + 1} 集`,
    poster: String(item.imageUrl || '').replace(/^http:/, 'https:'),
  })).sort((a, b) => a.number - b.number);
  return {
    id: url.href, title, label: '爱奇艺', lookupQuery: title,
    platforms: ['爱奇艺'],
    poster: String(video.albumImageUrl || video.imageUrl || '').replace(/^http:/, 'https:'),
    note: isSeries ? `${episodes.length} 集` : '',
    initialEpisodeUrl: episodeKey(currentUrl.href),
    sources: sourceOptions({ enName: 'qiyi' }, episodes), episodesIncomplete: incomplete,
  };
}

function normalize(item) {
  if (item.doc?.dataType !== 2 || !/^[a-zA-Z0-9]{1,40}$/.test(item.doc.id)) return null;
  const video = item.videoInfo;
  if (!video?.title) return null;
  const title = plainText(video.title);
  const sites = video.episodeSites?.length ? video.episodeSites : video.playSites || [];
  const sources = sites.flatMap(site => sourceOptions(site, episodeList(site)));
  if (!sources.length) return null;
  const episodeUrl = sources[0].episodes[0].url;
  const coverId = new URL(episodeUrl).pathname.match(/\/x\/cover\/([a-zA-Z0-9]+)(?:\/|\.html)/)?.[1];
  const total = Math.max(...sites.map(site => Number(site.totalEpisode) || 0));
  const names = sources.map(source => providers.find(provider =>
    provider.hosts.includes(new URL(source.episodes[0].url).hostname))?.name);
  return {
    id: 'platform-' + item.doc.id, title, lookupQuery: title,
    label: [...new Set(names)].filter(Boolean).join(' / '),
    platforms: [...new Set(names)].filter(Boolean), type: plainText(video.typeName),
    poster: /^https?:\/\//.test(video.imgUrl) ? video.imgUrl : '', year: video.year || '',
    note: total > 1 ? total + ' 集' : video.typeName || '', coverId, sources,
    platformSites: sites.map(site => ({
      id: site.enName, total: Number(site.totalEpisode) || 0,
      sourceId: sourceOptions(site, episodeList(site))[0]?.id,
    })),
  };
}

export async function searchPlatforms(query) {
  const data = await requestPlatform(searchPath, {
    version: '26022601', clientType: 1, query, pagenum: 0, pagesize: 20, queryFrom: '0',
    filterValue: '', isneedQc: true, preQid: '', adClientInfo: '',
    extraInfo: { multi_terminal_pc: '1', isNewMarkLabel: '1', themeType: '0', frontVersion: '26120311' },
    featureList: ['DEFAULT_FEFEATURE', 'PC_SHORT_VIDEOS_WATERFALL', 'PC_WANT_EPISODE_V2', 'PC_WANT_EPISODE'],
  }, true);
  // Multi-season results live in grouped boxes instead of the normal list.
  const found = new Map();
  function collect(value) {
    if (!value || typeof value !== 'object') return;
    const show = normalize(value);
    if (show) found.set(show.id, show);
    else for (const child of Object.values(value)) collect(child);
  }
  collect(data);
  for (const show of found.values()) {
    if (shows.get(show.id)?.until > Date.now()) continue;
    shows.set(show.id, { until: Date.now() + 180_000, request: Promise.resolve(show) });
    if (shows.size > 160) shows.delete(shows.keys().next().value);
  }
  return [...found.values()];
}

async function loadEpisodes(id, site, pageNum, scene = 3) {
  const data = await requestPlatform(episodesPath, {
    pageNum, platform: 2, site, appId: '10718', dataType: 2,
    id: id.replace(/^platform-/, ''), scene, pageContext: '', themeType: '0',
  });
  const result = data.normalList?.itemList?.[0]?.videoInfo?.firstBlockSites?.[0];
  return { episodes: result ? episodeList(result) : [], total: Number(result?.totalEpisode) || 0 };
}

async function completeEpisodes(show) {
  if (!show.platformSites) return show;
  const bilibiliSource = show.sources.find(source => source.id === 'bilibili-aibox');
  const bilibiliId = bilibiliSource?.episodes.map(bilibiliEpisodeId).find(Boolean);
  const bilibiliTitles = bilibiliId && bilibiliSeason(bilibiliId).then(season =>
    new Map(season.episodes.map(episode => [String(episode.id), plainText(episode.long_title)]))).catch(() => null);
  const sources = [];
  let incomplete = false;
  for (const site of show.platformSites) {
    const existing = show.sources.find(source => source.id === site.sourceId);
    if (!existing) continue;
    const tencent = existing.id === 'qq-aibox';
    const episodes = new Map(existing.episodes.map(episode => [episodeKey(episode.url), episode]));
    let total = site.total;
    if (episodes.size < total || tencent && total > 1) {
      try {
        const first = await loadEpisodes(show.id, site.id, 0, 8);
        if (tencent) total = Math.max(total, first.total);
        for (const episode of first.episodes) episodes.set(episodeKey(episode.url), episode);
      } catch { incomplete = true; }
    }
    // The continuation skips the first five rows and returns ten rows per page.
    let pages = Math.ceil(Math.max(0, total - 5) / 10);
    for (let start = 0; start < pages && (tencent || episodes.size < total); start += 4) {
      const batch = Array.from({ length: Math.min(4, pages - start) }, (_, index) => start + index);
      const results = await Promise.allSettled(batch.map(page => loadEpisodes(show.id, site.id, page)));
      let added = 0;
      for (const result of results) {
        if (result.status !== 'fulfilled') { incomplete = true; continue; }
        if (tencent && result.value.total) {
          total = Math.max(total, result.value.total + 5);
          pages = Math.ceil((total - 5) / 10);
        }
        for (const episode of result.value.episodes) {
          if (!episodes.has(episodeKey(episode.url))) added++;
          episodes.set(episodeKey(episode.url), episode);
        }
      }
      if (!added && !tencent) break;
    }
    let ordered = [...episodes.values()].sort((a, b) => a.number - b.number);
    if (existing === bilibiliSource && bilibiliTitles) {
      const titles = await bilibiliTitles;
      if (titles) ordered = ordered.map(episode => {
        const subtitle = titles.get(bilibiliEpisodeId(episode));
        return subtitle ? { ...episode, subtitle } : episode;
      });
    }
    sources.push(...sourceOptions({ enName: site.id }, ordered));
    if (episodes.size < total) incomplete = true;
  }
  return { ...show, sources: sources.length ? sources : show.sources, episodesIncomplete: incomplete };
}

export async function platformShow(id, query, preview = false) {
  const saved = shows.get(id);
  let show = saved?.until > Date.now() ? await saved.request : null;
  if (!show && query) {
    show = (await searchPlatforms(query)).find(item => item.id === id);
  }
  if (!show || preview) return show;
  return cached(requests, 'show:' + id, () => completeEpisodes(show));
}

function resolvedShow(url, provider, title, episodes, { poster = '', total = episodes.length, initial = url.href } = {}) {
  return {
    id: episodeKey(url.href), title, lookupQuery: title, label: provider.name, platforms: [provider.name],
    poster: String(poster).replace(/^http:/, 'https:'), note: total > 1 ? total + ' 集' : '',
    initialEpisodeUrl: initial, sources: sourceOptions({ enName: provider.id }, episodes),
    episodesIncomplete: episodes.length < total,
  };
}

async function bilibiliShow(url, provider) {
  const match = url.pathname.match(bilibiliSeasonPath);
  if (!match) return null;
  const season = await bilibiliSeason(match[2], match[1] === 'ss' ? 'season_id' : 'ep_id');
  const episodes = season.episodes.flatMap(item => {
    if (!/^\d+$/.test(item.id)) return [];
    return [{
      url: 'https://www.bilibili.com/bangumi/play/ep' + item.id,
      title: plainText(item.title) || '正片', number: Number(item.title) || undefined,
      subtitle: Number(item.title) ? plainText(item.long_title) : undefined,
      poster: String(item.cover || '').replace(/^http:/, 'https:'),
    }];
  });
  if (!episodes.length) return null;
  const initial = match[1] === 'ss' ? episodes[0].url : url.href;
  if (!episodes.some(episode => episode.url === initial)) return null;
  return resolvedShow(url, provider, plainText(season.title), episodes, { poster: season.cover, initial });
}

function mangoEpisodePage(vid, page) {
  const url = new URL('https://pcweb.api.mgtv.com/episode/list');
  url.search = new URLSearchParams({ video_id: vid, page });
  return cached(requests, url.href, async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error('Mango TV episodes unavailable');
    const { code, data } = await response.json();
    if (code !== 200 || !Array.isArray(data?.list)) throw new Error('Invalid Mango TV episode list');
    return data;
  });
}

async function mangoShow(url, provider) {
  const match = url.pathname.match(mangoVideoPath);
  if (!match) return null;
  const first = await mangoEpisodePage(match[2], 1);
  const title = plainText(first.info?.title);
  if (!title) return null;
  const rows = [...first.list];
  const pageCount = Math.min(80, Number(first.total_page) || 1);
  for (let start = 2; start <= pageCount; start += 4) {
    const pages = Array.from({ length: Math.min(4, pageCount - start + 1) }, (_, index) => start + index);
    const results = await Promise.allSettled(pages.map(page => mangoEpisodePage(match[2], page)));
    for (const result of results) {
      if (result.status === 'fulfilled') rows.push(...result.value.list);
    }
  }
  const episodes = [...new Map(rows.flatMap(item => {
    const page = typeof item.url === 'string' && platformUrl(new URL(item.url, url.origin).href);
    if (!page || page.pathname.match(mangoVideoPath)?.[1] !== match[1] || page.hostname !== url.hostname) return [];
    return [[page.href, {
      url: page.href, title: plainText(item.t3 || item.t2) || '正片',
      number: Number(item.t1) || undefined, poster: String(item.img || '').replace(/^http:/, 'https:'),
    }]];
  })).values()];
  if (!episodes.length) return null;
  const matchingSeries = first.series?.find(item => item.clip_id === match[1] || item.id === match[1]);
  return resolvedShow(url, provider, title, episodes, { poster: matchingSeries?.img, total: Number(first.count) || episodes.length });
}

function readPlatformPage(url, encoding = 'utf-8') {
  return cached(requests, 'page:' + url.href, async () => {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'error', signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error('Platform page unavailable');
    return new TextDecoder(encoding).decode(await response.arrayBuffer());
  });
}

async function youkuShow(url, provider) {
  if (!youkuVideoPath.test(url.pathname)) return null;
  const html = await readPlatformPage(url);
  const payload = html.match(/window\.__INITIAL_DATA__\s*=\s*(\{.+?\})\s*;?\s*<\/script>/s)?.[1];
  if (!payload) return null;
  const data = JSON.parse(payload);
  const extra = data.pageMap?.extra;
  if (episodeKey(`https://v.youku.com/v_show/id_${extra?.videoId}.html`) !== episodeKey(url.href)) return null;
  const title = plainText(extra.showName || extra.videoTitle);
  if (!title) return null;
  const components = (data.moduleList || []).flatMap(module => module.components || []);
  const anthology = components.find(component => component.itemList?.some(item =>
    item.stage > 0 && item.action_value === extra.videoId));
  const episodes = (anthology?.itemList || []).flatMap(item => {
    const id = item.action_value;
    if (!(item.stage > 0) || item.action_type !== 'JUMP_TO_VIDEO' || !/^[a-zA-Z0-9_+=-]+$/.test(id)) return [];
    return [{ url: `https://v.youku.com/v_show/id_${id}.html`, title: plainText(item.title),
      number: Number(item.stage), poster: String(item.img || '').replace(/^http:/, 'https:') }];
  }).sort((a, b) => a.number - b.number);
  if (!episodes.length) episodes.push({ url: url.href, title: plainText(extra.videoTitle) || '正片' });
  return resolvedShow(url, provider, title, episodes, {
    poster: extra.showImgV || extra.showImg, total: Number(extra.episodeTotal) || episodes.length,
  });
}

async function platformPageTitle(url, provider) {
  if (provider.id === 'sohu' && sohuVideoPath.test(url.pathname)) {
    const html = await readPlatformPage(url, 'gb18030');
    return plainText(html.match(/<title>\s*《([^》]+)》/i)?.[1]);
  }
  if (provider.id === 'letv' && letvVideoPath.test(url.pathname)) {
    const html = await readPlatformPage(url);
    const title = html.match(/<title>(.+?)\s+-\s+在线观看/i)?.[1] || '';
    return plainText(title.replace(/(?:第\s*)?\d+\s*(?:集|期)?$/, ''));
  }
  return '';
}

function bilibiliShortLink(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.hostname !== 'b23.tv' || url.port ||
        url.username || url.password || !/^\/[a-zA-Z0-9]+\/?$/.test(url.pathname)) return null;
    return new URL(url.pathname, 'https://b23.tv');
  } catch {
    return null;
  }
}

async function resolveSharedPage(value) {
  const short = bilibiliShortLink(value);
  if (!short) return platformUrl(value);
  return cached(requests, short.href, async () => {
    const response = await fetch(short, { redirect: 'manual', signal: AbortSignal.timeout(6000) });
    const target = platformUrl(response.headers.get('location'));
    if (!target || target.hostname !== 'www.bilibili.com') return null;
    return target;
  });
}

async function findShowByEpisode(url, provider, queries) {
  const key = episodeKey(url.href);
  const attempted = new Set();
  for (const query of queries) {
    if (!query || query === provider.name || platformUrl(query)) continue;
    const shows = await searchPlatforms(query).catch(() => []);
    const candidates = shows.filter(show => !attempted.has(show.id) &&
      show.sources.some(source => source.id === provider.id + '-aibox'));
    const hasEpisode = show => show.sources.some(source => source.id === provider.id + '-aibox' &&
      source.episodes.some(episode => episodeKey(episode.url) === key));
    const exact = candidates.find(hasEpisode);
    if (exact) return platformShow(exact.id, query).catch(() => exact);
    const titleKey = value => value.normalize('NFKC').replace(/[\s《》]/g, '').toLowerCase();
    const related = candidates.filter(show => titleKey(show.title) === titleKey(query));
    for (const candidate of related.length ? related : candidates.slice(0, 4)) {
      attempted.add(candidate.id);
      const show = await platformShow(candidate.id, query).catch(() => null);
      if (show && hasEpisode(show)) return show;
    }
  }
  return null;
}

export async function resolvePlatform(value, query, preview = false) {
  const url = await resolveSharedPage(value);
  if (!url) return null;
  const provider = providers.find(item => item.hosts.includes(url.hostname));
  const cover = provider.id === 'qq' && url.pathname.match(tencentCoverPath);
  const vid = cover?.[2] || (provider.id === 'qq' && url.pathname.match(tencentVideoPath)?.[1]);
  let coverId = cover?.[1];
  if (preview) {
    // A Tencent cover URL without a video ID still needs the episode list.
    if ((coverId && !vid) || (provider.id === 'bilibili' && url.pathname.startsWith('/bangumi/play/ss')) ||
        (provider.id === 'qiyi' && (url.searchParams.has('shareId') || url.searchParams.has('positiveId')))) return null;
    return singlePlatformEpisode(url, provider, coverId);
  }
  if (provider.id !== 'qq') {
    const loaders = { qiyi: iqiyiShow, bilibili: bilibiliShow, mgtv: mangoShow, youku: youkuShow };
    const details = await loaders[provider.id]?.(url, provider).catch(() => null);
    if (details && !details.episodesIncomplete) return withSharedEpisode(details, url, provider, details.initialEpisodeUrl);
    const title = details?.title || await platformPageTitle(url, provider).catch(() => '');
    const result = await findShowByEpisode(url, provider, [...new Set([title, query])]);
    if (result) return withSharedEpisode(result, url, provider);
    if (details) return withSharedEpisode(details, url, provider, details.initialEpisodeUrl);
    return singlePlatformEpisode(url, provider);
  }
  if (vid && !coverId) {
    try { coverId = await tencentVideoCover(vid); } catch { /* Keep the supplied link playable. */ }
  }
  if (query && !platformUrl(query)) {
    let result;
    try {
      result = (await searchPlatforms(query)).find(show => coverId && show.coverId === coverId ||
        show.sources.some(source => source.episodes.some(episode => episode.url === url.href)));
    } catch { /* Continue with the cover metadata when platform search fails. */ }
    if (result) return withTencentEpisode(await platformShow(result.id, query), coverId, vid);
  }
  if (coverId) {
    const show = await cached(requests, 'cover:' + coverId, async () => {
      const response = await fetch('https://node.video.qq.com/x/api/float_vinfo2?' + new URLSearchParams({ cid: coverId }), {
        headers: { Referer: 'https://v.qq.com/', 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8500),
      });
      if (!response.ok) throw new Error('Platform metadata unavailable');
      const { c: cover } = await response.json();
      if (!cover?.title || !Array.isArray(cover.video_ids)) throw new Error('Invalid platform cover');
      const title = plainText(cover.title);
      let result;
      try { result = (await searchPlatforms(title)).find(show => show.coverId === coverId); } catch { /* Cover metadata also carries the full video list. */ }
      if (result) return platformShow(result.id, title);
      const { episodes: details } = await loadEpisodes('platform-' + coverId, 'qq', 0, 8).catch(() => ({ episodes: [] }));
      const byVid = new Map(details.map(episode => [episode.vid, episode]));
      const episodes = cover.video_ids.filter(vid => /^[a-zA-Z0-9]{11}$/.test(vid)).map((vid, index) => ({
        title: `第 ${index + 1} 集`, number: index + 1,
        url: `https://v.qq.com/x/cover/${coverId}/${vid}.html`, vid, ...byVid.get(vid),
      }));
      if (!episodes.length) throw new Error('Empty platform cover');
      const show = {
        id: 'platform-' + coverId, title, lookupQuery: title, label: '腾讯视频', coverId,
        platforms: ['腾讯视频'],
        poster: cover.pic || '', note: episodes.length + ' 集',
        sources: sourceOptions({ enName: 'qq' }, episodes), episodesIncomplete: false,
      };
      shows.set(show.id, { until: Date.now() + 180_000, request: Promise.resolve(show) });
      return show;
    });
    return withTencentEpisode(show, coverId, vid);
  }
  return singlePlatformEpisode(url, provider, coverId);
}

function tencentVideoCover(vid) {
  return cached(requests, 'qq-cover-by-vid:' + vid, async () => {
    const page = new URL('https://m.v.qq.com/x/m/play');
    page.searchParams.set('vid', vid);
    const response = await fetch(page, {
      headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8500),
    });
    if (!response.ok) throw new Error('Tencent video metadata unavailable');
    const html = await response.text();
    const canonical = html.match(/<link\s+rel="canonical"\s+href="([^"]+)"/i)?.[1];
    const ids = platformUrl(canonical?.replaceAll('&amp;', '&'))?.pathname.match(tencentCoverPath);
    if (ids?.[2] !== vid) throw new Error('Tencent video cover unavailable');
    return ids[1];
  });
}

function withTencentEpisode(show, coverId, vid) {
  if (!show || !coverId || !vid) return show;
  const initialEpisodeUrl = tencentPage(coverId, vid).href;
  const sources = show.sources.map(source => {
    if (!source.id.startsWith('qq-') || source.episodes.some(episode => episode.vid === vid || episode.url === initialEpisodeUrl)) return source;
    return { ...source, episodes: [...source.episodes, { title: '当前链接', url: initialEpisodeUrl, vid }] };
  });
  return { ...show, initialEpisodeUrl, sources };
}

function withSharedEpisode(show, url, provider, initialEpisodeUrl = episodeKey(url.href)) {
  const sources = show.sources.filter(source => source.id.startsWith(provider.id + '-')).map(source => {
    if (source.episodes.some(episode => episodeKey(episode.url) === episodeKey(initialEpisodeUrl))) return source;
    return { ...source, episodes: [...source.episodes, { title: '当前链接', url: initialEpisodeUrl }] };
  });
  return { ...show, id: url.href, initialEpisodeUrl, sources };
}

function singlePlatformEpisode(url, provider, coverId) {
  const episodes = [{ title: '正片', url: url.href }];
  return {
    id: url.href, initialEpisodeUrl: url.href, title: provider.name, label: provider.name, coverId,
    platforms: [provider.name],
    poster: '', sources: sourceOptions({ enName: provider.id }, episodes),
    episodesIncomplete: true,
  };
}
