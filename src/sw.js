// sw.js - ZenChat Progressive Web App Service Worker
// Governs offline application shell caching, stale-while-revalidate delivery,
// and atomic cache bucket invalidation across production semver increments.

// CACHE_NAME acts as the primary invalidation catalyst.
// Synchronized atomically with package.json via scripts/bump.js on every release.
const CACHE_NAME = 'zenchat-shell-v2.37.0';
const APP_VER = CACHE_NAME.replace('zenchat-shell-v', '');

// Static application shell assets pre-cached during worker installation
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  `/styles.css?v=${APP_VER}`,
  `/js/app.js?v=${APP_VER}`,
  '/favicon.ico',
  '/icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/manifest.webmanifest'
];

/**
 * Installation Lifecycle Event
 * Fetches fresh application shell assets from the network (bypassing HTTP cache)
 * and stores them directly into the new CACHE_NAME bucket.
 */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.all(
        PRECACHE_ASSETS.map((asset) => {
          return fetch(new Request(asset, { cache: 'reload' }))
            .then((res) => {
              if (res && res.status === 200) {
                return cache.put(asset, res);
              }
            })
            .catch((err) => {
              console.warn('[SW] Pre-cache partial failure:', asset, err);
            });
        })
      );
    }).then(() => self.skipWaiting()) // Instantly transition worker to activate phase
  );
});

/**
 * Message Event Listener
 * Enables client controllers to command waiting worker to skip waiting and activate immediately.
 */
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

/**
 * Activation Lifecycle Event
 * Performs deterministic garbage collection: purges all legacy cache buckets
 * that do not match the active CACHE_NAME, then claims control of all open tabs.
 */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME && !name.startsWith('zenchat-onnx-'))
          .map((name) => caches.delete(name))
      );
    }).then(() => self.clients.claim()) // Immediately take control of all active clients
  );
});

/**
 * Fetch Interception Pipeline
 * Enforces strict network-only bypass for streaming AI APIs and release polling,
 * dedicated cache-first persistence for heavy ONNX/WASM ML runtimes,
 * and Stale-While-Revalidate (SWR) caching for static shell resources.
 */
self.addEventListener('fetch', (event) => {
  // 1. Strict Network-Only: Dynamic LLM APIs, SSE streams, version polling, and non-HTTP schemes
  // Only process standard http/https GET requests. Ignore chrome-extension://, moz-extension://, data:, etc.
  if (
    event.request.method !== 'GET' ||
    !event.request.url ||
    (!event.request.url.startsWith('http:') && !event.request.url.startsWith('https:'))
  ) {
    return; // Allow standard unmediated network pass-through
  }

  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/v1/') || url.pathname === '/version.json') {
    return;
  }

  // 2. Dedicated Cache-First for Heavy ONNX Neural Model & WebAssembly Runtimes
  // Guarantees zero redundant downloads once fetched, persisting across application version updates
  if (url.pathname.startsWith('/assets/onnx/')) {
    event.respondWith(
      caches.open('zenchat-onnx-vad-v1').then(async (cache) => {
        const cached = await cache.match(event.request);
        if (cached) return cached;
        const res = await fetch(event.request);
        if (res && res.status === 200) {
          cache.put(event.request, res.clone()).catch(() => {});
        }
        return res;
      }).catch(() => fetch(event.request))
    );
    return;
  }

  // 3. Network-First for HTML navigation documents so reloads always get matching ?v= CSS/JS pairs
  const isHtmlNav =
    event.request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname === '/index.html' ||
    url.pathname === '/admin.html';
  if (isHtmlNav) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) => {
        return fetch(new Request(event.request, { cache: 'no-cache' }))
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
              cache.put(event.request, networkResponse.clone()).catch(() => {});
            }
            return networkResponse;
          })
          .catch(() => cache.match(event.request));
      }).catch(() => fetch(event.request))
    );
    return;
  }

  // 4. Stale-While-Revalidate: Serve versioned static shell assets instantly while updating cache in background
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.match(event.request).then((cachedResponse) => {
        const fetchPromise = fetch(event.request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
              cache.put(event.request, networkResponse.clone()).catch(() => {});
            }
            return networkResponse;
          })
          .catch(() => cachedResponse);

        return cachedResponse || fetchPromise;
      });
    }).catch(() => fetch(event.request))
  );
});
