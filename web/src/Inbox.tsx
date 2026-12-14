import {
  ArrowLeft,
  Check,
  CircleAlert,
  CircleStop,
  Clock,
  Settings as Gear,
  Loader,
  MessageCircleQuestionMark,
  Reply,
  Search,
  ShieldAlert,
  SquarePen,
} from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { opensNewConversations, Wordmark } from './Account.tsx'
import { type Conversation, errorText, type Hit } from './api.ts'
import { Composer } from './Composer.tsx'
import { Loading } from './Loading.tsx'
import { useResource } from './live.ts'

const states = { inbox: 'Inbox', working: 'Working', done: 'Done' }
type View = keyof typeof states
const empty = {
  inbox: 'No conversations need you. Start a new conversation.',
  working: 'Nothing running. Send a message to start a conversation.',
  done: 'Mark a conversation Done to keep it here.',
}
const reasons = {
  reply: [Reply, 'New reply'],
  approval: [ShieldAlert, 'Approval needed'],
  clarify: [MessageCircleQuestionMark, 'Question'],
  failure: [CircleAlert, 'Run failed'],
  scheduled: [Clock, 'Scheduled'],
  stopped: [CircleStop, 'Stopped'],
  working: [Loader, 'Working'],
  done: [Check, 'Done'],
} as const

export function dayLabel(date: number) {
  const time = new Date(date)
  const today = new Date()
  if (time.toDateString() === today.toDateString()) return 'Today'
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  if (time.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return time.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: time.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  })
}

export function Time({ date, relative }: { date: number; relative?: boolean }) {
  const time = new Date(date)
  const day = dayLabel(date)
  const label =
    !relative || day === 'Today'
      ? time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : day
  return (
    <time dateTime={time.toISOString()} title={time.toLocaleString()}>
      {label}
    </time>
  )
}

export function Highlight({
  text,
  query,
  excerpt,
}: {
  text: string
  query?: string
  excerpt?: boolean
}) {
  if (!query) return text
  const tokens = /[\p{L}\p{M}\p{N}]+/gu
  const fold = (word: string) => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const words = new Set(query.match(tokens)?.map(fold))
  const parts = []
  let start = 0
  let end = excerpt ? 160 : text.length
  let offset = 0
  for (const match of text.matchAll(tokens)) {
    if (parts.length && match.index >= end) break
    if (!words.has(fold(match[0]))) continue
    if (!parts.length && excerpt) {
      start = Math.max(0, match.index - 40)
      offset = start
      end = start + 160
    }
    parts.push(text.slice(offset, match.index), <mark key={match.index}>{match[0]}</mark>)
    offset = match.index + match[0].length
    end = Math.max(end, offset)
  }
  return (
    <>
      {start > 0 && '...'}
      {parts}
      {text.slice(offset, end)}
      {end < text.length && '...'}
    </>
  )
}

function replyPreview(text: string) {
  const snippet = text.trim()
  if (/^(```|~~~)/.test(snippet)) return 'Code'
  if (/^\|.*\|/.test(snippet)) return 'Table'
  return snippet
    .split(/\n\s*(?:\||```|~~~)/, 1)[0]
    ?.replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
}

type Selection = {
  selected: string | null
  selectedMessage?: string
  open: (id: string, messageId?: string, summary?: Conversation) => void
}
export function Row({
  chat,
  hit,
  query,
  selected,
  selectedMessage,
  open,
}: Selection & {
  chat: Conversation
  hit?: Hit
  query?: string
}) {
  const current = selected === chat.id && (!hit || selectedMessage === hit.messageId)
  const row = useRef<HTMLButtonElement>(null)
  const wasCurrent = useRef(false)
  useEffect(() => {
    if (wasCurrent.current && !selected && document.activeElement === document.body)
      row.current?.focus()
    wasCurrent.current = current
  }, [current, selected])
  const reason = chat.state === 'inbox' ? chat.reason : chat.state
  const [Icon, label] = reasons[reason]
  const preview = chat.reason === 'reply' ? replyPreview(chat.snippet) : chat.snippet
  return (
    <button
      type="button"
      className={`row ${reason} ${chat.unread ? 'unread' : ''} ${current ? 'selected' : ''}`}
      ref={row}
      aria-current={current ? 'true' : undefined}
      onClick={() => open(chat.id, hit?.messageId, chat)}
    >
      <span className="glyph">
        <Icon size={18} />
      </span>
      <span className="subject">
        <strong>
          <Highlight text={chat.title} query={query} />
        </strong>
        {chat.unread && <span className="dot" role="img" aria-label="Unread" />}
        <Time date={chat.lastActivity} relative />
      </span>
      {(hit || preview?.trim() !== chat.title.trim()) && (
        <span className="snippet">
          <Highlight text={hit?.text ?? preview ?? ''} query={query} excerpt />
        </span>
      )}
      <span className="reason">
        {hit ? states[chat.state] : reason === 'reply' && !chat.unread ? 'Reply' : label}
      </span>
    </button>
  )
}

type InboxProps = Selection & {
  themeSwitch: ReactNode
  device: string
  settings: () => void
  openAfterSend: (messageId: string) => void
  closeChat: () => void
  searching: boolean
  search: (value: boolean) => void
}
export function Inbox({
  themeSwitch,
  device,
  settings,
  openAfterSend,
  closeChat,
  searching,
  search,
  ...selection
}: InboxProps) {
  const newMessage = useRef<HTMLTextAreaElement>(null)
  const focusNew = useRef(false)
  useEffect(() => {
    if (!selection.selected && focusNew.current) {
      if (searching) return search(false)
      focusNew.current = false
      newMessage.current?.focus()
    }
  }, [selection.selected, searching, search])
  const [view, setView] = useState<View>('inbox')
  const [query, setQuery] = useState('')
  const [term, setTerm] = useState('')
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (searching) field.current?.focus()
  }, [searching])
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(query.trim()), 150)
    return () => window.clearTimeout(timer)
  }, [query])
  const list = useResource<Conversation[]>('/chats')
  const hits = useResource<Hit[]>(
    searching && term ? `/search?q=${encodeURIComponent(term)}` : null,
  )
  const chats = list.value?.filter((chat) => chat.state === view)
  return (
    <div className="side">
      <aside className="mailbox" aria-label="Mailbox">
        {searching ? (
          <>
            <div className="search">
              <div className="flex">
                <button type="button" aria-label="Back" onClick={() => search(false)}>
                  <ArrowLeft size={22} />
                </button>
                <label htmlFor="query">Search all conversations</label>
              </div>
              <div className="bar">
                <Search size={22} />
                <input
                  type="search"
                  id="query"
                  ref={field}
                  autoComplete="off"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            </div>
            <div className="scroll results">
              {!term && <p className="empty">Search messages across Inbox, Working and Done.</p>}
              {term && !hits.value && hits.error === undefined && <Loading label="Searching..." />}
              {hits.error !== undefined && (
                <p className="empty" role="alert">
                  {errorText(hits.error)}
                </p>
              )}
              {hits.value?.map((hit) => (
                <Row
                  key={`${hit.chat.id}/${hit.messageId}`}
                  chat={hit.chat}
                  hit={hit}
                  query={term}
                  {...selection}
                />
              ))}
              {hits.value?.length === 0 && (
                <p className="empty" aria-live="polite">
                  No matches. Try another word.
                </p>
              )}
            </div>
          </>
        ) : (
          <>
            <header className="top">
              <h1>
                <Wordmark />
              </h1>
              <button
                type="button"
                aria-label="Search conversations"
                title="Search conversations"
                onClick={() => search(true)}
              >
                <Search size={22} />
              </button>
              <button
                type="button"
                className="mobile-only"
                aria-label="Settings"
                title="Settings"
                onClick={settings}
              >
                <Gear size={20} />
              </button>
            </header>
            <button
              className="new-topic desktop-only"
              type="button"
              onClick={() => {
                if (!selection.selected) return newMessage.current?.focus()
                focusNew.current = true
                closeChat()
              }}
            >
              <SquarePen size={18} /> New conversation
            </button>
            <nav className="tabs" aria-label="Conversations">
              {(Object.keys(states) as View[]).map((state) => (
                <button
                  key={state}
                  type="button"
                  aria-pressed={view === state}
                  onClick={() => {
                    setView(state)
                    if (!window.matchMedia('(min-width: 880px)').matches) closeChat()
                  }}
                >
                  {states[state]}
                  {state !== 'done' && list.value?.some((chat) => chat.state === state) && (
                    <span className="count">
                      {list.value?.filter((chat) => chat.state === state).length ?? 0}
                    </span>
                  )}
                </button>
              ))}
            </nav>
            <div className="scroll" key={view}>
              {!chats && list.error === undefined && <Loading label="Loading conversations..." />}
              {list.error !== undefined && (
                <p className="empty" role="alert">
                  {errorText(list.error)}
                </p>
              )}
              {chats?.map((chat) => (
                <Row key={chat.id} chat={chat} {...selection} />
              ))}
              {chats?.length === 0 && (
                <p className="empty" aria-live="polite">
                  {empty[view]}
                </p>
              )}
            </div>
          </>
        )}
        <footer className="desktop-only">
          <button type="button" onClick={settings}>
            <Gear size={20} /> Settings
          </button>
          {themeSwitch}
        </footer>
      </aside>
      <section className="welcome" hidden={!!selection.selected}>
        <div className="desktop-only">
          <span className="mark" aria-hidden="true" />
          <h1>{searching ? 'Search conversations' : 'Message Hermes'}</h1>
          {searching && <p>Select a result to read the message in context.</p>}
        </div>
        <div hidden={searching}>
          <Composer
            newMessage={newMessage}
            device={device}
            onSending={(messageId) => {
              if (navigator.onLine && !document.hidden && opensNewConversations())
                openAfterSend(messageId)
            }}
            onSent={() => {
              setView('inbox')
              if (!navigator.onLine || !opensNewConversations()) closeChat()
            }}
          />
        </div>
      </section>
    </div>
  )
}
