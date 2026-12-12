import { useEffect, useState } from 'react'
import { api, errorText, post } from './api.ts'

type Registration = {
  manager: PushManager
  publicKey: string
  subscription: PushSubscription | null
}

async function load(): Promise<Registration> {
  const worker = await navigator.serviceWorker.getRegistration()
  if (!worker?.active) throw new Error('Open Settings again when the app finishes installing.')
  const manager = worker.pushManager
  const [subscription, { publicKey, endpoints }] = await Promise.all([
    manager.getSubscription(),
    api<{ publicKey: string; endpoints: string[] }>('/push'),
  ])
  return {
    manager,
    publicKey,
    subscription: subscription && endpoints.includes(subscription.endpoint) ? subscription : null,
  }
}

export function Notifications() {
  const [registration, setRegistration] = useState<Registration>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const supported =
    'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator
  const blocked = supported && Notification.permission === 'denied'
  useEffect(() => {
    if (!supported || blocked) return
    let active = true
    load().then(
      (result) => {
        if (active) setRegistration(result)
      },
      (error) => {
        if (active) setError(errorText(error))
      },
    )
    return () => {
      active = false
    }
  }, [supported, blocked])

  async function toggle() {
    if (!registration || busy) return
    const { manager, publicKey, subscription } = registration
    setBusy(true)
    setError('')
    try {
      if (subscription) {
        await api('/push', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        })
        setRegistration({ ...registration, subscription: null })
        await subscription.unsubscribe()
      } else {
        if ((await Notification.requestPermission()) !== 'granted') {
          setError('Allow notifications to turn them on.')
          return
        }
        // A revoked device or a replaced server can leave an old subscription in the browser.
        const previous = await manager.getSubscription()
        await previous?.unsubscribe()
        const next = await manager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: publicKey,
        })
        await post('/push', next)
        setRegistration({ ...registration, subscription: next })
      }
    } catch (error) {
      setError(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <h3>Notifications</h3>
      {!supported ? (
        <p>This browser does not support push notifications.</p>
      ) : blocked ? (
        <p>Allow notifications in your browser settings.</p>
      ) : (
        <>
          <div className="device flex">
            <div>
              This device<small>Show a preview when a chat needs you.</small>
            </div>
            <button
              type="button"
              aria-label={
                registration?.subscription ? 'Turn off notifications' : 'Turn on notifications'
              }
              style={{ color: 'var(--action)', whiteSpace: 'nowrap', flexShrink: 0 }}
              onClick={toggle}
              disabled={!registration || busy}
            >
              {registration?.subscription ? 'Turn off' : 'Turn on'}
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </section>
  )
}
