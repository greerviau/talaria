"""Run Hermes with a throwaway profile and a local chat-completions model."""

import json
import os
import shutil
import sys
import threading
import time
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


def text(message):
    content = message.get("content") or ""
    if isinstance(content, str):
        return content
    return " ".join(part.get("text", "") for part in content)


def tool_call(name, **args):
    return {
        "type": "function",
        "id": f"call_{time.time_ns()}",
        "function": {"name": name, "arguments": json.dumps(args)},
    }


class Model(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, data):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def do_GET(self):
        self.respond(
            {"object": "list", "data": [{"id": "stub-model", "object": "model"}]}
        )

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        messages = request["messages"]
        if request.get("tools"):
            self.server.requests.append(messages)
        user = next((text(m) for m in reversed(messages) if m["role"] == "user"), "")
        delay = 0.025
        call = None
        if not request.get("tools") and "title" in json.dumps(request).lower():
            if not self.server.title_ready.is_set():
                self.server.title_ready.wait(30)
                time.sleep(1)
            output = '{"title": "Local test"}'
        elif messages[-1]["role"] == "tool":
            output = "Tool result: " + text(messages[-1])[:300]
        elif "DANGER" in user:
            output = ""
            # The recursive flag requires approval. Help prints usage and exits.
            call = tool_call("terminal", command="rm -r --help")
        elif "CLARIFY" in user:
            output = ""
            question = {"question": "Which color?"}
            if "CLARIFYOPEN" not in user:
                question["choices"] = ["red", "blue"]
            if "CLARIFYMULTI" in user:
                question["multi_select"] = True
            call = tool_call("clarify", questions=[question])
        elif "SEND_TARGET" in user:
            output = ""
            call = tool_call(
                "terminal", command="hermes send --to talaria:one 'in-process delivery'"
            )
        elif "REPORT_FILE" in user:
            # Attach only when the platform hint taught the tag, as a real model would.
            taught = any(
                "Talaria" in text(m) and "MEDIA:/absolute/path" in text(m)
                for m in messages
                if m["role"] == "system"
            )
            output = (
                f"Attached.\nMEDIA:{self.server.report}\nMEDIA:{self.server.weights}"
                if taught
                else "I have no way to attach files."
            )
        elif "SLOW" in user:
            output = "Waiting for interruption. " * 80
            delay = 0.2
        else:
            output = "Echo: " + user[:600]
        base = {"id": "local", "created": int(time.time()), "model": "stub-model"}
        finish = "tool_calls" if call else "stop"
        message = {"role": "assistant", "content": output}
        if call:
            message["tool_calls"] = [call]
        if not request.get("stream"):
            self.respond(
                dict(
                    **base,
                    object="chat.completion",
                    choices=[{"index": 0, "message": message, "finish_reason": finish}],
                )
            )
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()

        def chunk(delta, reason=None):
            choice = {"index": 0, "delta": delta, "finish_reason": reason}
            data = dict(**base, object="chat.completion.chunk", choices=[choice])
            self.wfile.write(b"data: " + json.dumps(data).encode() + b"\n\n")

        try:
            chunk({"role": "assistant"})
            for i in range(0, len(output), 8):
                chunk({"content": output[i : i + 8]})
                time.sleep(delay)
            if call:
                chunk({"tool_calls": [dict(index=0, **call)]})
            chunk({}, finish)
            self.wfile.write(b"data: [DONE]\n\n")
        except (BrokenPipeError, ConnectionResetError):
            pass


@contextmanager
def profile(home, url, secret, timeout=30):
    """Yield an isolated subprocess environment and a log of model requests."""
    root = Path(home) / ".hermes"
    root.mkdir(mode=0o700)
    shutil.copytree(
        Path(__file__).parents[1] / "talaria", root / "plugins/platforms/talaria"
    )
    with ThreadingHTTPServer(("127.0.0.1", 0), Model) as model:
        model.requests = []
        model.title_ready = threading.Event()
        model.title_ready.set()
        model.report = Path(home) / "report.txt"
        model.report.write_text("attachment data")
        # Hermes parses extensions it does not recognize on a separate path.
        model.weights = Path(home) / "weights.onnx"
        model.weights.write_bytes(b"\x00model")
        config = {
            "model": {
                "provider": "custom",
                "default": "stub-model",
                "api_key": "local",
                "base_url": f"http://127.0.0.1:{model.server_port}/v1",
                "context_length": 200000,
            },
            "plugins": {"enabled": ["platforms/talaria"]},
            "platforms": {
                "talaria": {"enabled": True, "gateway_restart_notification": False}
            },
            "streaming": {"enabled": True},
            "approvals": {"mode": "manual", "timeout": timeout},
            "agent": {"clarify_timeout": timeout},
        }
        (root / "config.yaml").write_text(json.dumps(config))
        env = {
            "HOME": str(home),
            "HERMES_HOME": str(root),
            "PATH": f"{Path(sys.executable).parent}:{os.environ['PATH']}",
            "TMPDIR": str(home),
            "PYTHONDONTWRITEBYTECODE": "1",
            "TALARIA_SECRET": secret,
            "TALARIA_URL": url,
            "TALARIA_HOME_CHANNEL": "home",
            "TALARIA_ALLOWED_USERS": "owner",
        }
        (root / ".env").write_text(
            "".join(
                f"{key}={value}\n"
                for key, value in env.items()
                if key.startswith("TALARIA_")
            )
        )
        (root / ".env").chmod(0o600)
        thread = threading.Thread(target=model.serve_forever, daemon=True)
        thread.start()
        try:
            yield env, model
        finally:
            model.title_ready.set()
            model.shutdown()
            thread.join()
