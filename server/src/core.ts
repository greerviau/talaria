import { randomUUID } from 'node:crypto'
import type { SQLInputValue } from 'node:sqlite'
import { openDatabase, words } from './database.ts'
import { decodeFiles, type Event, type File, fail, MAX_FRAME, sendInput } from './protocol.ts'

export interface Conversation {
  id: string
  title: string
  agentId: string
  agentName: string
  hasPhoto: boolean
  state: 'working' | 'inbox' | 'done'
  reason: 'reply' | 'approval' | 'clarify' | 'scheduled' | 'failure' | 'stopped'
  active: boolean
  unread: boolean
  lastActivity: number
  snippet: string
}

interface Message {
  id: string
  author: 'owner' | 'agent' | 'system'
  text: string
  interim: boolean
  created: number
  files: { id: string; name: string; mime: string; size: number }[]
}

interface Prompt {
  requestId: string
  kind: 'approval' | 'clarify'
  text: string
  multiSelect?: boolean
  options: string[]
}

export interface Detail extends Conversation {
  messages: Message[]
  prompts: Prompt[]
}

export interface Hit {
  chat: Conversation
  text: string
  messageId: string
}

type Change = (chatId: string, inbox: boolean) => void
type Action = 'read' | 'stop' | 'done' | 'reopen' | 'reopen-unread' | 'rename' | 'delete'
type Input = { id: string; chatId?: string; text: string; files?: File[] }

function summary(row: Record<string, unknown>): Conversation {
  return {
    ...row,
    active: Boolean(row.active),
    unread: Boolean(row.unread),
    hasPhoto: Boolean(row.hasPhoto),
  } as Conversation
}

export class Core {
  readonly db
  private listeners = new Set<Change>()

  constructor(path: string) {
    this.db = openDatabase(path)
  }

  close() {
    this.listeners.clear()
    this.db.close()
  }

  onChange(fn: Change) {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  private run(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).run(...args)
  }

  private get(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).get(...args)
  }

  private all(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).all(...args)
  }

  list() {
    return this.all('SELECT * FROM summaries ORDER BY lastActivity DESC').map(summary)
  }

  detail(chatId: string): Detail | undefined {
    const row = this.get('SELECT * FROM summaries WHERE id=?', chatId)
    if (!row) return
    const messages = this.all(
      `SELECT id,author,text,interim,created, (
        SELECT json_group_array(json_object('id',a.id,'name',a.name,'mime',a.mime,'size',length(a.data)) ORDER BY a.rowid)
        FROM attachments a WHERE a.message_id=m.id
      ) AS files FROM messages m WHERE chat_id=? ORDER BY rowid`,
      chatId,
    ).map(
      (m) =>
        ({
          ...m,
          interim: Boolean(m.interim),
          files: JSON.parse(String(m.files)),
        }) as Message,
    )
    const prompts = this.all(
      'SELECT request_id AS requestId,kind,text,multi AS multiSelect,options FROM pending WHERE chat_id=?',
      chatId,
    ).map(
      (p) =>
        ({
          ...p,
          multiSelect: Boolean(p.multiSelect),
          options: JSON.parse(String(p.options)),
        }) as Prompt,
    )
    return { ...summary(row), messages, prompts }
  }

  search(q: string): Hit[] {
    const terms = words(q)
    if (!terms.length) return []
    const query = terms.map((word) => `"${word}"`).join(' ')
    return this.all(
      `SELECT s.*,m.text,m.id AS messageId FROM message_index f
      JOIN messages m ON m.rowid=f.rowid JOIN summaries s ON s.id=m.chat_id
      WHERE message_index MATCH ? ORDER BY rank, m.rowid DESC`,
      query,
    ).map(({ text, messageId, ...row }) => ({
      chat: summary(row),
      text: String(text),
      messageId: String(messageId),
    }))
  }

  attachment(id: string) {
    return this.get('SELECT name,mime,data FROM attachments WHERE id=?', id) as
      | { name: string; mime: string; data: Uint8Array }
      | undefined
  }

  photo(agentId: string) {
    return this.get(
      'SELECT mime,photo AS data FROM agents WHERE id=? AND photo IS NOT NULL',
      agentId,
    ) as { mime: string; data: Uint8Array } | undefined
  }

  setPhoto(agentId: string, mime: string, data: Uint8Array) {
    if (!this.run('UPDATE agents SET mime=?,photo=? WHERE id=?', mime, data, agentId).changes)
      fail(404, 'Unknown agent')
    this.agentChanged(agentId)
  }

  register(agent: string, name: string) {
    const result = this.run(
      `INSERT INTO agents(id,name) VALUES (?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name WHERE name<>excluded.name`,
      agent,
      name,
    )
    if (result.changes) this.agentChanged(agent)
  }

  private agentChanged(agent: string) {
    for (const { id } of this.all('SELECT id FROM conversations WHERE agent_id=?', agent))
      this.notify(String(id), false)
  }

  private notify(chatId: string, push: boolean) {
    for (const fn of this.listeners) fn(chatId, push)
  }

  private chat(chatId: string) {
    return this.get(
      'SELECT state,reason,active,unread,agent_id,notice_id,last_activity FROM conversations WHERE id=?',
      chatId,
    )
  }

  private write(chatId: string, change: () => void, reopen = false) {
    const before = this.chat(chatId)
    let push = false
    this.db.exec('BEGIN IMMEDIATE')
    try {
      change()
      const after = this.chat(chatId)
      push = !reopen && after?.state === 'inbox' && before?.state !== 'inbox'
      if (push) this.run('UPDATE conversations SET unread=1 WHERE id=?', chatId)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    this.notify(chatId, push)
  }

  private state(
    chatId: string,
    state: Conversation['state'],
    reason: Conversation['reason'] = 'reply',
  ) {
    this.run(
      `UPDATE conversations SET state=?,reason=?,
      unread=CASE WHEN ?='inbox' THEN unread ELSE 0 END,last_activity=? WHERE id=?`,
      state,
      reason,
      state,
      Date.now(),
      chatId,
    )
  }

  private create(chatId: string, agent: string, title?: string, noticeId?: string) {
    this.run(
      `INSERT INTO conversations(id,agent_id,title,notice_id,state,last_activity)
      VALUES (?,?,?,?,'working',?)`,
      chatId,
      agent,
      title ?? null,
      noticeId ?? null,
      Date.now(),
    )
  }

  private append(
    chatId: string,
    author: Message['author'],
    text: string,
    files?: File[],
    {
      platformId,
      interim = false,
      id = randomUUID(),
    }: { platformId?: string; interim?: boolean; id?: string } = {},
  ) {
    const created = Date.now()
    this.run(
      `INSERT INTO messages(id,chat_id,platform_id,author,text,interim,created) VALUES (?,?,?,?,?,?,?)`,
      id,
      chatId,
      platformId ?? null,
      author,
      text,
      Number(interim),
      created,
    )
    for (const file of decodeFiles(files)) {
      this.run(
        'INSERT INTO attachments(id,message_id,name,mime,data) VALUES (?,?,?,?,?)',
        randomUUID(),
        id,
        file.name,
        file.mime,
        file.bytes,
      )
    }
    this.run('UPDATE conversations SET last_activity=? WHERE id=?', created, chatId)
  }

  private enqueue(chatId: string, command: object) {
    const id = randomUUID()
    const payload = JSON.stringify({ id, chatId, ...command })
    if (Buffer.byteLength(payload) > MAX_FRAME) fail(413, 'Command exceeds 32 MiB')
    this.run('INSERT INTO commands(id,chat_id,payload) VALUES (?,?,?)', id, chatId, payload)
  }

  nextCommand(agent: string) {
    return this.get(
      `SELECT q.id,q.payload FROM commands q JOIN conversations c ON c.id=q.chat_id
      WHERE c.agent_id=? ORDER BY q.rowid LIMIT 1`,
      agent,
    ) as { id: string; payload: string } | undefined
  }

  settle(agent: string, id: string, error?: string) {
    const row = this.get(
      `SELECT q.chat_id,q.payload FROM commands q JOIN conversations c ON c.id=q.chat_id
      WHERE c.agent_id=? AND q.id=?`,
      agent,
      id,
    )
    if (!row) return
    if (!error) {
      this.run('DELETE FROM commands WHERE id=?', id)
      return
    }
    const chatId = String(row.chat_id)
    this.write(chatId, () => {
      this.run('DELETE FROM commands WHERE id=?', id)
      const { quote } = JSON.parse(String(row.payload))
      const next = this.get(
        "SELECT id, payload FROM commands WHERE chat_id=? AND json_extract(payload,'$.type')='inbound' ORDER BY rowid LIMIT 1",
        chatId,
      )
      if (quote) {
        if (next) {
          const payload = JSON.stringify({ ...JSON.parse(String(next.payload)), quote })
          this.run('UPDATE commands SET payload=? WHERE id=?', payload, String(next.id))
        } else this.run('UPDATE conversations SET notice_id=? WHERE id=?', quote.messageId, chatId)
      }
      this.append(chatId, 'system', error)
      if (!next && !this.waiting(chatId)) {
        this.run('UPDATE conversations SET active=0 WHERE id=?', chatId)
        this.state(chatId, 'inbox', 'failure')
      }
    })
  }

  private receipt(source: string, id: string) {
    return this.get('SELECT chat_id FROM receipts WHERE source=? AND id=?', source, id)?.chat_id as
      | string
      | undefined
  }

  send(input: Input) {
    const parsed = sendInput.safeParse(input)
    if (!parsed.success) fail(400, 'Invalid message')
    const { id, text, files } = parsed.data
    if (!text.trim() && !files?.length) fail(400, 'Empty message')
    const prior = this.receipt('owner', id)
    if (prior) return { chatId: prior }
    const chatId = input.chatId ?? randomUUID()
    this.write(chatId, () => {
      if (!input.chatId) this.create(chatId, 'hermes')
      const chat = this.chat(chatId)
      if (!chat) fail(404, 'Unknown conversation')
      if (this.waiting(chatId)) fail(409, 'Answer the pending prompt first')
      const quote = chat.notice_id
        ? this.get(
            'SELECT platform_id AS messageId,text FROM messages WHERE chat_id=? AND platform_id=?',
            chatId,
            chat.notice_id,
          )
        : undefined
      if (quote) this.run('UPDATE conversations SET notice_id=NULL WHERE id=?', chatId)
      // Keep the outbox identity so the UI can reconcile independently arriving updates.
      this.append(chatId, 'owner', text, files, { id: `owner:${id}` })
      this.enqueue(chatId, { type: 'inbound', text, files, quote })
      this.run('UPDATE conversations SET active=1 WHERE id=?', chatId)
      this.state(chatId, 'working')
      this.run("INSERT INTO receipts(source,id,chat_id) VALUES ('owner',?,?)", id, chatId)
    })
    return { chatId }
  }

  private waiting(chatId: string) {
    return this.get('SELECT kind FROM pending WHERE chat_id=? LIMIT 1', chatId)?.kind as
      | Prompt['kind']
      | undefined
  }

  private resume(chatId: string) {
    const kind = this.waiting(chatId)
    if (kind) this.state(chatId, 'inbox', kind)
    else if (this.chat(chatId)?.active) this.state(chatId, 'working')
    else this.state(chatId, 'inbox', 'reply')
  }

  private expireAll(chatId: string) {
    this.run('UPDATE prompts SET expired=1 WHERE chat_id=? AND answer IS NULL', chatId)
  }

  answer(chatId: string, requestId: string, answer: string | string[]) {
    if (!this.chat(chatId)) fail(404, 'Unknown conversation')
    const prompt = this.get(
      'SELECT kind,options,multi FROM pending WHERE chat_id=? AND request_id=?',
      chatId,
      requestId,
    )
    if (!prompt) fail(409, 'Prompt is no longer pending')
    const choices: string[] = JSON.parse(String(prompt.options))
    if (Array.isArray(answer)) {
      if (
        prompt.kind !== 'clarify' ||
        !prompt.multi ||
        !answer.length ||
        new Set(answer).size !== answer.length ||
        answer.some((value) => !choices.includes(value))
      )
        fail(400, 'Invalid selection')
    } else if (!answer.trim() || (prompt.kind === 'approval' && !choices.includes(answer)))
      fail(400, 'Invalid answer')
    this.write(chatId, () => {
      this.run(
        'UPDATE prompts SET answer=? WHERE chat_id=? AND request_id=?',
        typeof answer === 'string' ? answer : JSON.stringify(answer),
        chatId,
        requestId,
      )
      this.enqueue(chatId, { type: 'answer', requestId, answer })
      this.resume(chatId)
    })
  }

  stopAndDone(chatId: string, lastActivity: number) {
    this.write(chatId, () => {
      const chat = this.chat(chatId)
      if (!chat) fail(404, 'Unknown conversation')
      if (
        chat.state !== 'inbox' ||
        chat.last_activity !== lastActivity ||
        (!chat.active && !this.waiting(chatId))
      )
        fail(409, 'Conversation changed. Check the inbox and try again.')
      this.expireAll(chatId)
      this.enqueue(chatId, { type: 'stop' })
      this.run('UPDATE conversations SET active=0 WHERE id=?', chatId)
      this.state(chatId, 'done', 'stopped')
    })
  }

  action(chatId: string, action: Action, title?: string) {
    const chat = this.chat(chatId)
    if (!chat) fail(404, 'Unknown conversation')
    if (action === 'read' && !chat.unread) return
    this.write(
      chatId,
      () => {
        switch (action) {
          case 'read':
            this.run('UPDATE conversations SET unread=0 WHERE id=?', chatId)
            break
          case 'rename':
            if (!title?.trim()) fail(400, 'Missing title')
            this.run('UPDATE conversations SET title=?,renamed=1 WHERE id=?', title.trim(), chatId)
            break
          case 'delete':
            this.run('DELETE FROM conversations WHERE id=?', chatId)
            break
          case 'stop':
            if (!chat.active && chat.state !== 'working' && !this.waiting(chatId))
              fail(409, 'No running turn')
            this.expireAll(chatId)
            this.state(chatId, 'working')
            this.enqueue(chatId, { type: 'stop' })
            break
          case 'done':
            if (chat.active || chat.state !== 'inbox' || this.waiting(chatId))
              fail(409, 'Cannot finish an active turn')
            this.state(chatId, 'done', chat.reason as Conversation['reason'])
            break
          case 'reopen':
          case 'reopen-unread':
            if (chat.state !== 'done') fail(409, 'Conversation is not done')
            this.state(chatId, 'inbox', chat.reason as Conversation['reason'])
            if (action === 'reopen-unread')
              this.run('UPDATE conversations SET unread=1 WHERE id=?', chatId)
            break
          default:
            fail(400, 'Unknown action')
        }
      },
      action === 'reopen' || action === 'reopen-unread',
    )
  }

  started(agent: string, instance: string) {
    return Boolean(this.receipt(`restart:${agent}`, instance))
  }

  restart(agent: string, instance: string) {
    if (this.started(agent, instance)) return
    // Finish replay first. An unacknowledged inbound command still has a chance to run.
    const interrupted = this.all(
      `SELECT id FROM conversations c WHERE agent_id=?
      AND (active=1 OR EXISTS (SELECT 1 FROM pending WHERE chat_id=c.id))
      AND NOT EXISTS (SELECT 1 FROM commands WHERE chat_id=c.id AND json_extract(payload,'$.type')='inbound')`,
      agent,
    )
    for (const row of interrupted) {
      const chatId = String(row.id)
      this.write(chatId, () => {
        this.expireAll(chatId)
        this.run('UPDATE conversations SET active=0 WHERE id=?', chatId)
        this.append(chatId, 'system', 'The gateway restarted before this turn finished.')
        this.state(chatId, 'inbox', 'failure')
      })
    }
    this.run(
      'INSERT INTO receipts(source,id,chat_id) VALUES (?,?,?)',
      `restart:${agent}`,
      instance,
      instance,
    )
  }

  receive(agent: string, event: Event) {
    const source = `plugin:${agent}`
    const prior = this.receipt(source, event.id)
    if (prior) return prior
    const target = event.type === 'open' ? undefined : event.chatId
    const reserved = event.type === 'open' || event.type === 'message' ? event.newChatId : undefined
    if (reserved && target) fail(400, 'Cannot reserve an existing chat')
    if (reserved && this.chat(reserved)) fail(409, 'Conversation already exists')
    const chatId = target ?? reserved ?? randomUUID()
    if (target && this.chat(target)?.agent_id !== agent) fail(404, 'Unknown conversation')
    this.write(chatId, () => {
      this.apply(chatId, agent, event)
      this.run('INSERT INTO receipts(source,id,chat_id) VALUES (?,?,?)', source, event.id, chatId)
    })
    return chatId
  }

  private apply(chatId: string, agent: string, event: Event) {
    switch (event.type) {
      case 'open':
        this.create(chatId, agent, event.title)
        break
      case 'message':
        if (event.interim && !event.chatId) fail(400, 'Interim message needs a conversation')
        if (!event.chatId) this.create(chatId, agent, undefined, event.messageId)
        if (
          this.get(
            'SELECT id FROM messages WHERE chat_id=? AND platform_id=?',
            chatId,
            event.messageId,
          )
        )
          fail(409, 'Duplicate message')
        this.append(chatId, 'agent', event.text, event.files, {
          platformId: event.messageId,
          interim: event.interim,
        })
        if (!event.interim && (event.proactive || !event.chatId) && !this.waiting(chatId))
          this.state(chatId, 'inbox', 'scheduled')
        break
      case 'edit':
        if (
          !this.run(
            'UPDATE messages SET text=? WHERE chat_id=? AND platform_id=?',
            event.text,
            chatId,
            event.messageId,
          ).changes
        )
          fail(404, 'Unknown message')
        break
      case 'title':
        this.run('UPDATE conversations SET title=? WHERE id=? AND renamed=0', event.title, chatId)
        break
      case 'start':
        this.run('UPDATE conversations SET active=1 WHERE id=?', chatId)
        this.resume(chatId)
        break
      case 'complete': {
        const chat = this.chat(chatId)
        this.run('UPDATE conversations SET active=0 WHERE id=?', chatId)
        if (event.outcome !== 'success') this.expireAll(chatId)
        // Acknowledging an inbox stop must not generate a new notification.
        if (chat?.state === 'done' && chat.reason === 'stopped' && event.outcome !== 'failure')
          break
        this.state(
          chatId,
          'inbox',
          this.waiting(chatId) ?? (event.outcome === 'success' ? 'reply' : event.outcome),
        )
        break
      }
      case 'prompt':
        if (
          !this.run(
            `INSERT OR IGNORE INTO prompts(chat_id,request_id,kind,text,options,multi)
          VALUES (?,?,?,?,?,?)`,
            chatId,
            event.requestId,
            event.kind,
            event.text,
            JSON.stringify(event.options),
            Number(!!event.multiSelect),
          ).changes
        )
          fail(409, 'Duplicate prompt')
        this.resume(chatId)
        break
      case 'expire':
        if (
          this.run(
            'UPDATE prompts SET expired=1 WHERE chat_id=? AND request_id=? AND expired=0 AND answer IS NULL',
            chatId,
            event.requestId,
          ).changes
        )
          this.resume(chatId)
        break
    }
  }
}
