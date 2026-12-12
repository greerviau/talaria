import json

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
            await self.wait("expire", choice, requestId=request)
            await self.wait("complete", choice)
            result = "Usage:" if choice == "once" else "denied by user"
            self.assertIn(result, self.latest_tool())

        for chat, question, answer, expected in (
            ("button", "CLARIFY", "blue", "blue"),
            ("typed", "CLARIFY", "green", "green"),
            ("free", "CLARIFYOPEN", "yellow", "yellow"),
            ("skip", "CLARIFY", " sKiP ", None),
            ("skip-open", "CLARIFYOPEN", "skip", None),
            ("multi", "CLARIFYMULTI", None, ["red", "blue"]),
            ("multi-typed", "CLARIFYMULTI", "2 1", ["blue", "red"]),
            ("multi-other", "CLARIFYMULTI", "green", ["green"]),
            ("multi-skip", "CLARIFYMULTI", "skip", None),
        ):
            await self.command("inbound", chat, text=question)
            prompt = await self.wait("prompt", chat)
            self.assertEqual(prompt["kind"], "clarify")
            self.assertIn("Which color?", prompt["text"])
            self.assertIs(prompt.get("multiSelect", False), question == "CLARIFYMULTI")
            if question == "CLARIFYOPEN":
                self.assertEqual(prompt["options"], [])
            else:
                self.assertIn("blue", prompt["options"])
            request = prompt["requestId"]
            if chat == "multi":
                answer = prompt["options"]
                for invalid in ([], ["blue", "blue"], ["blue", "green"]):
                    await self.command(
                        "answer",
                        chat,
                        requestId=request,
                        answer=invalid,
                        expect="error",
                    )
            elif chat == "button":
                await self.command(
                    "answer", chat, requestId=request, answer=["blue"], expect="error"
                )
            await self.command("answer", chat, requestId=request, answer=answer)
            await self.wait("expire", chat, requestId=request)
            await self.wait("complete", chat)
            response = json.loads(self.latest_tool())["responses"][0]
            self.assertEqual(
                response["status"], "skipped" if expected is None else "answered"
            )
            self.assertEqual(response["user_response"], expected)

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
