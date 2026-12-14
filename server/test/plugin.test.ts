import { randomUUID } from 'node:crypto'
import { on, once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { WebSocket } from 'ws'
import { MAX_FILES_BYTES, MAX_FRAME } from '../src/protocol.ts'
import { type RunningServer, startServer } from '../src/server.ts'

const secret = randomUUID()
const authorization = `Bearer ${secret}`
const file = { name: 'note.txt', mime: 'text/plain', data: 'YWJj' }
let server: RunningServer
let dir: string | undefined
async function start(dbPath?: string) {
  server = await startServer({ port: 0, secret, dbPath })
  return server.core
}
afterEach(async () => {
  await server.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = undefined
})

function socket(headers: Record<string, string | undefined> = { authorization }) {
  return new WebSocket(`ws://127.0.0.1:${server.port}/api/plugin`, { headers })
}

async function plugin(role = 'gateway', agent = 'hermes', instanceId?: string) {
  const ws = socket()
  await once(ws, 'open')
  const messages = on(ws, 'message')
  async function next() {
    const { value } = await messages.next()
    return JSON.parse(value[0].toString())
  }
  function send(data: object) {
    ws.send(JSON.stringify(data))
  }
  send({ type: 'hello', version: 1, role, agent, name: 'Hermes', instanceId })
  expect(await next()).toEqual({ type: 'ready', version: 1 })
  async function event(data: object, expected = 'ack', id: string = randomUUID()): Promise<string> {
    send({ ...data, id })
    const result = await next()
    expect(result).toMatchObject({ type: expected, id })
    return result.chatId
  }
  async function command(type: string) {
    const result = await next()
    expect(result).toMatchObject({ type, id: expect.any(String) })
    send({ type: 'ack', id: result.id })
    return result
  }
  return { ws, next, send, event, command }
}

test('rejects missing and incorrect secrets and browser origins before upgrade', async () => {
  await start()
  for (const headers of [
    {},
    { authorization: 'Bearer incorrect' },
    { authorization, origin: 'https://example.org' },
  ]) {
    const ws = socket(headers)
    await expect(once(ws, 'open')).rejects.toThrow('401')
  }
  await server.close()
  server = await startServer({ port: 0 })
  await expect(once(socket(), 'open')).rejects.toThrow('401')
})

test('closes on invalid handshake, JSON, binary data, missing IDs and oversized frames', async () => {
  await start()
  const ws = socket()
  await once(ws, 'open')
  ws.send(
    JSON.stringify({ type: 'hello', version: 2, role: 'gateway', agent: 'hermes', name: 'Hermes' }),
  )
  expect((await once(ws, 'close'))[0]).toBe(1008)
  for (const [data, code] of [
    ['{', 1007],
    [Buffer.from('hello'), 1003],
    ['{}', 1008],
    ['a'.repeat(MAX_FRAME + 1), 1009],
  ] as const) {
    const gateway = await plugin()
    gateway.ws.send(data)
    expect((await once(gateway.ws, 'close'))[0]).toBe(code)
  }
})

test('keeps streamed updates and heartbeats separate from attention and indexes edits in Done', async () => {
  const core = await start()
  const gateway = await plugin()
  const pushes: string[] = []
  core.onChange((id, push) => {
    if (push) pushes.push(id)
  })
  const { chatId } = core.send({ id: 'capture', text: 'Find a mountain', files: [file] })
  expect(await gateway.command('inbound')).toMatchObject({
    chatId,
    text: 'Find a mountain',
    files: [file],
  })
  expect(core.list()).toMatchObject([
    { id: chatId, title: 'Find a mountain', state: 'working', unread: false },
  ])
  await gateway.event({ type: 'start', chatId })
  await gateway.event({
    type: 'message',
    chatId,
    messageId: 'progress',
    interim: true,
    text: 'Checking',
  })
  await gateway.event({
    type: 'message',
    chatId,
    messageId: 'answer',
    text: 'volcano',
    files: [file],
  })
  await gateway.event({ type: 'edit', chatId, messageId: 'answer', text: 'Mauna Loa' })
  await gateway.event({ type: 'title', chatId, title: 'Peaks' })
  expect(core.detail(chatId)).toMatchObject({
    title: 'Peaks',
    state: 'working',
    unread: false,
    messages: [
      { author: 'owner', text: 'Find a mountain' },
      { text: 'Checking', interim: true },
      {
        author: 'agent',
        text: 'Mauna Loa',
        files: [{ name: file.name, mime: file.mime, size: 3 }],
      },
    ],
  })
  const attachment = core.detail(chatId)?.messages[2]?.files[0]
  if (!attachment) throw new Error('Missing attachment')
  expect(core.attachment(attachment.id)?.data).toEqual(new Uint8Array([97, 98, 99]))
  expect(pushes).toEqual([])
  await gateway.event({ type: 'complete', chatId, outcome: 'success' })
  expect(core.detail(chatId)).toMatchObject({ state: 'inbox', reason: 'reply', unread: true })
  core.action(chatId, 'read')
  gateway.ws.ping()
  await once(gateway.ws, 'pong')
  await gateway.event({
    type: 'message',
    chatId,
    messageId: 'late',
    interim: true,
    proactive: true,
    text: 'update',
  })
  await gateway.event({ type: 'complete', chatId, outcome: 'success' })
  expect(core.detail(chatId)).toMatchObject({ state: 'inbox', unread: false })
  core.action(chatId, 'rename', 'Manual')
  await gateway.event({ type: 'title', chatId, title: 'Session' })
  core.action(chatId, 'done')
  expect(core.search('volcano')).toEqual([])
  expect(core.search('mountain')).toHaveLength(1)
  expect(core.search('Checking')).toHaveLength(1)
  expect(core.search('"Mauna Loa"')).toMatchObject([
    {
      chat: { id: chatId, title: 'Manual', state: 'done' },
      text: 'Mauna Loa',
      messageId: core.detail(chatId)?.messages[2]?.id,
    },
  ])
  expect(core.search('""***')).toEqual([])
  core.action(chatId, 'reopen')
  expect(core.detail(chatId)).toMatchObject({ state: 'inbox', unread: false })
  expect(pushes).toEqual([chatId])
  core.action(chatId, 'done')
  core.send({ id: 'reply', chatId, text: 'Continue' })
  await gateway.command('inbound')
  expect(core.detail(chatId)?.state).toBe('working')
  await gateway.event({ type: 'complete', chatId, outcome: 'failure' })
  expect(core.detail(chatId)).toMatchObject({ state: 'inbox', reason: 'failure', unread: true })
  expect(pushes).toEqual([chatId, chatId])
  core.action(chatId, 'delete')
  expect(core.detail(chatId)).toBeUndefined()
  expect(core.attachment(attachment.id)).toBeUndefined()
  expect(core.search('mountain')).toEqual([])
})

test('notices quote once, group attachments and reopen Done through a concurrent sender', async () => {
  const core = await start()
  const gateway = await plugin()
  const sender = await plugin('sender')
  const pushes: string[] = []
  core.onChange((id, push) => {
    if (push) pushes.push(id)
  })
  const notice = { type: 'message', messageId: 'notice', text: 'Morning report', proactive: true }
  const chatId = await sender.event(notice)
  await sender.event({
    type: 'message',
    chatId,
    messageId: 'attached',
    files: [file],
    text: '',
    proactive: false,
  })
  expect(core.list()).toMatchObject([
    { id: chatId, state: 'inbox', reason: 'scheduled', unread: true },
  ])
  expect(core.detail(chatId)?.messages).toHaveLength(2)
  core.action(chatId, 'done')
  await sender.event({ ...notice, chatId, messageId: 'extra' })
  expect(core.detail(chatId)).toMatchObject({ state: 'inbox', unread: true })
  expect(pushes).toEqual([chatId, chatId])
  core.send({ id: 'first', chatId, text: 'Read it' })
  expect(core.detail(chatId)).toMatchObject({ state: 'working', unread: false })
  expect(await gateway.command('inbound')).toMatchObject({
    quote: { messageId: 'notice', text: notice.text },
  })
  core.send({ id: 'second', chatId, text: 'Again' })
  expect(await gateway.command('inbound')).not.toHaveProperty('quote')
  const second = await sender.event({ ...notice, messageId: 'other' })
  expect(second).not.toBe(chatId)
  const thread = await gateway.event({ type: 'open', title: 'Handoff' })
  await gateway.event({ ...notice, chatId: thread })
  expect(core.detail(thread)).toMatchObject({ title: 'Handoff', state: 'inbox' })
  core.send({ id: 'thread', chatId: thread, text: 'continue' })
  expect(await gateway.command('inbound')).not.toHaveProperty('quote')
})

test('approvals and clarify answers resume a turn once, expiry and Stop retire pending prompts', async () => {
  const core = await start()
  const gateway = await plugin()
  const { chatId } = core.send({ id: 'ask', text: 'Run' })
  await gateway.command('inbound')
  const prompt = {
    type: 'prompt',
    chatId,
    kind: 'approval',
    requestId: 'approve',
    text: 'command --full',
    options: ['once', 'deny'],
  }
  await gateway.event(prompt)
  expect(core.detail(chatId)).toMatchObject({
    state: 'inbox',
    reason: 'approval',
    unread: true,
    prompts: [{ requestId: 'approve', text: prompt.text, options: prompt.options }],
  })
  expect(() => core.action(chatId, 'done')).toThrow()
  expect(() => core.answer(chatId, 'approve', 'always')).toThrow()
  core.answer(chatId, 'approve', 'once')
  expect(() => core.answer(chatId, 'approve', 'deny')).toThrow()
  expect(await gateway.command('answer')).toMatchObject({
    requestId: 'approve',
    answer: 'once',
    chatId,
  })
  expect(core.detail(chatId)).toMatchObject({ state: 'working', prompts: [], unread: false })
  const clarify = {
    ...prompt,
    kind: 'clarify',
    requestId: 'question',
    text: 'Which?',
    options: ['red', 'blue'],
  }
  await gateway.event(clarify)
  expect(core.detail(chatId)).toMatchObject({ state: 'inbox', reason: 'clarify', unread: true })
  core.answer(chatId, 'question', 'green')
  expect(await gateway.command('answer')).toMatchObject({ requestId: 'question', answer: 'green' })
  await gateway.event({ ...clarify, requestId: 'timeout' })
  await gateway.event({ type: 'expire', chatId, requestId: 'timeout' })
  expect(() => core.answer(chatId, 'timeout', 'red')).toThrow()
  expect(core.detail(chatId)).toMatchObject({ state: 'working', prompts: [] })
  await gateway.event({ ...prompt, requestId: 'cancel' })
  core.action(chatId, 'stop')
  expect(await gateway.command('stop')).toMatchObject({ chatId })
  expect(() => core.answer(chatId, 'cancel', 'once')).toThrow()
  await gateway.event({ type: 'complete', chatId, outcome: 'stopped' })
  expect(core.detail(chatId)).toMatchObject({
    state: 'inbox',
    reason: 'stopped',
    unread: true,
    prompts: [],
  })
  core.action(chatId, 'done')
  await gateway.event({ type: 'start', chatId })
  expect(core.detail(chatId)?.state).toBe('working')
  core.action(chatId, 'stop')
  await gateway.command('stop')
  await gateway.event({ type: 'complete', chatId, outcome: 'stopped' })
  expect(core.detail(chatId)?.state).toBe('inbox')
})
test('replays in order after restart and remembers both sides of the exchange', {
  timeout: 120_000,
}, async () => {
  dir = mkdtempSync(join(tmpdir(), 'talaria-'))
  const path = join(dir, 'chat.db')
  const first = await start(path)
  const gateway = await plugin()
  const notice = { type: 'message', messageId: 'n', text: 'Notice' }
  const chatId = await gateway.event(notice, 'ack', 'notice')
  const input = { id: 'offline', chatId, text: 'More', files: [file] }
  first.send(input)
  const unacked = await gateway.next()
  first.send({ id: 'second', chatId, text: 'Next' })
  await server.close()

  const core = await start(path)
  expect(core.send(input)).toEqual({ chatId })
  const resumed = await plugin()
  expect(await resumed.command('inbound')).toEqual(unacked)
  expect(await resumed.command('inbound')).toMatchObject({ chatId, text: 'Next' })
  expect(await resumed.event(notice, 'ack', 'notice')).toBe(chatId)
  expect(core.list()).toHaveLength(1)
  expect(core.detail(chatId)?.messages).toHaveLength(3)
  expect(core.search('more')).toHaveLength(1)
  expect(core.nextCommand('hermes')).toBeUndefined()
  core.action(chatId, 'delete')
  expect(await resumed.event(notice, 'ack', 'notice')).toBe(chatId)
  expect(core.send(input)).toEqual({ chatId })
  expect(core.list()).toHaveLength(0)
})

test('a replacement gateway takes over unacknowledged work and a permanent rejection ends replay', async () => {
  const core = await start()
  const first = await plugin()
  const { chatId } = core.send({ id: 'first', text: 'Test' })
  const command = await first.next()
  const retired = once(first.ws, 'close')
  const second = await plugin()
  await retired
  expect(await second.next()).toEqual(command)
  second.send({ type: 'error', id: command.id, code: 'rejected', message: 'Unavailable' })
  await second.event({ type: 'title', chatId, title: 'Failed' })
  expect(core.nextCommand('hermes')).toBeUndefined()
  expect(core.detail(chatId)).toMatchObject({
    state: 'inbox',
    reason: 'failure',
    messages: [{ author: 'owner' }, { author: 'system', text: 'Unavailable' }],
  })
})

test('agent and conversation scope apply to events, edits and command receipts', async () => {
  const core = await start()
  const gateway = await plugin()
  const foreign = await plugin('gateway', 'another')
  const sender = await plugin('sender')
  const { chatId } = core.send({ id: 'new', text: 'Hello' })
  const command = await gateway.next()
  foreign.send({ type: 'ack', id: command.id })
  sender.send({ type: 'ack', id: command.id })
  const message = { type: 'message', chatId, messageId: 'm', text: 'First' }
  await gateway.event(message)
  const edit = { type: 'edit', chatId, messageId: 'm', text: 'Changed' }
  await foreign.event(edit, 'error')
  await foreign.event({ type: 'complete', chatId, outcome: 'failure' }, 'error')
  await sender.event({ type: 'edit', chatId, messageId: 'unknown', text: 'Wrong' }, 'error')
  const other = await gateway.event({ type: 'open' })
  await gateway.event({ ...edit, chatId: other }, 'error')
  expect(core.detail(chatId)).toMatchObject({
    state: 'working',
    messages: [{ text: 'Hello' }, { text: 'First' }],
  })
  expect(core.nextCommand('hermes')?.id).toBe(command.id)
  gateway.send({ type: 'ack', id: command.id })
  await gateway.event(edit)
  expect(core.nextCommand('hermes')).toBeUndefined()
  expect(core.search('changed')).toHaveLength(1)
})

test('rejects invalid events and excessive aggregate attachment bytes without partial writes', async () => {
  const core = await start()
  const gateway = await plugin()
  const chatId = await gateway.event({ type: 'open' })
  for (const event of [
    { type: 'start' },
    { type: 'complete', chatId, outcome: 'unknown' },
    { type: 'prompt', chatId, kind: 'approval', requestId: 'bad', text: 'cmd', options: ['all'] },
    { type: 'message', messageId: 'bad', text: 21 },
    { type: 'message', messageId: 'bad', text: 'oops', proactive: 'false' },
    { type: 'message', messageId: 'bad', text: 'oops', files: [{ ...file, data: 'bad!' }] },
    {
      type: 'message',
      messageId: 'bad',
      text: 'oops',
      files: [{ ...file, mime: 'text/plain\r\n' }],
    },
    { type: 'other' },
  ])
    await gateway.event(event, 'error')
  const large = { ...file, data: Buffer.alloc(MAX_FILES_BYTES / 2).toString('base64') }
  const files = [large, large, file]
  await gateway.event(
    { type: 'message', chatId, messageId: 'tooBig', text: 'oversize', files },
    'error',
  )
  expect(() => core.send({ id: 'tooBig', text: 'oversize', files })).toThrow('20 MiB')
  expect(core.list()).toHaveLength(1)
  expect(core.search('oversize')).toEqual([])
  expect(core.detail(chatId)).toMatchObject({ state: 'working', messages: [] })
  expect(core.db.prepare('SELECT count(*) AS count FROM attachments').get()?.count).toBe(0)
})

test('a targeted notice keeps the running turn stoppable and searchable', async () => {
  const core = await start()
  const gateway = await plugin()
  const { chatId } = core.send({ id: 'draft', text: 'Check status' })
  await gateway.command('inbound')
  await gateway.event({ type: 'start', chatId })
  await gateway.event({
    type: 'message',
    chatId,
    messageId: 'status',
    text: '\u{1f7e2}ready',
    proactive: true,
  })
  expect(core.detail(chatId)).toMatchObject({ active: true, state: 'inbox' })
  expect(() => core.action(chatId, 'done')).toThrow()
  core.action(chatId, 'stop')
  await gateway.command('stop')
  await gateway.event({ type: 'complete', chatId, outcome: 'stopped' })
  core.action(chatId, 'done')
  expect(core.search('ready')).toHaveLength(1)
})

test('a rejected reply leaves the notice quote for the next queued message', async () => {
  const core = await start()
  const gateway = await plugin()
  const chatId = await gateway.event({ type: 'message', messageId: 'report', text: 'Report' })
  core.send({ id: 'one', chatId, text: 'First' })
  const command = await gateway.next()
  core.send({ id: 'two', chatId, text: 'Second' })
  gateway.send({ type: 'error', id: command.id, code: 'invalid', message: 'Failed' })
  expect(await gateway.command('inbound')).toMatchObject({
    text: 'Second',
    quote: { messageId: 'report', text: 'Report' },
  })
  core.send({ id: 'three', chatId, text: 'Third' })
  expect(await gateway.command('inbound')).not.toHaveProperty('quote')
})

test('replays completed work before failing interrupted turns and releasing queued input', async () => {
  const core = await start()
  const first = await plugin()
  const { chatId } = core.send({ id: 'a', text: 'interrupted' })
  await first.command('inbound')
  const completed = core.send({ id: 'b', text: 'finished offline' }).chatId
  await first.command('inbound')
  await first.event({ type: 'start', chatId })
  first.ws.close()
  await once(first.ws, 'close')
  const queued = core.send({ id: 'c', text: 'pending' }).chatId
  const second = await plugin('gateway', 'hermes', 'next')
  await second.event({ type: 'complete', chatId: completed, outcome: 'success' })
  await second.event({ type: 'restart' }, 'ack', 'next')
  expect((await second.command('inbound')).chatId).toBe(queued)
  expect(core.detail(chatId)).toMatchObject({ state: 'inbox', reason: 'failure', active: false })
  expect(core.detail(completed)).toMatchObject({ state: 'inbox', reason: 'reply' })
  await second.event({ type: 'start', chatId: queued })
  await second.event({ type: 'restart' }, 'ack', 'next')
  expect(core.detail(queued)?.state).toBe('working')
  const same = await plugin('gateway', 'hermes', 'next')
  core.send({ id: 'd', text: 'after reconnect' })
  expect((await same.command('inbound')).text).toBe('after reconnect')
})

test('reserves fresh IDs for offline handoffs and grouped notices', async () => {
  const core = await start()
  const gateway = await plugin()
  const newChatId = randomUUID()
  const notice = { type: 'message', newChatId, proactive: true, text: 'status', messageId: 'a' }
  expect(await gateway.event(notice, 'ack', 'one')).toBe(newChatId)
  expect(await gateway.event(notice, 'ack', 'one')).toBe(newChatId)
  await gateway.event({
    type: 'message',
    chatId: newChatId,
    messageId: 'b',
    text: '',
    files: [file],
  })
  expect(core.detail(newChatId)?.messages).toHaveLength(2)
  await gateway.event({ type: 'open', newChatId }, 'error')
  await gateway.event({ ...notice, chatId: newChatId }, 'error')
  const thread = randomUUID()
  expect(await gateway.event({ type: 'open', newChatId: thread })).toBe(thread)
})

test('a pending background approval survives parent completion', async () => {
  const core = await start()
  const gateway = await plugin()
  const { chatId } = core.send({ id: 'one', text: 'Start job' })
  await gateway.command('inbound')
  await gateway.event({
    type: 'prompt',
    chatId,
    requestId: 'job',
    kind: 'approval',
    text: 'check',
    options: ['deny'],
  })
  await gateway.event({ type: 'complete', chatId, outcome: 'success' })
  expect(core.detail(chatId)?.prompts).toHaveLength(1)
  core.answer(chatId, 'job', 'deny')
  expect(await gateway.command('answer')).toMatchObject({ answer: 'deny' })
  expect(core.detail(chatId)).toMatchObject({ state: 'inbox', active: false, prompts: [] })
})

test('cutover authenticates the gateway but holds its outbox until writes resume', async () => {
  let paused = true
  server = await startServer({ port: 0, secret, version: '1.2.3', paused: () => paused })
  const url = `http://127.0.0.1:${server.port}/api/`
  expect((await fetch(`${url}send`, { method: 'POST' })).status).toBe(503)
  const ws = socket()
  await once(ws, 'open')
  const messages: string[] = []
  ws.on('message', (data) => messages.push(JSON.parse(data.toString()).type))
  ws.send(
    JSON.stringify({
      type: 'hello',
      version: 1,
      agent: 'hermes',
      name: 'Hermes',
      role: 'gateway',
      instanceId: 'first',
    }),
  )
  await expect
    .poll(async () => await (await fetch(`${url}health`)).json())
    .toMatchObject({ version: '1.2.3', gateway: 'first' })
  expect(messages).toEqual([])
  paused = false
  await expect.poll(() => messages).toEqual(['ready'])
  paused = true
  ws.send(JSON.stringify({ type: 'restart', id: 'first' }))
  await once(ws, 'close')
  expect(messages).toEqual(['ready'])
  expect(server.core.started('hermes', 'first')).toBe(false)
})

test('stop and mark done sends a stop, keeps cancellation out of Inbox and surfaces failures', async () => {
  const core = await start()
  const gateway = await plugin()
  for (const outcome of ['stopped', 'success', 'failure']) {
    const { chatId } = core.send({ id: randomUUID(), text: 'Cleanup' })
    await gateway.command('inbound')
    await gateway.event({
      type: 'prompt',
      kind: 'approval',
      chatId,
      requestId: 'ask',
      text: 'Proceed?',
      options: ['once', 'deny'],
    })
    if (outcome === 'success') {
      await gateway.event({ type: 'complete', chatId, outcome })
      expect(core.detail(chatId)).toMatchObject({ active: false, reason: 'approval' })
    }
    const activity = core.detail(chatId)?.lastActivity ?? 0
    expect(() => core.stopAndDone(chatId, activity - 1)).toThrow('Conversation changed')
    core.stopAndDone(chatId, activity)
    expect(await gateway.command('stop')).toMatchObject({ chatId })
    expect(() => core.answer(chatId, 'ask', 'once')).toThrow()
    await gateway.event({ type: 'complete', chatId, outcome })
    expect(core.detail(chatId)).toMatchObject({
      state: outcome === 'failure' ? 'inbox' : 'done',
      reason: outcome === 'failure' ? 'failure' : 'stopped',
      active: false,
      unread: outcome === 'failure',
    })
  }
})
