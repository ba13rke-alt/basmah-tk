/* Custom Web Push & Notification Click handlers loaded into the Workbox Service Worker.
 * Runs even when the Basmah Tech app/browser is completely closed on Android, desktop, and iOS 16.4+ PWAs.
 */

self.addEventListener('push', (event) => {
  let payload = {
    title: 'بصمة تك — إشعار فوري',
    body: 'تم تسجيل حركة حضور أو طلب جديد.',
    tag: 'basmah-push',
    url: '/',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : payload.title,
          body: typeof parsed.body === 'string' && parsed.body ? parsed.body : payload.body,
          tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : payload.tag,
          url: typeof parsed.url === 'string' && parsed.url.startsWith('/') && !parsed.url.startsWith('//') ? parsed.url : '/',
          icon: typeof parsed.icon === 'string' && parsed.icon.startsWith('/') && !parsed.icon.startsWith('//') ? parsed.icon : payload.icon,
          badge: typeof parsed.badge === 'string' && parsed.badge.startsWith('/') && !parsed.badge.startsWith('//') ? parsed.badge : payload.badge,
        };
      }
    } catch {
      const text = event.data.text();
      if (text) payload.body = text.slice(0, 240);
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: payload.icon,
      badge: payload.badge,
      tag: payload.tag,
      renotify: true,
      silent: false,
      vibrate: [200, 100, 200],
      dir: 'rtl',
      lang: 'ar',
      data: { url: payload.url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = event.notification && event.notification.data && event.notification.data.url;
  const targetUrl = typeof rawUrl === 'string' && rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus().then((focused) => {
            if (focused && 'navigate' in focused && targetUrl !== '/') {
              return focused.navigate(targetUrl);
            }
            return focused;
          });
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
