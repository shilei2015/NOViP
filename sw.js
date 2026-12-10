const scope = self.registration.scope;
const basePath = new URL(scope).pathname;
const cachePrefix = 'pianke:';
const revision = '20261210.3';
const cacheName = cachePrefix + scope + revision;
const pages = new Set(['index.html', 'recent.html', 'search.html', 'library.html', 'favorites.html', 'watch.html', 'receive.html']);
const scriptsAndStyles = ['styles.css', 'catalog.js', 'shared.js', 'collection.js', 'records.js', 'search.js', 'share.js', 'app.js', 'assets/icons.svg'];
const assets = new Set([
  ...scriptsAndStyles.map(path => path + '?v=' + revision),
  'manifest.webmanifest', 'assets/logo.svg', 'assets/app-icon-192.png',
  'assets/app-icon-512.png', 'assets/app-icon-maskable.png',
]);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([...pages, ...assets].map(path => new Request(new URL(path, scope), { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(cachePrefix + scope) && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const url = new URL(request.url);
  const path = url.pathname.slice(basePath.length);
  if (request.mode === 'navigate' && (path === '' || pages.has(path))) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      return await cache.match(new URL(path || 'index.html', scope)) || fetch(request);
    })());
  } else if (assets.has(path + url.search)) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      return await cache.match(request) || fetch(request);
    })());
  }
});
