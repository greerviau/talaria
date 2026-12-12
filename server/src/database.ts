import { DatabaseSync } from 'node:sqlite'

export function words(text: string) {
  return text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
}

export function openDatabase(path: string) {
  const db = new DatabaseSync(path)
  db.function('search_terms', { deterministic: true }, (value) => words(String(value)).join(' '))
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, photo BLOB, mime TEXT
    );
    INSERT OR IGNORE INTO agents(id,name) VALUES ('hermes','Hermes');
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents,
      title TEXT, renamed INTEGER DEFAULT 0, notice_id TEXT, active INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL CHECK(state IN ('working','inbox','done')),
      reason TEXT NOT NULL DEFAULT 'reply', unread INTEGER NOT NULL DEFAULT 0,
      last_activity INTEGER NOT NULL
    );
    -- Keep the row IDs used by FTS5 stable across VACUUM.
    CREATE TABLE IF NOT EXISTS messages (
      sequence INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
      chat_id TEXT NOT NULL REFERENCES conversations ON DELETE CASCADE,
      platform_id TEXT, author TEXT NOT NULL, text TEXT NOT NULL,
      interim INTEGER NOT NULL, created INTEGER NOT NULL,
      UNIQUE(chat_id, platform_id)
    );
    CREATE INDEX IF NOT EXISTS by_chat ON messages(chat_id);
    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY, message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      name TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS by_message ON attachments(message_id);
    CREATE TABLE IF NOT EXISTS prompts (
      chat_id TEXT NOT NULL REFERENCES conversations ON DELETE CASCADE, request_id TEXT NOT NULL,
      kind TEXT NOT NULL, text TEXT NOT NULL, options TEXT NOT NULL, multi INTEGER NOT NULL DEFAULT 0, answer TEXT, expired INTEGER DEFAULT 0,
      PRIMARY KEY(chat_id, request_id)
    );
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY, name TEXT, session_hash TEXT UNIQUE, last_seen INTEGER
    );
    CREATE TABLE IF NOT EXISTS subscriptions (
      endpoint TEXT PRIMARY KEY, device_id TEXT REFERENCES devices(id) ON DELETE CASCADE, p256dh TEXT, auth TEXT
    );
    CREATE TABLE IF NOT EXISTS commands (
      id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES conversations ON DELETE CASCADE,
      payload TEXT NOT NULL
    );
    -- Keep IDs after deletion so a lost ack cannot resurrect a conversation.
    CREATE TABLE IF NOT EXISTS receipts (
      source TEXT NOT NULL, id TEXT NOT NULL, chat_id TEXT NOT NULL, PRIMARY KEY(source,id)
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS message_index USING fts5(text,content='messages');
    CREATE TRIGGER IF NOT EXISTS message_insert AFTER INSERT ON messages BEGIN
      INSERT INTO message_index(rowid,text) VALUES (new.rowid,search_terms(new.text));
    END;
    CREATE TRIGGER IF NOT EXISTS message_delete AFTER DELETE ON messages BEGIN
      INSERT INTO message_index(message_index,rowid,text) VALUES ('delete',old.rowid,search_terms(old.text));
    END;
    CREATE TRIGGER IF NOT EXISTS message_edit AFTER UPDATE OF text ON messages BEGIN
      INSERT INTO message_index(message_index,rowid,text) VALUES ('delete',old.rowid,search_terms(old.text));
      INSERT INTO message_index(rowid,text) VALUES (new.rowid,search_terms(new.text));
    END;

    CREATE VIEW IF NOT EXISTS pending AS
      SELECT * FROM prompts WHERE answer IS NULL AND expired=0;
    CREATE VIEW IF NOT EXISTS summaries AS
      SELECT c.id, c.agent_id AS agentId, a.name AS agentName, a.photo IS NOT NULL AS hasPhoto,
        c.state, c.active, c.reason, c.unread, c.last_activity AS lastActivity,
        coalesce(c.title, (SELECT substr(trim(text),1,80) FROM messages
          WHERE chat_id=c.id AND trim(text)<>'' ORDER BY rowid LIMIT 1), 'New chat') AS title,
        coalesce((SELECT substr(text,1,200) FROM pending WHERE chat_id=c.id LIMIT 1),
          (SELECT substr(text,1,200) FROM messages WHERE chat_id=c.id ORDER BY rowid DESC LIMIT 1), '') AS snippet
      FROM conversations c JOIN agents a ON c.agent_id=a.id;
  `)
  return db
}
