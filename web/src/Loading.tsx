export function Loading({
  label,
  conversation = false,
}: {
  label: string
  conversation?: boolean
}) {
  return (
    <div className="loading" role="status">
      <span className="sr-only">{label}</span>
      <div className={conversation ? 'skeleton conversation' : 'skeleton'} aria-hidden="true">
        <div />
        <div />
        <div />
      </div>
    </div>
  )
}
