// Keeps Mixbandit on the device, so a party goes on without internet. The app itself comes fresh from the web when there is one;
// the listening models are big and never change under the same name, so they are fetched once.
const SHELL = 'segue-app', MODELS = 'segue-net-1';
const APP = ['./', 'index.html', 'style.css', ...['player', 'media', 'alac', 'core', 'ear', 'voice', 'moves', 'brain', 'band', 'taste', 'app', 'listen', 'beatnet', 'voicenet'].map((n) => n + '.js')];
self.addEventListener('install', (e) => e.waitUntil(caches.open(SHELL).then((c) => c.addAll(APP.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith('segue-') && ![SHELL, MODELS].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url), base = new URL('./', location.href); if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
  const name = url.pathname.slice(base.pathname.length);
  if (name.startsWith('net/')) e.respondWith(model(e.request)); else if (e.request.method === 'GET' && (APP.includes(name) || name === '')) e.respondWith(app(e.request));
});
async function model(r) {
  const c = await caches.open(MODELS), hit = await c.match(r.url); if (hit) return r.method === 'HEAD' ? new Response(null, { status: 200 }) : hit;
  const got = await fetch(r); if (r.method === 'GET' && got.status === 200) await c.put(r.url, got.clone()).catch(() => {}); return got; // a full disk only means fetching it again next time
}
async function app(r) {
  const c = await caches.open(SHELL); try { const got = await fetch(r); if (got.ok) c.put(r, got.clone()).catch(() => {}); return got; } catch (e) { const hit = await c.match(r, { ignoreSearch: true }); if (hit) return hit; throw e; }
}
