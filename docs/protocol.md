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

## Gateway or sender to server

Fields below are in addition to `type` and `id`. A question mark means optional.
IDs, text, names and titles are strings. Flags are booleans and default to false.

| Type     | Fields                                                 | Effect                                                                                                                                                                  |
| -------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| open     | title?                                                 | Reserve a conversation for a continuable delivery. The acknowledgement supplies its chat ID.                                                                            |
| message  | chatId?, messageId, text, interim?, proactive?, files? | Append an agent message. Omit chatId for a new notice. Use the returned chat ID for more files from that delivery. Set proactive for a notice sent to an existing chat. |
| edit     | chatId, messageId, text                                | Replace the text of the named agent message.                                                                                                                            |
| start    | chatId                                                 | Mark the conversation Working.                                                                                                                                          |
| complete | chatId, outcome                                        | End the turn with success, failure or stopped.                                                                                                                          |
| title    | chatId, title                                          | Supply a session title unless the owner renamed the conversation.                                                                                                       |
| prompt   | chatId, requestId, kind, text, options                 | Show an approval or clarify request.                                                                                                                                    |
| expire   | chatId, requestId                                      | Retire an unanswered prompt.                                                                                                                                            |

A prompt's kind is `approval` or `clarify`. Text holds the full command or
question. Options are an array of strings. For approval, send only the offered
values from `once`, `deny`, `session` and `always`. Clarify also allows a typed reply.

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
