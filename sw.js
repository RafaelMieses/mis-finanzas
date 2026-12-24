const CACHE = 'finanzas-v7';
const ARCHIVOS = [
  'index.html',
  'css/styles.css',
  'js/datos.js',
  'js/calculos.js',
  'js/app.js',
  'js/auth.js',
  'js/cookies.js',
  'img/Neon Green Wallet Growth Icon.png',
  'css/tokens.css',
  'css/admin.css',
  'js/theme.js',
  'js/motion.js',
  'manifest.webmanifest',
];
const URLS_ESTATICAS = ARCHIVOS.map((archivo) => new URL(archivo, self.registration.scope).href);
const RUTAS_APP = [
  new URL('./', self.registration.scope).pathname,
  new URL('index.html', self.registration.scope).pathname,
];
const VISTAS_APP = new Set(['resumen', 'movimientos', 'metas', 'calendario', 'ahorro', 'gastos-mensuales', 'pagos', 'ajustes']);

function cachear(solicitud, respuesta) {
  return caches.open(CACHE)
    .then((cache) => cache.put(solicitud, respuesta.clone()))
    .catch((error) => console.error('No se pudo actualizar la caché offline', error));
}

self.addEventListener('install', (evento) => {
  evento.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(URLS_ESTATICAS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches.keys()
      .then((nombres) => Promise.all(nombres
        .filter((nombre) => nombre.startsWith('finanzas-') && nombre !== CACHE)
        .map((nombre) => caches.delete(nombre))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (evento) => {
  const solicitud = evento.request;
  if (solicitud.method !== 'GET') return;
  const url = new URL(solicitud.url);
  if (url.origin !== self.location.origin) return;

  if (solicitud.mode === 'navigate') {
    const rutaVista = url.pathname.match(/^\/app\/([a-z-]+)$/);
    if (url.search || (!RUTAS_APP.includes(url.pathname) && !(rutaVista && VISTAS_APP.has(rutaVista[1])))) return;
    evento.respondWith(
      fetch(solicitud)
        .then((respuesta) => {
          if (respuesta.ok) cachear(new URL('index.html', self.registration.scope).href, respuesta);
          return respuesta;
        })
        .catch(async () => (await caches.match(solicitud)) || caches.match(new URL('index.html', self.registration.scope).href))
    );
    return;
  }

  if (!URLS_ESTATICAS.includes(url.href)) return;
  evento.respondWith(
    fetch(solicitud)
      .then((respuesta) => {
        if (respuesta.ok) cachear(solicitud, respuesta);
        return respuesta;
      })
      .catch(() => caches.match(solicitud))
  );
});
