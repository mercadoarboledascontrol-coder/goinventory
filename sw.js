/**
 * GoInventory · sw.js (service worker)
 * Guarda los archivos de la app en el teléfono para que abra sin internet.
 *
 * IMPORTANTE al actualizar la app: cambia VERSION (y VERSION_APP en
 * js/config.js). Así los teléfonos descargan los archivos nuevos la
 * próxima vez que abran la app con internet.
 */
const VERSION = 'goinventory-3.3.0';

const ARCHIVOS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/estilos.css',
  'js/config.js',
  'js/preferencias.js',
  'js/voz.js',
  'js/practica.js',
  'js/librerias.js',
  'js/almacen.js',
  'js/servidor.js',
  'js/reportes.js',
  'js/ficha.js',
  'js/conteo.js',
  'js/escaner.js',
  'js/lector.js',
  'js/ayuda.js',
  'js/app.js',
  'lib/html5-qrcode.min.js',
  'lib/html2canvas.min.js',
  'lib/jsbarcode.min.js',
  'iconos/icono-192.png',
  'iconos/icono-512.png'
];

// Instalar: descargar y guardar todos los archivos de esta versión.
// 'reload' los pide a internet; sin eso el navegador puede dar los de la versión anterior.
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS.map((a) => new Request(a, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

// Activar: borrar las versiones anteriores.
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Pedir archivos: primero de lo guardado; si no está, de internet.
// Las llamadas al servidor (Apps Script) no pasan por aquí: son de otro dominio.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true })
      .then((guardado) => guardado || fetch(e.request))
      .catch(() => caches.match('index.html'))
  );
});
