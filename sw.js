// Hält die App auch ohne Internet bereit. Mit Internet kommt immer die neueste Fassung.
const CACHE = 'atmen';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.endsWith('/einstellungen.json')) return;   // Änderungen von Claude: immer frisch, nie im Speicher
  event.respondWith(request.mode === 'navigate' && url.searchParams.has('start') ? launch(request) : load(request));
});

async function load(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request, { cache: 'no-cache' });
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    return (await cache.match(request, { ignoreSearch: true })) ?? Response.error();
  }
}

/** Öffnen über das Symbol (siehe launch.js): Ist die App noch offen, erfährt sie es und bleibt stehen, samt Sitzung. */
async function launch(request) {
  const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const taken = await Promise.any(open.map(tell)).catch(() => false);
  return taken ? new Response(null, { status: 204 }) : load(request);   // 204: Chrome bleibt auf der Seite
}

/** Erfüllt, wenn die Seite das Öffnen übernimmt. Ein gewöhnlicher Chrome-Tab antwortet nicht. */
function tell(client) {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => resolve(true);
    setTimeout(reject, 400);
    client.postMessage('start', [port2]);
  });
}
