#!/usr/bin/env python3
"""Pocketgate gate: a phone approval inbox for coding agents (spike, D154).

One small server you run on your own computer. An agent's permission hook
posts a request here and waits; you allow or deny it from your phone. There is
no relay, no account and no analytics. Python 3.9+ standard library only.

    python3 pocketgate_gate.py            # listens on 127.0.0.1:8765
    tailscale serve --bg 8765             # gives the phone an HTTPS address

The token lives in ~/.pocketgate-gate/token (created on first run, mode 0600).
Open the printed link on your phone once; the token travels in the link's
#fragment, which browsers never send to a server.
"""
from __future__ import annotations

import argparse
import hmac
import json
import os
import secrets
import select
import socket
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

MAX_BODY = 64 * 1024
MAX_PENDING = 100
DEFAULT_TTL = 540  # under Claude Code's 600 s hook timeout
GRACE = 10  # seconds a request stays on the phone with no hook waiting on it
HOME = Path(os.environ.get("POCKETGATE_GATE_HOME", Path.home() / ".pocketgate-gate"))
PAGE = Path(__file__).with_name("phone.html")


def load_token(home: Path = HOME) -> str:
    home.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = home / "token"
    if path.exists():
        token = path.read_text().strip()
        if token:
            return token
        path.unlink()  # a first run cut short left it empty: start over
    token = secrets.token_urlsafe(32)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(token + "\n")
    return token


class Inbox:
    """Pending requests in memory. A request is decided once; nothing is ever allowed by default."""

    def __init__(self, ttl: float = DEFAULT_TTL, clock=time.monotonic):
        self.ttl = ttl
        self.clock = clock
        self.items: dict[str, dict] = {}
        self.cond = threading.Condition()

    def _expire(self) -> None:
        now = self.clock()
        for item in self.items.values():
            if item["state"] == "pending" and (now >= item["deadline"] or now - item["seen"] > GRACE):
                item["state"] = "expired"
        # Forget decided items after a while so memory stays small.
        for key in [k for k, v in self.items.items() if v["state"] != "pending" and now - v["deadline"] > 600]:
            del self.items[key]

    def add(self, req: dict) -> dict:
        with self.cond:
            self._expire()
            if sum(1 for v in self.items.values() if v["state"] == "pending") >= MAX_PENDING:
                raise OverflowError("too many waiting requests")
            rid = secrets.token_hex(8)
            now = self.clock()
            item = {  # nothing the phone shows is cut; MAX_BODY bounds the size
                "id": rid,
                "source": str(req.get("source") or "agent"),
                "tool": str(req.get("tool") or ""),
                "summary": str(req.get("summary") or ""),
                "fields": [[str(name), str(value)] for name, value in req.get("fields") or []],
                "cwd": str(req.get("cwd") or ""),
                "session": str(req.get("session") or ""),
                "created": time.time(),
                "deadline": now + self.ttl,
                "seen": now,
                "state": "pending",
                "message": "",
            }
            self.items[rid] = item
            self.cond.notify_all()
            return item

    def pending(self) -> list[dict]:
        with self.cond:
            self._expire()
            return [public(v) for v in self.items.values() if v["state"] == "pending"]

    def decide(self, rid: str, decision: str, message: str = "") -> dict | None:
        if decision not in ("allow", "deny"):
            raise ValueError("decision must be allow or deny")
        with self.cond:
            self._expire()
            item = self.items.get(rid)
            if item is None:
                return None
            if item["state"] == "pending":
                item["state"] = decision
                item["message"] = message[:500]
                self.cond.notify_all()
            return public(item)

    def wait(self, rid: str, timeout: float, gone=lambda: False) -> dict | None:
        """Block until the request is settled or `timeout` passes. `gone` tells when the hook has hung up."""
        end = self.clock() + max(0.0, min(timeout, self.ttl))
        with self.cond:
            item = self.items.get(rid)
            if item is None:
                return None
            while True:
                item["seen"] = float("-inf") if gone() else self.clock()
                self._expire()
                left = min(end, item["deadline"]) - self.clock()
                if item["state"] != "pending" or left <= 0:
                    return public(item)
                self.cond.wait(min(left, 1.0))


def public(item: dict) -> dict:
    return {k: item[k] for k in ("id", "source", "tool", "summary", "fields", "cwd", "session", "created", "state", "message")}


def notify(ntfy_url: str | None, page_url: str | None) -> None:
    """Content-free alert through your own ntfy topic: it names no command or folder."""
    if not ntfy_url:
        return
    headers = {"Title": "An agent is waiting for you", "Priority": "high", "Tags": "lock"}
    if page_url:
        headers["Click"] = page_url
    try:
        req = urllib.request.Request(ntfy_url, data=b"Open Pocketgate gate to allow or deny.", headers=headers, method="POST")
        urllib.request.urlopen(req, timeout=5).close()
    except Exception as exc:  # an alert failing must never block the request
        print(f"ntfy alert failed: {exc}", file=sys.stderr)


def make_handler(inbox: Inbox, token: str, ntfy_url: str | None = None, page_url: str | None = None):
    class Handler(BaseHTTPRequestHandler):
        server_version = "PocketgateGate/0.1"

        def log_message(self, fmt, *args):  # no request log: commands stay off disk
            pass

        def _send(self, code: int, body: bytes, ctype: str = "application/json") -> None:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            if ctype.startswith("text/html"):
                self.send_header(
                    "Content-Security-Policy",
                    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:",
                )
            try:
                self.end_headers()
                self.wfile.write(body)
            except ConnectionError:  # the hook or the phone hung up
                pass

        def _json(self, code: int, obj) -> None:
            self._send(code, json.dumps(obj).encode())

        def _authed(self) -> bool:
            got = self.headers.get("Authorization", "")
            ok = got.startswith("Bearer ") and hmac.compare_digest(got[7:].encode(), token.encode())
            if not ok:
                self._json(401, {"error": "unauthorized"})
            return ok

        def _gone(self) -> bool:
            try:
                return bool(select.select([self.connection], [], [], 0)[0]) and not self.connection.recv(1, socket.MSG_PEEK)
            except OSError:
                return True

        def _body(self) -> dict | None:
            size = self.headers.get("Content-Length") or "0"
            if size.isdecimal() and int(size) > MAX_BODY:
                self._json(413, {"error": "too large"})
                return None
            try:
                body = json.loads(self.rfile.read(int(size)) or b"{}") if size.isdecimal() else None
            except (ValueError, RecursionError):
                body = None
            if not isinstance(body, dict):
                self._json(400, {"error": "bad json"})
                return None
            return body

        def do_GET(self):
            url = urlparse(self.path)
            if url.path in ("/", "/index.html"):
                return self._send(200, PAGE.read_bytes(), "text/html; charset=utf-8")
            if url.path == "/healthz":
                return self._json(200, {"ok": True})
            if not self._authed():
                return
            parts = url.path.strip("/").split("/")
            if parts == ["v1", "requests"]:
                return self._json(200, {"requests": inbox.pending()})
            if len(parts) == 4 and parts[:2] == ["v1", "requests"] and parts[3] == "wait":
                try:
                    t = float(parse_qs(url.query).get("timeout", ["30"])[0])
                except ValueError:
                    return self._json(400, {"error": "bad timeout"})
                item = inbox.wait(parts[2], t, self._gone)
                return self._json(200, item) if item else self._json(404, {"error": "not found"})
            self._json(404, {"error": "not found"})

        def do_POST(self):
            if not self._authed():
                return
            parts = urlparse(self.path).path.strip("/").split("/")
            body = self._body()
            if body is None:
                return
            if parts == ["v1", "requests"]:
                try:
                    item = inbox.add(body)
                except OverflowError as exc:
                    return self._json(429, {"error": str(exc)})
                except (TypeError, ValueError):
                    return self._json(400, {"error": "fields must be [name, value] pairs"})
                threading.Thread(target=notify, args=(ntfy_url, page_url), daemon=True).start()
                return self._json(201, public(item))
            if len(parts) == 4 and parts[:2] == ["v1", "requests"] and parts[3] == "decision":
                try:
                    item = inbox.decide(parts[2], str(body.get("decision")), str(body.get("message") or ""))
                except ValueError as exc:
                    return self._json(400, {"error": str(exc)})
                return self._json(200, item) if item else self._json(404, {"error": "not found"})
            self._json(404, {"error": "not found"})

    return Handler


def make_server(host: str, port: int, handler) -> ThreadingHTTPServer:
    class Server(ThreadingHTTPServer):
        address_family = socket.AF_INET6 if ":" in host else socket.AF_INET

    return Server((host, port), handler)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Pocketgate gate: approve agent actions from your phone.")
    ap.add_argument("--host", default="127.0.0.1", help="bind address (default 127.0.0.1; put tailscale serve in front)")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--url", help="the HTTPS address your phone uses, e.g. https://mac.tailnet.ts.net")
    ap.add_argument("--ttl", type=float, default=DEFAULT_TTL, help="seconds a request waits before it falls back to the terminal")
    ap.add_argument("--ntfy", default=os.environ.get("POCKETGATE_GATE_NTFY"), help="your ntfy topic URL for alerts (optional)")
    args = ap.parse_args(argv)
    if args.host not in ("127.0.0.1", "localhost", "::1"):
        print("Warning: listening beyond this computer. The gate has no TLS of its own; use tailscale serve.", file=sys.stderr)
    token = load_token()
    server = make_server(args.host, args.port, make_handler(Inbox(args.ttl), token, args.ntfy, args.url))
    address = f"[{args.host}]:{args.port}" if ":" in args.host else f"{args.host}:{args.port}"
    base = (args.url or f"http://{address}").rstrip("/")
    print(f"Pocketgate gate on {address}")
    print(f"Open on your phone once: {base}/#t={token}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
