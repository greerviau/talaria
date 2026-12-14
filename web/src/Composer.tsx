import { ArrowUp, Camera, Folder, Image, Plus, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { ActionMenu } from './ActionMenu.tsx'
import { encodeFile, errorText } from './api.ts'
import { DraftImage, isImage } from './ImagePreview.tsx'
import { wake } from './Outbox.tsx'
import { cached, draftKey, enqueue, remember, takeDraft } from './storage.ts'
import { typingHints } from './typing.ts'

type Draft = { revision?: string; text: string; files: { key: string; file: File }[] }

function attachment(file: File) {
  return { key: crypto.randomUUID(), file }
}

function Saving() {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 300)
    return () => window.clearTimeout(timer)
  }, [])
  return visible ? <small className="saving">Saving...</small> : null
}

type ComposerProps = {
  newMessage?: React.RefObject<HTMLTextAreaElement | null>
  device: string
  waiting?: boolean
  loading?: boolean
  chatId?: string
  agent?: string
  onStop?: () => void
  onSending?: (messageId: string) => void
  onSent: () => void
}

export function Composer({
  newMessage,
  device,
  waiting,
  loading = false,
  chatId,
  agent,
  onStop,
  onSending,
  onSent,
}: ComposerProps) {
  const id = useId()
  const picker = useRef<HTMLInputElement>(null)
  const key = draftKey(chatId)
  const [{ text, files, revision }, setDraft] = useState<Draft>({ text: '', files: [] })
  const [saving, setSaving] = useState(false)
  const latest = useRef<string>(undefined)
  const [sendingOrRestoring, setSendingOrRestoring] = useState(true)
  const busy = loading || sendingOrRestoring
  const hasDraft = !!text.trim() || files.length > 0
  const [error, setError] = useState('')
  const reply = useRef<HTMLTextAreaElement>(null)
  const input = newMessage ?? reply
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const share = !chatId && params.get('share')
    if (!chatId && (share || params.has('new'))) {
      input.current?.focus()
      history.replaceState({}, '', '/')
    }
    async function restore() {
      const draft = (await cached<Draft>(device, key)) ?? { text: '', files: [] }
      setDraft(draft)
      if (!share) return
      const shared = await takeDraft(share)
      if (!shared || Date.now() - shared.created > 3600000)
        throw new Error('Shared draft expired. Share it again.')
      const combined = {
        revision: crypto.randomUUID(),
        text: [draft.text, shared.text].filter(Boolean).join('\n'),
        files: [...draft.files, ...shared.files.map(attachment)],
      }
      setDraft(combined)
      await remember(device, key, combined)
    }
    restore()
      .catch((error) => setError(errorText(error)))
      .finally(() => setSendingOrRestoring(false))
  }, [chatId, device, key, input])

  function edit(value: Draft) {
    const draft = { ...value, revision: crypto.randomUUID() }
    setDraft(draft)
    latest.current = draft.revision
    setSaving(true)
    void remember(device, key, draft)
      .catch(() => setError('Could not save draft on this device.'))
      .finally(() => {
        if (latest.current === draft.revision) setSaving(false)
      })
  }

  function choose(source: 'camera' | 'library' | 'files') {
    const input = picker.current
    if (!input || busy) return
    input.accept = source === 'files' ? '' : 'image/*'
    input.multiple = source !== 'camera'
    if (source === 'camera') input.setAttribute('capture', 'environment')
    else input.removeAttribute('capture')
    input.click()
  }

  const actions = [
    { label: 'Photo library', icon: <Image size={20} />, run: () => choose('library') },
    { label: 'Choose files', icon: <Folder size={20} />, run: () => choose('files') },
  ]
  if (globalThis.matchMedia?.('(any-pointer: coarse)').matches) {
    actions.unshift({ label: 'Camera', icon: <Camera size={20} />, run: () => choose('camera') })
  }

  async function send() {
    if (waiting || busy || !hasDraft) return
    setSendingOrRestoring(true)
    setError('')
    try {
      if (files.reduce((sum, { file }) => sum + file.size, 0) > 20 * 1024 * 1024) {
        throw new Error('Attachments must total 20 MB or less.')
      }
      const messageId = crypto.randomUUID()
      onSending?.(messageId)
      const message = {
        id: messageId,
        chatId,
        text,
        files: await Promise.all(files.map(({ file }) => encodeFile(file))),
      }
      await enqueue(device, message, revision)
      wake()
      setDraft({ text: '', files: [] })
      onSent()
    } catch (error) {
      setError(errorText(error))
    } finally {
      setSendingOrRestoring(false)
    }
  }
  const label = agent ? `Reply to ${agent}` : chatId ? 'Reply' : 'New conversation'
  const stop = onStop && (
    <button type="button" className="stop" aria-label="Stop" title="Stop" onClick={onStop} />
  )
  return (
    <form
      className="foot"
      aria-busy={loading || saving}
      aria-label={chatId ? 'Reply' : 'Start a conversation'}
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
    >
      <div className="tools">
        {waiting ? (
          <span aria-live="polite">Waiting for your answer</span>
        ) : (
          <label className={!chatId && hasDraft ? undefined : 'sr-only'} htmlFor={id}>
            {label}
          </label>
        )}
        {saving && !waiting && <Saving />}
        {waiting && stop}
      </div>
      <div hidden={waiting}>
        {error && <p role="alert">{error}</p>}
        <div className="compose-box">
          <div className="attachments">
            {files.map(({ file, key }) => (
              <div className="attachment" key={key}>
                {isImage(file.type) && <DraftImage file={file} />}
                <span title={file.name}>{file.name}</span>
                <button
                  className="remove"
                  type="button"
                  disabled={busy}
                  aria-label={`Remove ${file.name}`}
                  onClick={() => edit({ text, files: files.filter((item) => item.key !== key) })}
                >
                  <X size={18} />
                </button>
              </div>
            ))}
          </div>
          <div className="bar">
            <ActionMenu
              label="Add attachments"
              icon={<Plus size={24} />}
              disabled={busy}
              actions={actions}
            />
            <input
              hidden
              type="file"
              multiple
              ref={picker}
              onChange={(event) => {
                edit({
                  text,
                  files: [...files, ...Array.from(event.target.files ?? [], attachment)],
                })
                event.target.value = ''
              }}
            />
            <textarea
              ref={input}
              id={id}
              rows={1}
              placeholder={label}
              {...typingHints()}
              disabled={loading}
              readOnly={busy}
              value={text}
              onChange={(event) => edit({ text: event.target.value, files })}
              onPaste={(event) => {
                const images = Array.from(event.clipboardData.files).filter((file) =>
                  isImage(file.type),
                )
                if (busy || !images.length) return
                event.preventDefault()
                edit({ text, files: [...files, ...images.map(attachment)] })
              }}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing &&
                  !window.matchMedia('(pointer: coarse)').matches
                ) {
                  event.preventDefault()
                  void send()
                }
              }}
            />
            {!waiting && stop}
            {(!onStop || hasDraft) && (
              <button
                className="primary"
                type="submit"
                aria-label="Send message"
                title="Send message"
                disabled={busy || !hasDraft}
              >
                <ArrowUp size={22} />
              </button>
            )}
          </div>
        </div>
      </div>
    </form>
  )
}
