const CACHE_NAME = "cuepay-shell-v6";
const APP_SHELL_URLS = [
  "/",
  "/dashboard",
  "/manifest.json",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/sounds/chime.wav",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_URLS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API calls or SSE streams — auth verification & live sync always hit network
  if (url.pathname.startsWith("/api/")) {
    return;
  }

  // Static Next.js assets, icons, audio, and manifest: network-first with offline cache fallback
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/sounds/") ||
    url.pathname === "/manifest.json"
  ) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // App pages: network-first with cached app-shell fallback when offline
  if (req.mode === "navigate" || req.headers.get("accept")?.includes("text/html")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() =>
          caches.match(req).then((cached) => cached || caches.match("/"))
        )
    );
  }
});

// Real High-Priority Heads-Up OS Push Notifications (fires even when app is in background or screen is off)
self.addEventListener("push", (event) => {
  let payload = {
    title: "CuePay — End Game Request",
    body: "A table requested to end game.",
    eventType: "end",
    tag: "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    url: "/dashboard",
    tableId: null,
    sessionId: null,
    silent: false,
    requireInteraction: true,
    vibrate: [250, 100, 250, 100, 250],
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  const eventPrefix =
    payload.eventType === "start" ? "start" : payload.eventType === "end" ? "end" : "cuepay";
  const uniqueTag =
    payload.tag && /\d{10,}$/.test(String(payload.tag))
      ? String(payload.tag)
      : `${eventPrefix}-${payload.tableId || "table"}-${Date.now()}`;

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: payload.icon || "/icons/icon-192.png",
        badge: payload.badge || "/icons/icon-192.png",
        tag: uniqueTag,
        renotify: true,
        requireInteraction: true,
        silent: false,
        vibrate: Array.isArray(payload.vibrate) ? payload.vibrate : [250, 100, 250, 100, 250],
        data: {
          url: payload.url || "/dashboard",
          tableId: payload.tableId || null,
          sessionId: payload.sessionId || null,
        },
      }),
      self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then((clientList) => {
          for (const client of clientList) {
            client.postMessage({
              type: "CUEPAY_PUSH_RECEIVED",
              payload,
            });
          }
        })
        .catch(() => undefined),
    ])
  );
});

// Clicking an OS notification focuses an existing CuePay window or opens /dashboard directly
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = data.url || "/dashboard";
  const tableId = data.tableId || null;

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (client.url.startsWith(self.location.origin) && "focus" in client) {
            client.postMessage({
              type: "CUEPAY_FOCUS_TABLE",
              tableId,
              url: targetUrl,
            });
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
