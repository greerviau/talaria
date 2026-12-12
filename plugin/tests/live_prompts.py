from live_gateway import GatewayCase


class PromptTests(GatewayCase):
    async def test_prompts(self):
        for choice in ("once", "deny"):
            await self.command("inbound", choice, text="DANGER")
            prompt = await self.wait("prompt", choice)
            self.assertEqual(prompt["kind"], "approval")
            self.assertEqual(prompt["text"], "rm -r --help")
            self.assertCountEqual(
                prompt["options"], ["deny", "once", "session", "always"]
            )
            request = prompt["requestId"]
            await self.command(
                "answer", "wrong", requestId=request, answer=choice, expect="error"
            )
            await self.command(
                "answer", choice, requestId=request, answer="bad", expect="error"
            )
            key = await self.command("answer", choice, requestId=request, answer=choice)
            await self.command(
                "answer", choice, requestId=request, answer=choice, key=key
            )
            await self.command(
                "answer", choice, requestId=request, answer=choice, expect="error"
            )
            await self.wait("complete", choice)
            result = "Usage:" if choice == "once" else "denied by user"
            self.assertIn(result, self.latest_tool())

        for chat, question, answer in (
            ("button", "CLARIFY", "blue"),
            ("typed", "CLARIFY", "green"),
            ("free", "CLARIFYOPEN", "yellow"),
        ):
            await self.command("inbound", chat, text=question)
            prompt = await self.wait("prompt", chat)
            self.assertEqual(prompt["kind"], "clarify")
            self.assertIn("Which color?", prompt["text"])
            if chat == "free":
                self.assertEqual(prompt["options"], [])
            else:
                self.assertIn("blue", prompt["options"])
            await self.command(
                "answer", chat, requestId=prompt["requestId"], answer=answer
            )
            await self.wait("complete", chat)
            self.assertIn(answer, self.latest_tool())

        for chat, question in (
            ("stop", "CLARIFY"),
            ("timeout", "DANGER"),
            ("expired", "CLARIFY"),
        ):
            await self.command("inbound", chat, text=question)
            request = (await self.wait("prompt", chat))["requestId"]
            if chat == "stop":
                await self.command("stop", chat)
                await self.wait("complete", chat, outcome="stopped")
            else:
                await self.wait("expire", chat, requestId=request)
                await self.wait("complete", chat)
            await self.command(
                "answer", chat, requestId=request, answer="once", expect="error"
            )

    def latest_tool(self):
        return next(
            m["content"]
            for m in reversed(self.model.requests[-1])
            if m["role"] == "tool"
        )
