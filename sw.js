const CACHE_NAME = 'rff-v10';
const SHELL_ASSETS = [
  '/rff-website/',
  '/rff-website/index.html',
  '/rff-website/app.js',
  '/rff-website/styles.css',
  '/rff-website/icon.svg',
  '/rff-website/icon-192.png',
  '/rff-website/icon-512.png',
  '/rff-website/manifest.json',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (event.request.url.includes('docs.google.com') || event.request.url.includes('rff-push')) return;
  event.respondWith(
    fetch(event.request).then(resp => {
      if (resp.ok) {
        const clone = resp.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
      }
      return resp;
    }).catch(() => caches.match(event.request))
  );
});

function openNotifDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('rff-notifications', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('history')) {
        db.createObjectStore('history', { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function storeNotification(title, body) {
  try {
    const db = await openNotifDB();
    const tx = db.transaction('history', 'readwrite');
    const store = tx.objectStore('history');
    store.add({ title, body, timestamp: Date.now() });
    const all = await new Promise(r => { const req = store.getAll(); req.onsuccess = () => r(req.result); });
    if (all.length > 20) {
      all.slice(0, all.length - 20).forEach(n => store.delete(n.id));
    }
    await new Promise(r => { tx.oncomplete = r; });
    db.close();
  } catch (e) {}
}

self.addEventListener('push', function(event) {
  if (!event.data) return;
  const data = event.data.json();
  const options = {
    body: data.body,
    icon: 'https://bigbeefan.github.io/rff-website/icon-192.png',
    badge: 'https://bigbeefan.github.io/rff-website/icon-192.png',
    data: { url: 'https://bigbeefan.github.io/rff-website/#fixtures' },
    vibrate: [200, 100, 200],
    tag: data.tag || 'rff-goal',
    renotify: true,
  };
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(data.title || 'RFF 26/27', options),
      storeNotification(data.title || 'RFF 26/27', data.body || ''),
    ])
  );
});

self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  const url = event.notification.data && event.notification.data.url
    ? event.notification.data.url
    : 'https://bigbeefan.github.io/rff-website/';
  event.waitUntil(clients.openWindow(url));
});
