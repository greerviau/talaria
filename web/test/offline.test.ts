import { readFileSync } from 'node:fs'
import { afterEach, expect, test, vi } from 'vitest'
import { read, restore } from '../src/api.ts'
import { flush, sharedDraft } from '../src/delivery.ts'
import { cached, changeDevice, pending, remove, replace, savedSession } from '../src/storage.ts'

vi.mock('../src/storage.ts', () => ({
  savedSession: vi.fn(),
  changeDevice: vi.fn(),
  pending: vi.fn(),
  remove: vi.fn(),
  replace: vi.fn(),
  remember: vi.fn(),
  cached: vi.fn(),
}))

const device = { id: 'phone', name: 'Phone' }
const message = {
  id: 'stable',
  text: 'hello',
  files: [{ name: 'x.bin', mime: 'application/octet-stream', data: 'AA==' }],
}

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

function setup() {
  vi.mocked(savedSession).mockResolvedValue(device)
  vi.mocked(pending).mockResolvedValue([{ key: 1, entry: { message } }])
  vi.stubGlobal('navigator', {
    locks: { request: (_: string, run: () => Promise<boolean>) => run() },
  })
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  return fetch
}

test('lost acknowledgements retry with the original id and attachments', async () => {
  const fetch = setup()
    .mockResolvedValueOnce(Response.json(device))
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(Response.json(device))
    .mockResolvedValueOnce(Response.json({ chatId: 'c' }))
  await expect(flush()).rejects.toThrow('offline')
  expect(remove).not.toHaveBeenCalled()
  expect(replace).not.toHaveBeenCalled()
  await expect(flush()).resolves.toBe(true)
  const sends = fetch.mock.calls.filter(([url]) => url === '/api/send')
  expect(sends.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([message, message])
  expect(remove).toHaveBeenCalledExactlyOnceWith(device.id, 1)
})

test('a changed session cannot submit the previous device queue', async () => {
  const fetch = setup().mockResolvedValueOnce(Response.json({ ...device, id: 'other' }))
  await expect(flush()).rejects.toThrow('Device changed')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(remove).not.toHaveBeenCalled()
})

test('invalid messages stay available for manual retry or discard', async () => {
  setup()
    .mockResolvedValueOnce(Response.json(device))
    .mockResolvedValueOnce(Response.json({ error: 'Unknown conversation' }, { status: 404 }))
  await flush()
  expect(replace).toHaveBeenCalledWith(device.id, 1, { message, error: 'Unknown conversation' })
  expect(remove).not.toHaveBeenCalled()
})

test('cache is available offline but an explicit revocation clears the device', async () => {
  const fetch = setup().mockRejectedValue(new TypeError('offline'))
  vi.mocked(cached).mockResolvedValue({ id: 'c' })
  await expect(restore()).resolves.toEqual(device)
  await expect(read('/chats/c')).resolves.toEqual({ id: 'c' })
  await expect(read('/devices')).rejects.toThrow('offline')
  fetch.mockResolvedValueOnce(Response.json({ error: 'Sign in required' }, { status: 401 }))
  await expect(read('/chats/c')).rejects.toThrow('Sign in required')
  expect(changeDevice).toHaveBeenCalledExactlyOnceWith(undefined, device)
  expect(cached).toHaveBeenCalledExactlyOnceWith(device.id, '/chats/c')
})

test.each([408, 429, 503])(
  'HTTP %i uses cached reads and leaves delivery queued',
  async (status) => {
    setup()
      .mockResolvedValueOnce(new Response(null, { status }))
      .mockResolvedValueOnce(new Response(null, { status }))
      .mockResolvedValueOnce(Response.json(device))
      .mockResolvedValueOnce(new Response(null, { status }))
    vi.mocked(cached).mockResolvedValue({ id: 'c' })
    await expect(restore()).resolves.toEqual(device)
    await expect(read('/chats/c')).resolves.toEqual({ id: 'c' })
    await expect(flush()).rejects.toMatchObject({ status })
    expect(remove).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
    expect(changeDevice).not.toHaveBeenCalled()
  },
)

test('a forbidden request never falls back to a cached session or chat', async () => {
  setup().mockResolvedValue(new Response(null, { status: 403 }))
  await expect(restore()).rejects.toMatchObject({ status: 403 })
  await expect(read('/chats/c')).rejects.toMatchObject({ status: 403 })
  expect(cached).not.toHaveBeenCalled()
})

test('a shared link appears once and every file survives the draft', async () => {
  const form = new FormData()
  form.set('title', 'Read this')
  form.set('text', 'https://example.org/')
  form.set('url', 'https://example.org/')
  form.append('files', new File(['abc'], 'a.txt'))
  form.append('files', new File(['xyz'], 'b.txt'))
  const draft = sharedDraft(form)
  expect(draft.text).toBe('Read this\nhttps://example.org/')
  expect(await Promise.all(draft.files.map((file) => file.text()))).toEqual(['abc', 'xyz'])
})

test('install manifest declares the shortcut, multipart share action and matching PNG sizes', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'),
  )
  expect(manifest.display).toBe('standalone')
  expect(manifest.shortcuts[0]).toMatchObject({ name: 'New chat', url: '/?new=1' })
  expect(manifest.share_target).toMatchObject({
    action: '/share',
    method: 'POST',
    enctype: 'multipart/form-data',
  })
  for (const icon of manifest.icons) {
    const png = readFileSync(new URL(`../public${icon.src}`, import.meta.url))
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes)
  }
})
