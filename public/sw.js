/* ERP offline shell. Hand-written source, finalised at build time by
 * scripts/generate-sw.js: the placeholders below are replaced with the build
 * id and the complete hashed asset list.
 *
 * Rules: same-origin GET only, never touch /api/*, no automatic skipWaiting.
 */
// Versioned per build so `activate` deletes the previous shell cache instead
// of mixing index.html and chunk hashes from different releases.
const SHELL_VERSION = '__SHELL_VERSION__';
const SHELL_CACHE = `erp-shell-${SHELL_VERSION}`;

// The entry and every lazy chunk/CSS are precached: an offline reload must
// never ask the network for a module referenced by the cached index.html.
const PRECACHE_URLS = __PRECACHE_URLS__;

/**
 * The server serves precompressed .br/.gz siblings with `Content-Encoding`.
 * The Cache API stores the decoded body, so replaying the original headers
 * makes the browser decode plain JS a second time. Ask the server for the
 * uncompressed file while precaching: the stored response then keeps its real
 * URL/type, which module-script requests require.
 */
const NO_PRECOMPRESSED = { 'X-No-Precompressed': '1' };

async function precache(cache) {
  await Promise.all(
    PRECACHE_URLS.map(async url => {
      try {
        // Bypass the HTTP cache so a release installs its own hashed files.
        const response = await fetch(url, { cache: 'reload', headers: NO_PRECOMPRESSED });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        await cache.put(url, response);
      } catch (err) {
        console.warn('[sw] precache miss', url, err);
      }
    })
  );
}

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(cache => precache(cache)));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys =>
        Promise.all(keys.filter(k => k !== SHELL_CACHE).map(k => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

// User-triggered only (update banner "Reload" button). Never called automatically.
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isApiRequest(url) {
  return url.pathname.startsWith('/api');
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isApiRequest(url)) return;

  // Navigations (index.html): network-first, fall back to cache when offline.
  // The cached shell is only replaced by a new service worker's install, so
  // index.html and its hashed chunks always come from the same build.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/', { ignoreSearch: true, ignoreVary: true }))
    );
    return;
  }

  // Static assets: cache-first, populate on miss (best effort; the install
  // precache already holds the complete build).
  event.respondWith(
    caches.match(request, { ignoreVary: true }).then(
      cached =>
        cached ||
        (() => {
          const headers = new Headers(request.headers);
          headers.set('X-No-Precompressed', '1');
          return fetch(request, { headers }).then(response => {
            if (response.ok) {
              caches
                .open(SHELL_CACHE)
                .then(cache => cache.put(request, response.clone()))
                .catch(() => {});
            }
            return response;
          });
        })()
    )
  );
});
