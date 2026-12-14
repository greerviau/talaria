import {
  ArrowUp,
  ChevronDown,
  ChevronUp,
  MessageCircleQuestionMark,
  ShieldAlert,
} from 'lucide-react'
import { useId, useState } from 'react'
import { chatPath, errorText, type Pending, post, RequestError, refresh } from './api.ts'
import { typingHints } from './typing.ts'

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
  const [submission, setSubmission] = useState<{ answer: string | string[]; progress: string }>()
  const busy = !!submission
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const { kind, options, requestId } = prompt
  async function send(answer: string | string[], progress = 'Sending answer...') {
    if (busy || !(typeof answer === 'string' ? answer.trim() : answer.length)) return
    setSubmission({ answer, progress })
    setError('')
    try {
      await post(`${chatPath(chatId)}/answer`, { requestId, answer })
    } catch (error) {
      setError(errorText(error))
      if (!(error instanceof RequestError && error.status === 409)) setSubmission(undefined)
    } finally {
      refresh()
    }
  }
  function choice(value: string, label = value, progress = 'Sending answer...') {
    if (!options.includes(value)) return null
    const submitting =
      !error &&
      (Array.isArray(submission?.answer)
        ? submission.answer.includes(value)
        : submission?.answer === value)
    return (
      <button
        type="button"
        key={value}
        data-submitting={submitting || undefined}
        aria-pressed={prompt.multiSelect ? selected.includes(value) : undefined}
        onClick={() => {
          if (!prompt.multiSelect) return void send(value, progress)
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
        {submitting && kind === 'approval' ? progress : label}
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
            {choice('once', 'Approve once', 'Approving...')}
            {choice('deny', 'Deny', 'Denying...')}
          </div>
          {(options.includes('session') || options.includes('always')) && (
            <button
              type="button"
              className="more"
              disabled={busy}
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
              {choice('session', 'Approve for session', 'Approving for session...')}
              {choice('always', 'Always approve', 'Saving approval...')}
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
              {...typingHints()}
              placeholder="Type an answer"
              value={text}
              disabled={busy}
              onChange={(event) => setText(event.target.value)}
            />
            <button
              type="submit"
              className="primary"
              aria-label="Send answer"
              data-submitting={(busy && !error) || undefined}
              disabled={busy || (!text.trim() && !selected.length)}
            >
              <ArrowUp size={22} />
            </button>
          </form>
        </>
      )}
      <div className={kind === 'approval' ? 'sr-only' : 'answer-progress'} aria-live="polite">
        {!error && submission?.progress}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
