// Minimal service worker — exists to satisfy PWA installability criteria
// (Chrome requires an active service worker with a fetch handler before it
// will show the install prompt). Deliberately does NOT cache anything: this
// app is data-heavy and Postgres-backed, so caching responses here risks
// serving stale data — or worse, a stale JS bundle after a deploy, which
// would look like the app is broken until the user hard-refreshes. Real
// offline support is a deliberate future project, not a side effect of
// "make it installable".
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  event.respondWith(fetch(event.request));
});
