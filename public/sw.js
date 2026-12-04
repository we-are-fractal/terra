/**
 * TÜR·3D İKLİM AI — Çevrimdışı Fuar Modu Service Worker (PWA)
 * Uygulama kabuğunu ve yerel DEM / GBDT / Timestral-5M ağırlıklarını önbelleğe alır;
 * internet bağlantısı kesildiğinde dahi tam 3D analiz ve 2035 projeksiyonu çalışır.
 */
const CACHE_NAME = "tur3d-iklim-v21";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/styles.css",
  "./css/print.css",
  "./js/ml_predictor.js",
  "./js/timestral_engine.js",
  "./js/timestral_worker.js",
  "./js/search_parcel.js",
  "./js/earth_sim.js",
  "./js/osm_city_engine.js",
  "./js/sound_fx.js",
  "./js/webgl_terrain.js",
  "./js/live_map.js",
  "./js/app.js",
  "./img/logo-mark.svg",
  "./favicon.svg",
  "./data/provinces.json",
  "./data/turkey_outline.json",
  "./data/ml_models.json",
  "./data/turkey_grid.json",
  "./data/timestral_5m_meta.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Yalnızca aynı kaynaklı statik varlıkları önbellekle; /api/* her zaman ağdan gitsin
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) {
    return;
  }

  // Büyük statik veri / ağırlık dosyaları (.bin, /data/*.json) için Cache-First
  if (url.pathname.endsWith(".bin") || url.pathname.includes("/data/")) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((resp) => {
          if (resp && resp.ok) {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone));
          }
          return resp;
        });
      })
    );
    return;
  }

  // Uygulama kodu (HTML, JS, CSS) için Network-First -> her deploy anında görünür, çevrimdışıyken önbellekten açılır
  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp && resp.ok) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, clone));
        }
        return resp;
      })
      .catch(() => caches.match(req))
  );
});
