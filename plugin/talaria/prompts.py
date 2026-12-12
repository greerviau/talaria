"""Project Hermes's live approval and clarify requests into their own chats."""

import asyncio
from dataclasses import dataclass

from gateway.approval_actor import clarify_refusal
from gateway.platforms.base import SendResult
from tools.approval import observe_gateway_settle, resolve_gateway_approval_card
from tools.clarify_gateway import get_pending, resolve_gateway_clarify

from .transport import Rejected


@dataclass
class Pending:
    chat: str
    session: str
    kind: str
    options: list[str]


class PromptMixin:
    _EA_CMD_BUDGET = 1_000_000

    def __init__(self, config, platform):
        super().__init__(config, platform)
        self.prompts = {}

    async def _show(self, request, prompt, text):
        self.prompts[request] = prompt
        try:
            await self.link.emit(
                "prompt",
                chatId=prompt.chat,
                requestId=request,
                text=text,
                kind=prompt.kind,
                options=prompt.options,
            )
        except Rejected as exc:
            self.prompts.pop(request, None)
            return SendResult(success=False, error=str(exc))
        # A prompt is not a message. Hermes sends any timeout notice separately.
        return SendResult(success=True)

    async def _send_exec_approval_prompt(self, prompt):
        loop = asyncio.get_running_loop()
        request = prompt.request_id

        def settled(reason):
            if not loop.is_closed():
                loop.call_soon_threadsafe(self._expire, request)

        if not request or not observe_gateway_settle(
            prompt.session_key, request, settled
        ):
            return SendResult(success=False, error="Approval no longer pending")
        chat = (prompt.metadata or {}).get("thread_id") or prompt.chat_id
        pending = Pending(chat, prompt.session_key, "approval", prompt.choices)
        return await self._show(request, pending, prompt.command)

    async def send_clarify(
        self, chat_id, question, choices, clarify_id, session_key, metadata=None
    ):
        chat = (metadata or {}).get("thread_id") or chat_id
        pending = Pending(chat, session_key, "clarify", choices or [])
        return await self._show(clarify_id, pending, question)

    async def retire_clarify_card(self, clarify_id, notice):
        self._expire(clarify_id)

    def _expire(self, request):
        if prompt := self.prompts.pop(request, None):
            self.link.queue("expire", chatId=prompt.chat, requestId=request)

    def retire_prompts(self, chat):
        # Stop can finish before the worker withdraws its waiter.
        for request, prompt in list(self.prompts.items()):
            if prompt.chat == chat:
                self._expire(request)

    def answer(self, command):
        request = command["requestId"]
        prompt = self.prompts.get(request)
        if not prompt or prompt.chat != command["chatId"]:
            raise Rejected("Prompt no longer pending in this chat")
        answer = command["answer"]
        if prompt.kind == "approval":
            if answer not in prompt.options:
                raise Rejected("Choice was not offered")
            accepted = resolve_gateway_approval_card(
                prompt.session,
                answer,
                request,
                actor_id="owner",
                extra=self.config.extra,
            )
        else:
            entry = get_pending(request)
            if clarify_refusal(request, "owner", extra=self.config.extra):
                raise Rejected("Cannot answer this question")
            accepted = (
                entry
                and entry.session_key == prompt.session
                and resolve_gateway_clarify(request, answer)
            )
        if not accepted:
            raise Rejected("Prompt expired or answer refused")
        self.prompts.pop(request, None)
