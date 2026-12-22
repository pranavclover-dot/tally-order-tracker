const CACHE = 'order-tracker-v4';
const PRECACHE = ['/', '/index.html'];

// Install: cache shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(c => c.addAll(PRECACHE))
  );
  self.skipWaiting();
});

// Activate: clean old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Fetch: network-first for API, cache-first for assets
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Always go to network for API calls
  if (url.pathname.startsWith('/api')) return;

  event.respondWith(
    fetch(event.request)
      .then(res => {
        if (res.ok && event.request.method === 'GET') {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(event.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});

// Push notifications
self.addEventListener('push', (event) => {
  const data = event.data?.json() || {};
  event.waitUntil(
    self.registration.showNotification(data.title || 'Order Tracker', {
      body: data.body || '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      vibrate: [200, 100, 200],
      data,
    })
  );
});

// Tapping a notification:
// - if a Sales Order window is already open (this site, or inside the Clover app), switch to it
// - on Android/computers, open the Clover app on its Sales Order tab (Android opens the installed
//   Clover app for this link; without it, the Clover site opens in the browser on that tab)
// - on iPhone, notifications only come from the Orders Home Screen app, so open that app
const CLOVER_SALES_ORDER = 'https://clover-app-one.vercel.app/#orders';
const IS_IOS = /iPad|iPhone|iPod/.test(self.navigator.userAgent) ||
  (/Macintosh/.test(self.navigator.userAgent) && self.navigator.maxTouchPoints > 1);

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    // Notifications about one order carry its id: open Sales Order with that order showing
    const id = Number(event.notification.data?.orderId) || 0;
    const here = id ? `/?order=${id}` : '/';
    const open = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Tell any open Sales Order screen which order to show (it opens it in place)
    if (id) open.forEach(c => { try { c.postMessage({ type: 'open-order', id }); } catch (_) {} });
    const existing = open.find(c => 'focus' in c);
    if (existing) {
      try { return await existing.focus(); } catch (_) { /* fall through and open one */ }
    }
    return clients.openWindow(IS_IOS ? here : (id ? CLOVER_SALES_ORDER + '?order=' + id : CLOVER_SALES_ORDER));
  })());
});
