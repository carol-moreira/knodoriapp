// Service worker só para o push: não guarda nada em cache nem intercepta o app.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try {
    d = e.data?.json() ?? {};
  } catch {
    // conteúdo inesperado: mostra o aviso genérico
  }
  // Logo da comunidade, só do próprio app
  const logo = String(d.icone || "").startsWith("/api/logos/") && d.icone;
  e.waitUntil(
    self.registration.showNotification(d.titulo || "KNODORI", {
      body: d.mensagem || "você tem uma novidade no app.",
      icon: logo || "/images/init/app-192.png",
      tag: d.id,
      data: { link: d.link },
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  // Só abre páginas do próprio app
  const url = new URL(e.notification.data?.link || "/inicio", self.location.origin);
  const destino = url.origin === self.location.origin ? url.href : self.location.origin;
  e.waitUntil(
    (async () => {
      const abas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const aba of abas) {
        try {
          await aba.focus();
          await aba.navigate(destino);
          return;
        } catch {
          // aba que este service worker não controla: tenta a próxima
        }
      }
      await self.clients.openWindow(destino);
    })(),
  );
});
