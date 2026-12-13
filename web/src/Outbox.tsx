import { CircleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ActionDialog } from './ActionDialog.tsx'
import { errorText, refresh } from './api.ts'
import { flush } from './delivery.ts'
import { pending, remove, replace } from './storage.ts'

export function wake() {
  window.dispatchEvent(new Event('queued'))
}

async function registerSync() {
  const worker = await navigator.serviceWorker?.getRegistration()
  if (worker && 'sync' in worker) {
    const sync = worker.sync as { register: (tag: string) => Promise<void> }
    await sync.register('outbox')
  }
}

export function useOutbox(device: string) {
  const [offline, setOffline] = useState(!navigator.onLine)
  const [entries, setEntries] = useState<Awaited<ReturnType<typeof pending>>>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let closed = false
    let timer: number
    let delay = 1000
    async function run() {
      window.clearTimeout(timer)
      try {
        setEntries(await pending(device))
        if (await flush()) refresh()
        setOffline(!navigator.onLine)
        setError('')
        delay = 1000
        setEntries(await pending(device))
      } catch (error) {
        if (closed) return
        setOffline(true)
        setError(errorText(error))
        void registerSync().catch(() => {})
        timer = window.setTimeout(run, delay)
        delay = Math.min(delay * 2, 30000)
      }
    }
    const sent = () => {
      refresh()
      void run()
    }
    const disconnect = () => setOffline(true)
    void run()
    window.addEventListener('offline', disconnect)
    window.addEventListener('online', run)
    window.addEventListener('queued', run)
    document.addEventListener('visibilitychange', run)
    navigator.serviceWorker?.addEventListener('message', sent)
    return () => {
      closed = true
      window.clearTimeout(timer)
      window.removeEventListener('offline', disconnect)
      window.removeEventListener('online', run)
      window.removeEventListener('queued', run)
      document.removeEventListener('visibilitychange', run)
      navigator.serviceWorker?.removeEventListener('message', sent)
    }
  }, [device])
  return { entries, offline, error, device }
}

export type Queue = ReturnType<typeof useOutbox>

export function Outbox({ queue, chatId }: { queue: Queue; chatId: string | null }) {
  const { entries, offline, error, device } = queue
  const [discard, setDiscard] = useState<IDBValidKey>()
  const failed = entries.find((item) => item.entry.error)
  if (!failed && !offline && entries.every(({ entry }) => entry.message.chatId === chatId))
    return null
  return (
    <>
      <div
        className={failed ? 'notice failed' : offline ? 'notice' : 'notice sending'}
        role="status"
        title={error}
      >
        {failed ? (
          <>
            <CircleAlert size={18} aria-hidden="true" />
            <span>
              {failed.entry.error} -{' '}
              {failed.entry.message.text.slice(0, 60) || failed.entry.message.files[0]?.name}
            </span>
            <button
              type="button"
              onClick={async () => {
                await replace(device, failed.key, { message: failed.entry.message })
                wake()
              }}
            >
              Retry
            </button>
            <button type="button" onClick={() => setDiscard(failed.key)}>
              Discard
            </button>
          </>
        ) : (
          <>
            {!offline && (
              <span className="activity" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            )}
            {offline ? 'Offline' : 'Sending'}
            {entries.length > 0 && ` - ${entries.length} queued`}
          </>
        )}
      </div>
      {failed && discard === failed.key && (
        <ActionDialog
          title="Discard unsent message?"
          action="Discard"
          description={`"${failed.entry.message.text.slice(0, 160) || failed.entry.message.files[0]?.name}" was not sent. Discarding it removes it from this device and cannot be undone.`}
          cancel={() => setDiscard(undefined)}
          submit={() => remove(device, failed.key)}
          completed={wake}
        />
      )}
    </>
  )
}
