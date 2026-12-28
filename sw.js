const CACHE_PREFIX = 'cns-study-shell-';
const CACHE_NAME = `${CACHE_PREFIX}5191ab470c8c49c4ec14`;
const appRoot = new URL('./', self.registration.scope);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const response = await fetch(new URL('offline-manifest.json', appRoot), { cache: 'no-store' });
    if (!response.ok) throw new Error('Offline manifest could not be loaded.');
    const manifest = await response.json();
    await Promise.all(manifest.files.map(async path => {
      const target = new URL(path, appRoot);
      const separator = target.search ? '&' : '?';
      const asset = await fetch(`${target.href}${separator}__cns_sw_install=${encodeURIComponent(CACHE_NAME)}`, { cache: 'no-store' });
      if (!asset.ok) throw new Error(`Offline asset could not be loaded: ${target.href}`);
      await cache.put(target.href, asset);
    }));
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (windows.length <= 1) await Promise.all(names.filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.href.startsWith(appRoot.href)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    let cached = await cache.match(request, { ignoreVary: true });
    if (!cached) for (const name of await caches.keys()) {
      if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) cached = await (await caches.open(name)).match(request, { ignoreVary: true });
      if (cached) break;
    }
    const liveData = url.pathname.endsWith('/data/library.json') || url.pathname.endsWith('/lastq.json');
    if (cached && !liveData) return cached;
    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') {
        await cache.put(request, response.clone());
        if (request.mode === 'navigate' && [appRoot.pathname, `${appRoot.pathname}index.html`].includes(url.pathname)) {
          await cache.put(appRoot, response.clone());
        }
      }
      return response;
    } catch {
      return cached || (request.mode === 'navigate' ? await cache.match(appRoot) : undefined) || Response.error();
    }
  })());
});
