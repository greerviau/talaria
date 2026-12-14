"""Exercise a real Hermes approval lease across the end of its parent turn."""

import asyncio
import os
import tempfile
import unittest
from unittest.mock import AsyncMock, Mock, patch


class BackgroundTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        home = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(
            patch.dict(
                os.environ, {"HOME": home, "HERMES_HOME": home + "/.hermes"}, clear=True
            )
        )
        from gateway.config import Platform, PlatformConfig
        from talaria.adapter import TalariaAdapter

        link = Mock(emit=AsyncMock())
        with (
            patch("talaria.adapter.Platform", return_value=Platform.LOCAL),
            patch("talaria.adapter._link", return_value=link),
        ):
            self.adapter = TalariaAdapter(PlatformConfig())
        self.link = link

    async def test_background_approval(self):
        from gateway.platforms.event import MessageEvent, ProcessingOutcome
        from tools import approval, approval_notify_lease

        adapter, link = self.adapter, self.link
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

    async def test_inbound_message_passes_native_admission(self):
        from gateway.session_envelope import snapshot_native

        self.adapter.handle_message = AsyncMock()
        await self.adapter._dispatch(
            {"type": "inbound", "id": "one", "chatId": "chat", "text": "Hello"}
        )
        event = self.adapter.handle_message.await_args.args[0]
        runner = Mock()
        runner.config.multiplex_profiles = False
        runner._adapter_for_source.return_value = self.adapter
        runner._is_user_authorized_for_source.return_value = True
        self.assertEqual(snapshot_native(runner, event)["text"], "Hello")

    async def test_idle_stop_does_not_start_a_new_turn(self):
        finished = asyncio.Event()

        async def emit(kind, **fields):
            if kind == "complete":
                finished.set()

        self.link.emit.side_effect = emit
        self.adapter.set_message_handler(AsyncMock(return_value="No active session."))
        await self.adapter._dispatch({"type": "stop", "id": "stop", "chatId": "chat"})
        await asyncio.wait_for(finished.wait(), timeout=5)
        calls = self.link.emit.await_args_list
        self.assertEqual([call.args[0] for call in calls], ["message", "complete"])
        self.assertEqual(calls[-1].kwargs["outcome"], "success")
