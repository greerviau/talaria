import { api, post, RequestError, type Session } from './api.ts'
import { type Entry, pending, remove, replace, savedSession } from './storage.ts'

export async function deliver(entry: Entry) {
  try {
    const { chatId } = await post<{ chatId: string }>('/send', entry.message)
    if (!entry.message.chatId) {
      // Another tab or the service worker may have drained the sender's queue.
      const channel = new BroadcastChannel('talaria-created')
      channel.postMessage({ messageId: entry.message.id, chatId })
      channel.close()
    }
  } catch (error) {
    if (!(error instanceof RequestError) || error.status === 401 || error.transient) throw error
    return error.message
  }
}

// The window and Background Sync may both wake up on reconnect. Serialize
// sends across contexts and reuse the original id if an acknowledgement is lost.
export async function flush() {
  return navigator.locks.request('talaria-outbox', async () => {
    const device = await savedSession()
    if (!device) return false
    const queue = await pending(device.id)
    const waiting = queue.filter((item) => !item.entry.error)
    if (!waiting.length) return false
    const session = await api<Session>('/session')
    if (session.id !== device.id) throw new Error('Device changed')
    for (const { key, entry } of waiting) {
      const error = await deliver(entry)
      if (error) await replace(device.id, key, { ...entry, error })
      else await remove(device.id, key)
    }
    return true
  })
}

export function sharedDraft(data: FormData) {
  const text = ['title', 'text', 'url']
    .map((key) => data.get(key))
    .filter((value): value is string => typeof value === 'string' && !!value.trim())
  const files = data
    .getAll('files')
    .filter((value): value is File => typeof value !== 'string' && !!value.name)
  return { text: [...new Set(text)].join('\n'), files, created: Date.now() }
}
