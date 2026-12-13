import { X } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { ActionDialog, dismiss } from './ActionDialog.tsx'
import { api, type Device, errorText, post, refresh, type Session, signOut } from './api.ts'
import { useResource } from './live.ts'
import { Notifications } from './Notifications.tsx'
import { changeDevice } from './storage.ts'
import { Updates } from './Updates.tsx'

export function Wordmark() {
  return <span className="wordmark" role="img" aria-label="Talaria" />
}

export function Login({ onLogin }: { onLogin: (session: Session) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const name = /Android/i.test(navigator.userAgent)
    ? 'Android'
    : /Macintosh/i.test(navigator.userAgent)
      ? 'Mac'
      : 'Browser'
  return (
    <main className="login">
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          if (busy) return
          setBusy(true)
          const form = new FormData(event.currentTarget)
          try {
            const worker = await navigator.serviceWorker?.getRegistration().catch(() => undefined)
            const subscription = await worker?.pushManager?.getSubscription().catch(() => null)
            const session = await post<Session>('/login', {
              ...Object.fromEntries(form),
              pushEndpoint: subscription?.endpoint,
            })
            await changeDevice(session)
            onLogin(session)
          } catch (error) {
            setError(errorText(error))
            setBusy(false)
          }
        }}
      >
        <Wordmark />
        <label>
          Password
          <input type="password" autoComplete="current-password" name="password" required />
        </label>
        <label>
          Device name
          <input name="name" autoComplete="off" defaultValue={name} required />
        </label>
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Signing in...' : 'Sign in'}
        </button>
      </form>
    </main>
  )
}

const openNewKey = 'talaria.openNewConversations'

export function opensNewConversations() {
  return localStorage.getItem(openNewKey) !== 'false'
}

export function Settings({
  session,
  close,
  children,
}: {
  session: Session
  close: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [revoking, setRevoking] = useState<Session>()
  const devices = useResource<Device[]>('/devices')
  const signingOut = revoking?.id === session.id
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  async function revoke(device: Session) {
    if (device.id === session.id) {
      await post('/logout')
      await signOut()
    } else {
      await api(`/devices/${encodeURIComponent(device.id)}`, { method: 'DELETE' })
      refresh()
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="settings"
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        void dismiss(event.currentTarget)
      }}
      onClose={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <header className="flex">
        <h2 id="settings">Settings</h2>
        <button type="button" aria-label="Close" onClick={() => void dismiss(dialog.current)}>
          <X />
        </button>
      </header>
      {children}
      <Updates />
      <h3>Conversations</h3>
      <label className="device flex preference">
        <span>
          Open new conversations after sending
          <small>Turn off to stay in the inbox on this device.</small>
        </span>
        <input
          type="checkbox"
          defaultChecked={opensNewConversations()}
          onChange={(event) => localStorage.setItem(openNewKey, String(event.target.checked))}
        />
      </label>
      <Notifications />
      <h3>Devices</h3>
      {devices.value?.map((device) => (
        <div className="device flex" key={device.id}>
          <div>
            {device.name}
            <small>
              {device.id === session.id
                ? 'This device'
                : new Date(device.lastSeen).toLocaleString()}
            </small>
          </div>
          {device.id !== session.id && (
            <button type="button" onClick={() => setRevoking(device)}>
              Revoke
            </button>
          )}
        </div>
      ))}
      {devices.error !== undefined && <p role="alert">{errorText(devices.error)}</p>}
      <button type="button" className="outline" onClick={() => setRevoking(session)}>
        Sign out
      </button>
      {revoking && (
        <ActionDialog
          title={signingOut ? 'Sign out?' : 'Revoke access?'}
          description={
            signingOut
              ? 'Signing out deletes all drafts and queued messages on this device.'
              : `${revoking.name} will need to sign in again.`
          }
          action={signingOut ? 'Sign out' : 'Revoke'}
          cancel={() => setRevoking(undefined)}
          submit={() => revoke(revoking)}
        />
      )}
    </dialog>
  )
}
