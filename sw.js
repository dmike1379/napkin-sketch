/* Napkin Sketch service worker: keeps a copy of the page so it opens fast and opens even on a weak signal.
   The live room itself always needs the internet. Bump VERSION whenever any app file changes,
   or devices keep the old copy. Other apps share this web address, so only touch caches that start with PREFIX. */
const VERSION = 'v26';
const PREFIX = 'napkin-';
const CACHE = PREFIX + VERSION;
const THREE_CDN = 'https://cdn.jsdelivr.net/npm/three@0.160.0/';
const PDF_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/';   // the PDF reader, kept once it was used
const CORE = ['./', 'index.html', 'style.css', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png',
  'js/logic.js', 'js/sketch2d.js', 'js/draft.js', 'js/toolbox.js', 'js/room.js', 'js/users.js', 'js/firebase_config.js', 'js/app.js', 'js/roommath.js', 'js/roomtool.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith(PREFIX) && k !== CACHE)
    .map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  // only our own files (inside this app's folder) and the pinned three.js and pdf.js files; never the database
  const base = new URL('./', location.href).pathname;
  const ours = u.origin === location.origin && u.pathname.startsWith(base);
  const three = u.href.startsWith(THREE_CDN) || u.href.startsWith(PDF_CDN);
  if (!ours && !three) return;
  // The page itself and our own code: network first, past the browser's HTTP cache ({cache: 'no-cache'} makes it
  // ask the server; GitHub Pages sends max-age 600), so an update shows on the next open, not after a manual reload.
  // Offline: the cached copy. Any ?room=... address is the same page (index.html).
  const nav = req.mode === 'navigate';
  if (ours && (nav || /\.(js|css|html|webmanifest)$/.test(u.pathname) || u.pathname === base)) {
    const key = u.pathname;   // no ?room=...: one cached copy per file
    e.respondWith(fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(r => {
      if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(key, c)); }
      return r;
    }).catch(() => caches.match(key, { ignoreSearch: true })
      .then(hit => hit || (nav ? caches.match(base, { ignoreSearch: true }).then(h => h || caches.match(base + 'index.html', { ignoreSearch: true })) : Response.error()))));
    return;
  }
  // icons, pictures and the pinned CDN files: cache first
  e.respondWith(caches.match(req, { ignoreSearch: ours }).then(hit => {
    if (hit) return hit;
    return fetch(req).then(r => {
      if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(req, c)); }
      return r;
    }).catch(() => nav ? caches.match(base) : Response.error());
  }));
});
