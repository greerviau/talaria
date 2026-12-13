import { useEffect, useState } from 'react'
export function Loading({
  label,
  conversation = false,
}: {
  label: string
  conversation?: boolean
}) {
  const [ready, setReady] = useState(conversation)
  useEffect(() => {
    if (conversation) return
    const timer = window.setTimeout(() => setReady(true), 160)
    return () => window.clearTimeout(timer)
  }, [conversation])
  if (!ready) return null
  return (
    <div className={conversation ? 'loading chat' : 'loading'} aria-live="polite">
      <span className="sr-only">{label}</span>
      {conversation && (
        <div className="day transcript" aria-hidden="true">
          <span className="day-placeholder" />
        </div>
      )}
      <div
        className={conversation ? 'skeleton conversation transcript' : 'skeleton'}
        aria-hidden="true"
      >
        <div />
        <div>{conversation && <span />}</div>
        {!conversation && <div />}
      </div>
    </div>
  )
}
