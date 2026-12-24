/*  Acervo · service worker
    Guarda la app para abrirla sin conexión y conserva las portadas ya vistas.
    Nunca toca las llamadas al Apps Script: esas son POST y pasan de largo.  */

const VERSION = 'acervo-1.3';
const CONCHA  = VERSION + '-app';
const FOTOS   = 'acervo-img';          // sin número: las portadas sobreviven a las actualizaciones
const TOPE_FOTOS = 160;

const BASE = new URL('./', self.location).pathname;

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CONCHA)
      // si algo no baja, la instalación falla y sigue mandando la copia anterior, que sí sirve
      .then(c => c.addAll([BASE, BASE + 'index.html', BASE + 'icono.png', BASE + 'icono-512.png']
        .map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      // solo las propias: las demás apps de urouno.github.io comparten este espacio
      .then(ks => ks.filter(k => k.startsWith('acervo-') && k !== CONCHA && k !== FOTOS))
      .then(viejas => mudarFotos(viejas.filter(k => k.endsWith('-img')))
        .then(() => Promise.all(viejas.map(k => caches.delete(k))))
        .catch(() => {}))
      .then(() => self.clients.claim())
  );
});

/** Pasa las portadas de las copias con número de versión a la definitiva. */
async function mudarFotos(nombres) {
  const destino = await caches.open(FOTOS);
  for (const nombre of nombres) {
    const origen = await caches.open(nombre);
    for (const req of await origen.keys()) await destino.put(req, await origen.match(req));
  }
}

self.addEventListener('message', e => {
  if (e.data === 'actualizar') self.skipWaiting();
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;                     // guardar/editar siempre va a la red
  const url = new URL(req.url);
  if (/script\.google\.com$/.test(url.hostname)) return; // el backend nunca se cachea

  if (req.mode === 'navigate')        { e.respondWith(redPrimero(req)); return; }
  if (url.origin === location.origin) { e.respondWith(cachePrimero(req)); return; }
  if (req.destination === 'image')    { e.respondWith(foto(req)); return; }
});

/** La app: red si la hay (para recibir actualizaciones), caché si no. */
function redPrimero(req) {
  const ruta = new URL(req.url).pathname;
  const esLaApp = ruta === BASE || ruta === BASE + 'index.html';
  const copia = () => caches.open(CONCHA)
    .then(c => c.match(BASE + 'index.html').then(r => r || c.match(BASE)));

  const red = fetch(req).then(res => {
    if (esLaApp && res.ok) {
      const nueva = res.clone();
      caches.open(CONCHA).then(c => c.put(BASE + 'index.html', nueva)).catch(() => {});
    }
    return res.ok || !esLaApp ? res : copia().then(r => r || res);   // un error del servidor no tapa la copia
  }).catch(() => copia().then(r => r || respuestaSinRed()));

  const lenta = new Promise(resolve => setTimeout(() => copia().then(r => r && resolve(r)), 3500));
  return Promise.race([red, lenta]);                                  // red lenta = copia guardada
}

/** Archivos propios: caché primero, y se refresca por detrás. */
function cachePrimero(req) {
  return caches.match(req).then(hit => {
    const red = fetch(req).then(res => {
      if (res && res.ok) caches.open(CONCHA).then(c => c.put(req, res.clone())).catch(() => {});
      return res;
    }).catch(() => hit);
    return hit || red;
  });
}

/** Portadas: una vez vistas, quedan disponibles sin conexión. */
function foto(req) {
  return caches.open(FOTOS).then(c =>
    c.match(req).then(hit => {
      if (hit) return hit;
      return fetch(req).then(res => {
        if (res && (res.ok || res.type === 'opaque')) { c.put(req, res.clone()); podar(c); }
        return res;
      }).catch(() => hit || Response.error());
    })
  );
}

function podar(c) {
  c.keys().then(ks => {
    if (ks.length <= TOPE_FOTOS) return;
    ks.slice(0, ks.length - TOPE_FOTOS).forEach(k => c.delete(k));
  });
}

function respuestaSinRed() {
  return new Response(
    '<!doctype html><meta charset="utf-8"><title>Acervo</title>' +
    '<body style="margin:0;background:#16110E;color:#EFE3D4;font:16px -apple-system,sans-serif;' +
    'display:grid;place-items:center;height:100vh;text-align:center;padding:24px">' +
    '<div><p style="font-size:19px">Acervo todavía no está guardado en este dispositivo.</p>' +
    '<p style="color:#A08E7D">Ábrelo una vez con conexión y después funcionará sin ella.</p></div>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}
