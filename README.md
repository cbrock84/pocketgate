# Pocketgate

**Unofficial Hermes Agent client** for iOS and Android. Free and open source (MIT).

Pocketgate talks directly to the API server of a [Hermes Agent](https://hermes-agent.nousresearch.com/) gateway that you run. There is no Pocketgate account, backend, analytics, or relay.

Not affiliated with or endorsed by Nous Research.

## Status

Early scaffold. The chat flow, approvals, and demo mode are built and unit-tested. **Nothing has run on a device or simulator yet.**

## Server setup

On the machine running Hermes, add to `~/.hermes/.env`:

```bash
API_SERVER_ENABLED=true
API_SERVER_KEY=<a long random key>
```

Run `hermes gateway`. It listens on `127.0.0.1:8642`. Give it an HTTPS address your phone can reach, for example with Tailscale: `tailscale serve 8642`. Then enter the `https://` address and key in the app.

Pocketgate connects over HTTPS only. Plain `http://` addresses are refused, because the key controls an agent that can run shell commands.

## What works

- Connect: address + key, checked against `/health` and `/v1/capabilities`. Key stored in the iOS Keychain / Android Keystore.
- Chats: list, create, delete (long-press), history.
- Streaming chat over `POST /api/sessions/{id}/chat/stream` with tool cards.
- Approvals: "Allow once" / "Deny" through `POST /v1/runs/{id}/approval`, in both Hermes execution modes.
- Stop button (`POST /v1/runs/{id}/stop`).
- Demo mode with scripted chats, a tool call, and an approval, for App Review and first-run exploration.

Not yet: image attach, Markdown rendering, model picker, rename, jobs.

## Develop

```bash
pnpm install
pnpm check          # typecheck, core boundary scan, unit tests
pnpm start          # Expo dev server
```

`src/core` is pure TypeScript (protocol, SSE parser, chat reducer, demo gateway) and must not import React, React Native, or Expo. `tools/check-core-boundaries.mjs` enforces it, which keeps the core testable in Node with no simulator. Screens live in `src/app` (Expo Router); platform bindings in `src/platform`.

## Known limits

- Hermes interrupts a run when its stream disconnects. Leaving a chat no longer does that (D6), but the OS suspends a backgrounded app, which drops the stream and stops the run.
- Sessions created by the Hermes CLI, desktop, or messaging surfaces can be listed but not continued over the API (Hermes returns `409 permission_denied`).
