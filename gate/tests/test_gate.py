"""Tests for the gate spike: server, inbox and the Claude Code hook, end to end on loopback."""
import io
import json
import sys
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import claude_code_hook as hook  # noqa: E402
import pocketgate_gate as gate  # noqa: E402

TOKEN = "test-token-123"


@pytest.fixture
def server():
    inbox = gate.Inbox(ttl=5)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), gate.make_handler(inbox, TOKEN))
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield f"http://127.0.0.1:{srv.server_address[1]}", inbox
    srv.shutdown()


def req(base, method, path, body=None, token=TOKEN):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(base + path, method=method, headers=headers,
                               data=json.dumps(body).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(r, timeout=10) as resp:
            return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


EVENT = {"hook_event_name": "PermissionRequest", "tool_name": "Bash", "session_id": "abc123",
         "cwd": "/repo", "tool_input": {"command": "rm -rf build", "description": "Clean"}}


def run_hook(base, answer):
    """Run the hook while a 'phone' answers the first waiting request."""
    out = {}

    def phone():
        for _ in range(100):
            _, data = req(base, "GET", "/v1/requests")
            if data["requests"]:
                if answer:
                    req(base, "POST", f"/v1/requests/{data['requests'][0]['id']}/decision", {"decision": answer})
                return
            threading.Event().wait(0.05)

    t = threading.Thread(target=phone)
    t.start()
    out["decision"] = hook.decide(EVENT, base, TOKEN, budget=8)
    t.join()
    return out["decision"]


def test_refuses_without_token(server):
    base, _ = server
    assert req(base, "GET", "/v1/requests", token=None)[0] == 401
    assert req(base, "GET", "/v1/requests", token="wrong")[0] == 401
    assert req(base, "POST", "/v1/requests", {"tool": "Bash"}, token="wrong")[0] == 401


def test_page_served_without_token_and_holds_no_secret(server):
    base, _ = server
    with urllib.request.urlopen(base + "/") as resp:
        html = resp.read().decode()
        assert "Hold to allow" in html
        assert TOKEN not in html
        assert "default-src 'none'" in resp.headers["Content-Security-Policy"]


def test_allow_from_phone(server):
    base, _ = server
    assert run_hook(base, "allow") == {"behavior": "allow"}


def test_deny_from_phone(server):
    base, _ = server
    d = run_hook(base, "deny")
    assert d["behavior"] == "deny" and d["message"]


def test_no_answer_never_allows(server):
    base, inbox = server
    inbox.ttl = 1
    assert run_hook(base, None) is None


def test_request_shows_command_and_folder(server):
    base, _ = server
    _, item = req(base, "POST", "/v1/requests", {"source": "Claude Code", "tool": "Bash", "summary": "ls", "cwd": "/repo"})
    _, data = req(base, "GET", "/v1/requests")
    assert data["requests"][0]["summary"] == "ls" and data["requests"][0]["cwd"] == "/repo"
    assert item["state"] == "pending"


def test_decision_is_final(server):
    base, _ = server
    _, item = req(base, "POST", "/v1/requests", {"tool": "Bash"})
    req(base, "POST", f"/v1/requests/{item['id']}/decision", {"decision": "deny"})
    _, again = req(base, "POST", f"/v1/requests/{item['id']}/decision", {"decision": "allow"})
    assert again["state"] == "deny"


def test_bad_decision_rejected(server):
    base, _ = server
    _, item = req(base, "POST", "/v1/requests", {"tool": "Bash"})
    assert req(base, "POST", f"/v1/requests/{item['id']}/decision", {"decision": "always"})[0] == 400


def test_body_limit(server):
    base, _ = server
    assert req(base, "POST", "/v1/requests", {"summary": "x" * (gate.MAX_BODY + 10)})[0] == 413


def test_hook_unreachable_falls_back_to_terminal(monkeypatch, capsys):
    monkeypatch.setenv("POCKETGATE_GATE_URL", "http://127.0.0.1:9")
    monkeypatch.setenv("POCKETGATE_GATE_TOKEN", TOKEN)
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps(EVENT)))
    assert hook.main() == 0
    assert capsys.readouterr().out == ""


def test_hook_prints_claude_code_decision(server, monkeypatch, capsys):
    base, _ = server
    monkeypatch.setattr(hook, "decide", lambda e, b, t: {"behavior": "allow"})
    monkeypatch.setenv("POCKETGATE_GATE_URL", base)
    monkeypatch.setenv("POCKETGATE_GATE_TOKEN", TOKEN)
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps(EVENT)))
    hook.main()
    out = json.loads(capsys.readouterr().out)
    assert out == {"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": {"behavior": "allow"}}}


def test_summary_prefers_command():
    assert hook.summarize("Bash", {"command": "ls", "description": "List"}) == "ls\n\nList"
    assert hook.summarize("Edit", {"file_path": "/a.py", "old_string": "x"}) == "/a.py"


def test_token_file_private(tmp_path):
    t = gate.load_token(tmp_path)
    assert (tmp_path / "token").stat().st_mode & 0o077 == 0
    assert gate.load_token(tmp_path) == t
