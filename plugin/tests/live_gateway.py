import asyncio
import json
import os
import secrets
import sys
import tempfile
import unittest
from pathlib import Path
from uuid import UUID, uuid4

from gateway_fixture import profile, text
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed


class GatewayCase(unittest.IsolatedAsyncioTestCase):
    jobs = False

    async def asyncSetUp(self):
        self.secret = secrets.token_hex(24)
        self.events = []
        self.instances = []
        self.created = {}
        self.changed = asyncio.Event()
        self.ready = asyncio.Event()
        self.drop = None
        self.hold = None
        self.peer = await serve(self.receive, "127.0.0.1", 0)
        self.addAsyncCleanup(self.close_peer)
        port = self.peer.sockets[0].getsockname()[1]
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.env, self.model = self.enterContext(
            profile(
                self.home, f"ws://127.0.0.1:{port}/api/plugin", self.secret, timeout=6
            )
        )
        if self.jobs:
            await self.seed_jobs()
        # Leave only the subprocess log for CI to upload on failure.
        log_dir = Path(os.environ.get("RUNNER_TEMP") or self.home)
        self.log = self.enterContext((log_dir / f"talaria-{self.id()}.log").open("w"))
        await self.start_gateway()

    async def start_gateway(self):
        self.ready.clear()
        self.gateway = await asyncio.create_subprocess_exec(
            "hermes",
            "gateway",
            "run",
            "-v",
            env=self.env,
            cwd=self.home,
            stdout=self.log,
            stderr=self.log,
        )
        self.addAsyncCleanup(self.stop_gateway)
        try:
            async with asyncio.timeout(120):
                await self.ready.wait()
        except TimeoutError:
            self.fail(self.diagnostics())

    async def close_peer(self):
        self.peer.close()
        await self.peer.wait_closed()

    async def stop_gateway(self):
        if self.gateway.returncode is None:
            self.gateway.terminate()
            try:
                await asyncio.wait_for(self.gateway.wait(), 15)
            except TimeoutError:
                self.gateway.kill()
                await self.gateway.wait()

    def diagnostics(self):
        return str(self.events[-8:]) + "\n" + Path(self.log.name).read_text()[-4000:]

    async def receive(self, socket):
        assert socket.request.path == "/api/plugin"
        assert socket.request.headers["Authorization"] == "Bearer " + self.secret
        assert "Origin" not in socket.request.headers
        hello = json.loads(await socket.recv())
        role = hello["role"]
        assert role in ("gateway", "sender")
        if role == "gateway":
            self.instances.append(UUID(hello.pop("instanceId")))
            assert len(bytes.fromhex(hello.pop("pluginSha256"))) == 32
        assert hello == {
            "type": "hello",
            "version": 1,
            "agent": "hermes",
            "name": "Hermes",
            "role": role,
        }
        await socket.send(json.dumps({"type": "ready", "version": 1}))
        if role == "gateway":
            self.socket = socket
            self.ready.set()
        try:
            async for frame in socket:
                event = json.loads(frame)
                self.events.append(event)
                self.changed.set()
                if event["type"] in ("ack", "error"):
                    continue
                if event["type"] == self.hold:
                    if role == "sender":
                        await socket.send(
                            json.dumps(
                                {
                                    "type": "error",
                                    "id": event["id"],
                                    "code": "rejected",
                                    "message": "Standalone rejected",
                                }
                            )
                        )
                    continue
                if event["type"] == self.drop:
                    self.drop = None
                    self.ready.clear()
                    await socket.close()
                    continue
                ack = {"type": "ack", "id": event["id"]}
                if event["type"] in ("open", "message") and "chatId" not in event:
                    assert not event.get("interim")
                    chat = event["newChatId"]
                    assert str(UUID(chat)) == chat
                    ack["chatId"] = self.created.setdefault(event["id"], chat)
                else:
                    assert "newChatId" not in event
                await socket.send(json.dumps(ack))
        except ConnectionClosed:
            pass

    async def wait(
        self, kind, chat=None, *, start=0, contains="", timeout=90, **fields
    ):
        try:
            async with asyncio.timeout(timeout):
                while True:
                    self.changed.clear()
                    for event in self.events[start:]:
                        if (
                            event["type"] == kind
                            and (not chat or event.get("chatId") == chat)
                            and contains in event.get("text", "")
                            and all(event.get(k) == v for k, v in fields.items())
                        ):
                            return event
                    await self.changed.wait()
        except TimeoutError:
            self.fail(f"Missing {kind} for {chat}. " + self.diagnostics())

    async def command(self, kind, chat, *, key=None, expect="ack", **fields):
        key = key or uuid4().hex
        start = len(self.events)
        await self.socket.send(
            json.dumps(dict(type=kind, id=key, chatId=chat, **fields))
        )
        await self.wait(expect, id=key, start=start)
        return key

    async def run_cli(self, *args):
        proc = await asyncio.create_subprocess_exec(
            *args,
            env=self.env,
            cwd=self.home,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        output, _ = await proc.communicate()
        self.assertEqual(proc.returncode, 0, output.decode())

    async def seed_jobs(self):
        (self.home / ".hermes/scripts").mkdir()
        for name in ("alpha", "beta", "continuation"):
            (self.home / f".hermes/scripts/{name}.sh").write_text(
                f"echo '{name} report'\necho 'MEDIA:{self.model.report}'\n"
            )
        await self.run_cli(
            sys.executable,
            "-c",
            """
import os
from cron.jobs import create_job, trigger_job
from cron.delivery_queue import enqueue
enqueue("queued-run", {"id": "queued", "name": "queued", "deliver": "talaria"},
        "queued report\\nMEDIA:" + os.environ["HOME"] + "/report.txt")
for name in ("alpha", "beta", "continuation"):
    job = create_job(prompt=None, schedule="every 24h", name=name,
                     script=name + ".sh", no_agent=True, deliver="talaria",
                     attach_to_session=name == "continuation")
    assert trigger_job(job["id"])
""",
        )

    def latest_user(self):
        return next(
            text(m)
            for req in reversed(self.model.requests)
            for m in reversed(req)
            if m["role"] == "user"
        )


class GatewayTests(GatewayCase):
    jobs = True

    async def test_gateway(self):
        self.drop = "edit"
        self.model.title_ready.clear()
        first = "A long enough message to force several streamed edits for the first session."
        key = await self.command("inbound", "one", text=first)
        await self.wait("start", "one")
        message = await self.wait("message", "one")
        edit = await self.wait("edit", "one")
        await self.wait("complete", "one", outcome="success")
        self.assertEqual(self.events.count(edit), 2, self.events)
        self.assertEqual(message["messageId"], edit["messageId"])
        await self.wait("edit", "one", contains=first)
        self.model.title_ready.set()
        title = await self.wait("title", "one")
        self.assertEqual(title["title"], "Local test")
        self.assertGreaterEqual(len(self.instances), 2)
        self.assertEqual(len(set(self.instances)), 1)
        self.assertEqual(sum(e["type"] == "restart" for e in self.events), 1)
        await self.command("inbound", "one", key=key, text=first)
        await self.command("inbound", "two", text="REPORT_FILE")
        await self.wait("complete", "two")
        self.assertEqual(
            sum(e["type"] == "start" and e["chatId"] == "one" for e in self.events), 1
        )
        self.assertNotIn(first, str(self.model.requests[-1]))
        files = [
            e["files"]
            for e in self.events
            if e.get("chatId") == "two" and e.get("files")
        ]
        self.assertEqual(
            [file["name"] for sent in files for file in sent],
            ["report.txt", "weights.onnx"],
        )
        await self.command("inbound", "upload", text="Read this file", files=files[0])
        await self.wait("complete", "upload")
        cached = next(
            (self.home / ".hermes/cache/documents/native-inputs").rglob("*report.txt")
        )
        self.assertEqual(cached.read_bytes(), self.model.report.read_bytes())
        self.assertIn(str(cached), self.latest_user())
        await self.command("inbound", "slow", text="SLOW")
        await self.wait("message", "slow")
        await self.command("stop", "slow")
        await self.wait("complete", "slow", outcome="stopped")
        await self.command("inbound", "source", text="SEND_TARGET")
        await self.wait("complete", "source")
        await self.wait(
            "message", "one", contains="in-process delivery", proactive=True, timeout=2
        )
        await self.run_cli("hermes", "send", "--to", "talaria:one", "standalone")
        await self.wait("message", "one", contains="standalone", proactive=True)
        await self.run_cli(
            "hermes",
            "send",
            "--to",
            "talaria",
            f"single notice MEDIA:{self.model.report}",
        )
        notice = await self.wait("message", contains="single notice")
        self.assertNotIn("chatId", notice)
        self.assertEqual(notice["files"], files[0])

        for name in ("alpha", "beta", "queued"):
            notice = await self.wait("message", contains=f"{name} report", timeout=90)
            chat = self.created[notice["id"]]
            await self.wait("message", chat, files=files[0], proactive=False)
            quote = {"messageId": notice["messageId"], "text": notice["text"]}
            await self.command("inbound", chat, text="Explain this report", quote=quote)
            await self.wait("complete", chat)
            self.assertIn(f"{name} report", self.latest_user())
        thread = self.created[(await self.wait("open"))["id"]]
        await self.wait(
            "message", thread, contains="continuation report", proactive=True
        )
        await self.wait("message", thread, files=files[0], proactive=False)
        await self.command("inbound", thread, text="Continue that job")
        await self.wait("complete", thread)
        await self.wait("edit", thread, contains="Continue that job", timeout=2)
        self.assertTrue(
            any(
                "continuation report" in str(req) and "Continue that job" in str(req)
                for req in self.model.requests
            )
        )
