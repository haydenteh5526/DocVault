const CACHE_NAME = 'docvault-v3';
const STATIC_ASSETS = ['/', '/index.html'];

function isPage(request) {
  if (request.mode === 'navigate') return true;
  const path = new URL(request.url).pathname;
  return path === '/' || path === '/index.html';
}

// A script or style that got no response is asked for once more, after a second. The page can't do that itself: a browser
// remembers a module it could not fetch, and every file that imports it, until the page is reloaded.
async function fetchFile(request) {
  try {
    return await fetch(request);
  } catch (error) {
    const again = ['script', 'style'].includes(request.destination) && new URL(request.url).origin === self.location.origin;
    if (!again || request.signal.aborted) throw error;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (request.signal.aborted) throw error;
    return fetch(request).catch(() => { throw error; });
  }
}

self.addEventListener('install', (event) => {
  // API requests skip this worker altogether. A request that only passes through it can be dropped when its page
  // closes, and the page sends deletes at that moment. Browsers without this keep the check in "fetch" below.
  if (event.addRoutes) {
    event.waitUntil(event.addRoutes([{ condition: { urlPattern: '/api/*' }, source: 'network' }]).catch(() => {}));
  }
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  // Delete every older cache, including API responses stored by earlier versions of this worker.
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // Only cache GET requests
  if (event.request.method !== 'GET') return;

  // API responses are never stored or served from a cache: the key would not identify the account.
  if (event.request.url.includes('/api/')) return;

  // Pages go to the network first, so a release is never hidden behind an old index.html.
  // A successful response refreshes the one cached app shell (never a URL with a query string or token),
  // and that shell is the offline fallback for every page.
  if (isPage(event.request)) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok && (response.headers.get('content-type') || '').includes('text/html')) {
            // Rebuild the response so the cache does not keep the URL it came from (it may carry a token).
            const copy = response.clone();
            const shell = new Response(copy.body, { status: copy.status, statusText: copy.statusText, headers: copy.headers });
            event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', shell)));
          }
          return response;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  // Cache-first for static assets
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetchFile(event.request))
  );
});
