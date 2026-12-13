import { useEffect, useId, useRef, useState } from 'react'

type Props = {
  title: string
  action: string
  description?: string
  initialTitle?: string
  cancel: () => void
  submit: (value: string) => void
}

export function ActionDialog({ title, action, description, initialTitle, cancel, submit }: Props) {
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
      onClose={cancel}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          dialog.current?.close()
          submit(value.trim())
        }}
      >
        <h2 id={id}>{title}</h2>
        {description && <p id={`${id}-detail`}>{description}</p>}
        {initialTitle !== undefined && (
          <label>
            Conversation title
            <input
              ref={input}
              required
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
        )}
        <div className="choice">
          <button type="button" className="outline" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button
            type="submit"
            className={initialTitle === undefined ? 'primary danger' : 'primary'}
            disabled={initialTitle !== undefined && !value.trim()}
          >
            {action}
          </button>
        </div>
      </form>
    </dialog>
  )
}
