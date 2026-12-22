/* سيرفس وركر بسيط: تخزين هيكل التطبيق للعمل بدون نت */
const CACHE = 'alfaris-v3';
const SHELL = [
  '/style.css', '/app.js', '/manifest.webmanifest',
  '/fonts/Cairo-400.ttf', '/fonts/Cairo-700.ttf', '/fonts/Amiri-700.ttf',
  '/icons/icon-192.png', '/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // صفحات: الشبكة الأول وبعدها الكاش
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req, { cache: 'no-store' }).catch(() => caches.match(req).then((r) => r || caches.match('/login')))
    );
    return;
  }
  // ملفات ثابتة: الكاش الأول
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      return res;
    }).catch(() => cached))
  );
});
