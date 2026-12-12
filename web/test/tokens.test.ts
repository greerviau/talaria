import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').toLowerCase()
const tokens = read('../src/tokens.css')

test('each color role uses the design table in light and dark order', () => {
  const rows = read('../../design/README.md')
    .split('\n')
    .filter((line) => line.startsWith('| ') && line.includes('#'))
  expect(rows).toHaveLength(4)
  for (const row of rows) {
    const [, roles = '', light = '', dark = ''] = row.split('|')
    const colors = (s: string) => s.match(/#[0-9a-f]{6}/g) ?? []
    for (const [i, role] of roles.trim().split(' / ').entries()) {
      expect(tokens).toContain(`--${role}: light-dark(${colors(light)[i]}, ${colors(dark)[i]});`)
    }
  }
})

test('the app exposes the spacing and type scale and tap target size', () => {
  for (const size of [4, 8, 12, 16, 24, 32, 48, 64])
    expect(tokens).toContain(`--space-${size}: ${size}px;`)
  for (const [role, size] of Object.entries({
    message: 16,
    subject: 17,
    metadata: 13,
    list: 15,
    code: 14,
    control: 48,
  })) {
    expect(tokens).toContain(`--${role}-size: ${size}px;`)
  }
  expect(tokens).toContain('--message-line: 24px;')
})
