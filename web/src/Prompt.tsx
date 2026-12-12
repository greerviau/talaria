import { ArrowUp, MessageCircleQuestionMark, ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { chatPath, errorText, type Pending, post, RequestError, refresh } from './api.ts'

export function Prompt({ chatId, prompt }: { chatId: string; prompt: Pending }) {
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const { kind, options, requestId } = prompt
  async function send(answer: string) {
    if (busy || !answer.trim()) return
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
        onClick={() => send(value)}
        disabled={busy}
        className={kind === 'approval' && value === 'once' ? 'primary' : 'outline'}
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
            Approval needed
          </div>
          <pre>{prompt.text}</pre>
          <div className="choice">
            {choice('once', 'Approve')}
            {choice('deny', 'Deny')}
            {(options.includes('session') || options.includes('always')) && (
              <button
                type="button"
                className="outline more"
                aria-expanded={more}
                onClick={() => setMore(!more)}
              >
                More
              </button>
            )}
          </div>
          {more && (
            <div className="choice">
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
          <div className="choice">{Array.from(new Set(options), (option) => choice(option))}</div>
          <form
            className="bar"
            onSubmit={(event) => {
              event.preventDefault()
              void send(text)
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
              disabled={busy || !text.trim()}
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
