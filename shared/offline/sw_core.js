/* offline/sw_core.js - the one service-worker logic for every family game site (the offline copy).

   Who calls it: each site's own sw.js, with importScripts('shared/offline/sw_core.js?v=' + VERSION) and then
   familyOffline({...}). The site's sw.js keeps only what is its own: the cache name prefix, its version, its file
   list and which of the 3 ways below it uses. tools/sync.py writes the shared part of the file list and raises the
   version when a shared file changes.

   The 3 ways (each site keeps the way it had before step 9):
     'cache-first'   (town, Emberlight) - answer from any saved copy, save a file that was missing, an offline page
                     falls back to './'. A big file (the 3D engine) is saved apart and saved again if it went missing.
     'network-first' (Napkin) - its own page and code come from the network first, so an update shows on the next
                     open; offline, the saved copy. Pictures and library copies: saved copy first. Only files inside
                     the site's own folder are touched; a ?room=... address is the same page.
     'own-cache'     (dollhouses) - answer only from this version's own saved copy, else the network. Nothing is
                     saved after install.

   Why the prefix guard: every family site shares one web address (dmike1379.github.io), so the browser keeps all
   their saved copies side by side. A worker only ever deletes caches that start with ITS OWN prefix and are not
   its current one. Without a proper prefix it refuses to start, because an empty prefix would match every game.
*/
(function (self) {
  'use strict';
  var PREFIX_OK = /^[a-z][a-z0-9_-]{2,}-$/;   // 'cutesytown-', 'napkin-', 'thimblewink-', 'starlight-house-': at least 3 letters, ends with '-'

  function familyOffline(o) {
    if (!o || typeof o.prefix !== 'string' || !PREFIX_OK.test(o.prefix)) throw new Error('familyOffline: a cache prefix like "mygame-" is required');
    if (typeof o.version !== 'string' || !o.version) throw new Error('familyOffline: a version is required');
    var way = o.way;
    if (way !== 'cache-first' && way !== 'network-first' && way !== 'own-cache') throw new Error('familyOffline: unknown way ' + way);
    var PREFIX = o.prefix, CACHE = PREFIX + o.version;
    var big = (o.big || []).slice();
    var files = (o.files || []).filter(function (f) { return big.indexOf(f) < 0; });   // a big file is saved on its own, never twice
    var reload = o.reload !== false;                // {cache: 'reload'}: never mix old and new files from the browser's own cache

    function req(u) { return reload ? new Request(u, { cache: 'reload' }) : u; }
    function saveBig(c, u) {
      return fetch(new Request(u, { cache: 'reload' })).then(function (r) { if (!r.ok) throw new Error('fetch ' + u + ' ' + r.status); return c.put(u, r); });
    }
    // Save a big file again if it is missing from this version's cache (never blocks: offline just skips it).
    function saveBigIfMissing() {
      return caches.open(CACHE).then(function (c) {
        return Promise.all(big.map(function (u) { return c.match(u).then(function (hit) { return hit || saveBig(c, u); }).catch(function () {}); }));
      }).catch(function () {});
    }
    function ownOldCache(k) { return k.indexOf(PREFIX) === 0 && k !== CACHE; }

    self.addEventListener('install', function (e) {
      e.waitUntil(caches.open(CACHE).then(function (c) {
        return c.addAll(files.map(req)).then(function () { return Promise.all(big.map(function (u) { return saveBig(c, u); })); });
      }).then(function () { return self.skipWaiting(); }));
    });

    self.addEventListener('activate', function (e) {
      e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(ownOldCache).map(function (k) { return caches.delete(k); })); })
        .then(function () { if (big.length) saveBigIfMissing(); return self.clients.claim(); }));
    });

    function keep(key, r) { if (r.ok) { var c = r.clone(); caches.open(CACHE).then(function (x) { return x.put(key, c); }).catch(function () {}); } return r; }

    self.addEventListener('fetch', function (e) {
      var rq = e.request;
      if (rq.method !== 'GET') return;
      var u = new URL(rq.url);
      if (u.origin !== location.origin) return;     // Google sign-in and the database always go to the network
      var nav = rq.mode === 'navigate';

      if (way === 'own-cache') {
        e.respondWith(caches.open(CACHE).then(function (c) { return c.match(rq, { ignoreSearch: true }); }).then(function (hit) { return hit || fetch(rq); }));
        return;
      }

      if (way === 'cache-first') {
        e.respondWith(caches.match(rq, { ignoreSearch: true }).then(function (hit) {
          if (hit) return hit;
          return fetch(rq).then(function (r) { return keep(rq, r); })   // a file that went missing (the 3D engine too) is saved again
            .catch(function () { return nav ? caches.match('./') : Response.error(); });
        }));
        return;
      }

      // 'network-first': only our own files (inside this site's folder)
      var base = new URL('./', location.href).pathname;
      if (u.pathname.indexOf(base) !== 0) return;
      var lib = u.pathname.indexOf(base + 'shared/vendor/') === 0;   // a library copy never changes at its versioned address: saved copy first
      // The page itself and our own code: network first, past the browser's HTTP cache ({cache: 'no-cache'} makes it ask the
      // server; GitHub Pages sends max-age 600), so an update shows on the next open. Offline: the saved copy.
      if (!lib && (nav || /\.(js|css|html|webmanifest)$/.test(u.pathname) || u.pathname === base)) {
        var key = u.pathname;                       // no ?room=...: one saved copy per file
        e.respondWith(fetch(rq.url, { cache: 'no-cache', credentials: 'same-origin' }).then(function (r) { return keep(key, r); })
          .catch(function () {
            return caches.match(key, { ignoreSearch: true }).then(function (hit) {
              if (hit) return hit;
              if (!nav) return Response.error();
              return caches.match(base, { ignoreSearch: true }).then(function (h) { return h || caches.match(base + 'index.html', { ignoreSearch: true }); });
            });
          }));
        return;
      }
      // icons, pictures and the library copies: saved copy first
      e.respondWith(caches.match(rq, { ignoreSearch: true }).then(function (hit) {
        if (hit) return hit;
        return fetch(rq).then(function (r) { return keep(rq, r); }).catch(function () { return nav ? caches.match(base) : Response.error(); });
      }));
    });

    return { cache: CACHE, files: files, big: big, way: way };
  }

  self.familyOffline = familyOffline;
  if (typeof module !== 'undefined' && module.exports) module.exports = { familyOffline: familyOffline, PREFIX_OK: PREFIX_OK };
})(typeof self !== 'undefined' ? self : globalThis);
