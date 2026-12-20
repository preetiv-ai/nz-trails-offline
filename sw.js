// Offline support: app shell is pre-cached; map tiles are cached as you view them
// (and in bulk via "Save area"), then served from cache when there's no signal.
const SHELL = "shell-v3", TILES = "tiles-v1";
const ASSETS = ["./", "index.html", "style.css", "app.js", "trails.js", "manifest.webmanifest",
  "vendor/leaflet.js", "vendor/leaflet.css", "icons/icon-192.png", "icons/apple-touch-icon.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(ASSETS))); self.skipWaiting(); });
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  if (url.hostname.endsWith("tile.opentopomap.org")) {
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(e.request.url);
      if (hit) return hit;
      try { const r = await fetch(e.request); if (r.ok) c.put(e.request.url, r.clone()); return r; }
      catch { return new Response("", { status: 504 }); }
    }));
    return;
  }
  if (url.origin === location.origin) {
    // network first so updates arrive, cache fallback when offline
    e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(SHELL).then(c => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match("index.html"))));
  }
});
