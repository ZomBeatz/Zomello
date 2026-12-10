// Zomello on phones & tablets: keeps the app's own files so the installed app always opens,
// even when the PC is off (it then shows "Can't reach Zomello on your PC").
// Your data and files are never cached here: /api/ always goes straight to the PC.
const CACHE = "zomello-shell-v2";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) =>
  e.waitUntil(
    // Drop copies from older versions (e.g. an old home-screen icon), then take over open pages.
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
);

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") {
    // The page: fresh from the PC when it's reachable, else the last copy.
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put("/", copy));
          return res;
        })
        .catch(() => caches.match("/")),
    );
    return;
  }

  // Scripts, styles, icons: file names change with every build, so a cached copy is always right.
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});

// Notifications while Zomello is closed (server/src/push.rs). The server encrypts them for this browser.
self.addEventListener("push", (e) => {
  let m = {};
  try {
    m = e.data ? e.data.json() : {};
  } catch {
    /* not one of ours */
  }
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((tabs) => {
      // Zomello is in front: it shows a note itself (a test from Settings shows anyway).
      if (m.g !== "test" && tabs.some((t) => t.focused && t.visibilityState === "visible")) return;
      return self.registration.showNotification(m.t || "Zomello", {
        body: m.b || "",
        tag: m.g || undefined,
        renotify: !!m.g,
        icon: "/icon-192.png",
        data: { link: m.l || "" },
      });
    }),
  );
});

// A tap opens what it's about, in an open Zomello tab if there is one.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const link = (e.notification.data && e.notification.data.link) || "";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((tabs) => {
      const tab = tabs[0];
      if (tab) {
        if (link) tab.postMessage({ type: "zomello-open", link });
        return tab.focus();
      }
      return self.clients.openWindow(link ? "/?open=" + encodeURIComponent(link) : "/");
    }),
  );
});
