/* Mera Hisab service worker — offline app shell only. Financial data is never cached here. */
var CACHE = 'mera-hisab-shell-v9';
var ASSETS = ['./', 'index.html', 'style.css', 'core.js', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
  'logos/al-baraka.png', 'logos/allied.png', 'logos/apna.png', 'logos/askari.png', 'logos/bank-al-habib.png', 'logos/bank-alfalah.png', 'logos/bankislami.png', 'logos/bok.png', 'logos/bop.png', 'logos/dubai-islamic.png', 'logos/easypaisa.png', 'logos/faysal.png', 'logos/first-women.png', 'logos/habib-metro.png', 'logos/hbl.png', 'logos/idbp.png', 'logos/jazzcash.png', 'logos/js-bank.png', 'logos/khushhali.png', 'logos/mashreq.png', 'logos/mcb-islamic.png', 'logos/mcb.png', 'logos/meezan.png', 'logos/mobilink-microfinance.png', 'logos/nayapay.png', 'logos/raqami.png', 'logos/sadapay.png', 'logos/sindh-bank.png', 'logos/soneri.png', 'logos/standard-chartered.png', 'logos/ubl.png', 'logos/zindigi.png', 'logos/ztbl.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  /* Network first so updates arrive immediately; cache is the offline fallback. */
  e.respondWith(
    fetch(e.request).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      return res;
    }).catch(function () {
      return caches.match(e.request).then(function (hit) { return hit || caches.match('index.html'); });
    })
  );
});
