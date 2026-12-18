const CACHE_NAME = "eegg-offline-scan-v1";

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(["/scan"]).catch(() => {}))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith("eegg-offline-scan-") && k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("message", (event) => {
  if (event.data?.type !== "CACHE_SCAN_ASSETS" || !Array.isArray(event.data.assets)) return;
  const urls = new Set(event.data.assets.filter((asset) => {
    const url = new URL(asset, self.location.origin);
    return url.origin === self.location.origin && url.pathname.startsWith("/_next/static/");
  }));
  event.waitUntil(caches.open(CACHE_NAME).then(async (cache) => {
    const missing = [];
    for (const url of urls) {
      if (!(await cache.match(url))) missing.push(url);
    }
    if (missing.length) await cache.addAll(missing);
  }));
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API calls
  if (url.pathname.startsWith("/api/")) return;

  // Only cache /scan and Next.js static assets needed to render /scan offline
  const shouldCache =
    (url.pathname === "/scan" && req.mode === "navigate") ||
    url.pathname.startsWith("/_next/static/");

  if (!shouldCache) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(url.pathname === "/scan" ? "/scan" : req, clone));
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(url.pathname === "/scan" ? "/scan" : req);
        if (cached) return cached;
        return new Response("Offline", { status: 503 });
      })
  );
});
