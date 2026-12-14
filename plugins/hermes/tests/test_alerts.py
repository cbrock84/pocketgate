"""Tests for the Pocketgate Hermes plugin (D59). Run: python -m pytest plugins/hermes/tests"""

import importlib.util
import json
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
PLUGIN = HERE.parent / "pocketgate"

spec = importlib.util.spec_from_file_location("pocketgate_alerts_under_test", PLUGIN / "pocketgate_alerts.py")
A = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = A
spec.loader.exec_module(A)

ADDRESS_VECTORS = json.loads((HERE / "address_vectors.json").read_text(encoding="utf-8"))


class FakeClock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


class Recorder:
    def __init__(self, status=200):
        self.calls = []
        self.status = status

    def __call__(self, url, body, headers):
        self.calls.append((url, body, headers))
        return self.status


def ntfy_settings(**over):
    s = A.Settings(enabled=True, service="ntfy", ntfy_topic="pg-" + "a" * 32, alert_id="0123456789abcdef")
    for k, v in over.items():
        setattr(s, k, v)
    return s


class MemStore:
    def __init__(self, s):
        self.s = s
        self.status = {}

    def load(self):
        return self.s

    def record(self, entry):
        self.status = entry

    mutes = {}

    def muted_until(self, session_id, now):
        until = self.mutes.get(session_id, 0.0)
        return until if until > now else 0.0


def approval(rid="r1", **over):
    p = {"kind": "approval", "request_id": rid, "session_id": "sess_1", "session_key": "k", "platform": "api_server",
         "prompt": "rm -rf /srv/secret-project"}
    p.update(over)
    return p


class DecideTests(unittest.TestCase):
    def test_alerts_for_the_three_needs_you_kinds_only(self):
        s = ntfy_settings()
        for kind in ("approval", "clarify", "sudo"):
            self.assertTrue(A.should_alert(approval(kind=kind), s), kind)
        self.assertFalse(A.should_alert(approval(kind="elicitation"), s))
        self.assertFalse(A.should_alert(approval(kind="something_new"), s))

    def test_skips_surfaces_that_draw_their_own_prompt(self):
        s = ntfy_settings()
        for platform in ("cli", "telegram", "ACP"):
            self.assertFalse(A.should_alert(approval(platform=platform), s), platform)
        self.assertTrue(A.should_alert(approval(platform="api_server"), s))
        # Hermes runs dashboard chats (Pocketgate's) as "tui": skipping it silenced every alert.
        self.assertTrue(A.should_alert(approval(platform="tui"), s))
        self.assertTrue(A.should_alert(approval(platform=""), s))

    def test_settings_saved_by_1_1_drop_tui_from_the_skip_list(self):
        old = {"version": 1, "skip_platforms": ["cli", "tui", "telegram"]}
        self.assertEqual(A.parse_settings(old).skip_platforms, ("cli", "telegram"))
        self.assertEqual(A.parse_settings({"skip_platforms": ["tui"]}).skip_platforms, ())
        # Once saved as version 2, a person's own choice to skip tui stands.
        mine = {"version": 2, "skip_platforms": ["tui"]}
        self.assertEqual(A.parse_settings(mine).skip_platforms, ("tui",))
        self.assertNotIn("tui", A.Settings().skip_platforms)
        self.assertEqual(A.settings_to_json(A.Settings())["version"], 2)

    def test_nothing_when_off_or_incomplete(self):
        self.assertFalse(A.should_alert(approval(), ntfy_settings(enabled=False)))
        self.assertFalse(A.should_alert(approval(), ntfy_settings(ntfy_topic="")))
        self.assertFalse(A.should_alert(approval(), ntfy_settings(ntfy_server="http://ntfy.example")))
        self.assertFalse(A.should_alert(approval(), A.Settings(enabled=True, service="pushover", pushover_app_token="x")))


class ComposeTests(unittest.TestCase):
    def test_never_carries_the_prompt(self):
        a = A.compose(approval(), ntfy_settings(name_chat=True), chat_title="Deploy")
        for text in (a.title, a.body, a.link or ""):
            self.assertNotIn("rm -rf", text)
            self.assertNotIn("secret-project", text)

    def test_generic_unless_chat_naming_is_on(self):
        self.assertEqual(A.compose(approval(), ntfy_settings(), chat_title="Deploy").title, A.GENERIC_TITLE)
        self.assertEqual(A.compose(approval(), ntfy_settings(name_chat=True), chat_title="Deploy").title, "Deploy")
        self.assertEqual(A.compose(approval(), ntfy_settings(name_chat=True), chat_title="  ").title, A.GENERIC_TITLE)

    def test_link_names_the_alert_id_and_chat_only(self):
        a = A.compose(approval(), ntfy_settings())
        self.assertEqual(a.link, "pocketgate://alert?g=0123456789abcdef&s=sess_1")
        odd = A.compose(approval(session_id="x y&evil=1"), ntfy_settings())
        self.assertEqual(odd.link, "pocketgate://alert?g=0123456789abcdef")

    def test_label_prefixes_the_body(self):
        a = A.compose(approval(), ntfy_settings(label="Home server"))
        self.assertTrue(a.body.startswith("Home server: "))

    def test_a_label_that_reads_as_an_address_is_left_out(self):
        # D99, D105: an alert names a gateway by its saved name, never by its address. The vectors are shared
        # with the app's own test (src/core/__tests__/hostAlerts.test.ts), so the two rules cannot drift.
        for label in ADDRESS_VECTORS["address"]:
            with self.subTest(label=label):
                self.assertTrue(A.looks_like_address(label))
                a = A.compose(approval(), ntfy_settings(label=label))
                self.assertEqual(a.body, A.KIND_BODY["approval"])
                self.assertNotIn(label.lower(), (a.title + a.body).lower())
        for label in ADDRESS_VECTORS["notAddress"]:
            with self.subTest(label=label):
                self.assertFalse(A.looks_like_address(label))
                if label:
                    self.assertTrue(A.compose(approval(), ntfy_settings(label=label)).body.startswith(label + ": "))


class SendTests(unittest.TestCase):
    def test_ntfy_request(self):
        post = Recorder()
        s = ntfy_settings(ntfy_token="tk_123")
        A.send(A.compose(approval(), s), s, post)
        url, body, headers = post.calls[0]
        self.assertEqual(url, "https://ntfy.sh/" + s.ntfy_topic)
        self.assertEqual(headers["Click"], "pocketgate://alert?g=0123456789abcdef&s=sess_1")
        self.assertEqual(headers["Authorization"], "Bearer tk_123")
        self.assertIn(b"approval", body)

    def test_non_latin_title_is_encoded_for_the_header(self):
        post = Recorder()
        s = ntfy_settings(name_chat=True)
        A.send(A.compose(approval(), s, chat_title="Déploiement 🚀"), s, post)
        self.assertTrue(post.calls[0][2]["Title"].startswith("=?UTF-8?B?"))

    def test_pushover_request(self):
        post = Recorder()
        s = A.Settings(enabled=True, service="pushover", pushover_app_token="app", pushover_user_key="usr",
                       alert_id="0123456789abcdef")
        A.send(A.compose(approval(), s), s, post)
        url, body, _ = post.calls[0]
        self.assertEqual(url, "https://api.pushover.net/1/messages.json")
        self.assertIn(b"token=app", body)
        self.assertIn(b"url=pocketgate", body)

    def test_refusals_raise_a_reason(self):
        s = ntfy_settings()
        with self.assertRaisesRegex(RuntimeError, "access token"):
            A.send(A.compose(approval(), s), s, Recorder(403))

    def test_http_post_refuses_cleartext(self):
        with self.assertRaises(ValueError):
            A.http_post("http://ntfy.example/x", b"", {})


class NotifierTests(unittest.TestCase):
    def make(self, s=None, status=200):
        clock = FakeClock()
        post = Recorder(status)
        store = MemStore(s or ntfy_settings())
        n = A.Notifier(store, post=post, clock=clock, now=lambda: 5.0)
        n._ensure_worker = lambda: None  # drive it by hand
        return n, clock, post, store

    def test_waits_then_sends_once(self):
        n, clock, post, store = self.make()
        n.on_request(**approval())
        self.assertEqual(n.run_due(), 0)
        clock.t += 9
        self.assertEqual(n.run_due(), 1)
        self.assertEqual(n.run_due(), 0)
        self.assertTrue(store.status["ok"])

    def test_answered_in_time_sends_nothing(self):
        n, clock, post, _ = self.make()
        n.on_request(**approval())
        n.on_resolved(**approval(), outcome="once")
        clock.t += 9
        self.assertEqual(n.run_due(), 0)
        self.assertEqual(post.calls, [])

    def test_a_repeat_fire_of_the_same_request_is_one_alert(self):
        n, clock, post, _ = self.make()
        n.on_request(**approval())
        n.on_request(**approval())
        clock.t += 9
        n.run_due()
        n.on_request(**approval())
        clock.t += 9
        n.run_due()
        self.assertEqual(len(post.calls), 1)

    def test_rate_limit(self):
        n, clock, post, store = self.make()
        for i in range(10):
            n.on_request(**approval(rid=f"r{i}"))
        clock.t += 9
        n.run_due()
        self.assertEqual(len(post.calls), A.MAX_SENDS_PER_MINUTE)
        self.assertFalse(store.status["ok"])

    def test_turned_off_while_waiting(self):
        n, clock, post, store = self.make()
        n.on_request(**approval())
        store.s = ntfy_settings(enabled=False)
        clock.t += 9
        self.assertEqual(n.run_due(), 0)

    def test_failure_is_recorded(self):
        n, clock, _, store = self.make(status=500)
        n.on_request(**approval())
        clock.t += 9
        n.run_due()
        self.assertFalse(store.status["ok"])
        self.assertIn("500", store.status["error"])

    def test_title_lookup_failure_falls_back(self):
        n, clock, post, _ = self.make(ntfy_settings(name_chat=True))
        n.title_of = lambda sid: (_ for _ in ()).throw(RuntimeError("db locked"))
        n.on_request(**approval())
        clock.t += 9
        n.run_due()
        self.assertEqual(post.calls[0][2]["Title"], A.GENERIC_TITLE)


    def test_answer_landing_while_settings_load_sends_nothing(self):
        n, clock, post, store = self.make()
        real_load = store.load

        def load_then_answer():
            n.on_resolved(**approval(), outcome="once")  # the answer arrives mid-request
            return real_load()

        store.load = load_then_answer
        n.on_request(**approval())
        clock.t += 9
        self.assertEqual(n.run_due(), 0)
        self.assertEqual(post.calls, [])

    def test_worker_survives_a_failing_round_and_restarts_after_idle(self):
        n = A.Notifier(MemStore(ntfy_settings()), post=Recorder(), clock=FakeClock(), now=lambda: 5.0)
        n._ensure_worker()
        first = n._thread
        self.assertIsNotNone(first)
        n._ensure_worker()
        self.assertIs(n._thread, first)  # one worker at a time
        with n._cond:
            n._thread = None  # what an idle exit leaves behind
        n._ensure_worker()
        self.assertIsNotNone(n._thread)


class MuteTests(unittest.TestCase):
    def make(self):
        clock = FakeClock()
        wall = {"t": 5000.0}
        post = Recorder()
        store = MemStore(ntfy_settings())
        store.mutes = {}
        n = A.Notifier(store, post=post, clock=clock, now=lambda: wall["t"])
        n._ensure_worker = lambda: None

        def advance(seconds):
            clock.t += seconds
            wall["t"] += seconds

        return n, advance, post, store

    def test_a_muted_chat_alerts_when_the_mute_ends_if_still_waiting(self):
        n, advance, post, store = self.make()
        store.mutes = {"sess_1": 5000.0 + 3600}
        n.on_request(**approval())
        advance(9)
        self.assertEqual(n.run_due(), 0)
        advance(1800)
        self.assertEqual(n.run_due(), 0)
        advance(1800)
        self.assertEqual(n.run_due(), 1)

    def test_answered_during_the_mute_never_alerts(self):
        n, advance, post, store = self.make()
        store.mutes = {"sess_1": 5000.0 + 600}
        n.on_request(**approval())
        advance(9)
        n.run_due()
        n.on_resolved(**approval(), outcome="once")
        advance(700)
        self.assertEqual(n.run_due(), 0)
        self.assertEqual(post.calls, [])

    def test_answered_while_the_mute_is_read_never_alerts(self):
        n, advance, post, store = self.make()
        store.mutes = {"sess_1": 5000.0 + 600}
        real = store.muted_until

        def answered_meanwhile(sid, now):
            # The hook thread answers between taking the item and putting it back.
            n.on_resolved(**approval(), outcome="once")
            return real(sid, now)

        store.muted_until = answered_meanwhile
        n.on_request(**approval())
        advance(9)
        self.assertEqual(n.run_due(), 0)
        store.muted_until = real
        advance(700)
        self.assertEqual(n.run_due(), 0)
        self.assertEqual(post.calls, [])

    def test_unmute_releases_a_held_alert_within_a_minute(self):
        n, advance, post, store = self.make()
        store.mutes = {"sess_1": 5000.0 + 6 * 3600}
        n.on_request(**approval())
        advance(9)
        self.assertEqual(n.run_due(), 0)
        store.mutes = {}
        advance(60)
        self.assertEqual(n.run_due(), 1)

    def test_another_chat_is_not_muted(self):
        n, advance, post, store = self.make()
        store.mutes = {"sess_other": 5000.0 + 600}
        n.on_request(**approval())
        advance(9)
        self.assertEqual(n.run_due(), 1)

    def test_mute_is_capped_at_a_day_and_expired_ones_drop(self):
        now = 1000.0
        m = A.apply_mute_change({}, {"mute": {"session_id": "sess_1", "seconds": 10 ** 9}}, now)
        self.assertEqual(m["sess_1"], now + 24 * 3600)
        self.assertEqual(A.parse_mutes({"mutes": {"a": now - 1, "b": now + 5}}, now), {"b": now + 5})
        self.assertEqual(A.parse_mutes({"mutes": {"a": now + 10 ** 9}}, now), {"a": now + 24 * 3600})
        self.assertEqual(A.apply_mute_change(m, {"unmute": "sess_1"}, now), {})
        self.assertIsNone(A.apply_mute_change(m, {"enabled": True}, now))

    def test_bad_mutes_are_refused(self):
        for change in ({"mute": {"session_id": "../x", "seconds": 60}}, {"mute": {"session_id": "s", "seconds": 0}},
                       {"mute": {"session_id": "s", "seconds": True}}, {"unmute": 5}):
            with self.assertRaises(A.SettingsError):
                A.apply_mute_change({}, change, 1000.0)


def turn(tid="t1", **over):
    p = {"session_id": "sess_1", "task_id": "task", "turn_id": tid, "platform": "tui", "model": "m"}
    p.update(over)
    return p


class LongRunTests(unittest.TestCase):
    def make(self, minutes=5, **over):
        clock = FakeClock()
        post = Recorder()
        store = MemStore(ntfy_settings(finished_after_minutes=minutes, **over))
        store.mutes = {}
        n = A.Notifier(store, post=post, clock=clock, now=lambda: 5000.0)
        n._ensure_worker = lambda: None
        return n, clock, post, store

    def run_turn(self, n, clock, seconds, start=None, **end):
        self.assertIsNone(n.on_turn_start(**turn(user_message="secret plan", **(start or {}))))
        clock.t += seconds
        n.on_turn_end(**turn(**{"completed": True, "failed": False, "interrupted": False, **end}))
        return n.run_due()

    def test_a_long_finished_run_alerts_once_without_content(self):
        n, clock, post, _ = self.make()
        self.assertEqual(self.run_turn(n, clock, 301), 1)
        url, body, headers = post.calls[0]
        self.assertEqual(headers["Title"], "Your agent is done")
        self.assertEqual(body.decode(), "A long run finished. The reply is ready.")
        self.assertNotIn(b"secret", body)
        self.assertIn("s=sess_1", headers["Click"])
        self.assertEqual(n.run_due(), 0)

    def test_a_short_run_does_not_alert(self):
        n, clock, post, _ = self.make()
        self.assertEqual(self.run_turn(n, clock, 299), 0)
        self.assertEqual(post.calls, [])

    def test_off_by_default(self):
        n, clock, post, store = self.make(minutes=0)
        self.assertEqual(self.run_turn(n, clock, 3600), 0)
        self.assertFalse(A.should_alert({"kind": "finished", "platform": ""}, store.s))
        self.assertEqual(A.Settings().finished_after_minutes, 0)

    def test_a_run_the_person_stopped_does_not_alert(self):
        n, clock, post, _ = self.make()
        self.assertEqual(self.run_turn(n, clock, 900, interrupted=True), 0)
        self.assertEqual(self.run_turn(n, clock, 900, completed=False), 0)

    def test_a_failed_run_says_so(self):
        n, clock, post, _ = self.make()
        self.assertEqual(self.run_turn(n, clock, 900, completed=False, failed=True), 1)
        self.assertEqual(post.calls[0][1].decode(), "A long run stopped with an error.")

    def test_subagent_turns_and_unknown_turns_are_ignored(self):
        n, clock, post, _ = self.make()
        self.assertEqual(self.run_turn(n, clock, 900, start={"parent_session_id": "parent"}), 0)
        n.on_turn_end(**turn("never-started", completed=True))
        self.assertEqual(n.run_due(), 0)

    def test_cron_runs_never_send_a_done_alert(self):
        n, clock, post, _ = self.make()
        self.assertEqual(self.run_turn(n, clock, 900, start={"platform": "cron"}, platform="cron"), 0)

    def test_a_mute_on_the_id_the_turn_started_under_still_counts(self):
        n, clock, post, store = self.make()
        store.mutes = {"sess_1": 99999.0}
        self.assertEqual(self.run_turn(n, clock, 900, session_id="sess_2"), 0)

    def test_the_turn_survives_a_session_id_change(self):
        n, clock, post, _ = self.make()
        self.assertEqual(self.run_turn(n, clock, 900, session_id="sess_2"), 1)
        self.assertIn("s=sess_2", post.calls[0][2]["Click"])

    def test_a_muted_chat_drops_the_done_alert(self):
        n, clock, post, store = self.make()
        store.mutes = {"sess_1": 99999.0}
        self.assertEqual(self.run_turn(n, clock, 900), 0)
        store.mutes = {}
        clock.t += 100000
        self.assertEqual(n.run_due(), 0)
        self.assertEqual(post.calls, [])

    def test_skipped_platforms_and_chat_naming(self):
        n, clock, post, _ = self.make()
        self.assertEqual(self.run_turn(n, clock, 900, platform="telegram"), 0)
        n2, clock2, post2, _ = self.make(name_chat=True)
        n2.title_of = lambda sid: "Deploy fixes"
        self.assertEqual(self.run_turn(n2, clock2, 900), 1)
        self.assertEqual(post2.calls[0][2]["Title"], "Deploy fixes")

    def test_tracking_is_bounded(self):
        n, clock, post, _ = self.make()
        for i in range(A.MAX_TRACKED_TURNS + 50):
            n.on_turn_start(**turn(f"t{i}"))
        self.assertEqual(len(n._turns), A.MAX_TRACKED_TURNS)

    def test_minutes_setting_rules(self):
        s = A.apply_change(ntfy_settings(), {"finished_after_minutes": 10})
        self.assertEqual(s.finished_after_minutes, 10)
        self.assertEqual(A.public_settings(s)["finished_after_minutes"], 10)
        self.assertEqual(A.parse_settings(A.settings_to_json(s)).finished_after_minutes, 10)
        for bad in (-1, 241, 2.5, True, "5", None):
            with self.assertRaises(A.SettingsError, msg=repr(bad)):
                A.apply_change(ntfy_settings(), {"finished_after_minutes": bad})
        self.assertEqual(A.parse_settings({"finished_after_minutes": 9999}).finished_after_minutes, 0)


class SettingsTests(unittest.TestCase):
    def test_change_rules(self):
        s = A.apply_change(A.Settings(), {"service": "ntfy"})
        self.assertRegex(s.ntfy_topic, r"^pg-[0-9a-f]{32}$")
        self.assertRegex(s.alert_id, r"^[0-9a-f]{16}$")
        s2 = A.apply_change(s, {"rotate_topic": True})
        self.assertNotEqual(s.ntfy_topic, s2.ntfy_topic)
        self.assertEqual(s.alert_id, s2.alert_id)
        with self.assertRaises(A.SettingsError):
            A.apply_change(s, {"ntfy_server": "http://ntfy.example"})
        with self.assertRaises(A.SettingsError):
            A.apply_change(A.Settings(), {"service": "pushover", "enabled": True})

    def test_saved_token_does_not_follow_a_new_server(self):
        s = A.apply_change(A.Settings(), {"service": "ntfy", "ntfy_token": "tk_secret"})
        moved = A.apply_change(s, {"ntfy_server": "https://other.example"})
        self.assertEqual(moved.ntfy_token, "")
        both = A.apply_change(s, {"ntfy_server": "https://other.example", "ntfy_token": "tk_new"})
        self.assertEqual(both.ntfy_token, "tk_new")
        same = A.apply_change(s, {"ntfy_server": s.ntfy_server})
        self.assertEqual(same.ntfy_token, "tk_secret")

    def test_server_address_rules(self):
        for bad in ("https://ntfy.sh/?x=", "https://ntfy.sh/#a", "https://ntfy.sh/a\tb", "https://127.0.0.1",
                    "https://localhost", "https://10.0.0.5", "https://169.254.169.254", "https://[::1]"):
            self.assertFalse(A.is_https(bad), bad)
        for good in ("https://ntfy.sh", "https://push.example.com/ntfy", "https://93.184.215.14"):
            self.assertTrue(A.is_https(good), good)

    def test_chat_id_must_start_with_a_letter_or_digit(self):
        self.assertNotIn("..", A.alert_link(ntfy_settings(), ".."))
        self.assertIn("s=sess_1", A.alert_link(ntfy_settings(), "sess_1"))

    def test_secrets_are_write_only(self):
        s = A.apply_change(A.Settings(), {"service": "pushover", "pushover_app_token": "app", "pushover_user_key": "usr",
                                          "enabled": True})
        view = json.dumps(A.public_settings(s))
        self.assertNotIn('"app"', view)
        self.assertNotIn("usr", view)
        kept = A.apply_change(s, {"label": "Home"})
        self.assertEqual(kept.pushover_app_token, "app")
        cleared = A.apply_change(s, {"pushover_user_key": "", "enabled": False})
        self.assertEqual(cleared.pushover_user_key, "")

    def test_file_is_private_and_survives_a_round_trip(self):
        with tempfile.TemporaryDirectory() as d:
            store = A.SettingsStore(Path(d) / "pocketgate")
            s = A.apply_change(A.Settings(), {"service": "ntfy", "enabled": True, "name_chat": True})
            store.save(s)
            mode = stat.S_IMODE(os.stat(store.path).st_mode)
            self.assertEqual(mode, 0o600)
            back = store.load()
            self.assertEqual(back.ntfy_topic, s.ntfy_topic)
            self.assertTrue(back.ready() and back.name_chat)

    def test_garbage_file_means_off(self):
        self.assertFalse(A.parse_settings({"enabled": "yes", "service": "ntfy"}).ready())
        self.assertFalse(A.parse_settings([1, 2]).enabled)
        self.assertEqual(A.parse_settings({"ntfy": {"topic": "../etc"}}).ntfy_topic, "")


try:
    import fastapi  # noqa: F401
    from fastapi.testclient import TestClient
except Exception:  # pragma: no cover
    TestClient = None


@unittest.skipIf(TestClient is None, "fastapi not installed")
class RouteTests(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.TemporaryDirectory()
        os.environ["HERMES_HOME"] = self.home.name
        sys.modules.pop("pocketgate_plugin_alerts", None)
        api_spec = importlib.util.spec_from_file_location("pocketgate_plugin_api", PLUGIN / "dashboard" / "plugin_api.py")
        self.api = importlib.util.module_from_spec(api_spec)
        api_spec.loader.exec_module(self.api)
        app = fastapi.FastAPI()
        app.include_router(self.api.router, prefix="/api/plugins/pocketgate")
        self.client = TestClient(app)

    def tearDown(self):
        self.home.cleanup()
        os.environ.pop("HERMES_HOME", None)

    def test_capabilities(self):
        body = self.client.get("/api/plugins/pocketgate/capabilities").json()
        self.assertEqual(body["plugin"], "pocketgate")
        self.assertIn("alerts", body["features"])

    def test_setup_flow_and_no_secret_read_back(self):
        r = self.client.put("/api/plugins/pocketgate/alerts", json={"service": "pushover", "pushover_app_token": "apptok",
                                                                    "pushover_user_key": "userkey", "enabled": True})
        self.assertEqual(r.status_code, 200)
        self.assertNotIn("apptok", r.text)
        self.assertNotIn("userkey", self.client.get("/api/plugins/pocketgate/alerts").text)
        self.assertTrue(r.json()["ready"])
        saved = json.loads((Path(self.home.name) / "pocketgate" / "alerts.json").read_text())
        self.assertEqual(saved["pushover"]["app_token"], "apptok")

    def test_bad_change_is_422(self):
        r = self.client.put("/api/plugins/pocketgate/alerts", json={"ntfy_server": "http://x.example"})
        self.assertEqual(r.status_code, 422)

    def test_mute_and_unmute_through_the_alerts_route(self):
        r = self.client.put("/api/plugins/pocketgate/alerts", json={"mute": {"session_id": "sess_1", "seconds": 3600}})
        self.assertEqual(r.status_code, 200)
        self.assertEqual([m["session_id"] for m in r.json()["mutes"]], ["sess_1"])
        self.assertFalse((Path(self.home.name) / "pocketgate" / "alerts.json").exists())  # settings untouched
        r = self.client.put("/api/plugins/pocketgate/alerts", json={"unmute": "sess_1"})
        self.assertEqual(r.json()["mutes"], [])
        self.assertIn("mute", self.client.get("/api/plugins/pocketgate/capabilities").json()["features"])

    def test_test_alert_needs_a_service(self):
        self.assertEqual(self.client.post("/api/plugins/pocketgate/alerts/test").status_code, 409)


if __name__ == "__main__":
    unittest.main()
