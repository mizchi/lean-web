"""Exercise the preview with the real Lean server and unsaved editor buffers."""
import json
import queue
import subprocess
import tempfile
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROXY = ROOT / "vendor/zed-lean4/target/release/lean-proxy"


def receive(stream, messages):
    while True:
        headers = {}
        while (line := stream.readline()) not in (b"\r\n", b"\n"):
            if not line:
                return
            key, value = line.decode().split(":", 1)
            headers[key.lower()] = value.strip()
        messages.put(json.loads(stream.read(int(headers["content-length"]))))


class PreviewTest(unittest.TestCase):
    def test_standalone(self):
        self.check_preview(use_lake=False)

    def test_lake_dependency(self):
        self.check_preview(use_lake=True)

    def check_preview(self, use_lake):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            (root / "lean-toolchain").write_bytes((ROOT / "lean-toolchain").read_bytes())
            source = root / "Draft.lean"
            source.write_text("-- saved version\n")
            preview = root / ".lake/InfoView.md"
            if use_lake:
                (root / "lakefile.toml").write_text('name = "preview"\n[[lean_lib]]\nname = "Fixture"\n')
                (root / "Fixture.lean").write_text("def six := 6\n")
                subprocess.run(["lake", "build", "Fixture"], cwd=root, check=True, capture_output=True)
            command = ["lake", "serve", "--"] if use_lake else ["lean", "--server"]
            with subprocess.Popen(
                [PROXY, "--goals-file", preview, "--", *command],
                cwd=root, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            ) as server:
                messages = queue.Queue()
                reader = threading.Thread(target=receive, args=(server.stdout, messages), daemon=True)
                reader.start()

                def send(**message):
                    data = json.dumps({"jsonrpc": "2.0", **message}).encode()
                    server.stdin.write(f"Content-Length: {len(data)}\r\n\r\n".encode() + data)
                    server.stdin.flush()

                opened = False

                def wait_for(predicate):
                    nonlocal opened
                    deadline = time.monotonic() + 30
                    while time.monotonic() < deadline:
                        try:
                            msg = messages.get(timeout=0.1)
                        except queue.Empty:
                            msg = {}
                        if msg.get("method") == "window/showDocument":
                            self.assertEqual(msg["params"]["uri"], preview.as_uri())
                            send(id=msg["id"], result={"success": True})
                            opened = True
                        if predicate(msg):
                            return
                    self.fail(preview.read_text() if preview.exists() else "no preview")

                doc = {"uri": source.as_uri()}
                body = "example (p : Prop) : p → p := by\n  intro hp\n  exact hp\n\n#eval 6 * 7\n"

                if use_lake:
                    body = "import Fixture\n" + body.replace("6 * 7", "six * 7")
                offset = int(use_lake)
                eval_expr = "six * 7" if use_lake else "6 * 7"

                def edit(line, column, old, new):
                    return {
                        "range": {"start": {"line": line + offset, "character": column},
                                  "end": {"line": line + offset, "character": column + len(old)}},
                        "text": new,
                    }

                def cursor(line, character, request):
                    line += offset
                    send(id=request, method="textDocument/documentHighlight",
                         params={"textDocument": doc, "position": {"line": line, "character": character}})

                def rendered(*pieces):
                    content = preview.read_text() if preview.exists() else ""
                    return all(piece in content for piece in pieces)

                try:
                    send(id=1, method="initialize", params={
                        "processId": None, "rootUri": root.as_uri(),
                        "capabilities": {"window": {"showDocument": {"support": True}}},
                    })
                    wait_for(lambda m: m.get("id") == 1 and "result" in m)
                    send(method="initialized", params={})
                    send(method="textDocument/didOpen", params={"textDocument": {
                        **doc, "languageId": "lean4", "version": 1, "text": body,
                    }})
                    cursor(1, 2, 2)
                    wait_for(lambda _: rendered("⊢ p → p", "\n42\n```"))
                    cursor(2, 2, 3)
                    wait_for(lambda _: rendered("hp : p", "⊢ p", "\n42\n```"))
                    send(method="textDocument/didChange", params={
                        "textDocument": {**doc, "version": 2},
                        "contentChanges": [edit(2, 8, "hp", "missingName"),
                                           edit(4, 6, eval_expr, "100 + 23")],
                    })
                    wait_for(lambda _: rendered("\n123\n```", "missingName", "Unknown identifier"))
                    self.assertTrue(opened, "Zed should receive a request to open InfoView")
                    self.assertEqual(source.read_text(), "-- saved version\n")
                    send(id=4, method="shutdown", params=None)
                    wait_for(lambda m: m.get("id") == 4 and "result" in m)
                finally:
                    send(method="exit", params={})
                    server.stdin.close()
                    try:
                        server.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        server.kill()
                    reader.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
