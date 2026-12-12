"""Kill a gateway with the first notice in flight and all followups on disk."""

import asyncio
import sys
from pathlib import Path

from live_gateway import GatewayCase


async def queue_reports():
    from cron.execution_identity import enter_cron_execution, exit_cron_execution
    from gateway.config import Platform, load_gateway_config
    from hermes_cli import plugins

    plugins.discover_plugins()
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from talaria.adapter import TalariaAdapter, standalone

    config = load_gateway_config().platforms[Platform("talaria")]
    adapter = TalariaAdapter(config)
    await adapter.connect()
    async with asyncio.timeout(10):
        notice = await adapter.send(
            "home", "shutdown", metadata={"_interim_send": True}
        )
        assert notice.success, notice
        for name in ("flat", "continuation"):
            token = enter_cron_execution({"id": name}, name, {})
            metadata = {"job_id": name}
            if name == "continuation":
                metadata["thread_id"] = await adapter.create_handoff_thread(
                    "home", name
                )
            result = await adapter.send("home", name, metadata=metadata)
            assert result.success, result
            send = await asyncio.to_thread(
                adapter.send_document,
                "home",
                "report.txt",
                metadata={"thread_id": metadata.get("thread_id")},
            )
            result = await send
            assert result.success, result
            exit_cron_execution(token)
        receipt = await standalone(config, "home", "check receipt")
        assert receipt == {"error": "Standalone rejected"}, receipt
    print("queued", flush=True)
    await asyncio.Event().wait()


class ReplayTests(GatewayCase):
    async def start_gateway(self):
        self.hold = "message"
        proc = await asyncio.create_subprocess_exec(
            sys.executable,
            str(Path(__file__).resolve()),
            cwd=self.home,
            env=self.env,
            stdout=asyncio.subprocess.PIPE,
            stderr=self.log,
        )
        try:
            async with asyncio.timeout(120):
                while line := await proc.stdout.readline():
                    if line.strip() == b"queued":
                        break
                else:
                    self.fail(self.diagnostics())
                self.unacked = await self.wait("message", contains="shutdown")
        finally:
            if proc.returncode is None:
                proc.kill()
            await proc.wait()
        self.events = [e for e in self.events if e.get("text") != "check receipt"]
        self.assertEqual([e["type"] for e in self.events], ["restart", "message"])
        self.hold = None
        self.model.report.unlink()
        await super().start_gateway()

    async def test_replay(self):
        await self.command("inbound", "next", text="after restart")
        await self.wait("complete", "next")
        self.assertEqual(len(set(self.instances)), 2)
        events = [e for e in self.events[2:] if e["type"] != "ack"]
        self.assertEqual(
            [e["type"] for e in events[:8]],
            [
                "message",
                "message",
                "message",
                "open",
                "message",
                "message",
                "restart",
                "start",
            ],
        )
        notice, flat, file, opened, brief, attachment, restart, _ = events[:8]
        self.assertEqual(notice, self.unacked)
        self.assertFalse(notice["interim"])
        self.assertTrue(notice["proactive"])
        self.assertEqual(len({e["newChatId"] for e in (notice, flat, opened)}), 3)
        self.assertEqual(file["chatId"], flat["newChatId"])
        self.assertEqual(brief["chatId"], opened["newChatId"])
        self.assertEqual(attachment["chatId"], opened["newChatId"])
        self.assertEqual(file["files"], attachment["files"])
        self.assertEqual(file["files"][0]["name"], "report.txt")
        self.assertFalse(file["proactive"])
        self.assertFalse(attachment["proactive"])
        self.assertNotEqual(restart["id"], self.events[0]["id"])


if __name__ == "__main__":
    asyncio.run(queue_reports())
