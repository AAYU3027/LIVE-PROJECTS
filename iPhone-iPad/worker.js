self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith("aayu-screen-ios:")) await caches.delete(key);
    await self.registration.unregister();
    const clients = await self.clients.matchAll({type:"window",includeUncontrolled:true});
    for (const client of clients) if (new URL(client.url).pathname === "/iPhone-iPad/App.html") await client.navigate("/Connect.html");
})()));