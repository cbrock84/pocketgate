# Pocketgate gate (spike)

A phone approval inbox for coding agents. When Claude Code asks you for permission in the terminal, your phone asks too, and the first answer counts. Hold to allow; Deny is one tap. It runs on your own computer: no relay, no account, no analytics. Python 3.9+ standard library only.

This is a one-week spike decided in D154. It has run in a desktop browser against a local gate in tests; it has **not** yet run on a phone or with a live Claude Code session.

## How it works

1. `claude_code_hook.py` is a Claude Code `PermissionRequest` hook. It posts the request (tool, its full input, folder, session) to the gate and waits.
2. `pocketgate_gate.py` holds waiting requests in memory, serves the phone page, and can send a content-free alert to your own ntfy topic.
3. `phone.html` lists what waits for you. Allow takes a steady 0.6 s hold on the button, so a stray touch cannot allow.

If the gate is unreachable, or nobody answers on the phone within 9 minutes, the hook makes no decision and the terminal prompt stays. A `claude -p` run has no terminal prompt, so there Claude Code denies the call. **Nothing is ever allowed by default.** A Claude Code deny rule still wins over an Allow from the phone.

## Set up

On the computer that runs Claude Code:

```bash
python3 gate/pocketgate_gate.py --url https://<machine>.<tailnet>.ts.net
tailscale serve --bg 8765       # HTTPS address on your tailnet only; never tailscale funnel
```

It prints a link ending in `#t=<token>`. Open it once on your phone (Tailscale on) and add the page to your Home Screen. The token is stored at `~/.pocketgate-gate/token` (mode 0600) and is sent only to this gate.

Add the hook to `~/.claude/settings.json`:

```json
{
  "hooks": {
    "PermissionRequest": [
      {
        "matcher": "*",
        "hooks": [
          { "type": "command", "command": "python3 /path/to/pocketgate/gate/claude_code_hook.py", "timeout": 600 }
        ]
      }
    ]
  }
}
```

### Alerts (optional)

```bash
python3 gate/pocketgate_gate.py --url https://... --ntfy https://ntfy.sh/<your-private-topic>
```

The alert says only "An agent is waiting for you", never the command or folder, and opens the gate page. As with Pocketgate's other ntfy alerts, a self-hosted ntfy server needs upstream ntfy.sh for instant iPhone delivery.

## Limits

- Requests live in memory; restarting the gate drops anything waiting (the terminal prompt stays).
- Claude's questions (`AskUserQuestion`) and requests over 64 KB, such as writing a large file, stay in the terminal.
- After a Yes in the terminal, the request stays on the phone until it expires, because Claude Code keeps the hook running. An answer there then does nothing.
- One token for the whole gate. Anyone with it can allow requests: treat the link like a password.
- The page polls every 2 seconds while open. Alerts with the app closed need ntfy.

## Kill criterion

Shelve this if, 30 days after it is posted publicly, fewer than 10 people other than Chris use it or the repo gains fewer than 25 stars (D154).

## Tests

```bash
python -m pytest -q gate/tests
node gate/tests/page.cjs         # the phone page in Chromium; needs Playwright, not run in CI
```
