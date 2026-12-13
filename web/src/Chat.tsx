import { ArchiveRestore, ArrowLeft, Check, Copy, Download, Ellipsis, FileText } from 'lucide-react'
import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ActionDialog } from './ActionDialog.tsx'
import {
  api,
  type Conversation,
  chatPath,
  type Detail,
  errorText,
  type Message,
  type Outgoing,
  post,
  refresh,
} from './api.ts'
import { Composer } from './Composer.tsx'
import { ImagePreview, isImage } from './ImagePreview.tsx'
import { dayLabel, Time } from './Inbox.tsx'
import { Loading } from './Loading.tsx'
import { useResource } from './live.ts'
import type { Queue } from './Outbox.tsx'
import { Prompt } from './Prompt.tsx'

const plugins = [remarkGfm]
function CodeBlock({ children }: { children?: React.ReactNode }) {
  const code = useRef<HTMLPreElement>(null)
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(''), 2000)
    return () => window.clearTimeout(timer)
  }, [feedback])
  return (
    <div className="code-block">
      <pre ref={code}>{children}</pre>
      <button
        type="button"
        aria-label="Copy code"
        title="Copy code"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(code.current?.textContent ?? '')
            setFeedback('Copied')
          } catch {
            setFeedback('Copy failed')
          }
        }}
      >
        {feedback === 'Copied' ? <Check size={18} /> : <Copy size={18} />}
      </button>
      <span aria-live="polite">{feedback}</span>
    </div>
  )
}

const components = {
  pre: CodeBlock,
  table: ({ children }: { children?: React.ReactNode }) => (
    <section className="table-wrap" aria-label="Message table">
      <table>{children}</table>
    </section>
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

function SentTime({ date }: { date: number }) {
  return (
    <div className="sent">
      <Time date={date} />
      <Check size={15} aria-label="Sent" role="img" />
    </div>
  )
}

export function Files({
  files,
  sentAt,
  local,
}: Pick<Message, 'files'> & { sentAt?: number; local?: Outgoing['files'] }) {
  return files.map((file, index) => {
    const upload = local?.[index]
    const url = `/api/files/${encodeURIComponent(file.id)}`
    const image = isImage(file.mime)
    return (
      <Fragment key={file.id}>
        {image && (
          <ImagePreview
            url={url}
            name={file.name}
            initialUrl={
              upload && isImage(upload.mime)
                ? `data:${upload.mime};base64,${upload.data}`
                : undefined
            }
          />
        )}
        <div className={image ? 'image-info' : 'file-info'}>
          <a className="file" href={url} download={file.name} aria-label={`Download ${file.name}`}>
            {image ? <Download size={18} /> : <FileText size={22} />}
            <b title={file.name}>{file.name}</b>
            <span>
              {file.size < 1024
                ? `${file.size} B`
                : file.size < 1024 * 1024
                  ? `${Math.ceil(file.size / 1024)} KB`
                  : `${(file.size / 1024 / 1024).toFixed(1)} MB`}
            </span>
          </a>
          {sentAt !== undefined && file === files.at(-1) && <SentTime date={sentAt} />}
        </div>
      </Fragment>
    )
  })
}

function Avatar({ name, src }: { name: string; src?: string }) {
  const [failed, setFailed] = useState<string>()
  return (
    <span className="avatar" aria-hidden="true">
      {Array.from(name.trim())[0]?.toUpperCase()}
      {src && failed !== src && <img alt="" src={src} onError={() => setFailed(src)} />}
    </span>
  )
}

function Transcript({
  queue,
  chat,
  messageId,
  follow,
  photoUrl,
}: {
  queue: Queue
  chat: Detail
  messageId?: string
  follow: React.RefObject<boolean>
  photoUrl?: string
}) {
  // A successful POST removes the outbox record before the refreshed transcript can arrive.
  const [pending, setPending] = useState<Queue['entries']>([])
  useLayoutEffect(() => {
    setPending((previous) => {
      const items = new Map(
        previous
          .filter(({ entry }) => !entry.error)
          .map((item) => [`owner:${item.entry.message.id}`, item]),
      )
      for (const item of queue.entries) {
        if (item.entry.message.chatId === chat.id) items.set(`owner:${item.entry.message.id}`, item)
      }
      if (!items.size && !previous.length) return previous
      for (const message of chat.messages) {
        items.delete(message.id)
      }
      return Array.from(items.values())
    })
  }, [queue.entries, chat.id, chat.messages])
  const [historyLength] = useState(chat.messages.length)
  const [behind, setBehind] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const target = useRef<HTMLDivElement>(null)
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
    <div className="history">
      <div
        ref={scroll}
        tabIndex={-1}
        className="scroll chat"
        onScroll={(event) => {
          const box = event.currentTarget
          follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40
          setBehind(!follow.current)
        }}
      >
        <div className="transcript" ref={content}>
          {chat.messages.map((message, index) => {
            const previous = chat.messages[index - 1]
            const newDay =
              !previous ||
              new Date(previous.created).toDateString() !== new Date(message.created).toDateString()
            const match = messageId === message.id
            const owner = message.author === 'owner'
            const agent = message.author === 'agent'
            const streaming = agent && chat.state === 'working' && message === chat.messages.at(-1)
            return (
              <Fragment key={message.id}>
                {newDay && <div className="day">{dayLabel(message.created)}</div>}
                <div
                  ref={match ? target : null}
                  className={`${message.author} ${index >= historyLength ? 'arrival' : ''} ${match ? 'match' : ''}`}
                >
                  {owner ? (
                    <div className="you">
                      <span className="sr-only">You</span>
                      {message.text && <span>{message.text}</span>}
                      <Files
                        files={message.files}
                        sentAt={message.created}
                        local={
                          message.files.length
                            ? pending.find(
                                ({ entry }) => `owner:${entry.message.id}` === message.id,
                              )?.entry.message.files
                            : undefined
                        }
                      />
                      {!message.files.length && <SentTime date={message.created} />}
                    </div>
                  ) : (
                    <>
                      {agent && (
                        <div className="by">
                          <Avatar name={chat.agentName} src={photoUrl} />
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
              </Fragment>
            )
          })}
          {pending.map(({ entry: { message, error } }) => (
            <div className={error ? 'owner pending failed' : 'owner pending'} key={message.id}>
              <div className="you">
                <span className="sr-only">You</span>
                {message.text && <span>{message.text}</span>}
                {message.files.map((file, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: Queued attachments are immutable and may have duplicate names.
                  <Fragment key={index}>
                    {isImage(file.mime) && (
                      <div className="picture">
                        <img alt={file.name} src={`data:${file.mime};base64,${file.data}`} />
                      </div>
                    )}
                    <div className={isImage(file.mime) ? 'image-info' : 'file-info'}>
                      <div className="file">
                        <FileText size={18} />
                        <b>{file.name}</b>
                      </div>
                      {file === message.files.at(-1) && (
                        <div className="delivery">
                          {error ? 'Failed' : queue.offline ? 'Queued' : 'Sending'}
                        </div>
                      )}
                    </div>
                  </Fragment>
                ))}
                {!message.files.length && (
                  <div className="delivery" aria-live="polite">
                    {error ? 'Failed' : queue.offline ? 'Queued' : 'Sending'}
                  </div>
                )}
              </div>
            </div>
          ))}
          {chat.state === 'working' && chat.messages.at(-1)?.author === 'owner' && (
            <div className="working">
              <div className="by">
                <Avatar name={chat.agentName} src={photoUrl} />
                {chat.agentName}
                <span className="sr-only"> is working</span>
              </div>
              <div className="thinking" aria-hidden="true">
                Working
                <span className="activity" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
              </div>
            </div>
          )}
          {chat.prompts.map((prompt) => (
            <Prompt
              key={prompt.requestId}
              chatId={chat.id}
              prompt={prompt}
              agent={chat.agentName}
            />
          ))}
        </div>
      </div>
      {behind && (
        <button
          type="button"
          className="latest outline"
          onClick={() => {
            const box = scroll.current
            if (box) {
              box.scrollTop = box.scrollHeight
              box.focus({ preventScroll: true })
            }
          }}
        >
          Latest
        </button>
      )}
    </div>
  )
}

type ChatProps = {
  queue: Queue
  summary?: Conversation
  device: string
  id: string
  messageId?: string
  close: () => void
  visible: boolean
}

export function Chat({ queue, summary, device, id, messageId, close, visible }: ChatProps) {
  const path = chatPath(id)
  const { value: chat, error } = useResource<Detail>(path)
  const photo = useRef<HTMLInputElement>(null)
  const [revision, setRevision] = useState(0)
  const photoPath = `/agents/${encodeURIComponent(chat?.agentId ?? '')}/photo`
  const [failure, fail] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (back.current?.offsetWidth) back.current.focus()
    else heading.current?.focus()
  }, [])
  const trigger = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState(false)
  const [dialog, setDialog] = useState<'rename' | 'delete'>()
  const firstAction = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!menu) return
    firstAction.current?.focus()
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !trigger.current?.parentElement?.contains(event.target))
        setMenu(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [menu])
  function request(action: 'rename' | 'delete') {
    trigger.current?.focus()
    setMenu(false)
    setDialog(action)
  }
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
  async function act(action: 'stop' | 'done' | 'reopen' | 'rename' | 'delete', title?: string) {
    try {
      await post(`${path}/${action}`, { title })
      fail('')
      if (action === 'done' || action === 'reopen') close()
    } catch (error) {
      if (action === 'rename' || action === 'delete') throw error
      fail(errorText(error))
    } finally {
      refresh()
    }
  }
  const waiting = !!chat?.prompts.length
  const working = waiting || chat?.active || chat?.state === 'working'
  const loading = !chat && error === undefined
  const done = (chat ?? summary)?.state === 'done'
  return (
    <section className="detail" aria-label="Conversation" aria-busy={loading}>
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
      <header className="heading">
        <button type="button" ref={back} className="back" aria-label="Back" onClick={close}>
          <ArrowLeft size={22} />
        </button>
        <h1 title={chat?.title} ref={heading} tabIndex={-1}>
          {chat?.title ??
            (error === undefined
              ? (summary?.title ?? 'Loading conversation...')
              : 'Conversation unavailable')}
        </h1>
        {(chat || loading) && !waiting && (
          <button
            type="button"
            className="finish"
            disabled={loading || working}
            title={done ? 'Reopen' : 'Mark done'}
            aria-label={done ? 'Reopen' : 'Mark done'}
            onClick={() => act(done ? 'reopen' : 'done')}
          >
            {done ? (
              <>
                <ArchiveRestore size={18} />
                <span>Reopen</span>
              </>
            ) : (
              <>
                <Check size={18} />
                <span className="long-action">Mark done</span>
                <span className="short-action">Done</span>
              </>
            )}
          </button>
        )}
        {(chat || loading) && (
          <fieldset
            disabled={loading}
            className="actions"
            aria-label="Conversation controls"
            onBlur={(event) => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
                setMenu(false)
            }}
            onKeyDown={(event) => {
              if (menu && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                event.preventDefault()
                const items =
                  event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=menuitem]')
                if (event.key === 'Home') return items[0]?.focus()
                if (event.key === 'End') return items[items.length - 1]?.focus()
                const index = Array.from(items).indexOf(document.activeElement as HTMLButtonElement)
                items[
                  (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
                ]?.focus()
              }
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
              aria-haspopup="menu"
              onClick={() => setMenu(!menu)}
            >
              <Ellipsis />
            </button>
            {menu && chat && (
              <div className="menu" role="menu" aria-label="Conversation actions">
                <button
                  ref={firstAction}
                  role="menuitem"
                  tabIndex={-1}
                  type="button"
                  onClick={() => request('rename')}
                >
                  Rename
                </button>
                <button
                  role="menuitem"
                  tabIndex={-1}
                  type="button"
                  onClick={() => {
                    trigger.current?.focus()
                    setMenu(false)
                    photo.current?.click()
                  }}
                >
                  Change {chat.agentName} photo
                </button>
                <button
                  role="menuitem"
                  tabIndex={-1}
                  type="button"
                  className="delete"
                  onClick={() => request('delete')}
                >
                  Delete
                </button>
              </div>
            )}
          </fieldset>
        )}
      </header>
      <div className="sr-only" aria-live="polite">
        {chat &&
          (waiting
            ? chat.prompts
                .map((p) => (p.kind === 'approval' ? 'Approval needed' : 'Question'))
                .join(', ')
            : working
              ? 'Working on a reply'
              : chat.messages.at(-1)?.author === 'agent'
                ? `Reply from ${chat.agentName}`
                : '')}
      </div>
      {chat && dialog === 'rename' && (
        <ActionDialog
          title="Rename conversation"
          action="Save"
          initialTitle={chat.title}
          cancel={() => setDialog(undefined)}
          submit={(title) => act('rename', title)}
        />
      )}
      {dialog === 'delete' && (
        <ActionDialog
          title="Delete conversation?"
          action="Delete"
          description={`This permanently deletes "${chat?.title ?? summary?.title ?? 'this conversation'}" and its messages.`}
          completed={close}
          cancel={() => setDialog(undefined)}
          submit={() => act('delete')}
        />
      )}
      {(failure || error !== undefined) && (
        <p className="empty" role="alert">
          {failure || errorText(error)}
        </p>
      )}
      {chat ? (
        <Transcript
          queue={queue}
          chat={chat}
          messageId={messageId}
          follow={follow}
          photoUrl={chat.hasPhoto ? `/api${photoPath}?v=${revision}` : undefined}
        />
      ) : (
        error === undefined && (
          <div className="history loading-history">
            <Loading label="Loading conversation..." conversation />
          </div>
        )
      )}
      {(chat || error === undefined) && (
        <Composer
          device={device}
          waiting={waiting}
          loading={!chat}
          chatId={id}
          agent={chat?.agentName ?? summary?.agentName}
          onStop={working ? () => act('stop') : undefined}
          onSent={() => {
            follow.current = true
          }}
        />
      )}
    </section>
  )
}
