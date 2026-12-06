const CACHE = 'jem-converter-offline-v3';
const SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(SHELL))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'CACHE_URLS' && Array.isArray(event.data.urls)) {
    event.waitUntil(
      caches.open(CACHE).then(async cache => {
        for (const u of event.data.urls) {
          try {
            const req = new Request(u, { credentials: 'same-origin' });
            const hit = await cache.match(req);
            if (!hit) {
              const res = await fetch(req);
              if (res.ok) await cache.put(req, res);
            }
          } catch (_) {}
        }
      })
    );
  }
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Navigation requests (HTML): serve cached index.html offline, update online
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then(res => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then(cache => cache.put('/index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('/index.html').then(r => r || caches.match('/')))
    );
    return;
  }

  // Static assets, JS chunks, CSS, icons, and FFmpeg WASM: Cache-First, then Network + Save
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then(async cached => {
      if (cached) return cached;
      try {
        const response = await fetch(event.request);
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(event.request, copy));
        }
        return response;
      } catch (err) {
        if (url.pathname === '/' || url.pathname.endsWith('.html')) {
          return caches.match('/index.html');
        }
        throw err;
      }
    })
  );
});
