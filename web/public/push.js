self.addEventListener('push', (event) => {
  const { chatId, title, body } = event.data.json()
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icon-192.png',
      badge: '/badge.png',
      tag: chatId,
      data: { chatId },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const path = `/chat/${encodeURIComponent(event.notification.data.chatId)}`
  event.waitUntil(self.clients.openWindow(path))
})
