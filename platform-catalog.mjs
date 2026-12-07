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
    const number = Number((title.match(/第\s*(\d+)\s*集/) || title.match(/^(\d+)$/))?.[1]) || index + 1;
    return [{ title, url: url.href, vid, poster: item.imgUrl || '', number }];
  });
}

function sourceOptions(site, episodes) {
  if (!episodes.length) return [];
  const provider = providers.find(item => item.hosts.includes(new URL(episodes[0].url).hostname));
  const name = provider?.name || plainText(site.showName);
  const id = provider?.id || site.enName;
  const sources = [
    { id: id + '-aibox', name: name + ' · 臻享解析', kind: 'resolver', url: 'https://aibox.eu.org/', episodes },
    { id: id + '-789', name: name + ' · 789 解析', kind: 'resolver', url: 'https://jiexi.789jiexi.com/', episodes },
  ];
  if (id === 'qq' && episodes.every(episode => episode.vid)) {
    sources.unshift({ id: 'tencent', name: '腾讯官方', kind: 'tencent', episodes });
  }
  return sources;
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
  if (!Array.isArray(data.normalList?.itemList)) throw new Error('Invalid platform result list');
  const found = data.normalList.itemList.map(normalize).filter(Boolean);
  for (const show of found) {
    if (shows.get(show.id)?.until > Date.now()) continue;
    shows.set(show.id, { until: Date.now() + 180_000, request: Promise.resolve(show) });
    if (shows.size > 160) shows.delete(shows.keys().next().value);
  }
  return found;
}

async function loadEpisodes(id, site, pageNum, scene = 3) {
  const data = await requestPlatform(episodesPath, {
    pageNum, platform: 2, site, appId: '10718', dataType: 2,
    id: id.replace(/^platform-/, ''), scene, pageContext: '', themeType: '0',
  });
  const result = data.normalList?.itemList?.[0]?.videoInfo?.firstBlockSites?.[0];
  return result ? episodeList(result) : [];
}

async function completeEpisodes(show) {
  const sources = [];
  let incomplete = false;
  for (const site of show.platformSites) {
    const existing = show.sources.find(source => source.id === site.sourceId);
    if (!existing) continue;
    const episodes = new Map(existing.episodes.map(episode => [episode.url, episode]));
    if (episodes.size < site.total) {
      try {
        for (const episode of await loadEpisodes(show.id, site.id, 0, 8)) episodes.set(episode.url, episode);
      } catch { incomplete = true; }
    }
    // The search page includes the first episodes. Its continuation pages contain ten episodes each.
    const pages = Math.ceil(Math.max(0, site.total - 5) / 10);
    for (let start = 0; episodes.size < site.total && start < pages; start += 4) {
      const batch = Array.from({ length: Math.min(4, pages - start) }, (_, index) => start + index);
      const results = await Promise.allSettled(batch.map(page => loadEpisodes(show.id, site.id, page)));
      let added = 0;
      for (const result of results) {
        if (result.status !== 'fulfilled') { incomplete = true; continue; }
        for (const episode of result.value) {
          if (!episodes.has(episode.url)) added++;
          episodes.set(episode.url, episode);
        }
      }
      if (!added) break;
    }
    const ordered = [...episodes.values()].sort((a, b) => a.number - b.number);
    sources.push(...sourceOptions({ enName: site.id }, ordered));
    if (ordered.length < site.total) incomplete = true;
  }
  return { ...show, sources: sources.length ? sources : show.sources, episodesIncomplete: incomplete };
}

export async function platformShow(id, query) {
  const saved = shows.get(id);
  let show = saved?.until > Date.now() ? await saved.request : null;
  if (!show && query) {
    show = (await searchPlatforms(query)).find(item => item.id === id);
  }
  if (!show) return null;
  return cached(requests, 'show:' + id, () => completeEpisodes(show));
}

export async function resolvePlatform(value, query) {
  const url = platformUrl(value);
  if (!url) return null;
  const coverId = url.hostname === 'v.qq.com' ? url.pathname.match(/\/x\/cover\/([a-zA-Z0-9]+)(?:\/|\.html)/)?.[1] : null;
  if (query) {
    const result = (await searchPlatforms(query)).find(show => show.coverId === coverId || show.sources.some(source => source.episodes.some(episode => episode.url === url.href)));
    if (result) return platformShow(result.id, query);
  }
  const provider = providers.find(item => item.hosts.includes(url.hostname));
  const vid = coverId ? url.pathname.match(/\/([a-zA-Z0-9]{11})\.html$/)?.[1] : null;
  let episodes = [{ title: '正片', url: url.href, vid }];
  if (coverId) {
    const first = await loadEpisodes('platform-' + coverId, 'qq', 0);
    episodes = [episodes[0], ...first.filter(episode => episode.url !== url.href)];
  }
  return {
    id: url.href, title: provider.name, label: provider.name, coverId,
    poster: '', sources: sourceOptions({ enName: provider.id }, episodes),
    episodesIncomplete: true,
  };
}
