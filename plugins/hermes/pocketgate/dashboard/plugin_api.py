"""Pocketgate's routes on the Hermes dashboard, mounted at /api/plugins/pocketgate/ (D59).

They sit behind the dashboard's own sign-in. The phone reads what alerts are set
to and changes them; secrets go in and never come back out.

Hermes loads this file by path, outside any package, so the shared module one
folder up is loaded by path too.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

from fastapi import APIRouter, Body, HTTPException


def _load_alerts():
    name = "pocketgate_plugin_alerts"
    if name in sys.modules:
        return sys.modules[name]
    path = Path(__file__).resolve().parent.parent / "pocketgate_alerts.py"
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


alerts = _load_alerts()
router = APIRouter()


def _store():
    return alerts.SettingsStore(alerts.plugin_folder())


def _hermes_version() -> str | None:
    try:
        from importlib.metadata import version

        return version("hermes-agent")
    except Exception:  # noqa: BLE001
        pass
    try:
        import hermes_cli

        return getattr(hermes_cli, "__version__", None)
    except Exception:  # noqa: BLE001
        return None


def _has_input_hooks() -> bool | None:
    try:
        from hermes_cli import plugins

        valid = getattr(plugins, "VALID_HOOKS", None)
        return None if valid is None else "on_human_input_request" in valid
    except Exception:  # noqa: BLE001
        return None


@router.get("/capabilities")
def capabilities():
    return {
        "plugin": "pocketgate",
        "version": alerts.PLUGIN_VERSION,
        "hermes_version": _hermes_version(),
        "input_hooks": _has_input_hooks(),
        "features": ["alerts", "mute", "finished"],
    }


def _view(store) -> dict:
    view = alerts.public_settings(store.load())
    view["last"] = store.load_status() or None
    view["mutes"] = alerts.public_mutes(store.load_mutes(alerts.time.time()))
    return view


@router.get("/alerts")
def get_alerts():
    return _view(_store())


@router.put("/alerts")
def put_alerts(change: dict = Body(...)):
    store = _store()
    now = alerts.time.time()
    try:
        mutes = alerts.apply_mute_change(store.load_mutes(now), change, now)
        rest = {k: v for k, v in change.items() if k not in ("mute", "unmute")}
        updated = alerts.apply_change(store.load(), rest) if rest or mutes is None else None
    except alerts.SettingsError as e:
        raise HTTPException(status_code=422, detail=str(e)) from None
    if mutes is not None:
        store.save_mutes(mutes)
    if updated is not None:
        store.save(updated)
    return _view(store)


@router.post("/alerts/test")
def test_alert():
    store = _store()
    s = store.load()
    if not s.configured():
        raise HTTPException(status_code=409, detail="Choose ntfy or Pushover first.")
    try:
        alerts.send_test(s)
    except Exception as e:  # noqa: BLE001 - shown to the person
        reason = alerts._reason(e)
        store.record({"at": alerts.time.time(), "ok": False, "error": reason, "test": True})
        raise HTTPException(status_code=502, detail=reason) from None
    store.record({"at": alerts.time.time(), "ok": True, "kind": "test", "test": True})
    return _view(store)
