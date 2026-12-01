import json
import subprocess
from pathlib import Path
from typing import TypedDict


class Message(TypedDict):
    severity: str
    line: int | None
    column: int | None
    text: str


class Result(TypedDict):
    ok: bool
    messages: list[Message]


def failure(text: str) -> Result:
    return {"ok": False, "messages": [{"severity": "error", "line": None, "column": None, "text": text}]}


def lean_command(directory: Path) -> tuple[list[str], Path]:
    for parent in (directory, *directory.parents):
        if any((parent / file).is_file() for file in ("lakefile.lean", "lakefile.toml")):
            return ["lake", "env", "lean"], parent
    return ["lean"], directory


def check(source: str, directory: Path) -> Result:
    command, cwd = lean_command(directory)
    try:
        run = subprocess.run(
            [*command, "--json", "--stdin"], cwd=cwd,
            input=source, capture_output=True, text=True, timeout=20,
        )
    except subprocess.TimeoutExpired:
        return failure("検査が 20 秒でタイムアウトしました。")
    except OSError as exc:
        return failure(str(exc))

    messages: list[Message] = []
    for line in run.stdout.splitlines():
        try:
            diagnostic = json.loads(line)
        except ValueError:
            diagnostic = None
        if isinstance(diagnostic, dict) and "severity" in diagnostic and "data" in diagnostic:
            if diagnostic.get("isSilent"):
                continue
            position = diagnostic.get("pos") or {}
            column = position.get("column")
            messages.append({
                "severity": diagnostic["severity"], "text": diagnostic["data"],
                "line": position.get("line"), "column": column + 1 if column is not None else None,
            })
        else:
            messages.append({"severity": "information", "line": None, "column": None, "text": line})
    if run.stderr.strip() or (run.returncode and not messages):
        messages.append({
            "severity": "error" if run.returncode else "information", "line": None, "column": None,
            "text": run.stderr.strip() or f"Lean exited with status {run.returncode}",
        })
    return {"ok": run.returncode == 0, "messages": messages}
