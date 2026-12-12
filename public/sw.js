// Recipe Box service worker: receives shares from the Android share sheet, shows push
// notifications, and keeps the app shell available offline.
const SHELL = 'rb-shell-v1';
const SHELL_FILES = ['/', '/index.html', '/app.js', '/manifest.webmanifest', '/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('rb-shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Share sheet → park the shared things, then open the "Got it" screen which uploads them.
  if (e.request.method === 'POST' && url.pathname === '/share-target') {
    e.respondWith((async () => {
      const fd = await e.request.formData();
      const inbox = await caches.open('share-inbox');
      const files = fd.getAll('media').filter(f => f && typeof f !== 'string');
      let i = 0;
      for (const f of files) {
        await inbox.put(`/inbox/${Date.now()}-${i++}`, new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name || 'shared') } }));
      }
      const meta = { title: fd.get('title') || '', text: fd.get('text') || '', url: fd.get('url') || '' };
      if (meta.title || meta.text || meta.url) await inbox.put('/inbox/meta', new Response(JSON.stringify(meta), { headers: { 'content-type': 'application/json' } }));
      return Response.redirect('/#got', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // App shell: network first, cache as fallback (offline).
  e.respondWith((async () => {
    try {
      const r = await fetch(e.request);
      if (r.ok && SHELL_FILES.includes(url.pathname)) (await caches.open(SHELL)).put(e.request, r.clone());
      return r;
    } catch {
      return (await caches.match(e.request)) || (await caches.match('/index.html'));
    }
  })());
});

self.addEventListener('push', e => {
  let p = {}; try { p = e.data.json(); } catch { p = { title: 'Recipe Box', body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(p.title || 'Recipe Box', {
    body: p.body || '', icon: '/icon-192.png', badge: '/icon-192.png', data: { url: p.url || '/' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = e.notification.data?.url || '/';
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = all.find(w => new URL(w.url).origin === location.origin);
    if (c) { await c.focus(); c.postMessage({ type: 'navigate', hash: url.replace(/^\/#?/, '') }); return; }
    await self.clients.openWindow(url);
  })());
});
