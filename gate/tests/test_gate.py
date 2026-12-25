"""Tests for the gate spike: server, inbox and the Claude Code hook, end to end on loopback."""
import io
import json
import re
import socket
import sys
import threading
import time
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


def run_hook(base, answer, event=EVENT, shown=None):
    """Run the hook while a 'phone' answers the first waiting request. `shown` collects what the phone got."""
    out = {}

    def phone():
        for _ in range(100):
            _, data = req(base, "GET", "/v1/requests")
            if data["requests"]:
                if shown is not None:
                    shown.update(data["requests"][0])
                if answer:
                    req(base, "POST", f"/v1/requests/{data['requests'][0]['id']}/decision", {"decision": answer})
                return
            threading.Event().wait(0.05)

    t = threading.Thread(target=phone)
    t.start()
    out["decision"] = hook.decide(event, base, TOKEN, budget=8)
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


def test_phone_gets_the_whole_request(server):
    base, _ = server
    command, shown = "echo " + "x" * 5000 + " END", {}
    run_hook(base, "deny", {**EVENT, "tool_input": {"command": command, "run_in_background": True}}, shown)
    assert shown["summary"] == command and shown["fields"] == [["run_in_background", "true"]]

    old, shown = "y" * 5000 + " END", {}
    edit = {"file_path": "/a.py", "old_string": old, "new_string": "z", "replace_all": False}
    run_hook(base, "deny", {**EVENT, "tool_name": "Edit", "tool_input": edit}, shown)
    assert shown["summary"] == "/a.py"
    assert shown["fields"] == [["old_string", old], ["new_string", "z"], ["replace_all", "false"]]


def test_fields_are_what_the_summary_leaves_out():
    assert hook.details({"command": "ls", "description": "List"}) == []
    assert hook.summarize("mcp__db__run", {"sql": "select 1"}) == ""
    assert hook.details({"sql": "select 1", "args": {"n": [1]}}) == [["sql", "select 1"], ["args", '{\n "n": [\n  1\n ]\n}']]


def test_questions_stay_in_the_terminal(server):
    base, inbox = server
    event = {**EVENT, "tool_name": "AskUserQuestion", "tool_input": {"questions": [{"question": "Tabs?"}]}}
    assert hook.decide(event, base, TOKEN, budget=1) is None
    assert inbox.items == {}


def test_allowing_a_plan_sends_its_input_back(server):
    base, _ = server
    plan = {"plan": "# Plan", "planFilePath": "/plans/a.md"}
    event = {**EVENT, "tool_name": "ExitPlanMode", "tool_input": plan}
    assert run_hook(base, "allow", event) == {"behavior": "allow", "updatedInput": plan}


def test_request_leaves_the_phone_when_its_hook_stops_waiting(server):
    base, inbox = server
    inbox.ttl = 60
    _, item = req(base, "POST", "/v1/requests", {"tool": "Bash"})
    with socket.create_connection(("127.0.0.1", int(base.rsplit(":", 1)[1]))) as waiter:
        waiter.sendall(f"GET /v1/requests/{item['id']}/wait?timeout=50 HTTP/1.0\r\nAuthorization: Bearer {TOKEN}\r\n\r\n".encode())
        time.sleep(0.5)
        assert len(req(base, "GET", "/v1/requests")[1]["requests"]) == 1
    for _ in range(50):  # well under GRACE, so this is the hang-up being noticed
        if not req(base, "GET", "/v1/requests")[1]["requests"]:
            break
        time.sleep(0.1)
    assert req(base, "GET", "/v1/requests")[1]["requests"] == []
    assert req(base, "POST", f"/v1/requests/{item['id']}/decision", {"decision": "allow"})[1]["state"] == "expired"


def test_request_nobody_waits_for_leaves_the_phone():
    now = [0.0]
    inbox = gate.Inbox(ttl=540, clock=lambda: now[0])
    inbox.add({"tool": "Bash"})
    now[0] = 5
    assert len(inbox.pending()) == 1
    now[0] = 20
    assert inbox.pending() == []


@pytest.mark.parametrize("raw, length", [(b"null", "4"), (b"[]", "2"), (b"{}", "two"), (b"{}", "-1"), (b'{"fields": 5}', "13")])
def test_bad_body_gets_an_answer(server, raw, length):
    base, _ = server
    r = urllib.request.Request(base + "/v1/requests", data=raw, method="POST",
                               headers={"Authorization": f"Bearer {TOKEN}", "Content-Length": length})
    with pytest.raises(urllib.error.HTTPError) as e:
        urllib.request.urlopen(r, timeout=5)
    assert e.value.code == 400


def test_bad_timeout_gets_an_answer(server):
    base, _ = server
    _, item = req(base, "POST", "/v1/requests", {"tool": "Bash"})
    assert req(base, "GET", f"/v1/requests/{item['id']}/wait?timeout=soon")[0] == 400


def test_empty_token_file_is_replaced(tmp_path):
    (tmp_path / "token").touch(mode=0o644)
    t = gate.load_token(tmp_path)
    assert len(t) > 30 and gate.load_token(tmp_path) == t
    assert (tmp_path / "token").stat().st_mode & 0o077 == 0


def test_plain_http_skips_the_proxy(server, monkeypatch):
    base, _ = server
    monkeypatch.setenv("http_proxy", "http://127.0.0.1:9")
    monkeypatch.delenv("no_proxy", raising=False)
    monkeypatch.delenv("NO_PROXY", raising=False)
    monkeypatch.setattr(urllib.request, "_opener", None)  # urlopen would keep the proxies it saw first
    assert hook.call(base, TOKEN, "GET", "/v1/requests") == {"requests": []}


def test_https_is_tunneled_through_the_proxy(monkeypatch):
    got = []
    with socket.create_server(("127.0.0.1", 0)) as proxy:
        proxy.settimeout(5)

        def serve():
            conn, _ = proxy.accept()
            with conn:
                got.append(conn.recv(65536))

        monkeypatch.setenv("https_proxy", f"http://127.0.0.1:{proxy.getsockname()[1]}")
        monkeypatch.delenv("no_proxy", raising=False)
        monkeypatch.delenv("NO_PROXY", raising=False)
        t = threading.Thread(target=serve)
        t.start()
        with pytest.raises(OSError):
            hook.call("https://gate.example", TOKEN, "GET", "/v1/requests", timeout=5)
        t.join()
    assert got[0].startswith(b"CONNECT gate.example:443") and TOKEN.encode() not in got[0]


def test_listens_on_ipv6_loopback():
    try:
        socket.create_server(("::1", 0), family=socket.AF_INET6).close()
    except OSError:
        pytest.skip("no IPv6 loopback on this machine")
    srv = gate.make_server("::1", 0, gate.make_handler(gate.Inbox(), TOKEN))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        assert req(f"http://[::1]:{srv.server_address[1]}", "GET", "/healthz") == (200, {"ok": True})
    finally:
        srv.shutdown()
        srv.server_close()


def test_page_marks_the_same_characters_as_the_app():
    root = Path(__file__).resolve().parents[2]
    line = re.compile(r"const HIDDEN = (/.+/gu);")
    app = line.search((root / "src/core/hiddenText.ts").read_text())
    page = line.search((root / "gate/phone.html").read_text())
    assert app and page and app[1] == page[1]
