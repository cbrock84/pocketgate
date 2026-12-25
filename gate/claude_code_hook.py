#!/usr/bin/env python3
"""Claude Code PermissionRequest hook for Pocketgate gate (spike, D154).

When Claude Code asks you for permission in the terminal, this asks your phone
too, and the first answer counts. Allow on the phone allows; Deny denies. If the
gate cannot be reached or nobody answers in time, the hook prints nothing and
only the terminal prompt is left. A `claude -p` run has no prompt, so there the
call is denied. The hook never allows on its own.

Settings (~/.claude/settings.json):
  {"hooks": {"PermissionRequest": [{"matcher": "*", "hooks": [
    {"type": "command", "command": "python3 /path/to/claude_code_hook.py", "timeout": 600}]}]}}

Gate address: POCKETGATE_GATE_URL (default http://127.0.0.1:8765).
Token: POCKETGATE_GATE_TOKEN, else ~/.pocketgate-gate/token.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.request
from pathlib import Path

WAIT_STEP = 50  # seconds per long poll
MAIN = ("command", "file_path", "url", "pattern", "path", "query", "prompt")


def main_key(tool_input: dict) -> str | None:
    return next((key for key in MAIN if tool_input.get(key)), None)


def summarize(tool: str, tool_input: dict) -> str:
    key = main_key(tool_input)
    if key is None:
        return ""
    text = str(tool_input[key])
    if key == "command" and tool_input.get("description"):
        text += f"\n\n{tool_input['description']}"
    return text


def details(tool_input: dict) -> list[list[str]]:
    """Every input field the summary leaves out: Allow covers those too, so the phone shows them."""
    key = main_key(tool_input)
    told = {key, "description"} if key == "command" else {key}
    return [[name, value if isinstance(value, str) else json.dumps(value, indent=1, ensure_ascii=False)]
            for name, value in tool_input.items() if name not in told]


def call(base: str, token: str, method: str, path: str, body=None, timeout: float = 10):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data=data, method=method, headers={
        "Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    # Plain http goes straight to the gate, whatever http_proxy says; https may be tunneled through a proxy.
    proxies = {name: url for name, url in urllib.request.getproxies().items() if name == "https"}
    with urllib.request.build_opener(urllib.request.ProxyHandler(proxies)).open(req, timeout=timeout) as resp:
        return json.loads(resp.read())


def decide(event: dict, base: str, token: str, budget: float = 590) -> dict | None:
    tool = str(event.get("tool_name") or "")
    tool_input = event.get("tool_input") or {}
    if tool == "AskUserQuestion":
        return None  # it needs an answer, not a yes: leave it to the terminal
    item = call(base, token, "POST", "/v1/requests", {
        "source": "Claude Code",
        "tool": tool,
        "summary": summarize(tool, tool_input),
        "fields": details(tool_input),
        "cwd": event.get("cwd") or "",
        "session": event.get("session_id") or "",
    })
    left = budget
    while left > 0:
        step = min(WAIT_STEP, left)
        state = call(base, token, "GET", f"/v1/requests/{item['id']}/wait?timeout={step:.0f}", timeout=step + 10)
        if state["state"] == "allow":
            if tool == "ExitPlanMode":  # Claude Code takes a plan's approval only with the input it sent
                return {"behavior": "allow", "updatedInput": tool_input}
            return {"behavior": "allow"}
        if state["state"] == "deny":
            return {"behavior": "deny", "message": state.get("message") or "Denied from your phone in Pocketgate gate."}
        if state["state"] == "expired":
            return None
        left -= step
    return None


def main() -> int:
    try:
        event = json.load(sys.stdin)
        base = os.environ.get("POCKETGATE_GATE_URL", "http://127.0.0.1:8765").rstrip("/")
        token = os.environ.get("POCKETGATE_GATE_TOKEN") or (
            Path(os.environ.get("POCKETGATE_GATE_HOME", Path.home() / ".pocketgate-gate")) / "token").read_text().strip()
        decision = decide(event, base, token)
    except Exception as exc:  # unreachable gate, bad token: leave it to the terminal prompt
        print(f"Pocketgate gate: {exc}; asking in the terminal only.", file=sys.stderr)
        return 0
    if decision:
        print(json.dumps({"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": decision}}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
