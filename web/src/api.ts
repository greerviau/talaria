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
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Request failed'
}

export async function api<T = void>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(30000),
    ...init,
  })
  if (!response.ok) {
    if (response.status === 401 && path !== '/login') {
      await signOut()
    }
    const body = await response.json().catch(() => ({}))
    throw new RequestError(response.status, body.error || response.statusText)
  }
  return response.status === 204 ? (undefined as T) : response.json()
}

export async function signOut() {
  await changeDevice()
  const channel = new BroadcastChannel('talaria')
  channel.postMessage('signed-out')
  channel.close()
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('signed-out'))
}

export async function restore() {
  try {
    const next = await api<Session>('/session', { signal: AbortSignal.timeout(5000) })
    await changeDevice(next)
    return next
  } catch (error) {
    if (error instanceof RequestError) throw error
    const previous = await savedSession()
    if (previous) return previous
    throw error
  }
}

export async function read<T>(path: string): Promise<T> {
  if (!/^\/chats(?:\/[^/]+)?$/.test(path)) return api<T>(path)
  const device = await savedSession()
  if (!device) throw new Error('Sign in required')
  let value: T
  try {
    value = await api<T>(path, { signal: AbortSignal.timeout(7000) })
  } catch (error) {
    if (error instanceof RequestError) {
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
