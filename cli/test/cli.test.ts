import { expect, test } from 'vitest'
import { run } from '../src/cli.ts'

function capture() {
  const written = { out: '', err: '' }
  return {
    written,
    output: {
      out: (text: string) => {
        written.out += text
      },
      err: (text: string) => {
        written.err += text
      },
    },
  }
}

test('help prints the usage and succeeds', async () => {
  const { written, output } = capture()
  expect(await run(['help'], output)).toBe(0)
  expect(written.out).toContain('talaria <command>')
})

test('an unknown command prints the usage as an error', async () => {
  const { written, output } = capture()
  expect(await run(['nonsense'], output)).toBe(2)
  expect(written.err).toContain('talaria <command>')
})
