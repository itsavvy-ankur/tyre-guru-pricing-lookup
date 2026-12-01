// Service worker for the customer tyre finder. Keeps a copy of the application shell so the
// kiosk can start and search without a connection. The catalogue itself is cached by the page.

const CACHE = 'tyreguru-shell-v1';
const SHELL = ['/', '/styles.css', '/app.js', '/shared/search.js', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png'];
const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // The API and the admin area always go straight to the network.
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin')) return;
  event.respondWith(networkFirst(request));
});

// Fresh when online (so a deploy shows up at once), cached when the network is down or slow.
async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  // The kiosk opens "/?kiosk=1": match the cached shell whatever the query string.
  const cached = await cache.match(request, { ignoreSearch: request.mode === 'navigate' });
  const network = fetch(request).then((response) => {
    if (response.ok) cache.put(request.mode === 'navigate' ? '/' : request, response.clone());
    return response;
  });
  if (!cached) return network;
  network.catch(() => {});
  const timeout = new Promise((resolve) => setTimeout(() => resolve(cached), NETWORK_TIMEOUT_MS));
  return Promise.race([network.catch(() => cached), timeout]);
}
