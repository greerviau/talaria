import { useEffect, useId, useRef, useState } from 'react'
import { errorText } from './api.ts'

type Props = {
  title: string
  action: string
  description?: string
  initialTitle?: string
  cancel: () => void
  submit: (value: string) => Promise<void>
}

export function ActionDialog({ title, action, description, initialTitle, cancel, submit }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(initialTitle ?? '')
  const id = useId()
  useEffect(() => {
    dialog.current?.showModal()
    input.current?.select()
  }, [])
  return (
    <dialog
      className="action-dialog"
      ref={dialog}
      aria-labelledby={id}
      aria-describedby={description ? `${id}-detail` : undefined}
      onCancel={(e) => {
        if (busy) e.preventDefault()
      }}
      onClose={cancel}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          if (busy) return
          setBusy(true)
          setError('')
          try {
            await submit(value.trim())
            dialog.current?.close()
          } catch (error) {
            setError(errorText(error))
            setBusy(false)
          }
        }}
      >
        <h2 id={id}>{title}</h2>
        {description && <p id={`${id}-detail`}>{description}</p>}
        {initialTitle !== undefined && (
          <label>
            Conversation title
            <input
              ref={input}
              disabled={busy}
              required
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="choice">
          <button
            type="button"
            disabled={busy}
            className="outline"
            onClick={() => dialog.current?.close()}
          >
            Cancel
          </button>
          <button
            type="submit"
            className={initialTitle === undefined ? 'primary danger' : 'primary'}
            disabled={busy || (initialTitle !== undefined && !value.trim())}
          >
            {busy ? 'Working...' : action}
          </button>
        </div>
      </form>
    </dialog>
  )
}
