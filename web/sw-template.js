/*
 * RAR-AI service worker (generated at build time by vite.config.ts; do not edit dist/client/sw.js).
 * docs/04_TRD.md ADR01 + docs/02_AppFlow.md F06: caches only public, versioned
 * app assets and the empty app shell. Never caches /api, /cdn-cgi (Access),
 * non-GET requests, redirects or cross-origin responses, so no chat, identity
 * or login response is ever stored. Navigations are network-first so Cloudflare
 * Access can always run its login flow; the cached shell is used only offline.
 */
const VERSION = '__VERSION__';
const CACHE = `rar-ai-shell-${VERSION}`;
const SHELL = '/index.html';
const PRECACHE = __PRECACHE__;

function cacheable(response) {
  return response && response.ok && response.type === 'basic' && !response.redirected;
}

async function store(cache, url) {
  try {
    const response = await fetch(
      new Request(url, { redirect: 'manual', cache: 'reload', credentials: 'same-origin' }),
    );
    if (cacheable(response)) await cache.put(url, response);
  } catch {
    // Missing an asset only means it is fetched from the network later.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => Promise.all(PRECACHE.map((url) => store(cache, url)))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith('rar-ai-') && k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/api' || url.pathname.startsWith('/cdn-cgi/'))
    return;

  if (request.mode === 'navigate') {
    // Network first: Access login/expiry redirects always reach the browser.
    event.respondWith(fetch(request).catch(() => caches.match(SHELL).then((r) => r || Response.error())));
    return;
  }

  if (PRECACHE.includes(url.pathname)) {
    event.respondWith(
      caches.match(url.pathname).then(
        (hit) =>
          hit ||
          fetch(request).then((response) => {
            if (cacheable(response)) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put(url.pathname, copy));
            }
            return response;
          }),
      ),
    );
  }
});
