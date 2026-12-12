import { cached, changeDevice, forgetChat, remember, savedSession } from './storage.ts'
export type Device = { id: string; name: string; lastSeen: number }
export type Session = Pick<Device, 'id' | 'name'>
export type Conversation = {
  id: string
  title: string
  agentId: string
  agentName: string
  hasPhoto: boolean
  state: 'inbox' | 'working' | 'done'
  reason: 'reply' | 'approval' | 'clarify' | 'failure' | 'scheduled' | 'stopped'
  active: boolean
  unread: boolean
  lastActivity: number
  snippet: string
}
export type Message = {
  id: string
  author: 'owner' | 'agent' | 'system'
  text: string
  interim: boolean
  created: number
  files: { id: string; name: string; mime: string; size: number }[]
}
export type Pending = {
  requestId: string
  kind: 'approval' | 'clarify'
  text: string
  multiSelect?: boolean
  options: string[]
}
export type Detail = Conversation & { messages: Message[]; prompts: Pending[] }
export type Hit = { chat: Conversation; text: string; messageId: string }
export type Outgoing = {
  id: string
  chatId?: string
  text: string
  files: { name: string; mime: string; data: string }[]
}

export class RequestError extends Error {
  status: number
  get transient() {
    return this.status === 408 || this.status === 429 || this.status >= 500
  }

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Request failed'
}

export async function api<T = void>(path: string, init: RequestInit = {}): Promise<T> {
  return request<T>(path, init, path === '/login' ? undefined : await savedSession())
}

async function request<T>(path: string, init: RequestInit, device?: Session): Promise<T> {
  const response = await fetch(`/api${path}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(30000),
    ...init,
  })
  if (!response.ok) {
    if (response.status === 401 && device) await signOut(device)
    const body = await response.json().catch(() => ({}))
    throw new RequestError(response.status, body.error || response.statusText)
  }
  return response.status === 204 ? (undefined as T) : response.json()
}

export async function signOut(expected?: Session) {
  if (await changeDevice(undefined, expected)) return
  const channel = new BroadcastChannel('talaria')
  channel.postMessage('signed-out')
  channel.close()
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('signed-out'))
}

export async function restore() {
  const device = await savedSession()
  try {
    const next = await request<Session>('/session', { signal: AbortSignal.timeout(5000) }, device)
    return (await changeDevice(next, device ?? null)) ?? null
  } catch (error) {
    if (error instanceof RequestError && error.status === 401) return (await savedSession()) ?? null
    if (error instanceof RequestError && !error.transient) throw error
    const current = await savedSession()
    if (current) return current
    throw error
  }
}

export async function read<T>(path: string): Promise<T> {
  if (!/^\/chats(?:\/[^/]+)?$/.test(path)) return api<T>(path)
  const device = await savedSession()
  if (!device) throw new Error('Sign in required')
  let value: T
  try {
    value = await request<T>(path, { signal: AbortSignal.timeout(7000) }, device)
  } catch (error) {
    if (error instanceof RequestError && !error.transient) {
      if (error.status === 404) await forgetChat(device.id, path)
      throw error
    }
    const previous = await cached<T>(device.id, path)
    if (previous) return previous
    throw new Error('No offline copy. Reconnect to load this conversation.')
  }
  await remember(device.id, path, value)
  return value
}

export function post<T = void>(path: string, body: unknown = {}) {
  return api<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export function refresh() {
  window.dispatchEvent(new Event('refresh'))
}

export function chatPath(id: string) {
  return `/chats/${encodeURIComponent(id)}`
}

export function encodeFile(file: File): Promise<Outgoing['files'][number]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result)
      resolve({
        name: file.name,
        mime: file.type || 'application/octet-stream',
        data: url.slice(url.indexOf(',') + 1),
      })
    }
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`))
    reader.readAsDataURL(file)
  })
}
