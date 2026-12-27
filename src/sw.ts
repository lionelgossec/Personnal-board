/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'

declare const self: ServiceWorkerGlobalScope

// L'application elle-même s'ouvre sans réseau. Les données, elles, ne passent jamais par ici.
precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

const openPage = createHandlerBoundToURL('index.html')
self.addEventListener('fetch', (event) => {
  if (event.request.mode === 'navigate') {
    event.respondWith(openPage({ request: event.request, url: new URL(event.request.url), event }))
  }
})

self.addEventListener('install', () => void self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  const message = event.data?.json() ?? { title: 'Mon Assistant', body: 'Une tâche arrive à échéance' }
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      icon: 'icon-192.png',
      lang: 'fr',
      data: { url: message.url ?? '' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(event.notification.data.url, self.registration.scope).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const open = windows[0]
      if (!open) return self.clients.openWindow(target)
      await open.focus()
      return open.navigate(target)
    }),
  )
})
