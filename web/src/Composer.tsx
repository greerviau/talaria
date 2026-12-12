import { ArrowUp, Paperclip, Square, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { encodeFile, errorText } from './api.ts'
import { wake } from './Outbox.tsx'
import { enqueue, savedSession, takeDraft } from './storage.ts'

type ComposerProps = {
  waiting?: boolean
  chatId?: string
  agent?: string
  onStop?: () => void
  onSent: () => void
}

export function Composer({ waiting, chatId, agent, onStop, onSent }: ComposerProps) {
  const id = useId()
  const picker = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<{ key: string; file: File }[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (chatId) return
    const params = new URLSearchParams(location.search)
    const share = params.get('share')
    if (!share && !params.has('new')) return
    input.current?.focus()
    history.replaceState({}, '', '/')
    if (share)
      takeDraft(share)
        .then((draft) => {
          if (!draft || Date.now() - draft.created > 3600000)
            throw new Error('Shared draft expired. Share it again.')
          setText(draft.text)
          setFiles(draft.files.map((file) => ({ file, key: crypto.randomUUID() })))
        })
        .catch((error) => setError(errorText(error)))
  }, [chatId])
  async function send() {
    if (waiting || busy || !(text.trim() || files.length)) return
    setBusy(true)
    setError('')
    try {
      if (files.reduce((sum, { file }) => sum + file.size, 0) > 20 * 1024 * 1024) {
        throw new Error('Attachments must total 20 MB or less.')
      }
      const message = {
        id: crypto.randomUUID(),
        chatId,
        text,
        files: await Promise.all(files.map(({ file }) => encodeFile(file))),
      }
      const device = await savedSession()
      if (!device) throw new Error('Sign in required')
      await enqueue(device.id, message)
      wake()
      setText('')
      setFiles([])
      onSent()
    } catch (error) {
      setError(errorText(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="foot"
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
    >
      <div className="tools">
        <label htmlFor={id}>
          {waiting ? 'Waiting for your answer' : agent ? `Reply to ${agent}` : 'New conversation'}
        </label>
        {onStop && (
          <button type="button" className="outline" onClick={onStop}>
            <Square size={15} fill="currentColor" />
            Stop
          </button>
        )}
      </div>
      <div hidden={waiting}>
        {error && <p role="alert">{error}</p>}
        <div className="attachments">
          {files.map(({ file, key }) => (
            <button
              className="remove"
              type="button"
              disabled={busy}
              key={key}
              aria-label={`Remove ${file.name}`}
              onClick={() => setFiles(files.filter((item) => item.key !== key))}
            >
              {file.name}
              <X size={16} />
            </button>
          ))}
        </div>
        <div className="bar">
          <button
            type="button"
            aria-label="Attach file"
            disabled={busy}
            onClick={() => picker.current?.click()}
          >
            <Paperclip size={22} />
          </button>
          <input
            hidden
            type="file"
            multiple
            ref={picker}
            onChange={(event) => {
              setFiles([
                ...files,
                ...Array.from(event.target.files ?? [], (file) => ({
                  key: crypto.randomUUID(),
                  file,
                })),
              ])
              event.target.value = ''
            }}
          />
          <textarea
            ref={input}
            id={id}
            rows={1}
            autoComplete="off"
            readOnly={busy}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void send()
              }
            }}
          />
          <button
            className="primary"
            type="submit"
            aria-label="Send message"
            disabled={busy || (!text.trim() && !files.length)}
          >
            <ArrowUp size={22} />
          </button>
        </div>
      </div>
    </form>
  )
}
