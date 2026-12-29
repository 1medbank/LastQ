const appRoot = new URL('./', self.registration.scope);
const VERSION = 'lastq-4bf17a4f-1fb1-4917-94fc-6f08c554ba81';
const CACHE_PREFIX = `lastq-shell:${appRoot.pathname}:`;
const CACHE_NAME = CACHE_PREFIX + VERSION;
const legacyPrefix = 'cns-study-shell-';
const readyClients = new Set();

async function reuseGuide(cache, path) {
  if (!self.registration.active) return false;
  const url = new URL(path, appRoot).href;
  try {
    for (const name of (await caches.keys()).reverse()) {
      if (name === CACHE_NAME || !name.startsWith(CACHE_PREFIX)) continue;
      const old = await (await caches.open(name)).match(url, {ignoreVary:true});
      if (!old?.ok) continue;
      const bytes = await old.clone().arrayBuffer();
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      if (Array.from(new Uint8Array(hash), b=>b.toString(16).padStart(2,'0')).join('') !== '53131ab4cb9d37768689f5ddd7bc3b324c0fabb2cf23fd99ad38aec86264ef38') continue;
      await cache.put(url, old);
      return true;
    }
  } catch { /* A retired cache can disappear while the new version is installing. */ }
  return false;
}

// A previous tab may still need lazy modules while finishing an exam offline.
async function retirePreviousShells() {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (windows.some(client => (!client.url || client.url.startsWith(appRoot.href)) && !readyClients.has(client.id))) return;
  const names = await caches.keys();
  const current = names.indexOf(CACHE_NAME);
  if (current < 0) return;
  // CacheStorage is ordered by creation. Never delete a newer, waiting install.
  for (const name of names.slice(0, current)) {
    if (name.startsWith(CACHE_PREFIX)) await caches.delete(name);
    else if (name.startsWith(legacyPrefix)) {
      const cache = await caches.open(name);
      const keys = await cache.keys();
      if (keys.some(r => r.url === appRoot.href) && keys.every(r => r.url.startsWith(appRoot.href))) await caches.delete(name);
    }
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const response = await fetch(new URL(`offline-manifest.json?v=${VERSION}`, appRoot), { cache: 'no-store' });
    if (!response.ok) throw new Error('Offline manifest could not be loaded.');
    const manifest = await response.json();
    if (manifest.version !== VERSION) throw new Error('Offline manifest belongs to a different release.');
    const cache = await caches.open(CACHE_NAME);
    const installFile = async path => {
      const target = new URL(path, appRoot);
      if (!target.href.startsWith(appRoot.href)) throw new Error('Invalid offline asset path.');
      const separator = target.search ? '&' : '?';
      const asset = await fetch(`${target.href}${separator}__cns_sw_install=${encodeURIComponent(CACHE_NAME)}`, { cache: 'no-store' });
      if (!asset.ok) throw new Error(`Offline asset could not be loaded: ${target.href}`);
      if (path === 'data/library.json' && self.crypto?.subtle) {
        // Compute once for these exact offline bytes, including bank-only releases.
        const bytes = await asset.arrayBuffer();
        const digest = await self.crypto.subtle.digest('SHA-256', bytes);
        const hash = Array.from(new Uint8Array(digest), b=>b.toString(16).padStart(2,'0')).join('');
        if (manifest.bankSha256 && hash !== manifest.bankSha256) throw new Error('Question bank belongs to a different release.');
        const headers = new Headers(asset.headers);
        headers.delete('Content-Encoding');
        headers.delete('Content-Length');
        headers.set('X-LastQ-Bank-SHA256', hash);
        await cache.put(target.href, new Response(bytes, {headers}));
      } else await cache.put(target.href, asset);
    };
    const guide = 'LastQ-Student-Guide.html';
    await Promise.all(manifest.files.filter(path => path !== guide).map(installFile));
    if (manifest.files.includes(guide) && !await reuseGuide(cache,guide)) await installFile(guide);
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'BANK_CACHE') event.ports[0]?.postMessage(CACHE_NAME);
  if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
  if (event.data?.type === 'SHELL_READY' && event.source?.url?.startsWith(appRoot.href)) {
    readyClients.add(event.source.id);
    event.waitUntil(retirePreviousShells());
  }
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim();
    await retirePreviousShells();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.href.startsWith(appRoot.href)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const navigation = request.mode === 'navigate';
    const cachedPath = navigation && url.search ? new URL(url.pathname, appRoot).href : request;
    let cached = await cache.match(cachedPath, { ignoreVary: true });
    if (!cached && !navigation && url.pathname.startsWith(`${appRoot.pathname}assets/`)) for (const name of await caches.keys()) {
      if ((name.startsWith(CACHE_PREFIX) || name.startsWith(legacyPrefix)) && name !== CACHE_NAME) cached = await (await caches.open(name)).match(request, { ignoreVary: true });
      if (cached) break;
    }
    // Each publication installs its own bank with the matching app. Keep settings live.
    const liveData = url.pathname.endsWith('/lastq.json') || (url.pathname.endsWith('/data/library.json') && request.cache === 'reload');
    if (cached && !liveData) return cached;
    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic' && !navigation) {
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      return cached || (navigation ? await cache.match(appRoot.href, { ignoreVary: true }) : undefined) || Response.error();
    }
  })());
});
