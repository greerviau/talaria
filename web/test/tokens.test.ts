import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').toLowerCase()

test('every color in the design token table is in the app tokens', () => {
  const table = read('../../design/README.md')
    .split('\n')
    .filter((line) => line.startsWith('| ') && line.includes('#'))
  const colors = table.join('\n').match(/#[0-9a-f]{6}/g) ?? []
  expect(colors.length).toBeGreaterThan(0)

  const tokens = read('../src/tokens.css')
  expect(colors.filter((color) => !tokens.includes(color))).toEqual([])
})
