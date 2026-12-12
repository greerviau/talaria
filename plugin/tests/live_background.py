"""Exercise a real Hermes approval lease across the end of its parent turn."""

import asyncio
import os
import tempfile
import unittest
from unittest.mock import AsyncMock, Mock, patch


class BackgroundTests(unittest.IsolatedAsyncioTestCase):
    async def test_background_approval(self):
        home = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(
            patch.dict(
                os.environ, {"HOME": home, "HERMES_HOME": home + "/.hermes"}, clear=True
            )
        )
        from gateway.config import Platform, PlatformConfig
        from gateway.platforms.event import MessageEvent, ProcessingOutcome
        from talaria.adapter import TalariaAdapter
        from tools import approval, approval_notify_lease

        link = Mock(emit=AsyncMock())
        with (
            patch("talaria.adapter.Platform", return_value=Platform.LOCAL),
            patch("talaria.adapter._link", return_value=link),
        ):
            adapter = TalariaAdapter(PlatformConfig())
        event = MessageEvent(text="parent", source=adapter._source("chat"))
        loop = asyncio.get_running_loop()
        shown = loop.create_future()

        async def show(data):
            request = data["request_id"]
            await adapter.send_exec_approval(
                "chat", data["command"], "session", request_id=request
            )
            shown.set_result(request)

        def notify(data):
            asyncio.run_coroutine_threadsafe(show(data), loop).result(timeout=5)

        lease = approval_notify_lease.NotifyLease("session", notify)
        self.addCleanup(lease.release)
        worker = asyncio.create_task(
            asyncio.to_thread(
                approval_notify_lease.run,
                lease,
                lambda: approval._await_gateway_decision(
                    "session", lease.notify, {"command": "echo test"}
                ),
            )
        )
        request = await asyncio.wait_for(shown, timeout=10)
        approval.unregister_gateway_notify("session")
        await adapter.on_processing_complete(event, ProcessingOutcome.SUCCESS)
        link.queue.assert_not_called()
        adapter.answer({"chatId": "chat", "requestId": request, "answer": "once"})
        self.assertEqual((await worker)["choice"], "once")
        link.queue.assert_called_once_with("expire", chatId="chat", requestId=request)
