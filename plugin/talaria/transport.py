"""A gateway keeps its unacknowledged events across socket replacements."""

import asyncio
import json
import logging
import random
from contextlib import suppress
from urllib.parse import urlsplit
from uuid import uuid4

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, WebSocketException

from .protocol import MAX_FRAME, VERSION

log = logging.getLogger(__name__)


class Rejected(Exception):
    """A permanent error from either end of the connection."""


class Link:
    def __init__(self, url, secret, dispatch=None):
        endpoint = urlsplit(url)
        if endpoint.scheme != "ws" or endpoint.hostname != "127.0.0.1" or not secret:
            raise ValueError(
                "Talaria requires a loopback WebSocket URL and a pairing secret"
            )
        self.url = url
        self.secret = secret
        self.dispatch = dispatch
        self.pending = {}
        self.wake = asyncio.Event()
        self.commands = asyncio.Queue()
        self.receipts = {}
        self.tasks = []

    def start(self):
        self.tasks.append(asyncio.create_task(self._run()))
        if self.dispatch:
            self.tasks.append(asyncio.create_task(self._dispatch()))

    async def close(self):
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        for _, future in self.pending.values():
            future.cancel()
        self.pending.clear()
        self.tasks.clear()

    async def emit(self, event_type, **fields):
        key = uuid4().hex
        frame = json.dumps(
            {"type": event_type, "id": key, **fields}, ensure_ascii=False
        )
        if len(frame.encode()) > MAX_FRAME:
            raise Rejected("Message exceeds Talaria's frame limit")
        future = asyncio.get_running_loop().create_future()
        self.pending[key] = (frame, future)
        self.wake.set()
        # Hermes can cancel a send while disconnected. Finish delivering its event.
        response = await asyncio.shield(future)
        if response["type"] == "error":
            raise Rejected(response["message"])
        return response

    async def _write(self, socket):
        while True:
            if not self.pending:
                self.wake.clear()
                await self.wake.wait()
            frame, future = next(iter(self.pending.values()))
            await socket.send(frame)
            try:
                await asyncio.wait_for(asyncio.shield(future), 30)
            except TimeoutError:
                await socket.close()
                return

    async def _read(self, socket):
        async for frame in socket:
            event = json.loads(frame)
            key = event["id"]
            if event["type"] in ("ack", "error"):
                if pending := self.pending.pop(key, None):
                    pending[1].set_result(event)
            elif self.dispatch:
                self.commands.put_nowait((socket, event))

    async def _dispatch(self):
        # A busy-session command can itself send events. Keep reading their
        # receipts while delivering commands in order, even across reconnects.
        while True:
            socket, command = await self.commands.get()
            key = command["id"]
            if key not in self.receipts:
                try:
                    await self.dispatch(command)
                    reply = {"type": "ack", "id": key}
                except Rejected as exc:
                    reply = {
                        "type": "error",
                        "id": key,
                        "code": "rejected",
                        "message": str(exc),
                    }
                except Exception as exc:  # noqa: BLE001 - keep dispatch alive after a Hermes error
                    log.warning("Talaria command failed (%s)", type(exc).__name__)
                    reply = {
                        "type": "error",
                        "id": key,
                        "code": "invalid",
                        "message": "Command failed",
                    }
                self.receipts[key] = json.dumps(reply)
                if len(self.receipts) > 4096:
                    self.receipts.pop(next(iter(self.receipts)))
            with suppress(ConnectionClosed):
                await socket.send(self.receipts[key])

    async def _run(self):
        delay = 0.25
        while True:
            try:
                async with connect(
                    self.url,
                    additional_headers={"Authorization": f"Bearer {self.secret}"},
                    proxy=None,
                    max_size=MAX_FRAME,
                    close_timeout=2,
                    compression=None,
                ) as socket:
                    await socket.send(
                        json.dumps(
                            {
                                "type": "hello",
                                "version": VERSION,
                                "agent": "hermes",
                                "name": "Hermes",
                                "role": "gateway" if self.dispatch else "sender",
                            }
                        )
                    )
                    ready = json.loads(await asyncio.wait_for(socket.recv(), 10))
                    if ready.get("type") != "ready" or ready.get("version") != VERSION:
                        raise ValueError("Incompatible Talaria server")
                    delay = 0.25
                    writer = asyncio.create_task(self._write(socket))
                    try:
                        await self._read(socket)
                    finally:
                        writer.cancel()
                        await asyncio.gather(writer, return_exceptions=True)
            except (
                OSError,
                WebSocketException,
                TimeoutError,
                ValueError,
                KeyError,
                TypeError,
            ) as exc:
                log.warning("Talaria disconnected (%s), retrying", type(exc).__name__)
            await asyncio.sleep(random.uniform(delay / 2, delay))
            delay = min(delay * 2, 10)
