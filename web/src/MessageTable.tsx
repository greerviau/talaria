import { ChartBar, Table2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { ExtraProps } from 'react-markdown'

type Element = NonNullable<ExtraProps['node']>
function elements(parent: Element, tag: string) {
  return parent.children.filter(
    (child): child is Element => child.type === 'element' && child.tagName === tag,
  )
}

function cells(row: Element, tag: string) {
  return elements(row, tag).map((cell) => {
    const [text] = cell.children
    return cell.children.length === 1 && text?.type === 'text' ? text.value.trim() : ''
  })
}

// Only chart explicit, comparable changes. Keep arbitrary Markdown tables intact.
function changes(table: Element) {
  const head = elements(table, 'thead')[0]
  const body = elements(table, 'tbody')[0]
  if (!head || !body) return
  const header = elements(head, 'tr')[0]
  if (!header) return
  const headings = cells(header, 'th')
  if (headings.length < 2 || headings.at(-1)?.toLowerCase() !== 'change') return
  const rows = elements(body, 'tr')
  if (rows.length < 2 || rows.length > 12) return
  const values: { label: string; value: string; amount: number }[] = []
  let unit: string | undefined
  let max = 0
  for (const row of rows) {
    const data = cells(row, 'td')
    const label = data[0]
    const value = data.at(-1)
    if (!label || !value || data.length !== headings.length) return
    if (values.some((item) => item.label === label)) return
    const match = /^(\+?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?)\s*(%|[a-zA-Z]+)?$/.exec(value)
    if (!match?.[1]) return
    const amount = Number(match[1].replaceAll(',', ''))
    if (amount > 0 && !value.startsWith('+')) return
    const suffix = match[2] ?? ''
    if (!Number.isFinite(amount) || (unit !== undefined && unit !== suffix)) return
    unit = suffix
    max = Math.max(max, amount)
    values.push({ label, value, amount })
  }
  if (max > 0) return { values, max }
}

export function MessageTable({ node, children }: ExtraProps & { children?: ReactNode }) {
  const [showTable, setShowTable] = useState(false)
  const chart = node && changes(node)
  const table = (
    <div className="table-wrap">
      <table>{children}</table>
    </div>
  )
  if (!chart) return <section aria-label="Message table">{table}</section>
  return (
    <section aria-label="Changes" className="report">
      <div className="flex">
        <strong>Change</strong>
        <button
          type="button"
          aria-pressed={!showTable}
          aria-label="Show growth chart"
          title="Show growth chart"
          onClick={() => setShowTable(false)}
        >
          <ChartBar size={18} />
        </button>
        <button
          type="button"
          aria-pressed={showTable}
          aria-label="Show full table"
          title="Show full table"
          onClick={() => setShowTable(true)}
        >
          <Table2 size={18} />
        </button>
      </div>
      {showTable ? (
        table
      ) : (
        <dl>
          {chart.values.map(({ label, value, amount }) => (
            <div className="chart-row" key={label}>
              <dt>{label}</dt>
              <dd>
                <span className="track">
                  <i style={{ width: `${(amount / chart.max) * 100}%` }} />
                </span>
                <span>{value}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}
