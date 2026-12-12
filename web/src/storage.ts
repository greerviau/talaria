import type { Outgoing, Session } from './api.ts'

export type Entry = { message: Outgoing; error?: string }
export type Draft = { text: string; files: File[]; created: number }
type Store = 'inbox' | 'outbox' | 'shares'
let database: Promise<IDBDatabase> | undefined

function open() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('talaria', 1)
    request.onupgradeneeded = () => {
      const db = request.result
      db.createObjectStore('inbox')
      db.createObjectStore('outbox', { autoIncrement: true })
      db.createObjectStore('shares')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return database
}

// Check the device in the same transaction as the write. A late response
// must never repopulate a signed-out device's cache.
async function transaction<T>(
  name: Store,
  run: (store: IDBObjectStore, session?: Session) => IDBRequest<T>,
  device?: string,
  mode: IDBTransactionMode = 'readwrite',
) {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(['inbox', 'outbox', 'shares'], mode)
    const session = tx.objectStore('inbox').get('session')
    let result: IDBRequest<T>
    tx.onabort = () => reject(tx.error ?? new Error('Device signed out'))
    tx.oncomplete = () => resolve(result.result)
    session.onsuccess = () => {
      if (device && session.result?.id !== device) {
        tx.abort()
        return
      }
      result = run(tx.objectStore(name), session.result)
    }
  })
}

export const savedSession = (): Promise<Session | undefined> =>
  transaction('inbox', (store) => store.get('session'), undefined, 'readonly')

// A response may arrive after another tab signed in or out. Compare and
// update atomically. Null means the request started without a saved device.
export function changeDevice(
  next?: Session,
  expected?: Session | null,
): Promise<Session | undefined> {
  return transaction('inbox', (store, current) => {
    if (expected !== undefined && current?.id !== expected?.id) return store.get('session')
    if (current && current.id !== next?.id) {
      store.clear()
      store.transaction.objectStore('outbox').clear()
      // Shares arrive before authentication. Keep them through cookie expiry
      // and clear them on an explicit sign-out.
      if (!next && expected === undefined) store.transaction.objectStore('shares').clear()
    }
    if (next) store.put(next, 'session')
    else store.delete('session')
    return store.get('session')
  })
}

export const cached = <T>(device: string, path: string): Promise<T | undefined> =>
  transaction('inbox', (store) => store.get(path), device, 'readonly')

export function remember(device: string, path: string, value: unknown) {
  return transaction(
    'inbox',
    (store) => {
      if (path === '/chats' && Array.isArray(value)) {
        const ids = new Set(value.map((chat) => `/chats/${encodeURIComponent(chat.id)}`))
        const keys = store.getAllKeys()
        keys.onsuccess = () => {
          for (const key of keys.result) {
            if (typeof key !== 'string') continue
            const path = key.replace(/^draft:/, '')
            if (path.startsWith('/chats/') && !ids.has(path)) store.delete(key)
          }
        }
      }
      return store.put(value, path)
    },
    device,
  )
}

export const forgetChat = (device: string, path: string) =>
  transaction('inbox', (store) => store.delete(path), device)
export function draftKey(chatId?: string) {
  return chatId ? `draft:/chats/${encodeURIComponent(chatId)}` : 'draft'
}

export function enqueue(device: string, message: Outgoing, revision?: string) {
  return transaction(
    'outbox',
    (store) => {
      const inbox = store.transaction.objectStore('inbox')
      const key = draftKey(message.chatId)
      const saved = inbox.get(key)
      saved.onsuccess = () => {
        if (revision && saved.result?.revision === revision) inbox.delete(key)
      }
      return store.add({ message })
    },
    device,
  )
}
export const remove = (device: string, key: IDBValidKey) =>
  transaction('outbox', (store) => store.delete(key), device)
export const replace = (device: string, key: IDBValidKey, entry: Entry) =>
  transaction('outbox', (store) => store.put(entry, key), device)

export async function pending(device: string) {
  const entries: { key: IDBValidKey; entry: Entry }[] = []
  await transaction(
    'outbox',
    (store) => {
      const request = store.openCursor()
      request.onsuccess = () => {
        const cursor = request.result
        if (cursor) {
          entries.push({ key: cursor.key, entry: cursor.value })
          cursor.continue()
        }
      }
      return request
    },
    device,
    'readonly',
  )
  return entries
}

export function saveDraft(id: string, draft: Draft) {
  return transaction('shares', (store) => {
    const request = store.openCursor()
    request.onsuccess = () => {
      const cursor = request.result
      if (cursor) {
        if (cursor.value.created < Date.now() - 3600000) cursor.delete()
        cursor.continue()
      }
    }
    return store.put(draft, id)
  })
}

export function takeDraft(id: string): Promise<Draft | undefined> {
  return transaction('shares', (store) => {
    const draft = store.get(id)
    store.delete(id)
    return draft
  })
}
