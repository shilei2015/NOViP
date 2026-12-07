function titleKey(value) {
  return String(value || '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]/gu, '');
}

function releaseYear(show) {
  return String(show.year || '').match(/(?:19|20)\d{2}/)?.[0] || '';
}

function category(show) {
  const type = show.type || show.label || '';
  if (/纪录/.test(type)) return 'documentary';
  if (/动漫|动画/.test(type)) return 'animation';
  if (/电影|片$/.test(type)) return 'movie';
  if (/短剧|爽剧|古装仙侠|反转/.test(type)) return 'short';
  if (/剧/.test(type)) return 'series';
  if (/综艺/.test(type)) return 'variety';
  return '';
}

function sameWork(first, second) {
  if (first.id === second.id) return true;
  if (!titleKey(first.title) || titleKey(first.title) !== titleKey(second.title)) return false;
  // Keep remakes and separately named seasons or editions as distinct results.
  const year = releaseYear(first);
  const type = category(first);
  return Boolean(year && year === releaseYear(second) && type && type === category(second));
}

export function mergeShows(shows, query) {
  const first = shows[0];
  const sources = [];
  const signatures = new Set();
  for (const show of shows) {
    for (const source of show.sources) {
      const signature = JSON.stringify([source.kind, source.url, source.episodes.map(episode => episode.url || episode.vid)]);
      if (signatures.has(signature)) continue;
      signatures.add(signature);
      sources.push({ ...source, id: `${show.id}:${source.id}`, originalId: source.id, ownerId: show.id });
    }
  }
  const names = new Map();
  for (const source of sources) {
    const count = (names.get(source.name) || 0) + 1;
    names.set(source.name, count);
    if (count > 1) source.name += ` ${count}`;
  }
  const platforms = [...new Set(shows.flatMap(show => show.platforms || []))];
  return {
    ...first, sources, platforms, lookupQuery: query,
    poster: shows.find(show => show.poster)?.poster || '',
    year: shows.find(show => releaseYear(show))?.year || '',
    members: shows.map(show => ({ id: show.id, lookupQuery: show.lookupQuery || show.title })),
    episodesIncomplete: shows.some(show => show.episodesIncomplete),
  };
}

export function searchResults(shows, query) {
  const groups = [];
  for (const show of shows) {
    const group = groups.find(items => items.every(item => sameWork(item, show)));
    if (group) {
      if (!group.some(item => item.id === show.id)) group.push(show);
    } else groups.push([show]);
  }
  const key = titleKey(query);
  const terms = String(query).normalize('NFKC').split(/\s+/).map(titleKey).filter(Boolean);
  function relevance(show) {
    const title = titleKey(show.title);
    if (title === key) return 0;
    if (title.startsWith(key)) return 1;
    if (title.includes(key)) return 2;
    if (terms.every(term => title.includes(term))) return 3;
    return 4;
  }
  const results = groups.map(group => group.length > 1 ? mergeShows(group, query) : group[0]);
  return results.sort((a, b) => relevance(a) - relevance(b) ||
    titleKey(a.title).length - titleKey(b.title).length ||
    Number(releaseYear(b)) - Number(releaseYear(a)) ||
    a.title.localeCompare(b.title, 'zh-CN', { numeric: true }) || a.id.localeCompare(b.id));
}
