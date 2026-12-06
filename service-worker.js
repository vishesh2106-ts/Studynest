const CACHE_NAME = "studynest-static-v2";
const APP_FILES = [
  "./", "./index.html", "./manifest.json", "./css/styles.css",
  "./js/app.js", "./js/audio.js", "./js/firebase-client.js",
  "./js/firebase-config.js", "./assets/icon.svg"
];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  // Network-first keeps updated app code and Firebase config from becoming stuck in an old cache.
  event.respondWith(fetch(request).then((response) => {
    if (response && response.ok) { const copy = response.clone(); caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)); }
    return response;
  }).catch(() => caches.match(request).then((cached) => cached || caches.match("./index.html"))));
});
