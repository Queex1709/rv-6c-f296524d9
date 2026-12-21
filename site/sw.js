/* Offline režim: vždy se nejdřív zkusí síť (aby se nikdy nemíchala stará a nová verze souborů),
   při výpadku se použije poslední uložená verze. Při změně souborů zvyšte číslo verze. */
var CACHE = 'radar-v25';

self.addEventListener('install', function () { self.skipWaiting(); });

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return; /* dlaždice mapy a ostatní cizí adresy neukládáme */
  e.respondWith(
    fetch(req, { cache: 'no-cache' }).then(function (r) {
      if (r && r.ok) { var copy = r.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
      return r;
    }).catch(function () {
      return caches.match(req).then(function (hit) { return hit || caches.match('index.html') || caches.match('./'); });
    })
  );
});
