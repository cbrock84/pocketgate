# Pocketgate

**Unofficial Hermes Agent client** for iOS and Android. Free and open source (MIT).

Pocketgate talks directly to a [Hermes Agent](https://hermes-agent.nousresearch.com/) gateway that you run: through its dashboard when available, otherwise through its API server (D11). There is no Pocketgate account, backend, analytics, or relay.

Not affiliated with or endorsed by Nous Research.

## Status

Early scaffold. The chat flow, approvals, and demo mode are built and unit-tested. **Nothing has run on a device or simulator yet.**

## Server setup

Pocketgate checks which mode the server offers and uses it. You set up one of these.

**Dashboard (recommended).** On the machine running Hermes, add to `~/.hermes/.env`:

```bash
HERMES_DASHBOARD_SESSION_TOKEN=<a long random token>
```

Run `hermes dashboard`. It listens on `127.0.0.1:9119`. Give it an HTTPS address your phone can reach, for example with Tailscale: `tailscale serve 9119`. Then enter the `https://` address and token in the app.

A dashboard bound to a public interface (for example on a VPS) ignores the token and asks for a sign-in. Pocketgate then asks for the dashboard's username and password once, keeps only a refresh token, and never stores the password (D13).

**Basic (API server).** Add to `~/.hermes/.env`:

```bash
API_SERVER_ENABLED=true
API_SERVER_KEY=<a long random key>
```

Run `hermes gateway` (port 8642) and `tailscale serve 8642`. Basic mode will be reviewed for removal on 2027-06-30.

Pocketgate connects over HTTPS only. Plain `http://` addresses are refused, because the token controls an agent that can run shell commands. Pocketgate never uses the dashboard's admin screens (keys, config, restart).

## What works

- Connect: address + token or key. The mode is detected from `/api/health` (dashboard) and the credential is checked before saving. Stored in the iOS Keychain / Android Keystore.
- Several gateways: add, switch, rename, forget (D10).
- Chats: list, create, delete (long-press), history. Search on dashboard gateways.
- Dashboard mode: chat over the dashboard WebSocket, approvals, and reconnect that replays missed events (`session.events.since`) or reloads the transcript.
- Chat as detached runs (`POST /v1/runs`, events from `/v1/runs/{id}/events`) that survive a locked phone and reconnect without losing events (D9). Older gateways fall back to `POST /api/sessions/{id}/chat/stream`.
- Approvals: "Allow once" / "Deny" through `POST /v1/runs/{id}/approval`, in both Hermes execution modes.
- Approval alerts: a local notification when an approval waits after you leave the app, without the command on the lock screen (D12). No push server.
- Agent replies render Markdown: headings, lists, code blocks, quotes, bold, italic, inline code, and links (web and mail links only).
- Stop button (`POST /v1/runs/{id}/stop`).
- Demo mode with scripted chats, a tool call, and an approval, for App Review and first-run exploration.

Not yet: image attach, model picker, rename, jobs.

## Develop

```bash
pnpm install
pnpm check          # typecheck, core boundary scan, unit tests
pnpm start          # Expo dev server
```

`src/core` is pure TypeScript (protocol, SSE parser, chat reducer, demo gateway) and must not import React, React Native, or Expo. `tools/check-core-boundaries.mjs` enforces it, which keeps the core testable in Node with no simulator. Screens live in `src/app` (Expo Router); platform bindings in `src/platform`.

## Known limits

- Dashboard mode is written against the Hermes source (commit 254349e4) and has not yet run against a live dashboard.
- On gateways without `/v1/runs`, Hermes interrupts a run when its stream disconnects, so backgrounding the app stops the run there.
- Sessions created by the Hermes CLI, desktop, or messaging surfaces can be listed but not continued over the API (Hermes returns `409 permission_denied`).
