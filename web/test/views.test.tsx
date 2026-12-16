import { renderToStaticMarkup as html } from 'react-dom/server'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { expect, test } from 'vitest'
import type { Conversation } from '../src/api.ts'
import { Files } from '../src/Chat.tsx'
import { Highlight, Row } from '../src/Inbox.tsx'

import { MessageTable } from '../src/MessageTable.tsx'

const chat: Conversation = {
  id: 'a',
  title: 'Disk usage',
  agentId: 'h',
  agentName: 'Hermes',
  hasPhoto: false,
  reason: 'failure',
  state: 'inbox',
  active: false,
  unread: true,
  lastActivity: 1,
  snippet: 'Disk full',
}

test('rows pair attention reasons with unread status and search uses the current state', () => {
  const row = html(<Row chat={chat} selected={null} open={() => {}} />)
  expect(row).toContain('Run failed')
  expect(row).toContain('aria-label="Unread"')
  const done = { ...chat, state: 'done', unread: false } as const
  const result = html(
    <Row
      chat={done}
      hit={{ chat: done, text: 'Check the disk', messageId: 'b' }}
      query="disk"
      selected={null}
      open={() => {}}
    />,
  )
  expect(result).toContain('Done')
  expect(result).not.toContain('Run failed')
  expect(result).not.toContain('aria-label="Unread"')
  expect(result).toContain('Check the <mark>disk</mark>')
})

test('long results show a matching excerpt and escape markup', () => {
  const text = `${'a'.repeat(800)}<x> Check disk. (Disk)</x>`
  const result = html(<Highlight text={text} query="(disk) check" excerpt />)
  expect(result).toContain('&lt;x&gt; <mark>Check</mark> <mark>disk</mark>. (<mark>Disk</mark>)')
  expect(result.length).toBeLessThan(200)
})

test('file links encode ids and only preview supported image types', () => {
  const file = { id: 'abc/d', name: 'photo.jpg', mime: 'image/jpeg', size: 42 * 1024 }
  const result = html(
    <Files files={[file, { ...file, id: 'x', name: 'a.svg', mime: 'image/svg+xml' }]} />,
  )
  expect(result).toContain('href="/api/files/abc%2Fd"')
  expect(result).toContain('42 KB')
  expect(result.match(/<img/g)).toHaveLength(1)
  expect(result).toContain('download="a.svg"')
})

test.each([
  ['hey_hermes.onnx', 'ONNX, 201 KB'],
  ['backup.tar.gz', 'GZ, 201 KB'],
  ['Makefile', '201 KB'],
  ['.gitignore', '201 KB'],
])('received files show their type and size (%s)', (name, detail) => {
  const file = { id: 'a', name, mime: 'application/octet-stream', size: 200.6 * 1024 }
  const result = html(<Files files={[file]} />)
  expect(result).toContain(`<span>${detail}</span>`)
  expect(result).toContain(`aria-label="Download ${name}, 201 KB"`)
})

test('highlight follows whole words even when the index folds accents', () => {
  expect(html(<Highlight text={'cafeteria and caf\u00e9'} query="CAFE" />)).toBe(
    'cafeteria and <mark>caf\u00e9</mark>',
  )
})

test.each([
  ['Files', '+9 MB'],
  ['Photos', '+9 GB'],
  ['Files', '-9 GB'],
  ['Files', '**9 GB**'],
  ['Files', 'Unknown'],
])('unrelated or ambiguous changes keep the full table (%s, %s)', (label, value) => {
  const data = `| Source | Change |
|---|---|
| Photos | +72 GB |
| ${label} | ${value} |`
  const result = html(
    <Markdown remarkPlugins={[remarkGfm]} components={{ table: MessageTable }}>
      {data}
    </Markdown>,
  )
  expect(result).toContain('<table>')
  expect(result).not.toContain('Show growth chart')
})

test.each(['48213', '2024', '3rd'])('a bare change identifier stays in a table (%s)', (value) => {
  const data = `| Name | Change |
|---|---|
| One | ${value} |
| Two | ${value} |`
  const result = html(
    <Markdown remarkPlugins={[remarkGfm]} components={{ table: MessageTable }}>
      {data}
    </Markdown>,
  )
  expect(result).toContain('<table>')
})

test('a chart can compare grouped amounts and zero', () => {
  const data = '| Name | Change |\n|---|---|\n| One | +1,200 GB |\n| Two | 0 GB |'
  const result = html(
    <Markdown remarkPlugins={[remarkGfm]} components={{ table: MessageTable }}>
      {data}
    </Markdown>,
  )
  expect(result).toContain('Show growth chart')
  expect(result).toContain('+1,200 GB')
})
