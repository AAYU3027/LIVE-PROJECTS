const cacheName = "aayu-screen-offline-v3";
self.addEventListener("install", event => event.waitUntil((async () => {
    const store = await caches.open(cacheName);
    await Promise.all(["/offline.html", "/assets/guide.css", "/assets/theme.css"].map(path =>
        store.add(new Request(path, {cache: "reload", credentials: "omit"}))
    ));
    await self.skipWaiting();
})()));
self.addEventListener("activate", event => event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith("aayu-screen-offline-") && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
})()));
self.addEventListener("fetch", event => {
    const url = new URL(event.request.url);
    if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
    if (event.request.mode === "navigate" && ["/", "/index.html", "/Connect.html", "/player.html"].includes(url.pathname)) {
        event.respondWith(fetch(event.request).catch(async () => (await caches.open(cacheName)).match("/offline.html")));
        return;
    }
    if (url.pathname === "/assets/guide.css" || url.pathname === "/assets/theme.css") {
        event.respondWith(fetch(event.request).catch(async () => (await caches.open(cacheName)).match(url.pathname)));
    }
});
