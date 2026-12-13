import {
  ArrowUp,
  ChevronDown,
  ChevronUp,
  MessageCircleQuestionMark,
  ShieldAlert,
} from 'lucide-react'
import { useId, useState } from 'react'
import { chatPath, errorText, type Pending, post, RequestError, refresh } from './api.ts'

export function Prompt({
  chatId,
  prompt,
  agent,
}: {
  chatId: string
  prompt: Pending
  agent?: string
}) {
  const moreId = useId()
  const [more, setMore] = useState(false)
  const [selected, select] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const { kind, options, requestId } = prompt
  async function send(answer: string | string[]) {
    if (busy || !(typeof answer === 'string' ? answer.trim() : answer.length)) return
    setBusy(true)
    setError('')
    try {
      await post(`${chatPath(chatId)}/answer`, { requestId, answer })
    } catch (error) {
      setError(errorText(error))
      if (!(error instanceof RequestError && error.status === 409)) setBusy(false)
    } finally {
      refresh()
    }
  }
  function choice(value: string, label = value) {
    if (!options.includes(value)) return null
    return (
      <button
        type="button"
        key={value}
        aria-pressed={prompt.multiSelect ? selected.includes(value) : undefined}
        onClick={() => {
          if (!prompt.multiSelect) return void send(value)
          select(
            selected.includes(value)
              ? selected.filter((item) => item !== value)
              : [...selected, value],
          )
        }}
        disabled={busy}
        className={
          (kind === 'approval' && value === 'once') || selected.includes(value)
            ? 'primary'
            : 'outline'
        }
      >
        {label}
      </button>
    )
  }
  return (
    <div className={`prompt ${kind}`}>
      {kind === 'approval' ? (
        <>
          <div className="reason">
            <ShieldAlert size={20} />
            {agent ? `${agent} requests approval` : 'Approval needed'}
          </div>
          <pre>{prompt.text}</pre>
          <div className="choice">
            {choice('once', 'Approve')}
            {choice('deny', 'Deny')}
          </div>
          {(options.includes('session') || options.includes('always')) && (
            <button
              type="button"
              className="more"
              aria-label="More approval options"
              aria-controls={more ? moreId : undefined}
              aria-expanded={more}
              onClick={() => setMore(!more)}
            >
              More approval options
              {more ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
          )}
          {more && (
            <div id={moreId} className="choice">
              {choice('session', 'Approve for session')}
              {choice('always', 'Always approve')}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="reason">
            <MessageCircleQuestionMark size={19} />
            Question
          </div>
          <p>{prompt.text}</p>
          {prompt.multiSelect && <p>Choose one or more options, or type an answer.</p>}
          <div className="choice">{Array.from(new Set(options), (option) => choice(option))}</div>
          <form
            className="bar"
            onSubmit={(event) => {
              event.preventDefault()
              void send(text.trim() ? text : selected)
            }}
          >
            <input
              aria-label="Answer"
              autoComplete="off"
              placeholder="Type an answer"
              value={text}
              disabled={busy}
              onChange={(event) => setText(event.target.value)}
            />
            <button
              type="submit"
              className="primary"
              aria-label="Send answer"
              disabled={busy || (!text.trim() && !selected.length)}
            >
              <ArrowUp size={22} />
            </button>
          </form>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
