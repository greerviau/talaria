import json
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from talaria.outbox import INSTANCE_ID, Outbox


class OutboxTests(unittest.TestCase):
    def test_private_ordered_queue_survives_adapter_replacement(self):
        profile = Path(self.enterContext(tempfile.TemporaryDirectory()))
        with closing(Outbox(profile)) as outbox:
            db = profile / "talaria/outbox.db"
            self.assertEqual(db.parent.stat().st_mode & 0o777, 0o700)
            self.assertEqual(db.stat().st_mode & 0o777, 0o600)
            key, frame = outbox.first()
            self.assertEqual(key, INSTANCE_ID)
            self.assertEqual(json.loads(frame), {"type": "restart", "id": key})
            outbox.remove(key)
            outbox.append("z", "first")
            outbox.append("a", "second")
        with closing(Outbox(profile)) as outbox:
            self.assertEqual(outbox.first(), ("z", "first"))
            outbox.remove("unknown")
            self.assertEqual(outbox.first(), ("z", "first"))
            outbox.remove("z")
            self.assertEqual(outbox.first(), ("a", "second"))
            outbox.remove("a")
            self.assertIsNone(outbox.first())

    def test_sender_queue_is_transient(self):
        with closing(Outbox()) as sender:
            self.assertIsNone(sender.first())
            sender.append("sender", "standalone")
        with closing(Outbox()) as sender:
            self.assertIsNone(sender.first())
