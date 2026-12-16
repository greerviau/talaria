import asyncio
import logging
import sqlite3
from uuid import uuid4

from cron import delivery_queue
from cron.execution_identity import current_cron_execution
from gateway.config import Platform
from gateway.platforms import _shared
from gateway.platforms.base import BasePlatformAdapter, SendResult
from gateway.platforms.event import MessageEvent, ProcessingOutcome
from gateway.platforms.send_targets import StandaloneSendPolicy, parse_nonempty

from .files import encode_files, receive_files
from .prompts import PromptMixin
from .protocol import DEFAULT_URL, MAX_FILES_BYTES
from .transport import Link, Rejected

log = logging.getLogger(__name__)


def _link(config, dispatch=None):
    return Link(
        _shared.extra_or_secret(config.extra, "url", "TALARIA_URL", DEFAULT_URL),
        _shared.get_scoped_secret("TALARIA_SECRET"),
        dispatch,
    )


def _home(config):
    return config.home_channel.chat_id if config.home_channel else "home"


def _execution_id():
    if execution := current_cron_execution():
        return execution.execution_id
    # Hermes 0.23.2 drains external workers' deliveries serially, outside
    # the execution context. Never guess between concurrent deliveries.
    active = delivery_queue._ACTIVE_DELIVERIES.copy()
    return active.pop() if len(active) == 1 else None


def _target(chat_id, metadata):
    return (metadata or {}).get("thread_id") or chat_id


class TalariaAdapter(PromptMixin, BasePlatformAdapter):
    MAX_MESSAGE_LENGTH = 1_000_000
    splits_long_messages = True
    supports_code_blocks = True
    REQUIRES_EDIT_FINALIZE = True

    def __init__(self, config):
        super().__init__(config, Platform("talaria"))
        self.link = _link(config, self._dispatch)
        self.deliveries = {}
        self.threads = {}
        self.title_tasks = {}

    def set_session_store(self, session_store):
        super().set_session_store(session_store)
        # The scheduler seeds the session under its parent and thread. Restore
        # those addresses so a reply still finds the brief after a restart.
        if session_store:
            for entry in session_store.list_sessions():
                origin = entry.origin
                if origin and origin.platform == self.platform and origin.thread_id:
                    self.threads[origin.thread_id] = origin.chat_id

    async def connect(self, *, is_reconnect=False):
        await self.link.start()
        self._mark_connected()
        return True

    async def disconnect(self):
        tasks = list(self.title_tasks.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await self.link.close()
        self._mark_disconnected()

    async def get_chat_info(self, chat_id):
        return {"name": chat_id, "type": "dm", "chat_id": chat_id}

    async def create_handoff_thread(self, parent_chat_id, name):
        thread = str(uuid4())
        await self.link.emit("open", title=name, newChatId=thread, wait=False)
        self.threads[thread] = parent_chat_id
        return thread

    def _source(self, chat):
        parent = self.threads.get(chat)
        source = self.build_source(
            chat_id=parent or chat,
            chat_type="dm",
            thread_id=chat if parent else None,
            user_id="owner",
            user_name="Owner",
        )
        # A job originating in a DM seeds a DM thread. Other jobs seed
        # the shared thread session even when the recipient is a DM.
        if parent and not self._session_store.peek_session_id(
            self._source_session_key(source)
        ):
            source.chat_type = "thread"
        return source

    async def _dispatch(self, command):
        # During startup Hermes parks a message, reports success, then runs
        # its hooks a second time on replay. Admit it once restore finishes.
        while getattr(self.gateway_runner, "_startup_restore_in_progress", False):
            await asyncio.sleep(0.1)
        chat = command["chatId"]
        if command["type"] == "answer":
            return self.answer(command)
        if command["type"] not in ("inbound", "stop"):
            raise Rejected("Unsupported command")
        quote = command.get("quote", {})
        event = MessageEvent(
            source=self._source(chat),
            user_id="owner",
            message_id=command["id"],
            text="/stop" if command["type"] == "stop" else command["text"],
            reply_to_message_id=quote.get("messageId"),
            reply_to_text=quote.get("text"),
            reply_to_is_own_message=bool(quote),
        )
        if files := command.get("files"):
            await asyncio.to_thread(receive_files, event, files)
        await self.handle_message(event)

    async def on_processing_start(self, event):
        # An idle gateway processes the stop command as a turn of its own.
        if event.get_command() == "stop":
            return
        await self.link.emit(
            "start", chatId=event.source.thread_id or event.source.chat_id
        )

    def _title(self, event):
        store = self._session_store
        if store and store._db:
            session = store.peek_session_id(self._event_session_key(event))
            if session and store._db.get_session_title_source(session) in (
                "llm",
                "user",
            ):
                return store._db.get_session_title(session)

    async def on_processing_complete(self, event, outcome):
        chat = event.source.thread_id or event.source.chat_id
        result = "stopped" if outcome == ProcessingOutcome.CANCELLED else outcome.value
        self.retire_prompts(chat, result)
        await self.link.emit("complete", chatId=chat, outcome=result)
        if previous := self.title_tasks.get(chat):
            previous.cancel()
        self.title_tasks[chat] = asyncio.create_task(self._publish_title(chat, event))

    async def _publish_title(self, chat, event):
        # Hermes writes a derived placeholder before the model upgrades it.
        # Keep that wait off the turn's completion path.
        try:
            for delay in (0, 0.5, 1, 2, 4, 8):
                await asyncio.sleep(delay)
                if title := await asyncio.to_thread(self._title, event):
                    await self.link.emit("title", chatId=chat, title=title, wait=False)
                    return
        except (AttributeError, sqlite3.Error, Rejected) as exc:
            log.debug("Hermes session title unavailable (%s)", type(exc).__name__)
        finally:
            if self.title_tasks.get(chat) is asyncio.current_task():
                del self.title_tasks[chat]

    async def send(self, chat_id, content, reply_to=None, metadata=None):
        execution = _execution_id() if (metadata or {}).get("job_id") else None
        return await self._message(chat_id, content, metadata, execution)

    async def _message(self, chat_id, text, metadata, execution, paths=()):
        metadata = metadata or {}
        target = _target(chat_id, metadata)
        home = target == _home(self.config)
        key = (execution, target)
        previous = self.deliveries.get(key) if execution else None
        mid = uuid4().hex
        queued = bool(home or execution or metadata.get("job_id"))
        fields = {
            "messageId": mid,
            "text": text,
            "interim": not home and bool(metadata.get("_interim_send")),
            "proactive": not previous and queued,
        }
        if home and not previous:
            target = str(uuid4())
            fields["newChatId"] = target
        else:
            fields["chatId"] = previous or target
        try:
            if paths:
                fields["files"] = await asyncio.to_thread(encode_files, paths)
            # Hermes times out cron sends even if the server is offline.
            await self.link.emit("message", wait=not queued, **fields)
        except (OSError, Rejected) as exc:
            return SendResult(success=False, error=str(exc))
        if execution and not previous:
            self.deliveries[key] = target
            if len(self.deliveries) > 256:
                self.deliveries.pop(next(iter(self.deliveries)))
        return SendResult(success=True, message_id=mid)

    async def edit_message(
        self, chat_id, message_id, content, *, finalize=False, metadata=None
    ):
        try:
            await self.link.emit(
                "edit",
                chatId=_target(chat_id, metadata),
                messageId=message_id,
                text=content,
            )
        except Rejected as exc:
            return SendResult(success=False, error=str(exc))
        return SendResult(success=True, message_id=message_id)

    def _file(self, chat_id, path, caption, metadata, name=None):
        # Cron calls from a worker before scheduling the coroutine. Its media
        # metadata has no job_id. Ordinary reply files arrive on the loop.
        try:
            asyncio.get_running_loop()
            execution = None
        except RuntimeError:
            execution = _execution_id()
        return self._message(
            chat_id, caption or "", metadata, execution, [(path, name)]
        )

    def send_document(
        self,
        chat_id,
        file_path,
        caption=None,
        file_name=None,
        reply_to=None,
        metadata=None,
        **kw,
    ):
        return self._file(chat_id, file_path, caption, metadata, file_name)

    def send_image_file(
        self, chat_id, image_path, caption=None, reply_to=None, metadata=None, **kw
    ):
        return self._file(chat_id, image_path, caption, metadata)

    def send_voice(
        self, chat_id, audio_path, caption=None, reply_to=None, metadata=None, **kw
    ):
        return self._file(chat_id, audio_path, caption, metadata)

    def send_video(
        self, chat_id, video_path, caption=None, reply_to=None, metadata=None, **kw
    ):
        return self._file(chat_id, video_path, caption, metadata)


async def standalone(
    pconfig, chat_id, message, *, thread_id=None, media_files=None, **kwargs
):
    mid = uuid4().hex
    fields = {"messageId": mid, "text": message, "proactive": True}
    if thread_id or chat_id != _home(pconfig):
        fields["chatId"] = thread_id or chat_id
    else:
        fields["newChatId"] = str(uuid4())
    try:
        link = _link(pconfig)
        if media_files:
            fields["files"] = await asyncio.to_thread(
                encode_files, [(p, None) for p, _ in media_files]
            )
        await link.start()
        try:
            await asyncio.wait_for(link.emit("message", **fields), 30)
        finally:
            await link.close()
    except TimeoutError:
        return {"error": "Talaria did not confirm delivery"}
    except (OSError, Rejected, ValueError) as exc:
        return {"error": str(exc)}
    return {"success": True, "message_id": mid}


def _enable():
    if _shared.get_scoped_secret("TALARIA_SECRET"):
        return _shared.seed_extra_from_env(
            [("TALARIA_URL", "url", None)],
            home_env="TALARIA_HOME_CHANNEL",
            home_default="home",
        )


def register(ctx):
    ctx.register_platform(
        name="talaria",
        label="Talaria",
        adapter_factory=TalariaAdapter,
        check_fn=lambda: True,
        env_enablement_fn=_enable,
        config_connected_fn=lambda cfg: bool(
            _shared.get_scoped_secret("TALARIA_SECRET")
        ),
        is_connected=_shared.env_is_connected("TALARIA_SECRET"),
        cron_deliver_env_var="TALARIA_HOME_CHANNEL",
        allowed_users_env="TALARIA_ALLOWED_USERS",
        allow_all_env="TALARIA_ALLOW_ALL_USERS",
        standalone_sender_fn=standalone,
        standalone_send=StandaloneSendPolicy(label="Talaria", all_sends=True),
        target_ref_syntax_fn=parse_nonempty,
        max_message_length=0,
        platform_hint=(
            "You are in Talaria, a private chat with the owner. It renders Markdown. "
            "You can send files natively: write MEDIA:/absolute/path/to/file on its own "
            "line in your reply, outside code formatting. Any file type works, up to "
            f"{MAX_FILES_BYTES // 1024**2} MiB per file. PNG, JPEG, GIF and WebP images "
            "appear inline and other files appear as downloads. When the owner asks for a "
            "file, send it this way instead of uploading it elsewhere."
        ),
    )
