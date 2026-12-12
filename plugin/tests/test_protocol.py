import unittest
from urllib.parse import urlsplit

from talaria.protocol import DEFAULT_URL, MAX_FILES_BYTES, MAX_FRAME, VERSION


class ProtocolTests(unittest.TestCase):
    def test_default_endpoint(self):
        url = urlsplit(DEFAULT_URL)
        self.assertEqual(
            (url.scheme, url.hostname, url.port), ("ws", "127.0.0.1", 7720)
        )
        self.assertEqual(url.path, "/api/plugin")
        self.assertEqual(VERSION, 1)

    def test_base64_files_fit_in_one_frame(self):
        self.assertLess(4 * ((MAX_FILES_BYTES + 2) // 3), MAX_FRAME)
