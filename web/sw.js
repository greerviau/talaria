import { flush, sharedDraft } from './src/delivery.ts'
import { saveDraft } from './src/storage.ts'

const cacheName = `talaria-shell-${BUILD_ID}`
const assets = SHELL_URLS

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) => cache.addAll(assets))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('talaria-shell-') && name !== cacheName) await caches.delete(name)
      }
      await self.clients.claim()
    })(),
  )
})

async function share(request) {
  const id = crypto.randomUUID()
  await saveDraft(id, sharedDraft(await request.formData()))
  return Response.redirect(new URL(`/?share=${id}`, self.location.origin), 303)
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (request.method === 'POST' && url.pathname === '/share') {
    event.respondWith(share(request))
    return
  }
  if (request.method !== 'GET') return
  const app =
    request.mode === 'navigate' && (url.pathname === '/' || /^\/chat\/[^/]+$/.test(url.pathname))
  const path = app ? '/index.html' : url.pathname
  if (!assets.includes(path)) return
  if (path === '/manifest.webmanifest') {
    // Android can check install colors while an older shell still controls the page.
    event.respondWith(
      (async () => {
        const cache = await caches.open(cacheName)
        const response = await fetch(request, { cache: 'no-cache' }).catch(() => null)
        if (!response?.ok) return (await cache.match(path)) ?? response ?? Response.error()
        await cache.put(path, response.clone()).catch(() => {})
        return response
      })(),
    )
    return
  }
  event.respondWith(
    caches.open(cacheName).then(async (cache) => (await cache.match(path)) ?? fetch(request)),
  )
})

self.addEventListener('sync', (event) => {
  if (event.tag === 'outbox')
    event.waitUntil(
      (async () => {
        if (await flush()) {
          for (const client of await self.clients.matchAll()) client.postMessage('sent')
        }
      })(),
    )
})

importScripts('/push.js')
