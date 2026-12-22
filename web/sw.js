// Service worker for the customer tyre finder. Keeps a copy of the application shell so the page
// appears at once, even while a scaled-to-zero server is still starting, and works offline.
// The catalogue itself is cached by the page.

const CACHE = 'tyreguru-shell-v2';
const SHELL = ['/', '/styles.css', '/app.js', '/shared/search.js', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png'];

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
  event.respondWith(staleWhileRevalidate(event));
});

// Answer from the cache at once and refresh the cached copy in the background, so the next load
// gets any newly deployed version. (A kiosk also reloads itself once it sees a new version.)
// Without a cached copy, wait for the network.
async function staleWhileRevalidate(event) {
  const { request } = event;
  const navigate = request.mode === 'navigate';
  const cache = await caches.open(CACHE);
  // The kiosk opens "/?kiosk=1": match the cached shell whatever the query string.
  const cached = await cache.match(navigate ? '/' : request, { ignoreSearch: navigate });
  const network = fetch(request).then((response) => {
    // Only a real page is stored: never a sign-in redirect or an error.
    if (response.ok && response.type === 'basic') return cache.put(navigate ? '/' : request, response.clone()).then(() => response);
    return response;
  });
  if (!cached) return network;
  event.waitUntil(network.catch(() => {}));
  return cached;
}
