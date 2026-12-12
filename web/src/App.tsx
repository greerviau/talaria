import { type ReactNode, useEffect, useState } from 'react'
import { Login, Settings } from './Account.tsx'
import { errorText, restore, type Session } from './api.ts'
import { Chat } from './Chat.tsx'
import { Inbox } from './Inbox.tsx'
import { useLive } from './live.ts'
import { Outbox } from './Outbox.tsx'
import './app.css'

function route() {
  const id = /^\/chat\/([^/]+)$/.exec(location.pathname)?.[1]
  return {
    id: id ? decodeURIComponent(id) : null,
    messageId: history.state?.messageId as string | undefined,
    searching: !!history.state?.searching,
  }
}

function Mailbox({ session, children }: { session: Session; children: ReactNode }) {
  const [{ id, messageId, searching }, setRoute] = useState(route)
  const [settings, setSettings] = useState(false)
  const [visible, setVisible] = useState(!document.hidden)
  useLive(visible && !settings ? id : null)
  useEffect(() => {
    // Give a notification deep link the same Back destination as a list tap.
    if (route().id && !history.state?.fromList && history.length === 1) {
      const path = location.pathname
      history.replaceState({}, '', '/')
      history.pushState({ fromList: true }, '', path)
    }
    const pop = () => setRoute(route())
    const change = () => setVisible(!document.hidden)
    window.addEventListener('popstate', pop)
    document.addEventListener('visibilitychange', change)
    return () => {
      window.removeEventListener('popstate', pop)
      document.removeEventListener('visibilitychange', change)
    }
  }, [])
  function open(chat: string, messageId?: string) {
    const path = `/chat/${encodeURIComponent(chat)}`
    const state = { searching, messageId, fromList: !id || !!history.state?.fromList }
    if (id) history.replaceState(state, '', path)
    else history.pushState(state, '', path)
    setRoute(route())
  }
  function closeChat() {
    if (!id) return
    if (history.state?.fromList) history.back()
    else {
      history.replaceState({ searching }, '', '/')
      setRoute(route())
    }
  }
  function search(active: boolean) {
    if (active) history.pushState({ searching: true }, '', '/')
    else history.replaceState({}, '', '/')
    setRoute(route())
  }
  return (
    <>
      {!settings && children}
      <Outbox device={session.id} />
      <main className={id ? 'opened' : ''}>
        <Inbox
          device={session.id}
          selected={id}
          open={open}
          closeChat={closeChat}
          searching={searching}
          search={search}
          settings={() => setSettings(true)}
        />
        {id ? (
          <Chat
            device={session.id}
            key={id}
            id={id}
            messageId={messageId}
            close={closeChat}
            visible={visible && !settings}
          />
        ) : (
          <section className="detail">
            <p className="empty">Open a conversation to read it here.</p>
          </section>
        )}
        {settings && (
          <Settings session={session} close={() => setSettings(false)}>
            {children}
          </Settings>
        )}
      </main>
    </>
  )
}

export function App() {
  const [session, setSession] = useState<Session | null>()
  const [error, setError] = useState('')
  const [update, setUpdate] = useState(false)
  const [installFailed, setInstallFailed] = useState(false)
  useEffect(() => {
    const logout = () => setSession(null)
    window.addEventListener('signed-out', logout)
    const channel = new BroadcastChannel('talaria')
    channel.onmessage = (event) => {
      if (event.data === 'signed-out') logout()
    }
    const updated = () => setUpdate(true)
    const failed = () => setInstallFailed(true)
    window.addEventListener('app-update', updated)
    window.addEventListener('install-failed', failed)
    restore()
      .then(setSession)
      .catch((error) => setError(errorText(error)))
    return () => {
      channel.close()
      window.removeEventListener('signed-out', logout)
      window.removeEventListener('app-update', updated)
      window.removeEventListener('install-failed', failed)
    }
  }, [])
  if (session === undefined)
    return (
      error && (
        <div className="empty">
          {error}
          <button type="button" onClick={() => location.reload()}>
            Retry
          </button>
        </div>
      )
    )
  const notice = (update || installFailed) && (
    <div className="notice">
      {update ? 'Update available' : 'Offline installation failed'}
      <button type="button" onClick={() => location.reload()}>
        Reload
      </button>
    </div>
  )
  return session ? (
    <Mailbox session={session}>{notice}</Mailbox>
  ) : (
    <>
      {notice}
      <Login onLogin={setSession} />
    </>
  )
}
