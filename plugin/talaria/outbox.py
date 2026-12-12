"""Ordered outbound frames for one Hermes profile."""

import json
import sqlite3
from uuid import uuid4

INSTANCE_ID = str(uuid4())
_started = set()


class Outbox:
    def __init__(self, home=None):
        path = ":memory:"
        if home is not None:
            directory = home / "talaria"
            directory.mkdir(mode=0o700, exist_ok=True)
            directory.chmod(0o700)
            path = directory / "outbox.db"
            path.touch(mode=0o600, exist_ok=True)
            path.chmod(0o600)
        self.db = sqlite3.connect(path)
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS pending ("
            "seq INTEGER PRIMARY KEY, id TEXT UNIQUE, frame TEXT NOT NULL)"
        )
        # A reconnect or adapter reload within this process is not a restart.
        if home is not None and path not in _started:
            key = INSTANCE_ID
            self.append(key, json.dumps({"type": "restart", "id": key}))
            _started.add(path)

    def append(self, key, frame):
        with self.db:
            self.db.execute(
                "INSERT INTO pending(id, frame) VALUES (?, ?)", (key, frame)
            )

    def first(self):
        return self.db.execute(
            "SELECT id, frame FROM pending ORDER BY seq LIMIT 1"
        ).fetchone()

    def remove(self, key):
        with self.db:
            self.db.execute("DELETE FROM pending WHERE id = ?", (key,))

    def close(self):
        self.db.close()
