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
    icon: 'https://bigbeefan.github.io/rff-website/favicon.ico',
    badge: 'https://bigbeefan.github.io/rff-website/favicon.ico',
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
