/* =========================================================================
   A/L Mastermind service worker
   - Precaches the app shell so the dashboard opens offline.
   - Keeps the third-party libraries (Tailwind, Chart.js, icons, ...) cached too,
     so the offline experience is styled and functional, not just present.
   - Never touches Supabase, Gemini or any other API traffic.

   9.1.0 and [
  "./index.html",
  "./manifest.json",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png",
  "./icons/favicon.ico",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./assets/css/app.css",
  "./assets/css/motion.css",
  "./assets/css/polish.css",
  "./assets/js/app-core.js",
  "./assets/js/app-enhancements.js",
  "./assets/js/app-stability.js",
  "./assets/js/config.js",
  "./assets/js/focus-timer.js",
  "./assets/js/motion.js",
  "./assets/js/tailwind.config.js",
  "./assets/js/ui-helpers.js",
  "./assets/js/visuals.js"
] are filled in by the build. Bump the version with
   every release so installed copies refresh their caches.
   ========================================================================= */

const VERSION = '9.1.0';
const SHELL_CACHE = `al-mastermind-shell-${VERSION}`;
const CDN_CACHE = 'al-mastermind-cdn';
const CACHE_PREFIX = 'al-mastermind';

const PRECACHE_URLS = [
  "./index.html",
  "./manifest.json",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png",
  "./icons/favicon.ico",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./assets/css/app.css",
  "./assets/css/motion.css",
  "./assets/css/polish.css",
  "./assets/js/app-core.js",
  "./assets/js/app-enhancements.js",
  "./assets/js/app-stability.js",
  "./assets/js/config.js",
  "./assets/js/focus-timer.js",
  "./assets/js/motion.js",
  "./assets/js/tailwind.config.js",
  "./assets/js/ui-helpers.js",
  "./assets/js/visuals.js"
];

const CDN_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
  'cdn.tailwindcss.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
]);

const API_PATH_PATTERN = /\/(api|rest|auth)\//;
const NAVIGATION_TIMEOUT_MS = 4000;
const INDEX_URL = new URL('./index.html', self.location).href;
const SCOPE_PATH = new URL(self.registration.scope).pathname;

const OFFLINE_HTML = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title>
<body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#020617;color:#e2e8f0;font-family:system-ui,sans-serif;text-align:center;padding:24px">
<main><h1 style="font-size:1.25rem">You are offline</h1>
<p style="color:#94a3b8">A/L Mastermind has not been opened on this device yet, so there is nothing saved to show. Connect to the internet and open it once.</p></main></body></html>`;

/* ---------- install: fill the shell cache ---------- */
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // Each file is cached on its own so one missing file cannot abort the install.
    await Promise.all(PRECACHE_URLS.map(async url => {
      try {
        await cache.add(new Request(url, { cache: 'reload' }));
      } catch (error) {
        console.warn('[SW] Could not precache', url, error);
      }
    }));
    await self.skipWaiting();
  })());
});

/* ---------- activate: drop caches from older releases ---------- */
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, CDN_CACHE]);
    const names = await caches.keys();
    await Promise.all(
      names
        .filter(name => name.startsWith(CACHE_PREFIX) && !keep.has(name))
        .map(name => caches.delete(name))
    );
    await self.clients.claim();
  })());
});

/* ---------- fetch ---------- */
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (request.mode === 'navigate') {
    if (url.origin === self.location.origin) event.respondWith(handleNavigation(request, url));
    return;
  }

  if (url.origin === self.location.origin) {
    if (API_PATH_PATTERN.test(url.pathname)) return;
    event.respondWith(staleWhileRevalidate(event, SHELL_CACHE));
    return;
  }

  if (CDN_HOSTS.has(url.hostname)) {
    event.respondWith(staleWhileRevalidate(event, CDN_CACHE));
  }
});

/* Pages: network first (so deploys show up immediately), cached copy when offline. */
async function handleNavigation(request, url) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetchWithTimeout(request, NAVIGATION_TIMEOUT_MS);
    const isAppEntry = url.pathname === SCOPE_PATH || url.pathname === `${SCOPE_PATH}index.html`;
    if (response.ok && isAppEntry) cache.put(INDEX_URL, response.clone()).catch(() => {});
    return response;
  } catch (error) {
    return (
      (await cache.match(INDEX_URL)) ||
      new Response(OFFLINE_HTML, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    );
  }
}

/* Static files and CDN libraries: answer from cache at once, refresh in the background. */
async function staleWhileRevalidate(event, cacheName) {
  const request = event.request;
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  const refresh = fetch(request)
    .then(response => {
      if (response && (response.ok || response.type === 'opaque')) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(refresh);
    return cached;
  }
  return (await refresh) || Response.error();
}

function fetchWithTimeout(request, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Network timeout')), timeoutMs);
    fetch(request).then(
      response => { clearTimeout(timer); resolve(response); },
      error => { clearTimeout(timer); reject(error); }
    );
  });
}

/* ---------- messages ---------- */
self.addEventListener('message', event => {
  const message = event.data;
  if (message === 'SKIP_WAITING' || message?.type === 'SKIP_WAITING') self.skipWaiting();
});
