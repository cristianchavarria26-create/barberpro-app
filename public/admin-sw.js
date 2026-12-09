// Service worker for the admin panel. It shows the owner's booking alerts as system notifications
// (from the open panel, or as Web Push when the server has VAPID keys) and opens the panel on tap.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Nueva reserva";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "Entró una reserva nueva.",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: data.tag || "reserva",
      renotify: true,
      data: { url: data.url || "/admin" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/admin";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (new URL(client.url).pathname.startsWith("/admin") && "focus" in client) return client.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
