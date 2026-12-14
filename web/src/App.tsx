import { Moon, Sun } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { Login, Settings } from './Account.tsx'
import { type Conversation, errorText, restore, type Session } from './api.ts'
import { Chat } from './Chat.tsx'
import { Inbox } from './Inbox.tsx'
import { Loading } from './Loading.tsx'
import { useLive } from './live.ts'
import { Outbox, useOutbox } from './Outbox.tsx'
import { applyTheme } from './theme.ts'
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
  const queue = useOutbox(session.id)
  const [selection, setSelection] = useState<Conversation>()
  const [theme, setTheme] = useState(() => localStorage.getItem('talaria.theme'))
  const [systemDark, setSystemDark] = useState(
    () => matchMedia('(prefers-color-scheme: dark)').matches,
  )
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const change = () => setSystemDark(media.matches)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])
  const dark = theme ? theme === 'dark' : systemDark
  const nextTheme = dark ? 'light' : 'dark'
  const themeSwitch = (
    <button
      type="button"
      aria-label={`Use ${nextTheme} theme`}
      title={`Use ${nextTheme} theme`}
      onClick={() => {
        localStorage.setItem('talaria.theme', nextTheme)
        applyTheme(nextTheme)
        setTheme(nextTheme)
      }}
    >
      {dark ? <Sun size={20} /> : <Moon size={20} />}
    </button>
  )
  const [settings, setSettings] = useState(false)
  const [visible, setVisible] = useState(!document.hidden)
  const pendingOpen = useRef<string | null>(null)
  const cancelOpen = useCallback(() => {
    pendingOpen.current = null
  }, [])
  const created = useEffectEvent(
    ({ data }: MessageEvent<{ messageId: string; chatId: string }>) => {
      if (data.messageId === pendingOpen.current) open(data.chatId)
    },
  )
  useLive(visible && !settings ? id : null)
  useEffect(() => {
    // Give a notification deep link the same Back destination as a list tap.
    if (route().id && !history.state?.fromList && history.length === 1) {
      const path = location.pathname
      history.replaceState({}, '', '/')
      history.pushState({ fromList: true }, '', path)
    }
    const channel = new BroadcastChannel('talaria-created')
    channel.onmessage = (event) => created(event)
    const pop = () => {
      cancelOpen()
      setRoute(route())
    }
    const change = () => {
      cancelOpen()
      setVisible(!document.hidden)
    }
    window.addEventListener('popstate', pop)
    window.addEventListener('offline', cancelOpen)
    document.addEventListener('visibilitychange', change)
    return () => {
      channel.close()
      window.removeEventListener('popstate', pop)
      window.removeEventListener('offline', cancelOpen)
      document.removeEventListener('visibilitychange', change)
    }
  }, [cancelOpen])
  function open(chat: string, messageId?: string, summary?: Conversation) {
    setSelection(summary)
    cancelOpen()
    const path = `/chat/${encodeURIComponent(chat)}`
    const state = { searching, messageId, fromList: !id || !!history.state?.fromList }
    if (id) history.replaceState(state, '', path)
    else history.pushState(state, '', path)
    setRoute(route())
  }
  function closeChat() {
    cancelOpen()
    if (!id) return
    if (history.state?.fromList) history.back()
    else {
      history.replaceState({ searching }, '', '/')
      setRoute(route())
    }
  }
  function search(active: boolean) {
    cancelOpen()
    if (id && window.matchMedia('(min-width: 880px)').matches) {
      history.replaceState({ ...history.state, searching: active }, '', location.href)
    } else if (active) history.pushState({ searching: true }, '', '/')
    else history.replaceState({}, '', '/')
    setRoute(route())
  }
  return (
    <>
      {!settings && children}
      <Outbox queue={queue} chatId={id} />
      <main className={id ? 'opened' : ''} onInputCapture={cancelOpen}>
        <Inbox
          themeSwitch={themeSwitch}
          device={session.id}
          selected={id}
          selectedMessage={messageId}
          open={open}
          closeChat={closeChat}
          searching={searching}
          search={search}
          openAfterSend={(messageId) => {
            pendingOpen.current = messageId
          }}
          settings={() => {
            cancelOpen()
            setSettings(true)
          }}
        />
        {id && (
          <Chat
            device={session.id}
            key={id}
            queue={queue}
            summary={selection?.id === id ? selection : undefined}
            id={id}
            messageId={messageId}
            close={closeChat}
            visible={visible && !settings}
          />
        )}
        {settings && (
          <Settings session={session} close={() => setSettings(false)}>
            {children}
            <div className="mobile-only preference flex">
              <span>Use {nextTheme} theme</span>
              {themeSwitch}
            </div>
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
    return error ? (
      <div className="empty">
        {error}
        <button type="button" onClick={() => location.reload()}>
          Retry
        </button>
      </div>
    ) : (
      <Loading label="Opening Talaria..." />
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
