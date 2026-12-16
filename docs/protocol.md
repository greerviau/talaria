# Talaria plugin protocol v1

The gateway connects to `ws://127.0.0.1:7720/api/plugin` with
`Authorization: Bearer <pairing secret>`. Only the local plugin and standalone
sender use this endpoint. Browser origins and missing or incorrect secrets
fail the HTTP upgrade.

Send one JSON object per WebSocket text message. The maximum message is 32 MiB.
Use WebSocket ping and pong frames for liveness. They have no application effects.

## Connect and recover

The first object identifies the role and the agent.

```json
{ "type": "hello", "version": 1, "agent": "hermes", "name": "Hermes", "role": "gateway" }
```

The server replies with `{"type":"ready","version":1}`. Only the current
gateway receives commands. A standalone process uses role `sender` to deliver
messages without replacing that gateway. A failed handshake ends the connection.

Each subsequent event or command has a string `type` and a unique string `id`.
The receiver accepts it once and responds with `{"type":"ack","id":"..."}`.
The server returns the assigned `chatId` on creation. A permanent rejection
returns `{"type":"error","id":"...","code":"...","message":"..."}`.
Do not acknowledge a response or retry a permanent rejection. Correct the
request and use a new ID. If the connection breaks, reconnect, repeat the
handshake and resend unacknowledged work in order with its original IDs.
Receivers deduplicate retries. The transport ID is independent of the message
ID used for edits and the request ID used for prompts.

The installed gateway includes `pluginSha256` in hello. It sends the
release digest of the plugin files at import time, including on reconnect.
This lets the updater verify which code the gateway loaded.

A gateway with durable replay includes an `instanceId` in hello. It persists
a `restart` event with that ID once per process, after any events left by its
predecessor and before new work. The server holds commands until it has
acknowledged this marker. Reconnecting the same process keeps the same ID.
On restart, acknowledged turns without a completion become failures. Queued
owner messages remain eligible for delivery.

For `open` or a new home notice, the gateway can supply a fresh UUID as
`newChatId` instead of waiting for a server allocation. This lets Hermes
queue follow-up files and seed the session while the server is offline.
Never combine it with `chatId` or reuse an existing conversation ID.

## Gateway or sender to server

Fields below are in addition to `type` and `id`. A question mark means optional.
IDs, text, names and titles are strings. Flags are booleans and default to false.

| Type     | Fields                                                             | Effect                                                                                                                                                              |
| -------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| restart  | none                                                               | Finish interrupted turns after replay. Only the active gateway may send this event.                                                                                 |
| open     | newChatId?, title?                                                 | Reserve a conversation for a continuable delivery. The acknowledgement supplies its chat ID.                                                                        |
| message  | chatId?, newChatId?, messageId, text, interim?, proactive?, files? | Set proactive to true for new and targeted notices. Omit chatId for a new notice. Reuse the returned chat ID with proactive false for later files in that delivery. |
| edit     | chatId, messageId, text                                            | Replace the text of the named agent message.                                                                                                                        |
| start    | chatId                                                             | Mark the conversation Working.                                                                                                                                      |
| complete | chatId, outcome                                                    | End the turn with success, failure or stopped.                                                                                                                      |
| title    | chatId, title                                                      | Supply a session title unless the owner renamed the conversation.                                                                                                   |
| prompt   | chatId, requestId, kind, text, options                             | Show an approval or clarify request.                                                                                                                                |
| expire   | chatId, requestId                                                  | Retire an unanswered prompt.                                                                                                                                        |

A prompt's kind is `approval` or `clarify`. Text holds the full command or
question. Options are an array of strings. For approval, send only the offered
values from `once`, `deny`, `session` and `always`. Clarify also allows a typed reply. Set the optional boolean `multiSelect` on
a clarify prompt to accept a nonempty array of distinct offered strings as
the answer. A typed answer remains a string. Hermes interprets `skip` and
numbered choices. A background approval stays open after a successful parent
turn until the gateway expires it or receives an answer.

A completed turn, pending prompt or proactive notice brings a conversation into
Inbox. Interim updates and streamed edits never change attention state.

## Server to gateway

Every command includes a `chatId`. The gateway uses it as the Hermes session's
chat identifier.

| Type    | Additional fields    | Effect                                                                                           |
| ------- | -------------------- | ------------------------------------------------------------------------------------------------ |
| inbound | text, files?, quote? | Deliver an owner message. On the first reply to a notice, quote contains its messageId and text. |
| stop    |                      | Interrupt the turn, including a turn waiting for an answer.                                      |
| answer  | requestId, answer    | Resolve the matching live prompt with one offered choice or a typed clarify answer.              |

Both directions carry attachments in a `files` array. Each object contains
a display filename `name`, a MIME type `mime` and standard base64 `data`.
The limit is 20 MiB of decoded bytes per message. Treat filenames as display
text and generate local storage paths independently.

Hermes has no attachment tool. The plugin's platform hint tells the model to
write `MEDIA:/absolute/path/to/file` in a reply. Hermes removes the tag, checks
the path against its delivery policy and passes the file to the plugin. Each
file arrives as its own message. A conversation keeps the hint it started with
until Hermes rebuilds its system prompt.
