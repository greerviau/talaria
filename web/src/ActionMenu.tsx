import { type ReactNode, useEffect, useRef, useState } from 'react'

type Action = { label: string; icon?: ReactNode; destructive?: boolean; run: () => void }

export function ActionMenu({
  label,
  icon,
  disabled,
  actions,
}: {
  label: string
  icon: ReactNode
  disabled: boolean
  actions: Action[]
}) {
  const [open, setOpen] = useState(false)
  const container = useRef<HTMLFieldSetElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    container.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus()
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  function dismiss() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  return (
    <fieldset
      aria-label={label}
      className="actions"
      ref={container}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          setOpen(false)
      }}
      onKeyDown={(event) => {
        if (!open) return
        if (event.key === 'Escape') return dismiss()
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const items = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=menuitem]'),
        )
        if (event.key === 'Home') return items[0]?.focus()
        if (event.key === 'End') return items.at(-1)?.focus()
        const index = items.indexOf(document.activeElement as HTMLButtonElement)
        items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
      }}
    >
      <button
        type="button"
        ref={trigger}
        aria-label={label}
        title={label}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen(!open)}
      >
        {icon}
      </button>
      {open && (
        <div className="menu" role="menu" aria-label={label}>
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={disabled}
              className={action.destructive ? 'delete' : undefined}
              onClick={() => {
                dismiss()
                action.run()
              }}
            >
              {action.icon}
              {action.label}
            </button>
          ))}
        </div>
      )}
    </fieldset>
  )
}
