import { ArrowLeft, Check, Ellipsis, FileText, Loader, Reply } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api, chatPath, type Detail, errorText, type Message, post, refresh } from './api.ts'
import { Composer } from './Composer.tsx'
import { Time } from './Inbox.tsx'
import { useResource } from './live.ts'
import { Prompt } from './Prompt.tsx'

const plugins = [remarkGfm]
const components = {
  table: ({ children }: { children?: React.ReactNode }) => (
    <div className="table-wrap">
      <table>{children}</table>
    </div>
  ),
  // Inline images in untrusted Markdown must never make requests on their own.
  img: ({ alt }: { alt?: string }) => <span>{alt}</span>,
  a: ({ href, children }: { href?: string; children?: React.ReactNode }) => (
    <a href={href} rel="noreferrer" target="_blank">
      {children}
    </a>
  ),
}

const MarkdownText = memo(function MarkdownText({ text }: { text: string }) {
  return (
    <Markdown remarkPlugins={plugins} components={components}>
      {text}
    </Markdown>
  )
})

export function Files({ files }: Pick<Message, 'files'>) {
  return files.map((file) => {
    const url = `/api/files/${encodeURIComponent(file.id)}`
    return (
      <a key={file.id} className="file" href={url} download={file.name}>
        {/^image\/(jpeg|png|gif|webp|avif)$/.test(file.mime) ? (
          <img src={url} alt="" />
        ) : (
          <FileText size={22} />
        )}
        {file.name}
        <span>{file.size < 1024 ? `${file.size} B` : `${Math.ceil(file.size / 1024)} KB`}</span>
      </a>
    )
  })
}

function Avatar({ name, src, choose }: { name: string; src?: string; choose: () => void }) {
  const [failed, setFailed] = useState<string>()
  return (
    <button
      type="button"
      className="change-photo"
      aria-label={`Change ${name} photo`}
      onClick={choose}
    >
      <span className="avatar">
        {Array.from(name.trim())[0]?.toUpperCase()}
        {src && failed !== src && <img alt="" src={src} onError={() => setFailed(src)} />}
      </span>
    </button>
  )
}

function Transcript({
  chat,
  messageId,
  follow,
  fail,
}: {
  chat: Detail
  messageId?: string
  follow: React.RefObject<boolean>
  fail: (error: string) => void
}) {
  const scroll = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const target = useRef<HTMLDivElement>(null)
  const photo = useRef<HTMLInputElement>(null)
  const [revision, setRevision] = useState(0)
  const photoPath = `/agents/${encodeURIComponent(chat.agentId)}/photo`
  useLayoutEffect(() => {
    const box = scroll.current
    if (!box || !content.current) return
    if (messageId && target.current) {
      follow.current = false
      target.current.scrollIntoView({ block: 'center' })
    } else {
      follow.current = true
    }
    const resize = new ResizeObserver(() => {
      if (follow.current) box.scrollTop = box.scrollHeight
    })
    resize.observe(box)
    resize.observe(content.current)
    return () => resize.disconnect()
  }, [messageId, follow])
  return (
    <div
      ref={scroll}
      className="scroll chat"
      onScroll={(event) => {
        const box = event.currentTarget
        follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40
      }}
    >
      <div className="transcript" ref={content}>
        <input
          ref={photo}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          hidden
          onChange={async (event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            try {
              await api(photoPath, { method: 'PUT', body: file })
              setRevision((value) => value + 1)
              refresh()
            } catch (error) {
              fail(errorText(error))
            }
          }}
        />
        {chat.messages.map((message) => {
          const match = messageId === message.id
          const owner = message.author === 'owner'
          const agent = message.author === 'agent'
          const streaming = agent && chat.state === 'working' && message === chat.messages.at(-1)
          return (
            <div
              key={message.id}
              ref={match ? target : null}
              className={`${message.author} ${match ? 'match' : ''}`}
            >
              {owner ? (
                <div className="you">
                  {message.text}
                  <Files files={message.files} />
                  <Time date={message.created} />
                </div>
              ) : (
                <>
                  {agent && (
                    <div className="by">
                      <Avatar
                        name={chat.agentName}
                        src={chat.hasPhoto ? `/api${photoPath}?v=${revision}` : undefined}
                        choose={() => photo.current?.click()}
                      />
                      {chat.agentName} <Time date={message.created} />
                    </div>
                  )}
                  <div className={streaming ? 'streaming' : undefined}>
                    <MarkdownText text={message.text} />
                  </div>
                  <Files files={message.files} />
                </>
              )}
            </div>
          )
        })}
        {chat.state === 'working' && chat.messages.at(-1)?.author === 'owner' && (
          <p className="by working" aria-live="polite">
            <Loader size={18} aria-hidden="true" />
            {chat.agentName} is working
          </p>
        )}
        {chat.prompts.map((prompt) => (
          <Prompt key={prompt.requestId} chatId={chat.id} prompt={prompt} />
        ))}
      </div>
    </div>
  )
}

type ChatProps = {
  device: string
  id: string
  messageId?: string
  close: () => void
  visible: boolean
}

export function Chat({ device, id, messageId, close, visible }: ChatProps) {
  const path = chatPath(id)
  const { value: chat, error } = useResource<Detail>(path)
  const [failure, fail] = useState('')
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    back.current?.focus()
  }, [])
  const trigger = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState(false)
  const follow = useRef(true)
  useEffect(() => {
    if (!visible || !chat?.unread) return
    function mark() {
      if (navigator.onLine)
        void post(`${path}/read`)
          .then(refresh)
          .catch(() => {})
    }
    mark()
    window.addEventListener('online', mark)
    return () => window.removeEventListener('online', mark)
  }, [path, chat?.unread, visible])
  async function act(action: 'stop' | 'done' | 'reopen' | 'rename' | 'delete') {
    if (menu) trigger.current?.focus()
    setMenu(false)
    const title =
      action === 'rename' ? prompt('Conversation title', chat?.title)?.trim() : undefined
    if (action === 'rename' && !title) return
    if (action === 'delete' && !confirm('Delete conversation?')) return
    try {
      await post(`${path}/${action}`, { title })
      fail('')
      if (action !== 'rename' && action !== 'stop') close()
    } catch (error) {
      fail(errorText(error))
    } finally {
      refresh()
    }
  }
  const waiting = !!chat?.prompts.length
  const working = waiting || chat?.active || chat?.state === 'working'
  const done = chat?.state === 'done'
  return (
    <section className="detail" aria-label="Conversation">
      <header className="heading">
        <button type="button" ref={back} className="back" aria-label="Back" onClick={close}>
          <ArrowLeft size={22} />
        </button>
        <h1>
          {chat?.title ??
            (error === undefined ? 'Loading conversation...' : 'Conversation unavailable')}
        </h1>
        {chat && !working && (
          <button type="button" className="finish" onClick={() => act(done ? 'reopen' : 'done')}>
            {done ? (
              <>
                <Reply size={18} />
                Reopen
              </>
            ) : (
              <>
                <Check size={18} />
                Done
              </>
            )}
          </button>
        )}
        {chat && (
          <fieldset
            className="actions"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setMenu(false)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setMenu(false)
                trigger.current?.focus()
              }
            }}
          >
            <button
              type="button"
              ref={trigger}
              aria-label="Conversation actions"
              title="Conversation actions"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              <Ellipsis />
            </button>
            {menu && (
              <div className="menu">
                <button type="button" onClick={() => act('rename')}>
                  Rename
                </button>
                <button type="button" onClick={() => act('delete')}>
                  Delete
                </button>
              </div>
            )}
          </fieldset>
        )}
      </header>
      {(failure || error !== undefined) && (
        <p className="empty" role="alert">
          {failure || errorText(error)}
        </p>
      )}
      {chat && (
        <>
          <Transcript chat={chat} messageId={messageId} follow={follow} fail={fail} />
          <Composer
            device={device}
            waiting={waiting}
            chatId={id}
            agent={chat.agentName}
            onStop={working ? () => act('stop') : undefined}
            onSent={() => {
              follow.current = true
            }}
          />
        </>
      )}
    </section>
  )
}
