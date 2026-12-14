import { renderToStaticMarkup as html } from 'react-dom/server'
import { expect, test } from 'vitest'
import type { Pending } from '../src/api.ts'
import { Prompt } from '../src/Prompt.tsx'

function render(kind: Pending['kind'], options: string[]) {
  return html(
    <Prompt
      chatId="a"
      prompt={{ kind, options, text: 'line one\n<line two>', requestId: 'req' }}
    />,
  )
}
test('approval renders the command literally and gates persistent permissions behind More', () => {
  const result = render('approval', ['once', 'deny', 'always'])
  expect(result).toContain('<pre>line one\n&lt;line two&gt;</pre>')
  expect(result).toContain('>Approve once<')
  expect(result).toContain('>Deny<')
  expect(result).toContain('More approval options')
  expect(result).not.toContain('Always approve')
})
test('approvals never add choices', () => {
  const result = render('approval', ['deny'])
  expect(result).not.toContain('>Approve once<')
  expect(result).not.toContain('More approval options')
})
test('clarify accepts arbitrary options and a typed answer', () => {
  const result = render('clarify', ['Keep it', 'once'])
  expect(result).toContain('>Keep it<')
  expect(result).toContain('>once<')
  expect(result).toContain('aria-label="Answer"')
  expect(render('clarify', [])).toContain('aria-label="Send answer"')
})
