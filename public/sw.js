const CACHE_NAME = 'netready-shell-v2';
const scope = new URL(self.registration.scope);
const scopePath = scope.pathname;
const assetsPath = new URL('assets/', scope).pathname;
const iconPath = new URL('icon.svg', scope).pathname;
const manifestPath = new URL('manifest.webmanifest', scope).pathname;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const page = await fetch('./index.html', { cache: 'reload' });
    if (!page.ok || !page.headers.get('content-type')?.includes('text/html')) {
      throw new Error('Unable to download the application shell for offline use.');
    }
    const html = await page.clone().text();
    const scriptsAndStyles = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
      .map(match => new URL(match[1], scope))
      .filter(url => url.origin === self.location.origin && url.pathname.startsWith(assetsPath))
      .filter(url => /\.(js|css)$/.test(url.pathname))
      .map(url => url.href);
    if (!scriptsAndStyles.some(url => url.endsWith('.js')) || !scriptsAndStyles.some(url => url.endsWith('.css'))) {
      throw new Error('Generated JavaScript or CSS was missing from the application page.');
    }
    const cache = await caches.open(CACHE_NAME);
    await cache.put('./', page.clone());
    await cache.addAll([
      new URL('manifest.webmanifest', scope).href,
      new URL('icon.svg', scope).href,
      ...new Set(scriptsAndStyles),
    ]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(key => key.startsWith('netready-shell-') && key !== CACHE_NAME)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(scopePath)) return;

  if (event.request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(event.request);
        const applicationEntrypoint = url.pathname === scopePath || url.pathname === `${scopePath}index.html`;
        const isHtml = response.headers.get('content-type')?.toLowerCase().includes('text/html');
        if (response.ok && applicationEntrypoint && isHtml) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put('./', response.clone());
        }
        return response;
      } catch {
        const cached = (await caches.match(event.request, { ignoreSearch: true })) || (await caches.match('./'));
        return cached || new Response('Reconnect once to prepare Netready for offline use.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        });
      }
    })());
    return;
  }

  if (!url.pathname.startsWith(assetsPath) && url.pathname !== iconPath && url.pathname !== manifestPath) return;
  event.respondWith((async () => {
    const cached = await caches.match(event.request, { ignoreSearch: true });
    if (cached) return cached;
    const response = await fetch(event.request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(event.request, response.clone());
    }
    return response;
  })());
});
