// Offline cache. Bump VERSION after changing any file.
const VERSION = 'canotaj-v6';
const FILES = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png',
  'js/ble.js', 'js/workouts.js', 'js/coach.js', 'js/anim.js', 'js/app.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
// Remove only this app's old caches (other apps on the same site keep theirs).
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('canotaj-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Network first, so updates arrive. If the network takes over 3 s or fails, use the saved copy.
// Only good responses are saved; 'no-cache' asks the server, so files of different versions don't mix.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  let saving = Promise.resolve();
  const net = fetch(req, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copy = r.clone(); saving = caches.open(VERSION).then(c => c.put(req, copy)); }
    return r;
  });
  e.waitUntil(net.then(() => saving).catch(() => {}));
  const saved = () => caches.match(req, { ignoreSearch: true });
  const slow = new Promise(res => setTimeout(res, 3000)).then(saved);
  // A server error (404/500) is not better than the saved copy: use the copy when there is one.
  const good = r => r && r.ok ? r : saved().then(c => c || r || net);
  e.respondWith(Promise.race([net, slow])
    .then(good)
    .catch(() => saved().then(r => r || Response.error())));
});
