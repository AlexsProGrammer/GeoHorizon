// Keeps the app itself, so that it opens without a connection to the server.
// Data and map tiles are never kept here.

const CACHE = 'geohorizon-app'

const isApp = (url) =>
  url.origin === self.location.origin &&
  !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/tiles/')

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

// The files the page had loaded before this worker was there.
self.addEventListener('message', (event) => {
  const urls = event.data.filter((url) => isApp(new URL(url, self.location.origin)))
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(urls.map((url) => cache.add(url).catch(() => {})))),
  )
})

// The network first, so that an update arrives; the copy only when there is none.
self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || !isApp(new URL(request.url))) return
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.status === 200) {
          const copy = response.clone()
          void caches.open(CACHE).then((cache) => cache.put(request, copy))
        }
        return response
      })
      // A server's ``Vary: Origin`` would hide the files added after the first load.
      .catch(async () =>
        (await caches.match(request, { ignoreVary: true })) ??
        (request.mode === 'navigate'
          ? await caches.match('/', { ignoreVary: true })
          : undefined) ??
        Response.error()),
  )
})
