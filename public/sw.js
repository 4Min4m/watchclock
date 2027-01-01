// Minimal service worker: makes the app installable, and shows offline.html when a page can't be
// fetched at all (opening the installed app without a connection). It deliberately caches NOTHING
// else: this app is data-heavy and Postgres-backed, so cached responses would mean stale data, or a
// stale bundle after a deploy that looks broken until a hard refresh.
const CACHE = "offline-v1"; // bump when offline.html changes

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.add(new Request("/offline.html", { cache: "reload" })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return; // the browser handles everything else as usual
  event.respondWith(
    fetch(event.request).catch(async () => (await caches.match("/offline.html")) ?? Response.error()),
  );
});
