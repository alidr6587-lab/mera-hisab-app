/* Mera Hisab service worker — offline app shell only. Financial data is never cached here. */
var CACHE = 'mera-hisab-shell-v10';
var ASSETS = ['./', 'index.html', 'style.css?v=10', 'core.js?v=10', 'app.js?v=10', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
  'logos/al-baraka.png', 'logos/allied.png', 'logos/apna.png', 'logos/askari.png', 'logos/bank-al-habib.png', 'logos/bank-alfalah.png', 'logos/bankislami.png', 'logos/bok.png', 'logos/bop.png', 'logos/dubai-islamic.png', 'logos/easypaisa.png', 'logos/faysal.png', 'logos/first-women.png', 'logos/habib-metro.png', 'logos/hbl.png', 'logos/idbp.png', 'logos/jazzcash.png', 'logos/js-bank.png', 'logos/khushhali.png', 'logos/mashreq.png', 'logos/mcb-islamic.png', 'logos/mcb.png', 'logos/meezan.png', 'logos/mobilink-microfinance.png', 'logos/nayapay.png', 'logos/raqami.png', 'logos/sadapay.png', 'logos/sindh-bank.png', 'logos/soneri.png', 'logos/standard-chartered.png', 'logos/ubl.png', 'logos/zindigi.png', 'logos/ztbl.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  /* Network first so updates arrive immediately; cache is the offline fallback.
     Shell files (HTML/JS/CSS) bypass the HTTP cache entirely (no-store) so a
     stale WebView cache can never serve an old version. */
  var url = new URL(e.request.url);
  var isShell = e.request.mode === 'navigate' || /\.(html|js|css)$/.test(url.pathname);
  var req = isShell ? new Request(e.request, { cache: 'no-store' }) : e.request;
  e.respondWith(
    fetch(req).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      return res;
    }).catch(function () {
      return caches.match(e.request, { ignoreSearch: true }).then(function (hit) {
        return hit || caches.match('index.html');
      });
    })
  );
});
