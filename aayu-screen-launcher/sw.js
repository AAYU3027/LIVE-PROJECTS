const cacheName = 'aayu-launcher-v2';
const root = new URL('./', self.location.href);
const shell = ['index.html','style.css','app.js','app.webmanifest','icon-192.png','icon-180.png','icon-512.png','dawn.webp'];
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell))));
self.addEventListener('activate', event => event.waitUntil((async () => {
  await caches.delete('aayu-launcher-v1');
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== root.origin) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => caches.match(new URL('index.html', root).href)));
  } else if (shell.some(path => new URL(path, root).href === event.request.url)) {
    event.respondWith(caches.match(event.request).then(response => response || fetch(event.request)));
  }
});
