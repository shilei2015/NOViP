const shareParams = new URLSearchParams(location.search);

function extractSharedUrl(value) {
  const match = value?.match(/https?:\/\/[^\s<>"']+/iu);
  return match?.[0].replace(/[.,!?;:，。！？；：、）》】]+$/u, '') || '';
}

function supportedSharedUrl(value) {
  const url = webUrl(value);
  if (!url) return null;
  return platformUrl(url.href) || url;
}

const sharedUrl = [
  shareParams.get('url'),
  extractSharedUrl(shareParams.get('text')),
  extractSharedUrl(shareParams.get('title')),
].map(supportedSharedUrl).find(Boolean);

if (sharedUrl) {
  const query = platformUrl(sharedUrl.href)?.href || sharedUrl.href;
  const destination = new URL('./search.html', location.href);
  destination.searchParams.set('q', query);
  destination.searchParams.set('auto', '1');
  location.replace(destination);
} else {
  byId('share-status').textContent = '没有识别到 HTTP 或 HTTPS 网页链接，请复制播放页网址后到搜片中粘贴。';
}
