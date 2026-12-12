import { useEffect, useState } from 'react'
import { Login, Settings } from './Account.tsx'
import { api, errorText, type Session } from './api.ts'
import { Chat } from './Chat.tsx'
import { Inbox } from './Inbox.tsx'
import { useLive } from './live.ts'
import './app.css'

function route() {
  const id = /^\/chat\/([^/]+)$/.exec(location.pathname)?.[1]
  return {
    id: id ? decodeURIComponent(id) : null,
    messageId: history.state?.messageId as string | undefined,
    searching: !!history.state?.searching,
  }
}

function Mailbox({ session }: { session: Session }) {
  const [{ id, messageId, searching }, setRoute] = useState(route)
  const [settings, setSettings] = useState(false)
  const [visible, setVisible] = useState(!document.hidden)
  useLive(visible && !settings ? id : null)
  useEffect(() => {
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
    <main className={id ? 'opened' : ''}>
      <Inbox
        selected={id}
        open={open}
        closeChat={closeChat}
        searching={searching}
        search={search}
        settings={() => setSettings(true)}
      />
      {id ? (
        <Chat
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
      {settings && <Settings session={session} close={() => setSettings(false)} />}
    </main>
  )
}

export function App() {
  const [session, setSession] = useState<Session | null>()
  const [error, setError] = useState('')
  useEffect(() => {
    const logout = () => setSession(null)
    window.addEventListener('signed-out', logout)
    api<Session>('/session')
      .then(setSession)
      .catch((error) => setError(errorText(error)))
    return () => window.removeEventListener('signed-out', logout)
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
  return session ? <Mailbox session={session} /> : <Login onLogin={setSession} />
}
