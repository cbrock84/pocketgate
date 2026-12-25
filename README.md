<p align="center">
  <img src="docs/images/banner.png" alt="Pocketgate. Unofficial Hermes Agent client. Your agent stops at the gate. Your phone asks you." width="720">
</p>

<p align="center">
  <a href="https://chrisbrockllc.com/pocketgate">Website</a> ·
  <a href="#set-up-your-server">Set up</a> ·
  <a href="https://chrisbrockllc.com/support/pocketgate">Support</a> ·
  <a href="https://chrisbrockllc.com/pocketgate/roadmap">Roadmap</a> ·
  <a href="https://chrisbrockllc.com/pocketgate/changelog">Changelog</a> ·
  <a href="https://chrisbrockllc.com/privacy/pocketgate">Privacy</a> ·
  <a href="LICENSE">MIT</a>
</p>

**Pocketgate** is a free, open-source iOS and Android client for a [Hermes Agent](https://hermes-agent.nousresearch.com/) gateway that you run. Watch each step as your agent works, and approve risky commands with a deliberate hold. There is no Pocketgate account, backend, analytics, or relay: the app talks only to your server, over HTTPS.

Pocketgate is an independent project from Chris Brock LLC. It is not affiliated with or endorsed by Nous Research. **An official app from Nous Research exists** ([Hermes Mobile](https://hermesagent.com/mobile), iOS 26 and later); Pocketgate is independent and stays free, open source, account-free and relay-free, and runs on iOS 16.4 and later (D154).

> **Status:** live on the [App Store](https://apps.apple.com/us/app/pocketgate-ai-agent-client/id6841056278) for iPhone and iPad (since 2026-12-08) and on [Google Play](https://play.google.com/store/apps/details?id=com.chrisbrockllc.pocketgate) for Android (since 2026-12-16). Android has been checked on an emulator, not yet on a physical device.

<p align="center">
  <picture><source media="(prefers-color-scheme: light)" srcset="docs/images/light-1-needs-you.png"><img src="docs/images/dark-1-needs-you.png" width="240" alt="Chats list with a Needs you section and a Review button"></picture>
  <picture><source media="(prefers-color-scheme: light)" srcset="docs/images/light-2-chat-steps.png"><img src="docs/images/dark-2-chat-steps.png" width="240" alt="A chat with the agent's commands folded into an open steps row"></picture>
  <picture><source media="(prefers-color-scheme: light)" srcset="docs/images/light-3-approval.png"><img src="docs/images/dark-3-approval.png" width="240" alt="Approval sheet with the exact command and a Hold to allow once button"></picture>
</p>
<p align="center"><sub>Demo mode, captured from a web build.</sub></p>

## Features

- **See every step.** Replies stream in. Each turn's tool calls fold into one steps row you can open for every command and its output.
- **Approve on purpose.** The approval sheet shows the exact command, where it runs, and what the approval covers. Allowing takes a press and hold; Deny is one tap. With VoiceOver or TalkBack on, a single activation allows.
- **Needs you.** Runs keep going when you leave a chat (D9). Chats waiting on you are listed first, and a local alert fires without showing the command on the lock screen (D12). No push server.
- **QR sign-in.** Run one script on your server and scan. The phone gets its own sign-in; your password never reaches it (D14).
- **Several gateways.** Add, switch, rename, and forget servers (D10).
- **Dashboard first.** Uses the Hermes dashboard when available (search, resumable sessions), the API server otherwise (D11). It never touches the dashboard's admin screens.
- **Markdown replies**, a Stop button, and **demo mode** with scripted chats, a tool call, and an approval.

**New: the gate (spike).** Approve Claude Code's permission requests from your phone, with no relay and no account. See [gate/README.md](gate/README.md).

What's next is on the [roadmap](https://chrisbrockllc.com/pocketgate/roadmap) (source: [docs/roadmap.json](docs/roadmap.json)); what shipped is in [CHANGELOG.md](CHANGELOG.md).

## Set up your server

Pocketgate detects which mode your server offers. Addresses must be `https://`: plain `http://` is refused, because the sign-in controls an agent that can run shell commands (D4).

### Dashboard (recommended)

1. Run `hermes dashboard` on the machine running Hermes. It listens on `127.0.0.1:9119`. Some VPS templates already run it.
2. Give it an HTTPS address your phone can reach: the one your host provides, or with Tailscale:

   ```bash
   tailscale serve 9119
   ```

3. Connect the phone, either way:
   - **Scan (recommended).** Copy [`tools/pocketgate-pair.py`](tools/pocketgate-pair.py) to the server and run it. It needs only Python 3.9+.

     ```bash
     python3 pocketgate-pair.py --url https://your-server.example.com
     ```

     It signs in on the server and shows a QR code holding that device's own tokens. Scan it with **Scan QR code** in the app (the phone's own camera app cannot use it; add `--text` to get a code to paste instead). The password comes from `--env-file` or a no-echo prompt, never a flag. The code clears after 60 seconds. **One code per device**: Hermes ends a sign-in that two devices share. For a dashboard behind `tailscale serve`, add `--key --env-file ~/.hermes/.env` to put its `HERMES_DASHBOARD_SESSION_TOKEN` in the code instead.
   - **Type.** Tap **Connect my gateway**, enter the address, and sign in when asked. A loopback dashboard takes `HERMES_DASHBOARD_SESSION_TOKEN`; a network-reachable dashboard takes its username and password once, and Pocketgate keeps only a refresh token (D13).

### API server (Basic)

Add to `~/.hermes/.env`:

```bash
API_SERVER_ENABLED=true
API_SERVER_KEY=<a long random key>
```

Run `hermes gateway` (port 8642) and `tailscale serve 8642`, then enter the address and key in the app. Basic mode will be reviewed for removal on 2027-06-30.

## Try it without a server

Tap **Try the demo** on the first screen. It runs scripted chats with a tool call and an approval. This is also what App Review uses.

## Privacy

Credentials are stored in the iOS Keychain or Android Keystore. Chat content and credentials go only to the gateway you configure, which Chris Brock LLC does not operate or see. No analytics, ad, or crash SDKs. Full notice: [chrisbrockllc.com/privacy/pocketgate](https://chrisbrockllc.com/privacy/pocketgate).

## Develop

```bash
pnpm install
pnpm check          # typecheck, core boundary scan, unit tests
pnpm start          # Expo dev server
pnpm smoke          # live test; reads POCKETGATE_TEST_URL and POCKETGATE_TEST_KEY
```

`src/core` is pure TypeScript (protocol, SSE parser, chat reducer, demo gateway) and must not import React, React Native, or Expo; `tools/check-core-boundaries.mjs` enforces it, so the core is tested in Node with no simulator. Screens live in `src/app` (Expo Router); platform bindings in `src/platform`. Decisions, with the rejected alternatives, are in [docs/decisions.md](docs/decisions.md).

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request, and [SECURITY.md](SECURITY.md) to report a vulnerability.

## Known limits

- Dashboard mode is built from Hermes source and tested live against Hermes 0.21.1 on one VPS.
- On Hermes 0.21.1, signing out removes the device's tokens locally but cannot revoke them on the server; changing the dashboard password ends every sign-in.
- On gateways without `/v1/runs`, Hermes stops a run when its stream disconnects, so backgrounding the app stops the run there.
- Sessions created by the Hermes CLI, desktop, or messaging surfaces can be listed but not continued over the API (Hermes returns `409 permission_denied`).
- Dashboards with only OIDC sign-in (no password) are not supported yet.

## License

[MIT](LICENSE) © 2026 Chris Brock LLC. "Hermes Agent" and "Nous Research" are names of their owners, used only to say what Pocketgate connects to.
