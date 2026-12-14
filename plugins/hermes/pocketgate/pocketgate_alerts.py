"""Pocketgate alerts for a Hermes host (docs/decisions.md D59).

When the agent blocks on a person (an approval, a question, a sudo password),
Hermes fires ``on_human_input_request``. This module waits a few seconds, and if
nothing has answered the prompt by then (``on_human_input_resolved``), sends one
short alert to the owner's own ntfy topic or Pushover account. The alert never
carries the command or the question: by default it says only that the agent is
waiting. Tapping it opens Pocketgate on that chat, where Allow still needs the
hold (D7).

From 1.2.0 it can also say when a long run ends (D70, opt-in): ``pre_llm_call``
marks when a turn starts and ``on_session_end`` when it ends. If the turn ran at
least ``finished_after_minutes`` and was not stopped by the person, one alert
says the reply is ready (or that the run failed). Off by default.

Plain Python with no Hermes imports, so the hook process, the dashboard routes
and the tests all load the same file. Everything that can fail here fails
quietly: an alert is a convenience, the prompt itself must never be held up.
"""

from __future__ import annotations

import ipaddress
import json
import os
import re
import secrets
import tempfile
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Optional

PLUGIN_VERSION = "1.2.1"
SETTINGS_VERSION = 2
SETTINGS_FILE = "alerts.json"
STATUS_FILE = "status.json"
MUTES_FILE = "mutes.json"

# A mute never lasts longer than this (D87): an unanswered approval blocks the agent, so a chat
# must not go quiet for good. The phone sends a duration; the host computes the end on its own clock.
MAX_MUTE_SECONDS = 24 * 3600
# A held alert looks at the mute again this often, so an Unmute releases it within a minute.
MUTE_RECHECK_SECONDS = 60.0
MAX_MUTES = 200

# Kinds that put "Needs you" on the phone. Hermes may add kinds later; others are ignored.
ALERT_KINDS = frozenset({"approval", "clarify", "sudo"})
# A long run ended (D70). Sent only when finished_after_minutes is set.
FINISHED_KINDS = frozenset({"finished", "failed"})
MAX_FINISHED_MINUTES = 240
MAX_TRACKED_TURNS = 256

# Surfaces that draw their own prompt in front of the person, so a phone alert would be a second copy.
# Not "tui": Hermes runs every dashboard chat, Pocketgate's included, as platform "tui" when no
# source is given (tui_gateway/agent_factory.py), so skipping it silenced every Pocketgate alert.
# Settings saved by 1.1.x listed "tui"; parse_settings drops it from those (SETTINGS_VERSION 2).
DEFAULT_SKIP_PLATFORMS = (
    "cli", "acp",
    "telegram", "discord", "slack", "whatsapp", "signal", "matrix", "mattermost",
    "email", "sms", "homeassistant", "dingtalk", "feishu", "wecom", "weixin", "qqbot",
)

DEFAULT_DELAY_SECONDS = 8.0
MAX_DELAY_SECONDS = 120.0
SEND_TIMEOUT_SECONDS = 10.0
MAX_SENDS_PER_MINUTE = 6
MAX_LABEL = 40
MAX_TITLE = 80

GENERIC_TITLE = "Your agent is waiting for you"
FINISHED_TITLE = "Your agent is done"
KIND_BODY = {
    "approval": "A command needs your approval.",
    "clarify": "Your agent has a question.",
    "sudo": "Your agent is asking for a password.",
    "finished": "A long run finished. The reply is ready.",
    "failed": "A long run stopped with an error.",
}

_TOPIC_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_SESSION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")
_ALERT_ID_RE = re.compile(r"^[a-f0-9]{16}$")


def hermes_home() -> Path:
    """The Hermes home of the running profile (lazy import: no Hermes needed to load this file)."""
    try:
        from hermes_constants import get_hermes_home

        return Path(get_hermes_home())
    except Exception:  # noqa: BLE001 - older or test runtime
        return Path(os.environ.get("HERMES_HOME") or Path.home() / ".hermes")


def plugin_folder() -> Path:
    return hermes_home() / "pocketgate"


# --- settings -----------------------------------------------------------------------------------


def new_topic() -> str:
    """A 128-bit random ntfy topic. On ntfy.sh the topic is the only secret."""
    return "pg-" + secrets.token_hex(16)


def new_alert_id() -> str:
    """Names this host in an alert link, so the app can tell which saved gateway it came from."""
    return secrets.token_hex(8)


@dataclass
class Settings:
    enabled: bool = False
    service: str = ""  # "ntfy" | "pushover" | ""
    ntfy_server: str = "https://ntfy.sh"
    ntfy_topic: str = ""
    ntfy_token: str = ""
    pushover_app_token: str = ""
    pushover_user_key: str = ""
    alert_id: str = ""
    label: str = ""
    name_chat: bool = False
    delay_seconds: float = DEFAULT_DELAY_SECONDS
    skip_platforms: tuple = DEFAULT_SKIP_PLATFORMS
    finished_after_minutes: int = 0  # 0 = no "done" alerts (D70 opt-in)

    def ready(self) -> bool:
        """On, and complete enough to send."""
        return self.enabled and self.configured()

    def configured(self) -> bool:
        """Complete enough to send, whether or not alerts are on (a test alert needs only this)."""
        if self.service == "ntfy":
            return bool(self.ntfy_topic) and is_https(self.ntfy_server)
        if self.service == "pushover":
            return bool(self.pushover_app_token and self.pushover_user_key)
        return False


def is_https(url: str) -> bool:
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password:
        return False
    if parts.query or parts.fragment or "?" in url or "#" in url or re.search(r"[\x00-\x20\x7f]", url):
        return False
    try:
        ip = ipaddress.ip_address(parts.hostname)
    except ValueError:
        return parts.hostname != "localhost" and not parts.hostname.endswith(".localhost")
    return not (ip.is_loopback or ip.is_link_local or ip.is_private or ip.is_unspecified or ip.is_multicast)


def _clean_text(value: Any, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    return re.sub(r"\s+", " ", value).strip()[:limit]


def parse_settings(raw: Any) -> Settings:
    """Settings from the file's JSON. Anything missing or malformed falls back to a safe default."""
    s = Settings()
    if not isinstance(raw, dict):
        return s
    s.enabled = raw.get("enabled") is True
    service = raw.get("service")
    s.service = service if service in ("ntfy", "pushover") else ""
    ntfy = raw.get("ntfy") if isinstance(raw.get("ntfy"), dict) else {}
    server = ntfy.get("server")
    if isinstance(server, str) and is_https(server):
        s.ntfy_server = server.rstrip("/")
    topic = ntfy.get("topic")
    s.ntfy_topic = topic if isinstance(topic, str) and _TOPIC_RE.match(topic) else ""
    s.ntfy_token = ntfy.get("token") if isinstance(ntfy.get("token"), str) else ""
    po = raw.get("pushover") if isinstance(raw.get("pushover"), dict) else {}
    s.pushover_app_token = po.get("app_token") if isinstance(po.get("app_token"), str) else ""
    s.pushover_user_key = po.get("user_key") if isinstance(po.get("user_key"), str) else ""
    alert_id = raw.get("alert_id")
    s.alert_id = alert_id if isinstance(alert_id, str) and _ALERT_ID_RE.match(alert_id) else ""
    s.label = _clean_text(raw.get("label"), MAX_LABEL)
    s.name_chat = raw.get("name_chat") is True
    delay = raw.get("delay_seconds")
    if isinstance(delay, (int, float)) and not isinstance(delay, bool) and delay == delay:
        s.delay_seconds = float(min(max(delay, 0.0), MAX_DELAY_SECONDS))
    skip = raw.get("skip_platforms")
    if isinstance(skip, list) and all(isinstance(p, str) for p in skip):
        s.skip_platforms = tuple(p.strip().lower() for p in skip if p.strip())
        version = raw.get("version")
        if not isinstance(version, int) or isinstance(version, bool) or version < SETTINGS_VERSION:
            s.skip_platforms = tuple(p for p in s.skip_platforms if p != "tui")  # see DEFAULT_SKIP_PLATFORMS
    s.finished_after_minutes = _minutes(raw.get("finished_after_minutes"))
    return s


def _minutes(value: Any) -> int:
    """A whole number of minutes from 0 to MAX_FINISHED_MINUTES; anything else is 0 (off)."""
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= MAX_FINISHED_MINUTES:
        return 0
    return value


def settings_to_json(s: Settings) -> dict:
    return {
        "version": SETTINGS_VERSION,
        "enabled": s.enabled,
        "service": s.service,
        "ntfy": {"server": s.ntfy_server, "topic": s.ntfy_topic, "token": s.ntfy_token},
        "pushover": {"app_token": s.pushover_app_token, "user_key": s.pushover_user_key},
        "alert_id": s.alert_id,
        "label": s.label,
        "name_chat": s.name_chat,
        "delay_seconds": s.delay_seconds,
        "skip_platforms": list(s.skip_platforms),
        "finished_after_minutes": s.finished_after_minutes,
    }


def public_settings(s: Settings) -> dict:
    """What the app may read back. Secrets come back only as set or unset; the
    ntfy topic is shown, because the person must subscribe to it."""
    return {
        "enabled": s.enabled,
        "service": s.service,
        "ready": s.ready(),
        "configured": s.configured(),
        "ntfy": {
            "server": s.ntfy_server,
            "topic": s.ntfy_topic,
            "token_set": bool(s.ntfy_token),
            "subscribe_url": subscribe_url(s) if s.ntfy_topic else None,
        },
        "pushover": {"app_token_set": bool(s.pushover_app_token), "user_key_set": bool(s.pushover_user_key)},
        "alert_id": s.alert_id,
        "label": s.label,
        "name_chat": s.name_chat,
        "delay_seconds": s.delay_seconds,
        "finished_after_minutes": s.finished_after_minutes,
    }


def subscribe_url(s: Settings) -> str:
    """The ntfy web/app address of the topic (ntfy's apps open https://<server>/<topic>)."""
    return f"{s.ntfy_server}/{s.ntfy_topic}"


class SettingsError(ValueError):
    """A change the app asked for that cannot be saved; the message is shown to the person."""


def apply_change(current: Settings, change: Any) -> Settings:
    """A copy of ``current`` with the app's change applied.

    Secrets are write-only: a key that is absent stays as it is, an empty string
    clears it. ``rotate_topic`` makes a new topic. Enabling needs a complete
    service, so a half-filled form cannot claim alerts are on.
    """
    if not isinstance(change, dict):
        raise SettingsError("Expected a JSON object.")
    s = parse_settings(settings_to_json(current))
    if "service" in change:
        if change["service"] not in ("ntfy", "pushover", ""):
            raise SettingsError("Service must be ntfy or Pushover.")
        s.service = change["service"]
    if "ntfy_server" in change:
        server = change["ntfy_server"]
        if not isinstance(server, str) or not is_https(server.strip()):
            raise SettingsError("The ntfy server must be an https:// address.")
        new_server = server.strip().rstrip("/")
        if new_server != s.ntfy_server and "ntfy_token" not in change:
            s.ntfy_token = ""  # a saved token never follows the topic to another server
        s.ntfy_server = new_server
    for key, attr in (("ntfy_token", "ntfy_token"), ("pushover_app_token", "pushover_app_token"),
                      ("pushover_user_key", "pushover_user_key")):
        if key in change:
            value = change[key]
            if not isinstance(value, str) or len(value) > 200 or re.search(r"\s", value.strip()):
                raise SettingsError("That key does not look right.")
            setattr(s, attr, value.strip())
    if "label" in change:
        s.label = _clean_text(change["label"], MAX_LABEL)
    if "name_chat" in change:
        if not isinstance(change["name_chat"], bool):
            raise SettingsError("name_chat must be true or false.")
        s.name_chat = change["name_chat"]
    if "finished_after_minutes" in change:
        value = change["finished_after_minutes"]
        if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= MAX_FINISHED_MINUTES:
            raise SettingsError(f"Choose 0 to {MAX_FINISHED_MINUTES} minutes.")
        s.finished_after_minutes = value
    if change.get("rotate_topic") is True or (s.service == "ntfy" and not s.ntfy_topic):
        s.ntfy_topic = new_topic()
    if not s.alert_id:
        s.alert_id = new_alert_id()
    if "enabled" in change:
        if not isinstance(change["enabled"], bool):
            raise SettingsError("enabled must be true or false.")
        s.enabled = change["enabled"]
        if s.enabled and not s.configured():
            raise SettingsError(
                "Pushover needs both the application token and your user key."
                if s.service == "pushover" else "Choose ntfy or Pushover first."
            )
    return s


class SettingsStore:
    """The settings file in the plugin's folder under the Hermes home (mode 0600)."""

    def __init__(self, folder: Path):
        self.folder = Path(folder)

    @property
    def path(self) -> Path:
        return self.folder / SETTINGS_FILE

    def load(self) -> Settings:
        try:
            return parse_settings(json.loads(self.path.read_text("utf-8")))
        except (OSError, ValueError):
            return Settings()

    def save(self, s: Settings) -> None:
        write_private_json(self.path, settings_to_json(s))

    def load_mutes(self, now: float) -> dict:
        """Active mutes, session id to end time (Unix seconds). Expired ones are dropped on read."""
        try:
            raw = json.loads((self.folder / MUTES_FILE).read_text("utf-8"))
        except (OSError, ValueError):
            return {}
        return parse_mutes(raw, now)

    def save_mutes(self, mutes: dict) -> None:
        write_private_json(self.folder / MUTES_FILE, {"version": 1, "mutes": mutes})

    def muted_until(self, session_id: str, now: float) -> float:
        """When this chat's mute ends, or 0 when it is not muted."""
        return self.load_mutes(now).get(session_id, 0.0) if session_id else 0.0

    def load_status(self) -> dict:
        try:
            raw = json.loads((self.folder / STATUS_FILE).read_text("utf-8"))
            return raw if isinstance(raw, dict) else {}
        except (OSError, ValueError):
            return {}

    def record(self, entry: dict) -> None:
        try:
            write_private_json(self.folder / STATUS_FILE, entry)
        except OSError:
            pass


def write_private_json(path: Path, data: dict) -> None:
    """Write atomically (temp file, then rename) with owner-only permissions."""
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        os.chmod(path.parent, 0o700)  # a folder made earlier keeps its old mode otherwise
    except OSError:
        pass
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", dir=str(path.parent))  # mkstemp creates 0600
    try:
        if hasattr(os, "fchmod"):
            os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


# --- mutes (D87) -------------------------------------------------------------------------------


def parse_mutes(raw: Any, now: float) -> dict:
    """Session ids only, each with an end time no later than now + 24 h; expired or malformed entries dropped."""
    mutes = raw.get("mutes") if isinstance(raw, dict) else None
    if not isinstance(mutes, dict):
        return {}
    out = {}
    for sid, until in mutes.items():
        if not isinstance(sid, str) or not _SESSION_RE.match(sid):
            continue
        if not isinstance(until, (int, float)) or isinstance(until, bool) or until != until:
            continue
        if until > now:
            out[sid] = float(min(until, now + MAX_MUTE_SECONDS))
    return dict(sorted(out.items(), key=lambda kv: kv[1])[-MAX_MUTES:])


def apply_mute_change(mutes: dict, change: Any, now: float) -> Optional[dict]:
    """The mutes after the app's ``mute``/``unmute`` request, or None when the change has neither.

    ``{"mute": {"session_id": "...", "seconds": 3600}}`` mutes for that long (at most 24 h);
    ``{"unmute": "<session id>"}`` ends it.
    """
    if not isinstance(change, dict) or ("mute" not in change and "unmute" not in change):
        return None
    out = dict(mutes)
    if "unmute" in change:
        sid = change["unmute"]
        if not isinstance(sid, str) or not _SESSION_RE.match(sid):
            raise SettingsError("That chat id does not look right.")
        out.pop(sid, None)
    if "mute" in change:
        m = change["mute"]
        sid = m.get("session_id") if isinstance(m, dict) else None
        seconds = m.get("seconds") if isinstance(m, dict) else None
        if not isinstance(sid, str) or not _SESSION_RE.match(sid):
            raise SettingsError("That chat id does not look right.")
        if not isinstance(seconds, (int, float)) or isinstance(seconds, bool) or not 0 < seconds:
            raise SettingsError("A mute needs a length in seconds.")
        out[sid] = now + float(min(seconds, MAX_MUTE_SECONDS))
    return parse_mutes({"mutes": out}, now)


def public_mutes(mutes: dict) -> list:
    return [{"session_id": sid, "until": until} for sid, until in mutes.items()]


# --- deciding and wording -----------------------------------------------------------------------


def should_alert(payload: dict, s: Settings) -> bool:
    if not s.ready():
        return False
    kind = payload.get("kind")
    if kind not in ALERT_KINDS and not (kind in FINISHED_KINDS and s.finished_after_minutes > 0):
        return False
    platform = str(payload.get("platform") or "").strip().lower()
    return platform not in s.skip_platforms


def alert_link(s: Settings, session_id: str) -> Optional[str]:
    """Where a tap goes: ``pocketgate://alert?g=<alert id>&s=<session id>``. No host, no key, no action."""
    if not s.alert_id:
        return None
    query = {"g": s.alert_id}
    if session_id and _SESSION_RE.match(session_id):
        query["s"] = session_id
    return "pocketgate://alert?" + urllib.parse.urlencode(query)


@dataclass
class Alert:
    title: str
    body: str
    link: Optional[str]


_IPV4_IN_TEXT = re.compile(r"(?:^|[^0-9.])[0-9]{1,3}(?:\.[0-9]{1,3}){3}(?=$|[^0-9.]|\.(?:$|[^0-9]))", re.ASCII)
_IPV4 = re.compile(r"^[0-9]{1,3}(?:\.[0-9]{1,3}){3}$", re.ASCII)
_IPV6 = re.compile(r"^\[?[0-9a-f:.]+(?:%[a-z0-9]+)?\]?(?::[0-9]+)?$", re.ASCII)
_HOST = re.compile(r"^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*[a-z0-9]$", re.ASCII)
_LABEL_PORT = re.compile(r"^[a-z][a-z0-9-]*:[0-9]{1,5}$", re.ASCII)
# Every character a host name, IP address or port cannot hold.
_NOT_HOST_CHAR = re.compile(r"[^a-z0-9.:%\[\]-]+", re.ASCII)
# A URL scheme and its colon, // or not, followed by more (http:box); "Work: http" is not one.
_SCHEME = re.compile(
    r"(?:^|[^a-z0-9+.-])(?:https?|wss?|ftps?|sftp|ssh|file|smb|afp|nfs|vnc|rdp|telnet|mailto):[^ \t\n\r\f\v]", re.ASCII
)
_SPACES = re.compile(r"[ \t\n\r\f\v]+", re.ASCII)
# Characters that draw as a dot on the line or raised, read as one (NFKC already folds the one dot leader and
# the small and fullwidth full stops). The same list as DOT_LIKE in src/core/hostAlerts.ts.
_DOT_LIKE = re.compile("[\u00b7\u0387\u0589\u06d4\u0701\u0702\u2027\u2219\u22c5\u2e31\u2e33\u30fb\u3002\uff61\ua4f8\ua60e]")


def _fold_for_address(text: str) -> str:
    """NFKC, fullwidth ASCII folded to ASCII, dot look-alikes read as dots, lower case."""
    t = unicodedata.normalize("NFKC", text)
    t = "".join(chr(ord(c) - 0xFEE0) if "\uff01" <= c <= "\uff5e" else c for c in t)
    return _DOT_LIKE.sub(".", t).lower()


def _host_letters(t: str) -> str:
    """A letter, digit or mark outside ASCII stands for a letter, so an internationalized host reads as one."""
    return "".join("x" if ord(c) > 127 and unicodedata.category(c)[0] in "LNM" else c for c in t)


def _spaced_ipv4(t: str) -> bool:
    """Exactly four numbers of up to 255 in a row, apart only by spaces, read as an IP address when one of them
    is over 9 (192 168 1 5, Home 10 0 0 5) or they are the whole label (1 2 3 4). Five or more is not, and
    neither are four small numbers after a word (Rack 1 2 3 4). The same rule as spacedIpv4 in
    src/core/hostAlerts.ts."""
    words = [w for w in _SPACES.split(t) if w]
    run: list = []
    for word in words + [""]:
        if re.fullmatch(r"[0-9]{1,3}", word, re.ASCII) and int(word) <= 255:
            run.append(int(word))
            continue
        if len(run) == 4 and (any(n > 9 for n in run) or len(words) == 4):
            return True
        run = []
    return False


def _slash_path(t: str) -> bool:
    """A path of at least two parts of two or more host characters, one with a letter and one with a dot or
    digit (tail1234/box, nas/vm2); 24/7, Dev/Test, CI/CD and and/or are not. The same rule as slashPath in
    src/core/hostAlerts.ts."""
    for piece in re.split(r"[^a-z0-9./-]+", t, flags=re.ASCII):
        if "/" not in piece:
            continue
        parts = [p.strip(".-") for p in piece.split("/")]
        parts = [p for p in parts if p]
        if (
            len(parts) >= 2
            and all(len(p) >= 2 for p in parts)
            and any(re.search(r"[a-z]", p) for p in parts)
            and any(re.search(r"[0-9.]", p) for p in parts)
        ):
            return True
    return False


def _token_is_address(token: str) -> bool:
    w = token.strip(".-")
    if not w:
        return False
    # IPv6, bracketed or not: hex groups and at least two colons.
    if _IPV6.match(w) and w.count(":") >= 2 and re.search(r"[0-9a-f]", w):
        return True
    if _LABEL_PORT.match(w):
        return True
    for piece in re.split(r"[:\[\]]+", w):
        p = piece.strip(".-")
        if p == "localhost" or p.endswith(".localhost"):
            return True
        if _IPV4.match(p) or _HOST.match(p):
            return True
    return False


def looks_like_address(text: str) -> bool:
    """Whether a label reads as an address: a URL, user@host, a scheme with or without // (http:box), an IP
    address dotted or spaced (192 168 1 5), localhost, a dotted host name in any script (пример.рф), a name
    with a port such as nas:8642, or a slash path with a dot or digit such as tail1234/box (D99, D105).

    Alerts pass through ntfy or Pushover and Apple and show on the Lock Screen, so such a label is left
    out of them. The text is NFKC-normalized, fullwidth forms folded and dot look-alikes (U+2027, the middle
    dot, the ideographic full stop) read as dots first; for the host tests a letter, digit or mark outside
    ASCII stands for a letter. It is then split on every character a host name cannot hold, and each piece
    is tested, so punctuation cannot hide a host. The app applies the same rule (looksLikeAddress,
    src/core/hostAlerts.ts) before it saves a label, and also refuses its gateway's own host; both are
    tested against plugins/hermes/tests/address_vectors.json. This is the host's own check for labels set
    by hand.
    """
    t = _fold_for_address(text).strip()
    if not t:
        return False
    if "://" in t or "@" in t:
        return True
    if _SCHEME.search(t):
        return True
    if _IPV4_IN_TEXT.search(t) or _spaced_ipv4(t):
        return True
    h = _host_letters(t)
    if any(_token_is_address(token) for token in _NOT_HOST_CHAR.split(h)):
        return True
    return _slash_path(h)


def compose(payload: dict, s: Settings, chat_title: str = "") -> Alert:
    """The alert's words. Never the prompt itself: that can hold a command or a path."""
    kind = payload.get("kind", "")
    body = KIND_BODY.get(kind, "Open Pocketgate to see what it needs.")
    title = FINISHED_TITLE if kind in FINISHED_KINDS else GENERIC_TITLE
    named = _clean_text(chat_title, MAX_TITLE) if s.name_chat else ""
    if named:
        title = named
    # The gateway's saved name, never its address (D99).
    if s.label and not looks_like_address(s.label):
        body = f"{s.label}: {body}"
    return Alert(title=title, body=body, link=alert_link(s, str(payload.get("session_id") or "")))


# --- sending ------------------------------------------------------------------------------------


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D401 - urllib hook
        return None


_opener = urllib.request.build_opener(_NoRedirect)

Poster = Callable[[str, bytes, dict], int]


def http_post(url: str, body: bytes, headers: dict) -> int:
    """POST over https with no redirects. Returns the status code."""
    if not is_https(url):
        raise ValueError("refusing a non-https address")
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with _opener.open(req, timeout=SEND_TIMEOUT_SECONDS) as resp:
            return resp.status
    except urllib.error.HTTPError as e:
        return e.code


def send(alert: Alert, s: Settings, post: Poster = http_post) -> None:
    """Deliver one alert. Raises with a short reason the app can show."""
    if s.service == "ntfy":
        headers = {
            "Title": _header_safe(alert.title),
            "Priority": "high",
            "Tags": "door",
            "Content-Type": "text/plain; charset=utf-8",
        }
        if alert.link:
            headers["Click"] = alert.link
        if s.ntfy_token:
            headers["Authorization"] = f"Bearer {s.ntfy_token}"
        status = post(f"{s.ntfy_server}/{s.ntfy_topic}", alert.body.encode("utf-8"), headers)
        if status in (401, 403):
            raise RuntimeError(f"ntfy refused the topic ({status}). Check the access token.")
        if status == 429:
            raise RuntimeError("ntfy is rate limiting this server (429).")
        if not 200 <= status < 300:
            raise RuntimeError(f"ntfy answered {status}.")
        return
    if s.service == "pushover":
        form = {
            "token": s.pushover_app_token,
            "user": s.pushover_user_key,
            "title": alert.title,
            "message": alert.body,
            "priority": "1",
        }
        if alert.link:
            form["url"] = alert.link
            form["url_title"] = "Open Pocketgate"
        status = post(
            "https://api.pushover.net/1/messages.json",
            urllib.parse.urlencode(form).encode("utf-8"),
            {"Content-Type": "application/x-www-form-urlencoded"},
        )
        if status in (400, 401, 403):
            raise RuntimeError(f"Pushover refused the keys ({status}).")
        if not 200 <= status < 300:
            raise RuntimeError(f"Pushover answered {status}.")
        return
    raise RuntimeError("No alert service is set.")


def _header_safe(text: str) -> str:
    """HTTP headers are Latin-1; ntfy decodes RFC 2047, so non-Latin titles go encoded."""
    try:
        text.encode("latin-1")
        return text
    except UnicodeEncodeError:
        import base64

        return "=?UTF-8?B?" + base64.b64encode(text.encode("utf-8")).decode("ascii") + "?="


# --- the notifier: wait, cancel on answer, rate limit -------------------------------------------


@dataclass
class _Pending:
    payload: dict
    due: float


@dataclass
class Notifier:
    """Holds each prompt for ``delay_seconds``; sends only if it is still unanswered.

    ``on_request`` and ``on_resolved`` are what the Hermes hooks call. They only
    record and return: the wait and the network call happen on one worker thread.
    """

    store: SettingsStore
    title_of: Callable[[str], str] = lambda _sid: ""
    post: Poster = http_post
    clock: Callable[[], float] = time.monotonic
    now: Callable[[], float] = time.time
    _pending: dict = field(default_factory=dict)
    _sent_at: list = field(default_factory=list)
    _done: set = field(default_factory=set)
    _turns: dict = field(default_factory=dict)
    # Taken off the queue and being decided (send, or hold for a mute); an answer meanwhile lands in _done.
    _inflight: set = field(default_factory=set)
    _cond: threading.Condition = field(default_factory=threading.Condition)
    _thread: Optional[threading.Thread] = None

    def on_request(self, **payload: Any) -> None:
        try:
            request_id = str(payload.get("request_id") or "")
            if not request_id or request_id in self._done:
                return
            s = self.store.load()
            if not should_alert(payload, s):
                return
            with self._cond:
                if request_id in self._pending or request_id in self._done or request_id in self._inflight:
                    return  # answered (or already queued) while the settings were read
                self._pending[request_id] = _Pending(dict(payload), self.clock() + s.delay_seconds)
                self._cond.notify()
            self._ensure_worker()
        except Exception:  # noqa: BLE001 - never hold up the prompt
            pass

    def on_resolved(self, **payload: Any) -> None:
        request_id = str(payload.get("request_id") or "")
        with self._cond:
            self._pending.pop(request_id, None)
            self._remember_done(request_id)

    # --- long runs (D70) ---

    def on_turn_start(self, **payload: Any) -> None:
        """``pre_llm_call``: note when this turn began. Returns None, so nothing is added to the
        prompt and the turn is never blocked. Subagent turns (a parent session) are not tracked."""
        try:
            if payload.get("parent_session_id"):
                return None
            key = _turn_key(payload)
            if not key:
                return None
            with self._cond:
                self._turns.pop(key, None)
                self._turns[key] = (self.clock(), str(payload.get("session_id") or ""))
                while len(self._turns) > MAX_TRACKED_TURNS:  # turns that never ended (a crash)
                    self._turns.pop(next(iter(self._turns)))
        except Exception:  # noqa: BLE001
            pass
        return None

    def on_turn_end(self, **payload: Any) -> None:
        """``on_session_end`` (Hermes fires it at the end of every turn): alert once when a run
        that took at least ``finished_after_minutes`` finished or failed. A run the person
        stopped never alerts: they are there."""
        try:
            key = _turn_key(payload)
            with self._cond:
                started = self._turns.pop(key, None) if key else None
            if started is None or payload.get("interrupted"):
                return
            started, start_sid = started
            if str(payload.get("platform") or "").strip().lower() == "cron":
                return  # scheduled jobs get their own alerts later (D70: 1.4)
            completed, failed = bool(payload.get("completed")), bool(payload.get("failed"))
            if not (completed or failed):
                return
            s = self.store.load()
            if s.finished_after_minutes <= 0 or self.clock() - started < s.finished_after_minutes * 60:
                return
            item = {
                "kind": "failed" if failed and not completed else "finished",
                "session_id": str(payload.get("session_id") or ""),
                "platform": str(payload.get("platform") or ""),
                "request_id": f"turn:{key}",
            }
            if not should_alert(item, s):
                return
            # A compress mid-turn gives the chat a new id: a mute on the id it started under still counts.
            if start_sid and start_sid != item["session_id"] and self._muted_for({"session_id": start_sid}) > 0:
                return
            with self._cond:
                self._pending[item["request_id"]] = _Pending(item, self.clock())
                self._cond.notify()
            self._ensure_worker()
        except Exception:  # noqa: BLE001 - never hold up the turn
            pass

    def _remember_done(self, request_id: str) -> None:
        if not request_id:
            return
        self._done.add(request_id)
        if len(self._done) > 512:
            self._done.clear()
            self._done.add(request_id)

    def _muted_for(self, payload: dict) -> float:
        """Seconds left on this chat's mute, or 0. A store without mutes (or a read error) means not muted."""
        try:
            until = self.store.muted_until(str(payload.get("session_id") or ""), self.now())
        except Exception:  # noqa: BLE001
            return 0.0
        return max(0.0, until - self.now())

    # Exposed for tests: run whatever is due now, without the thread.
    def run_due(self) -> int:
        sent = 0
        for item in self._take_due():
            rid = str(item.payload.get("request_id") or "")
            left = self._muted_for(item.payload)
            with self._cond:
                self._inflight.discard(rid)
                if rid in self._done:
                    continue  # answered while the mute file was read
                if left > 0 and item.payload.get("kind") in FINISHED_KINDS:
                    self._remember_done(rid)
                    continue  # a muted chat's "done" alert is dropped: nothing is waiting on the person (D87)
                if left > 0:
                    # Muted: hold it, then alert if nobody has answered once the mute ends (D87). Look again
                    # each minute at most, so an Unmute releases it soon instead of at the old end.
                    self._pending[rid] = _Pending(item.payload, self.clock() + min(left, MUTE_RECHECK_SECONDS))
                    self._cond.notify()
                    continue
                self._remember_done(rid)
            if self._deliver(item.payload):
                sent += 1
        return sent

    def _take_due(self) -> list:
        now = self.clock()
        with self._cond:
            due = [rid for rid, p in self._pending.items() if p.due <= now]
            items = [self._pending.pop(rid) for rid in due]
            self._inflight.update(due)
        return items

    def _allowed_by_rate(self) -> bool:
        now = self.clock()
        with self._cond:
            self._sent_at[:] = [t for t in self._sent_at if now - t < 60.0]
            if len(self._sent_at) >= MAX_SENDS_PER_MINUTE:
                return False
            self._sent_at.append(now)
            return True

    def _deliver(self, payload: dict) -> bool:
        s = self.store.load()
        if not should_alert(payload, s):  # turned off while it waited
            return False
        if not self._allowed_by_rate():
            self.store.record({"at": self.now(), "ok": False, "error": "Too many alerts in a minute; some were skipped."})
            return False
        chat_title = ""
        if s.name_chat:
            try:
                chat_title = self.title_of(str(payload.get("session_id") or ""))
            except Exception:  # noqa: BLE001 - generic text instead
                chat_title = ""
        try:
            send(compose(payload, s, chat_title), s, self.post)
            self.store.record({"at": self.now(), "ok": True, "kind": payload.get("kind", "")})
            return True
        except Exception as e:  # noqa: BLE001 - recorded for the app to show
            self.store.record({"at": self.now(), "ok": False, "error": _reason(e)})
            return False

    def _ensure_worker(self) -> None:
        with self._cond:
            if self._thread is not None:
                return
            self._thread = threading.Thread(target=self._loop, name="pocketgate-alerts", daemon=True)
            self._thread.start()

    def _loop(self) -> None:
        while True:
            with self._cond:
                while not self._pending:
                    if not self._cond.wait(timeout=300) and not self._pending:
                        self._thread = None  # idle; cleared under the lock so the next request starts a worker
                        return
                wait = min(p.due for p in self._pending.values()) - self.clock()
                if wait > 0:
                    self._cond.wait(timeout=wait)
            try:
                self.run_due()
            except Exception:  # noqa: BLE001 - one bad send must not stop later alerts
                pass


def _turn_key(payload: dict) -> str:
    """Hermes gives each turn a ``turn_id``; the session id alone is a fallback. A compressed
    session gets a new id mid-turn, which the turn id survives."""
    turn_id = str(payload.get("turn_id") or "")
    if turn_id:
        return "t:" + turn_id[:128]
    sid = str(payload.get("session_id") or "")
    return "s:" + sid[:128] if sid else ""


def _reason(e: Exception) -> str:
    if isinstance(e, urllib.error.URLError):
        return f"Could not reach the alert service ({e.reason})."[:200]
    if isinstance(e, TimeoutError):
        return "The alert service did not answer in time."
    return str(e)[:200] or e.__class__.__name__


def send_test(s: Settings, post: Poster = http_post) -> None:
    """A test alert, sent at once, with the same words a real one has."""
    send(compose({"kind": "approval", "session_id": ""}, s), s, post)
