const searchPath = '/trpc.videosearch.mobile_search.MultiTerminalSearch/MbSearch?vversion_platform=2';
const episodesPath = '/trpc.videosearch.search_cgi.http/load_playsource_list_info';
const apiOrigin = 'https://pbaccess.video.qq.com';
const providers = [
  { id: 'qq', name: '腾讯视频', hosts: ['v.qq.com', 'm.v.qq.com'] },
  { id: 'qiyi', name: '爱奇艺', hosts: ['www.iqiyi.com', 'm.iqiyi.com'] },
  { id: 'youku', name: '优酷', hosts: ['v.youku.com', 'm.youku.com'] },
  { id: 'bilibili', name: '哔哩哔哩', hosts: ['www.bilibili.com', 'm.bilibili.com'] },
  { id: 'mgtv', name: '芒果 TV', hosts: ['www.mgtv.com', 'm.mgtv.com'] },
  { id: 'letv', name: '乐视视频', hosts: ['www.le.com'] },
  { id: 'sohu', name: '搜狐视频', hosts: ['tv.sohu.com'] },
];
const requests = new Map();
const shows = new Map();
const tencentCoverPath = /^\/x\/cover\/([a-zA-Z0-9]{5,40})(?:\/([a-zA-Z0-9]{11}))?\.html$/;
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
    if (!providers.some(provider => provider.hosts.includes(url.hostname))) return null;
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
    if (url.hostname === 'm.youku.com') {
      const video = url.pathname.match(/\/(?:alipay_video|video|v_show)\/(id_[a-zA-Z0-9=]+\.html)$/)?.[1];
      if (video) {
        url.hostname = 'v.youku.com';
        url.pathname = '/v_show/' + video;
      }
    }
    return url;
  } catch {
    return null;
  }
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

function bilibiliEpisodeTitles(id) {
  return cached(requests, 'bilibili-titles:' + id, async () => {
    const url = new URL('https://api.bilibili.com/pgc/view/web/season');
    url.searchParams.set('ep_id', id);
    const response = await fetch(url, {
      headers: { Referer: 'https://www.bilibili.com/', 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) throw new Error('Bilibili episode titles unavailable');
    const { code, result } = await response.json();
    if (code !== 0 || !Array.isArray(result?.episodes)) throw new Error('Invalid Bilibili season response');
    return new Map(result.episodes.map(episode => [String(episode.id), plainText(episode.long_title)]));
  });
}

function sourceOptions(site, episodes) {
  if (!episodes.length) return [];
  const provider = providers.find(item => item.hosts.includes(new URL(episodes[0].url).hostname));
  const name = provider?.name || plainText(site.showName);
  const id = provider?.id || site.enName;
  if (id === 'qq') episodes = distinctTencentEpisodes(episodes);
  return [
    { id: id + '-aibox', name: name + ' · 臻享解析', kind: 'resolver', url: 'https://aibox.eu.org/', episodes },
    { id: id + '-789', name: name + ' · 789 解析', kind: 'resolver', url: 'https://jiexi.789jiexi.com/', episodes },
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
  const slug = url.pathname.match(/^\/[vwp]_([a-z0-9]+)\.html$/i)?.[1];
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
  const rows = new Map([[currentUrl.href, video]]);
  let incomplete = false;
  let total = Number(video.videoCount) || 1;
  if (isSeries) {
    try {
      const params = { aid: String(video.albumId), size: 100 };
      const first = await requestIqiyi('/albums/album/avlistinfo', { ...params, page: 1 });
      for (const item of first.epsodelist || []) {
        const page = platformUrl(item.playUrl);
        if (page) rows.set(page.href, item);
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
            if (page) rows.set(page.href, item);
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
    initialEpisodeUrl: currentUrl.href,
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
  const bilibiliTitles = bilibiliId && bilibiliEpisodeTitles(bilibiliId).catch(() => null);
  const sources = [];
  let incomplete = false;
  for (const site of show.platformSites) {
    const existing = show.sources.find(source => source.id === site.sourceId);
    if (!existing) continue;
    const tencent = existing.id === 'qq-aibox';
    const episodes = new Map(existing.episodes.map(episode => [episode.url, episode]));
    let total = site.total;
    if (episodes.size < total || tencent && total > 1) {
      try {
        const first = await loadEpisodes(show.id, site.id, 0, 8);
        if (tencent) total = Math.max(total, first.total);
        for (const episode of first.episodes) episodes.set(episode.url, episode);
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
          if (!episodes.has(episode.url)) added++;
          episodes.set(episode.url, episode);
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

export async function resolvePlatform(value, query, preview = false) {
  const url = platformUrl(value);
  if (!url) return null;
  const provider = providers.find(item => item.hosts.includes(url.hostname));
  const cover = provider.id === 'qq' && url.pathname.match(tencentCoverPath);
  const vid = cover?.[2] || (provider.id === 'qq' && url.pathname.match(tencentVideoPath)?.[1]);
  let coverId = cover?.[1];
  if (preview) {
    // A Tencent cover URL without a video ID still needs the episode list.
    if (coverId && !vid) return null;
    return singlePlatformEpisode(url, provider, coverId);
  }
  if (['www.iqiyi.com', 'm.iqiyi.com'].includes(url.hostname)) {
    try {
      const show = await iqiyiShow(url);
      if (show) return show;
    } catch { /* Keep the supplied link playable when platform metadata is unavailable. */ }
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

function singlePlatformEpisode(url, provider, coverId) {
  const episodes = [{ title: '正片', url: url.href }];
  return {
    id: url.href, title: provider.name, label: provider.name, coverId,
    platforms: [provider.name],
    poster: '', sources: sourceOptions({ enName: provider.id }, episodes),
    episodesIncomplete: true,
  };
}
