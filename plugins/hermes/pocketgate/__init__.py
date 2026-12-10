"""Pocketgate plugin for Hermes Agent (docs/decisions.md D59 in the Pocketgate repository).

Sends a short, content-free alert to the owner's own ntfy topic or Pushover
account when the agent waits for them and nobody answers within a few seconds,
and (opt-in, D70) when a long run finishes.
Settings are in <hermes home>/pocketgate/alerts.json, written by the Pocketgate
app through this plugin's dashboard routes or by hand.
"""

from __future__ import annotations

import logging

from .pocketgate_alerts import Notifier, SettingsStore, plugin_folder

logger = logging.getLogger(__name__)


def chat_title(session_id: str) -> str:
    """The chat's title for an alert that names it, or "" on any doubt."""
    if not session_id:
        return ""
    try:  # Hermes with the storage interface (late 2026)
        from persistence_assembly import open_persistence_reader, profile_scope

        with open_persistence_reader(profile_scope().profile_dir) as store:
            getter = getattr(store.sessions, "get_session_title", None)
            value = getter(session_id) if getter else None
            return value.strip() if isinstance(value, str) else ""
    except Exception:  # noqa: BLE001
        pass
    try:  # older Hermes
        from hermes_state import SessionDB

        db = SessionDB()
        try:
            value = db.get_session_title(session_id)
            return value.strip() if isinstance(value, str) else ""
        finally:
            close = getattr(db, "close", None)
            if close:
                close()
    except Exception:  # noqa: BLE001
        return ""


_notifier: Notifier | None = None


def register(ctx) -> None:
    global _notifier
    _notifier = Notifier(SettingsStore(plugin_folder()), title_of=chat_title)
    for name, callback in (
        ("on_human_input_request", _notifier.on_request),
        ("on_human_input_resolved", _notifier.on_resolved),
    ):
        try:
            ctx.register_hook(name, callback)
        except Exception:  # noqa: BLE001 - a Hermes without this hook: no alerts, nothing else breaks
            logger.warning("Pocketgate: this Hermes has no %s hook; alerts are off. Hermes 0.21.6 or later is needed.", name)
    for name, callback in (
        ("pre_llm_call", _notifier.on_turn_start),
        ("on_session_end", _notifier.on_turn_end),
    ):
        try:
            ctx.register_hook(name, callback)
        except Exception:  # noqa: BLE001 - no "done" alerts on this Hermes; waiting alerts still work
            logger.warning("Pocketgate: this Hermes has no %s hook; long-run alerts are off.", name)
