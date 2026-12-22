/* سيرفس وركر v4: مش بيتدخل في صفحات التنقل خالص، وبينضف أي كاش قديم */
const CACHE = 'alfaris-v4';
const SHELL = [
  '/style.css', '/app.js', '/manifest.webmanifest',
  '/fonts/Cairo-400.ttf', '/fonts/Cairo-700.ttf', '/fonts/Amiri-700.ttf',
  '/icons/icon-192.png', '/icons/icon-512.png'
];
const KEEP = /^\/(style\.css|app\.js|manifest\.webmanifest|fonts\/|icons\/)/;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  // صفحات التنقل: مفيش تدخل خالص — الشبكة على طول
  if (req.mode === 'navigate') return;
  // أي حاجة مش من أصول ثابتة معروفة: مفيش تدخل
  if (!KEEP.test(url.pathname)) return;
  event.respondWith(
    fetch(req, { cache: 'no-store' })
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(req))
  );
});
