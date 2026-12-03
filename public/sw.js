const CACHE_NAME = 'camara-tv-aula-v2';
const SHELL_ASSETS = [
  '/cam',
  '/cam/index.html',
  '/cam/cam.css',
  '/cam/cam.js',
  '/tv',
  '/tv/index.html',
  '/tv/tv.css',
  '/tv/tv.js',
  '/shared/styles.css',
  '/shared/tv-math.js',
  '/shared/ws-client.js',
  '/shared/canvas-overlay.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/ws') ||
    url.pathname.startsWith('/cert/') ||
    url.pathname.startsWith('/downloads/')
  ) {
    return;
  }

  // Network-first so classroom updates load immediately, falling back to cache offline
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => undefined);
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
