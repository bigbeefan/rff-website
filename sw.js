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
  event.waitUntil(self.registration.showNotification(data.title || 'RFF 26/27', options));
});

self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  const url = event.notification.data && event.notification.data.url
    ? event.notification.data.url
    : 'https://bigbeefan.github.io/rff-website/';
  event.waitUntil(clients.openWindow(url));
});
