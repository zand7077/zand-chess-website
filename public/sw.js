/* Service worker: lets the site (and the Android app, which is the same site) open offline.
   Bump VERSION when this file's strategy changes; pages themselves refresh in the background. */
const VERSION = "v7";
const SHELL = `chess-shell-${VERSION}`;
const RUNTIME = `chess-runtime-${VERSION}`;
const PRECACHE = [
  "/", "/offline.html", "/reaction-cam.js?v=1", "/reaction-cam.css?v=2", "/audio/queen-sac.mp3", "/puzzles.json", "/theme.js?v=5", "/theme-misc-light.css?v=1", "/flags.js?v=1", "/offline.js?v=1", "/tz-country.json", "/local", "/local.html", "/local.css?v=2", "/local.js?v=2",
  "/mate.css?v=32", "/mate.js?v=80", "/sfx.js?v=1", "/vendor/chess.js?v=0.12.1",
  "/engine/stockfish-19-lite-single.js", "/engine/stockfish-19-lite-single.wasm",
  "/icons/icon.svg", "/icons/icon-192.png", "/manifest.webmanifest",
  ..."wk wq wr wb wn wp bk bq br bb bn bp".split(" ").map((p) => `/skins/neo/${p}.png`),
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) =>
      // one missing file must not stop the rest from being cached
      Promise.all(PRECACHE.map((url) => cache.add(url).catch(() => {})))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => ![SHELL, RUNTIME].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i += 1) await cache.delete(keys[i]);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // live data is never served from a cache
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/avatar/") || url.pathname.startsWith("/download/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(RUNTIME).then((c) => c.put(request, copy));
          return response;
        })
        .catch(async () => (await caches.match(request)) || (await caches.match("/offline.html")))
    );
    return;
  }

  // scripts, styles, images, sounds: cache first, refresh in the background
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request).then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(RUNTIME).then((c) => c.put(request, copy)).then(() => trim(RUNTIME, 400));
        }
        return response;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
