#!/usr/bin/env python3
"""Show a QR code that connects one phone or tablet to this Hermes dashboard.

Run it on the machine that runs Hermes:

    python3 pocketgate-pair.py --url https://your-dashboard.example.com

It signs in here, on the server, and puts that device's own session token in the
QR code, so no password is typed on the phone or shown on screen. Open
Pocketgate and tap "Scan QR code". The code is not a link, and the phone's own
camera app cannot use it: a link would be handed to whichever app claims it,
sign-in and all. One code is one
device: run it again for each device, because Hermes ends a sign-in that two
devices share. The code clears itself after 60 seconds. Do not screenshot it or
show it on a shared screen while it is up.

Where the sign-in comes from, first match wins:
  --env-file FILE   reads ADMIN_USERNAME / ADMIN_PASSWORD (Hostinger's Hermes template)
  otherwise         asks for the username, and the password without echo

The password is never accepted as a flag, so it stays out of shell history.

  --text            print the code as text instead of a QR, to copy and "Paste a code"
                    in Pocketgate when the terminal is on the same device as the app.

  --key             for a dashboard behind `tailscale serve`, or the API server: put the
                    session token or API key in the code instead (HERMES_DASHBOARD_SESSION_TOKEN
                    or API_SERVER_KEY from --env-file).

Needs only Python 3.9+: the QR code is drawn by the small encoder at the end of
this file, so nothing has to be installed.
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
    # Not a URL on purpose: nothing but Pocketgate's own scanner or paste field reads it.
    # The words after the colon are what a camera app previews.
    return "PGATE1:scan-inside-pocketgate?" + urllib.parse.urlencode({"v": "1", **fields}, quote_via=urllib.parse.quote)


def draw(text: str) -> None:
    print(qr_terminal(text))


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
    ap.add_argument("--text", action="store_true", help="print the code as text to copy, instead of a QR code")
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
    if a.text:
        print("Copy this whole line, then tap Paste a code in Pocketgate. One device per code.\n")
        print(text)
    else:
        print("Open Pocketgate and tap Scan QR code. The phone's own camera app cannot use this code. One device per code.\n")
        try:
            draw(text)
        except PairError as e:
            print(f"pocketgate-pair: {e}", file=sys.stderr)
            return 1
    print(f"\nThis code clears in {a.seconds} seconds, or press Enter once {'pasted' if a.text else 'scanned'}. Do not screenshot it.")
    try:
        wait_for_enter(a.seconds)
    except KeyboardInterrupt:
        pass
    clear_screen()
    print("Code cleared. Run this again to connect another device.")
    return 0


# --- QR encoder ---------------------------------------------------------------

# Minimal QR encoder: byte mode, error correction level L, versions 1-40.
# After Project Nayuki's reference implementation (MIT).
_ECC_L = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
_BLOCKS_L = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25]


def _raw_modules(ver):
    r = (16 * ver + 128) * ver + 64
    if ver >= 2:
        n = ver // 7 + 2
        r -= (25 * n - 10) * n - 55
        if ver >= 7:
            r -= 36
    return r


def _data_codewords(ver):
    return _raw_modules(ver) // 8 - _ECC_L[ver - 1] * _BLOCKS_L[ver - 1]


def _gf_mul(x, y):
    z = 0
    for i in range(7, -1, -1):
        z = (z << 1) ^ ((z >> 7) * 0x11D)
        z ^= ((y >> i) & 1) * x
    return z


def _rs_divisor(degree):
    res = [0] * (degree - 1) + [1]
    root = 1
    for _ in range(degree):
        for j in range(degree):
            res[j] = _gf_mul(res[j], root)
            if j + 1 < degree:
                res[j] ^= res[j + 1]
        root = _gf_mul(root, 0x02)
    return res


def _rs_remainder(data, div):
    res = [0] * len(div)
    for b in data:
        factor = b ^ res.pop(0)
        res.append(0)
        for i, coef in enumerate(div):
            res[i] ^= _gf_mul(coef, factor)
    return res


def _align_positions(ver):
    if ver == 1:
        return []
    n = ver // 7 + 2
    step = (ver * 8 + n * 3 + 5) // (n * 4 - 4) * 2
    res = [ver * 4 + 10 - i * step for i in range(n - 1)] + [6]
    return list(reversed(res))


def qr_encode(text):
    """Return the QR code for *text* as a list of rows of booleans (True = dark)."""
    data = text.encode("utf-8")
    for ver in range(1, 41):
        cc_bits = 8 if ver <= 9 else 16
        if 4 + cc_bits + len(data) * 8 <= _data_codewords(ver) * 8:
            break
    else:
        raise ValueError("text too long for a QR code")
    cap = _data_codewords(ver) * 8
    bits = []

    def put(val, n):
        bits.extend((val >> i) & 1 for i in range(n - 1, -1, -1))

    put(0b0100, 4)
    put(len(data), cc_bits)
    for b in data:
        put(b, 8)
    put(0, min(4, cap - len(bits)))
    put(0, (8 - len(bits) % 8) % 8)
    pad = 0xEC
    while len(bits) < cap:
        put(pad, 8)
        pad ^= 0xEC ^ 0x11
    codewords = [int("".join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits), 8)]

    # Split into blocks, add error correction, interleave.
    nblocks = _BLOCKS_L[ver - 1]
    ecc_len = _ECC_L[ver - 1]
    raw = _raw_modules(ver) // 8
    nshort = nblocks - raw % nblocks
    short_len = raw // nblocks
    div = _rs_divisor(ecc_len)
    blocks = []
    k = 0
    for i in range(nblocks):
        dlen = short_len - ecc_len + (0 if i < nshort else 1)
        dat = codewords[k:k + dlen]
        k += dlen
        ecc = _rs_remainder(dat, div)
        if i < nshort:
            dat = dat + [None]
        blocks.append(dat + ecc)
    final = []
    for i in range(len(blocks[0])):
        for blk in blocks:
            if blk[i] is not None:
                final.append(blk[i])

    size = ver * 4 + 17
    mods = [[False] * size for _ in range(size)]
    func = [[False] * size for _ in range(size)]

    def setf(x, y, dark):
        mods[y][x] = dark
        func[y][x] = True

    for i in range(size):
        setf(6, i, i % 2 == 0)
        setf(i, 6, i % 2 == 0)

    def finder(cx, cy):
        for dy in range(-4, 5):
            for dx in range(-4, 5):
                x, y = cx + dx, cy + dy
                if 0 <= x < size and 0 <= y < size:
                    d = max(abs(dx), abs(dy))
                    setf(x, y, d not in (2, 4))

    finder(3, 3)
    finder(size - 4, 3)
    finder(3, size - 4)
    al = _align_positions(ver)
    n = len(al)
    for i in range(n):
        for j in range(n):
            if (i == 0 and j == 0) or (i == 0 and j == n - 1) or (i == n - 1 and j == 0):
                continue
            for dy in range(-2, 3):
                for dx in range(-2, 3):
                    setf(al[i] + dx, al[j] + dy, max(abs(dx), abs(dy)) != 1)

    def format_bits(mask):
        d = (1 << 3) | mask  # level L = 01
        rem = d
        for _ in range(10):
            rem = (rem << 1) ^ ((rem >> 9) * 0x537)
        b = ((d << 10) | rem) ^ 0x5412
        for i in range(6):
            setf(8, i, (b >> i) & 1 == 1)
        setf(8, 7, (b >> 6) & 1 == 1)
        setf(8, 8, (b >> 7) & 1 == 1)
        setf(7, 8, (b >> 8) & 1 == 1)
        for i in range(9, 15):
            setf(14 - i, 8, (b >> i) & 1 == 1)
        for i in range(8):
            setf(size - 1 - i, 8, (b >> i) & 1 == 1)
        for i in range(8, 15):
            setf(8, size - 15 + i, (b >> i) & 1 == 1)
        setf(8, size - 8, True)

    format_bits(0)  # reserve
    if ver >= 7:
        rem = ver
        for _ in range(12):
            rem = (rem << 1) ^ ((rem >> 11) * 0x1F25)
        b = (ver << 12) | rem
        for i in range(18):
            bit = (b >> i) & 1 == 1
            a, c = size - 11 + i % 3, i // 3
            setf(a, c, bit)
            setf(c, a, bit)

    # Data, in the zigzag order.
    i = 0
    right = size - 1
    while right >= 1:
        if right == 6:
            right = 5
        for vert in range(size):
            for j in range(2):
                x = right - j
                upward = ((right + 1) & 2) == 0
                y = size - 1 - vert if upward else vert
                if not func[y][x] and i < len(final) * 8:
                    mods[y][x] = (final[i >> 3] >> (7 - (i & 7))) & 1 == 1
                    i += 1
        right -= 2

    masks = [
        lambda x, y: (x + y) % 2 == 0,
        lambda x, y: y % 2 == 0,
        lambda x, y: x % 3 == 0,
        lambda x, y: (x + y) % 3 == 0,
        lambda x, y: (x // 3 + y // 2) % 2 == 0,
        lambda x, y: x * y % 2 + x * y % 3 == 0,
        lambda x, y: (x * y % 2 + x * y % 3) % 2 == 0,
        lambda x, y: ((x + y) % 2 + x * y % 3) % 2 == 0,
    ]

    def apply(m):
        f = masks[m]
        for y in range(size):
            for x in range(size):
                if not func[y][x] and f(x, y):
                    mods[y][x] = not mods[y][x]

    def penalty():
        p = 0
        lines = [row[:] for row in mods] + [[mods[y][x] for y in range(size)] for x in range(size)]
        for line in lines:
            run, prev = 0, None
            for v in line:
                if v == prev:
                    run += 1
                    if run == 5:
                        p += 3
                    elif run > 5:
                        p += 1
                else:
                    run, prev = 1, v
            s = "".join("1" if v else "0" for v in line)
            for pat in ("10111010000", "00001011101"):
                p += 40 * sum(1 for k in range(len(s) - 10) if s[k:k + 11] == pat)
        for y in range(size - 1):
            for x in range(size - 1):
                c = mods[y][x]
                if c == mods[y][x + 1] == mods[y + 1][x] == mods[y + 1][x + 1]:
                    p += 3
        dark = sum(sum(r) for r in mods)
        total = size * size
        p += (abs(dark * 20 - total * 10) + total - 1) // total * 10 - 10 if dark * 20 != total * 10 else 0
        return p

    best, best_p = 0, None
    for m in range(8):
        apply(m)
        format_bits(m)
        pen = penalty()
        if best_p is None or pen < best_p:
            best, best_p = m, pen
        apply(m)
    apply(best)
    format_bits(best)
    return mods


def qr_terminal(text, border=4):
    """The code drawn with half-block characters, dark modules as spaces on a light ground."""
    m = qr_encode(text)
    size = len(m)
    def dark(x, y):
        return 0 <= x < size and 0 <= y < size and m[y][x]
    out = []
    for y in range(-border, size + border, 2):
        row = []
        for x in range(-border, size + border):
            top, bot = dark(x, y), dark(x, y + 1)
            # Light modules are drawn, so the code reads on dark terminals.
            row.append({(False, False): "█", (True, False): "▄", (False, True): "▀", (True, True): " "}[(top, bot)])
        out.append("".join(row))
    return "\n".join(out)


if __name__ == "__main__":
    sys.exit(main())
