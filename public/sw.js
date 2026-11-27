// Minimal service worker.
// Present so the app is treated as an installable PWA / TWA-ready.
// Deliberately does NOT cache API or navigation responses to avoid stale
// data (billing/inventory must always hit the network).
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
