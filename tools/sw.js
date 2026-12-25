/* Built by tools/pwa.ts. Keeps the game playable without a network and saves everybody from downloading the city twice. */
const BUILD = '__BUILD__', SHELL = [/* SHELL */]
/** models and textures: path → hash of its contents, so an update only fetches what really changed */
const FILES = {/* FILES */}
const shell = `apex-shell-${BUILD}`, city = 'apex-city-files'
const home = new URL('./', self.registration.scope)
const pathOf = (url) => { const u = new URL(url); return u.origin === home.origin && u.pathname.startsWith(home.pathname) ? decodeURIComponent(u.pathname.slice(home.pathname.length)) : null }
const keyOf = (path) => new URL(`${path}?v=${FILES[path]}`, home).href

self.addEventListener('install', (e) => {
  // `no-cache` asks the server whether a stored copy is still good, so an old one cannot slip into a new version
  e.waitUntil(caches.open(shell).then((c) => c.addAll(SHELL.map((f) => new Request(new URL(f, home), { cache: 'no-cache' })))))
})
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('apex-shell-') && k !== shell) await caches.delete(k)
    const c = await caches.open(city), good = new Set(Object.keys(FILES).map(keyOf))
    for (const r of await c.keys()) if (!good.has(r.url)) await c.delete(r)
    await self.clients.claim()
  })())
})

/** The answer goes to the page at once; storing it must never fail the request, for example when the disk is full. */
async function fromCity(path, request) {
  const c = await caches.open(city), key = keyOf(path), hit = await c.match(key)
  if (hit) return hit
  const r = await fetch(request)
  if (r.ok && r.status === 200) c.put(key, r.clone()).catch(() => undefined)
  return r
}
async function page(request) {
  // a fresh page when the network is quick, the stored one when it is slow or gone
  const c = await caches.open(shell), kept = () => c.match(new URL('index.html', home))
  try {
    const late = new Promise((_, no) => setTimeout(() => no(new Error('slow')), 3500))
    return await Promise.race([fetch(request), late])
  } catch { return (await kept()) ?? Response.error() }
}
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || e.request.headers.has('range')) return
  if (e.request.mode === 'navigate') { if (['', 'index.html'].includes(pathOf(e.request.url))) e.respondWith(page(e.request)); return }
  const path = pathOf(e.request.url)
  if (path === null) return
  if (path in FILES) e.respondWith(fromCity(path, e.request))
  else if (SHELL.includes(path)) e.respondWith(caches.open(shell).then(async (c) => (await c.match(new URL(path, home))) ?? fetch(e.request)))
})
/** The first visit loads the city before this worker is in charge; the page then says what it used. One at a time, to stay out of the way. */
self.addEventListener('message', (e) => {
  if (!Array.isArray(e.data?.keep)) return
  e.waitUntil((async () => {
    const c = await caches.open(city)
    for (const path of new Set(e.data.keep.map(pathOf))) {
      if (!path || !(path in FILES) || (await c.match(keyOf(path)))) continue
      try { const r = await fetch(new URL(path, home), { cache: 'force-cache' }); if (r.ok) await c.put(keyOf(path), r) } catch { return }
    }
  })())
})
