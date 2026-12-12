import { z } from 'zod'

export const MAX_FRAME = 32 * 1024 * 1024
export const MAX_FILES_BYTES = 20 * 1024 * 1024

const text = z.string().refine((s) => !s.includes('\0') && !/\p{Surrogate}/u.test(s))
const required = text.refine((s) => s.trim().length > 0)
export const identifier = required.max(256)
const file = z.strictObject({
  name: required.max(1024).refine((s) => !/[\r\n]/.test(s)),
  mime: z
    .string()
    .max(255)
    .regex(/^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/),
  data: z.string(),
})
export type File = z.infer<typeof file>
const content = { text, files: z.array(file).optional() }
export const sendInput = z.strictObject({
  id: identifier,
  chatId: identifier.optional(),
  ...content,
})
export const hello = z.strictObject({
  type: z.literal('hello'),
  version: z.literal(1),
  agent: identifier,
  name: required.max(256),
  role: z.enum(['gateway', 'sender']),
  instanceId: identifier.optional(),
  pluginSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
})

const target = { id: identifier, chatId: identifier }
export const frame = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('ack'), id: identifier, chatId: identifier.optional() }),
  z.strictObject({ type: z.literal('error'), id: identifier, code: required, message: required }),
  z.strictObject({ type: z.literal('restart'), id: identifier }),
  z.strictObject({
    type: z.literal('open'),
    id: identifier,
    newChatId: z.uuid().optional(),
    title: required.optional(),
  }),
  z.strictObject({
    type: z.literal('message'),
    ...sendInput.shape,
    newChatId: z.uuid().optional(),
    messageId: identifier,
    interim: z.boolean().optional(),
    proactive: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal('edit'), ...target, messageId: identifier, text }),
  z.strictObject({ type: z.literal('start'), ...target }),
  z.strictObject({
    type: z.literal('complete'),
    ...target,
    outcome: z.enum(['success', 'failure', 'stopped']),
  }),
  z.strictObject({ type: z.literal('title'), ...target, title: required }),
  z
    .strictObject({
      type: z.literal('prompt'),
      ...target,
      requestId: identifier,
      text: required,
      kind: z.enum(['approval', 'clarify']),
      options: z.array(required),
      multiSelect: z.boolean().optional(),
    })
    .refine(
      ({ kind, options }) =>
        kind === 'clarify' ||
        (options.length > 0 &&
          options.every((o) => ['once', 'deny', 'session', 'always'].includes(o))),
    ),
  z.strictObject({ type: z.literal('expire'), ...target, requestId: identifier }),
])
export type Event = Exclude<z.infer<typeof frame>, { type: 'ack' | 'error' | 'restart' }>

export function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

export function decodeFiles(files: File[] = []) {
  let remaining = MAX_FILES_BYTES
  return files.map(({ name, mime, data }) => {
    if (data.length > 4 * Math.ceil(remaining / 3)) fail(413, 'Attachments exceed 20 MiB')
    const bytes = Buffer.from(data, 'base64')
    if (bytes.toString('base64') !== data) fail(400, 'Invalid base64 attachment')
    remaining -= bytes.length
    if (remaining < 0) fail(413, 'Attachments exceed 20 MiB')
    return { name, mime, bytes }
  })
}
