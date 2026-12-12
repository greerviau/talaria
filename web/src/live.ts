import { useEffect, useState } from 'react'
import { api, RequestError, read, refresh } from './api.ts'

// Coalesce edits while a fetch is outstanding. A continuous stream must still render.
export function useResource<T>(path: string | null): { value?: T; error?: unknown } {
  const [result, setResult] = useState<{ path: string; value?: T; error?: unknown }>()
  useEffect(() => {
    if (!path) return
    let disposed = false
    let fetching = false
    let pending = false
    async function load() {
      if (!path || disposed) return
      if (fetching) {
        pending = true
        return
      }
      fetching = true
      do {
        pending = false
        try {
          const value = await read<T>(path)
          if (!disposed) setResult({ path, value })
        } catch (error) {
          if (!disposed)
            setResult((previous) => ({
              path,
              error,
              value:
                previous?.path === path && (!(error instanceof RequestError) || error.status >= 500)
                  ? previous.value
                  : undefined,
            }))
        }
      } while (pending && !disposed)
      fetching = false
    }
    void load()
    window.addEventListener('refresh', load)
    return () => {
      disposed = true
      window.removeEventListener('refresh', load)
    }
  }, [path])
  return result?.path === path ? result : {}
}

export function useLive(chatId: string | null) {
  const [socket, setSocket] = useState<WebSocket>()
  useEffect(() => {
    let ws: WebSocket
    let timer: number
    let closed = false
    let retry = 500
    function connect() {
      window.clearTimeout(timer)
      ws = new WebSocket(
        `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`,
      )
      ws.onopen = () => {
        retry = 500
        setSocket(ws)
        refresh()
      }
      ws.onmessage = refresh
      ws.onclose = () => {
        if (closed) return
        setSocket(undefined)
        // An upgrade rejected after revocation has no HTTP status in the browser.
        void api('/session').catch(() => {})
        timer = window.setTimeout(connect, retry)
        retry = Math.min(15000, retry * 2)
      }
    }
    function resume() {
      if (document.hidden) return
      if (ws.readyState === WebSocket.CLOSED) connect()
      refresh()
    }
    connect()
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    window.addEventListener('pageshow', resume)
    return () => {
      closed = true
      window.clearTimeout(timer)
      ws.close()
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('online', resume)
      window.removeEventListener('pageshow', resume)
    }
  }, [])
  useEffect(() => {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'visible', chatId }))
    }
  }, [socket, chatId])
}
