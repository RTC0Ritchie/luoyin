const VERSION = '0.6.0';
const CACHE = 'luoyin-' + VERSION;
const PRECACHE = [
  './',
  './css/app.css',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './index.html',
  './js/core/chart.js',
  './js/core/constants.js',
  './js/core/judge.js',
  './js/core/pack.js',
  './js/core/score.js',
  './js/core/sync.js',
  './js/game/audio.js',
  './js/game/calibrate.js',
  './js/game/clock.js',
  './js/game/index.js',
  './js/game/input.js',
  './js/game/render.js',
  './js/game/session.js',
  './js/main.js',
  './js/store/db.js',
  './js/store/importer.js',
  './js/store/settings.js',
  './js/ui/detail.js',
  './js/ui/dialog.js',
  './js/ui/dom.js',
  './js/ui/format.js',
  './js/ui/list.js',
  './js/ui/result.js',
  './js/ui/settings.js',
  './js/version.js',
  './manifest.webmanifest',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(PRECACHE.map(u => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(names => Promise.all(names
      .filter(name => name.startsWith('luoyin-') && name !== CACHE)
      .map(name => caches.delete(name))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});

async function respond(request) {
  const cached = await caches.match(request, { ignoreSearch: true });
  if (cached) return cached;
  try {
    return await fetch(request);
  } catch (error) {
    if (request.mode === 'navigate') return caches.match('./index.html');
    throw error;
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(respond(request));
});
