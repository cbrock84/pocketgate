#!/usr/bin/env python3
"""Show a QR code that connects one phone or tablet to this Hermes dashboard.

Run it on the machine that runs Hermes:

    python3 pocketgate-pair.py --url https://your-dashboard.example.com

It signs in here, on the server, and puts that device's own session token in the
QR code, so no password is typed on the phone or shown on screen. Scan the code
with the iPhone Camera (or "Scan QR code" in Pocketgate). One code is one
device: run it again for each device, because Hermes ends a sign-in that two
devices share. The code clears itself after 60 seconds. Do not screenshot it or
show it on a shared screen while it is up.

Where the sign-in comes from, first match wins:
  --env-file FILE   reads ADMIN_USERNAME / ADMIN_PASSWORD (Hostinger's Hermes template)
  otherwise         asks for the username, and the password without echo

The password is never accepted as a flag, so it stays out of shell history.

  --key             for a dashboard behind `tailscale serve`, or the API server: put the
                    session token or API key in the code instead (HERMES_DASHBOARD_SESSION_TOKEN
                    or API_SERVER_KEY from --env-file).

Needs Python 3.9+ and, to draw the code, `qrencode` (apt install qrencode) or the
Python `qrcode` package. Standard library only otherwise.
"""
from __future__ import annotations

import argparse
import base64
import getpass
import hashlib
import http.client
import json
import os
import secrets
import select
import shutil
import subprocess
import sys
import time
import urllib.parse

REDIRECT_URI = "http://127.0.0.1:7/pocketgate-callback"  # never opened; the code is read from it
SHOW_SECONDS = 60


class PairError(Exception):
    pass


def b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def read_env(path: str) -> dict[str, str]:
    out: dict[str, str] = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip().removeprefix("export ").strip()
            v = v.strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
                v = v[1:-1]
            out[k] = v
    return out


def normalize(url: str) -> str:
    url = url.strip().rstrip("/")
    if "://" not in url:
        url = "https://" + url
    if not url.lower().startswith("https://"):
        raise PairError("Pocketgate connects only over https://. Give the dashboard's https address.")
    return url


class Http:
    """One HTTPS connection per call, no redirects followed, cookies passed by hand."""

    def __init__(self, base: str):
        u = urllib.parse.urlsplit(base)
        self.host = u.hostname or ""
        self.port = u.port or 443
        self.prefix = u.path.rstrip("/")

    def call(self, method: str, path: str, body: dict | None = None, headers: dict | None = None):
        conn = http.client.HTTPSConnection(self.host, self.port, timeout=20)
        h = {"Accept": "application/json", "User-Agent": "pocketgate-pair"}
        h.update(headers or {})
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        try:
            conn.request(method, self.prefix + path, body=data, headers=h)
            res = conn.getresponse()
            raw = res.read()
        except OSError as e:
            raise PairError(f"Could not reach https://{self.host}: {e}. Check the address and that the dashboard is running.")
        finally:
            conn.close()
        return res.status, res.getheaders(), raw


def detail(raw: bytes) -> str | None:
    try:
        b = json.loads(raw)
        return b.get("detail") or b.get("error") if isinstance(b, dict) else None
    except ValueError:
        return None


def sign_in(base: str, username: str, password: str) -> dict:
    """The same native flow the app runs (src/core/dashboardAuth.ts), done here on the server."""
    http_ = Http(base)
    status, _, raw = http_.call("GET", "/api/auth/providers")
    if status != 200:
        raise PairError(f"The dashboard did not list its sign-in options (HTTP {status}). Is this the dashboard address?")
    providers = (json.loads(raw) or {}).get("providers") or []
    provider = next((p for p in providers if isinstance(p, dict) and p.get("supports_password")), None)
    if not provider:
        raise PairError("This dashboard has no username and password sign-in. Try --key.")
    name = provider["name"]

    verifier = b64url(secrets.token_bytes(32))
    challenge = b64url(hashlib.sha256(verifier.encode()).digest())
    state = b64url(secrets.token_bytes(16))
    query = urllib.parse.urlencode({
        "provider": name, "code_challenge": challenge, "code_challenge_method": "S256",
        "redirect_uri": REDIRECT_URI, "state": state,
    })
    status, headers, raw = http_.call("GET", f"/auth/native/authorize?{query}", headers={"Accept": "text/html"})
    if status >= 400:
        raise PairError(detail(raw) or f"The dashboard refused to start sign-in (HTTP {status}).")
    cookies = "; ".join(v.split(";", 1)[0].strip() for k, v in headers if k.lower() == "set-cookie")

    status, _, raw = http_.call(
        "POST", "/auth/password-login",
        body={"provider": name, "username": username, "password": password},
        headers={"Cookie": cookies} if cookies else None,
    )
    if status == 401:
        raise PairError("The dashboard did not accept that username and password.")
    if status == 429:
        raise PairError("Too many sign-in attempts. Wait a minute, then try again.")
    if status != 200:
        raise PairError(detail(raw) or f"Sign-in failed with HTTP {status}.")
    nxt = (json.loads(raw) or {}).get("next") or ""
    params = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(nxt).query))
    if not nxt.startswith(REDIRECT_URI) or not params.get("code"):
        raise PairError("The dashboard signed in to its web page instead of an app. Update Hermes, then try again.")
    if params.get("state") != state:
        raise PairError("The dashboard answered a different sign-in. Try again.")

    status, _, raw = http_.call("POST", "/auth/native/token", body={"code": params["code"], "code_verifier": verifier})
    if status != 200:
        raise PairError(detail(raw) or f"Sign-in could not finish (HTTP {status}).")
    tokens = json.loads(raw)
    if not tokens.get("access_token") or not tokens.get("refresh_token"):
        raise PairError("The dashboard signed in but returned no tokens.")
    return {"a": tokens["access_token"], "r": tokens["refresh_token"], "pv": tokens.get("provider") or name}


def link(fields: dict[str, str]) -> str:
    return "pocketgate://connect?" + urllib.parse.urlencode({"v": "1", **fields}, quote_via=urllib.parse.quote)


def draw(text: str) -> None:
    if shutil.which("qrencode"):
        subprocess.run(["qrencode", "-t", "ansiutf8", "-m", "2", "-l", "L"], input=text.encode(), check=True)
        return
    try:
        import qrcode  # type: ignore
    except ImportError:
        raise PairError("Install a QR drawer first: apt install qrencode  (or: pip install qrcode)")
    qr = qrcode.QRCode(border=2, error_correction=qrcode.constants.ERROR_CORRECT_L)
    qr.add_data(text)
    qr.print_ascii(invert=True)


def clear_screen() -> None:
    # Clear the screen and the scrollback, so the code cannot be scrolled back to.
    sys.stdout.write("\033[2J\033[3J\033[H")
    sys.stdout.flush()


def wait_for_enter(seconds: int) -> None:
    try:
        tty = open("/dev/tty")
    except OSError:
        time.sleep(seconds)
        return
    with tty:
        end = time.monotonic() + seconds
        while (left := end - time.monotonic()) > 0:
            ready, _, _ = select.select([tty], [], [], left)
            if ready:
                tty.readline()
                return


def main() -> int:
    ap = argparse.ArgumentParser(description="Show a QR code that connects one device to this Hermes dashboard.")
    ap.add_argument("--url", required=True, help="the dashboard's https address, as the phone reaches it")
    ap.add_argument("--env-file", help="read the sign-in (or with --key, the token) from this .env file")
    ap.add_argument("--name", default="", help="what the app calls this server (optional)")
    ap.add_argument("--key", action="store_true", help="put the session token or API key in the code instead of signing in")
    ap.add_argument("--seconds", type=int, default=SHOW_SECONDS, help=argparse.SUPPRESS)
    a = ap.parse_args()

    try:
        base = normalize(a.url)
        env = read_env(a.env_file) if a.env_file else {}
        fields: dict[str, str] = {"url": base}
        if a.name:
            fields["n"] = a.name[:40]
        if a.key:
            key = env.get("HERMES_DASHBOARD_SESSION_TOKEN") or env.get("API_SERVER_KEY")
            if not key:
                raise PairError("--key needs --env-file with HERMES_DASHBOARD_SESSION_TOKEN or API_SERVER_KEY in it.")
            fields["k"] = key
        else:
            username = env.get("ADMIN_USERNAME") or input("Dashboard username: ").strip()
            password = env.get("ADMIN_PASSWORD") or getpass.getpass("Dashboard password: ")
            fields.update(sign_in(base, username, password))
            fields["u"] = username
        text = link(fields)
    except (PairError, OSError, ValueError, KeyboardInterrupt) as e:
        print(f"pocketgate-pair: {e}", file=sys.stderr)
        return 1

    clear_screen()
    print("Scan with the iPhone Camera, or Scan QR code in Pocketgate. One device per code.\n")
    try:
        draw(text)
    except PairError as e:
        print(f"pocketgate-pair: {e}", file=sys.stderr)
        return 1
    print(f"\nThis code clears in {a.seconds} seconds, or press Enter once scanned. Do not screenshot it.")
    try:
        wait_for_enter(a.seconds)
    except KeyboardInterrupt:
        pass
    clear_screen()
    print("Code cleared. Run this again to connect another device.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
