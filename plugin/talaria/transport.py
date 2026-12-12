"""A gateway keeps its unacknowledged events across reconnects and process exits."""

import asyncio
import base64
import hashlib
import json
import logging
import random
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, WebSocketException

from .outbox import INSTANCE_ID, Outbox
from .protocol import MAX_FRAME, VERSION

log = logging.getLogger(__name__)


def _digest(directory):
    # Use the same ordered file pairs as the release signer.
    def files(folder):
        for path in sorted(folder.iterdir()):
            if path.name == "__pycache__" or path.suffix == ".pyc":
                continue
            if path.is_symlink():
                raise ValueError("Linked plugin files are unsupported")
            if path.is_dir():
                yield from files(path)
            else:
                name = "plugin/talaria/" + path.relative_to(directory).as_posix()
                yield [name, base64.b64encode(path.read_bytes()).decode("ascii")]

    encoded = json.dumps(list(files(directory)), separators=(",", ":")).encode()
    return hashlib.sha256(encoded).hexdigest()


# Sample once at import. Reconnecting after a file swap must report the
# implementation still running in this process.
PLUGIN_DIGEST = _digest(Path(__file__).parent)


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
        self.waiters = {}
        self.inflight = None
        self.received = asyncio.Event()
        self.wake = asyncio.Event()
        self.commands = asyncio.Queue()
        self.receipts = {}
        self.tasks = []

    def _storage(self, operation, *args):
        # Serialize SQLite work off the gateway loop, including large file frames.
        return asyncio.get_running_loop().run_in_executor(self.worker, operation, *args)

    async def start(self):
        if self.tasks:
            return
        home = None
        if self.dispatch:
            from hermes_constants import get_hermes_home

            home = get_hermes_home()
        self.worker = ThreadPoolExecutor(max_workers=1)
        try:
            self.outbox = await self._storage(Outbox, home)
        except BaseException:
            self.worker.shutdown(wait=False)
            raise
        self.tasks.append(asyncio.create_task(self._run()))
        if self.dispatch:
            self.tasks.append(asyncio.create_task(self._dispatch()))

    async def close(self):
        if not self.tasks:
            return
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        for future in self.waiters.values():
            future.cancel()
        self.waiters.clear()
        await self._storage(self.outbox.close)
        self.worker.shutdown(wait=False)
        self.tasks.clear()

    def queue(self, event_type, **fields):
        key = uuid4().hex
        frame = json.dumps(
            {"type": event_type, "id": key, **fields}, ensure_ascii=False
        )
        if len(frame.encode()) > MAX_FRAME:
            raise Rejected("Message exceeds Talaria's frame limit")
        committed = self._storage(self.outbox.append, key, frame)

        def wake(done):
            if not done.cancelled() and done.exception():
                log.error("Failed to persist Talaria event %s", key)
            self.wake.set()

        committed.add_done_callback(wake)
        return key, committed

    async def emit(self, event_type, *, wait=True, **fields):
        key, committed = self.queue(event_type, **fields)
        if wait:
            future = self.waiters[key] = asyncio.get_running_loop().create_future()
        try:
            await asyncio.shield(committed)
            if not wait:
                return
            response = await future
        except sqlite3.Error as exc:
            raise Rejected("Cannot queue Talaria event") from exc
        finally:
            # Cancellation only stops the caller waiting for the receipt.
            self.waiters.pop(key, None)
        if response["type"] == "error":
            raise Rejected(response["message"])
        return response

    async def _write(self, socket):
        while True:
            self.wake.clear()
            pending = await self._storage(self.outbox.first)
            if not pending:
                await self.wake.wait()
                continue
            self.inflight, frame = pending
            self.received.clear()
            await socket.send(frame)
            try:
                await asyncio.wait_for(self.received.wait(), 30)
            except TimeoutError:
                await socket.close()
                return

    async def _read(self, socket):
        async for frame in socket:
            event = json.loads(frame)
            key = event["id"]
            if event["type"] in ("ack", "error"):
                if key != self.inflight:
                    continue
                self.inflight = None
                future = self.waiters.get(key)
                if future and not future.done():
                    future.set_result(event)
                elif event["type"] == "error":
                    log.warning(
                        "Talaria rejected queued event %s (%s)", key, event.get("code")
                    )
                await asyncio.shield(self._storage(self.outbox.remove, key))
                self.received.set()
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
                    hello = {
                        "type": "hello",
                        "version": VERSION,
                        "agent": "hermes",
                        "name": "Hermes",
                        "role": "gateway" if self.dispatch else "sender",
                    }
                    if self.dispatch:
                        hello["instanceId"] = INSTANCE_ID
                        hello["pluginSha256"] = PLUGIN_DIGEST
                    await socket.send(json.dumps(hello))
                    ready = json.loads(await asyncio.wait_for(socket.recv(), 10))
                    if ready.get("type") != "ready" or ready.get("version") != VERSION:
                        raise ValueError("Incompatible Talaria server")
                    delay = 0.25
                    tasks = [
                        asyncio.create_task(self._write(socket)),
                        asyncio.create_task(self._read(socket)),
                    ]
                    try:
                        done, _ = await asyncio.wait(
                            tasks, return_when=asyncio.FIRST_COMPLETED
                        )
                        for task in done:
                            task.result()
                    finally:
                        for task in tasks:
                            task.cancel()
                        await asyncio.gather(*tasks, return_exceptions=True)
                        self.inflight = None
            except (
                OSError,
                sqlite3.Error,
                WebSocketException,
                TimeoutError,
                ValueError,
                KeyError,
                TypeError,
            ) as exc:
                log.warning("Talaria disconnected (%s), retrying", type(exc).__name__)
            await asyncio.sleep(random.uniform(delay / 2, delay))
            delay = min(delay * 2, 10)
