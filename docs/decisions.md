# Decisions

Numbered, never renumbered. Each records the rejected alternative and why.

## D1. Stack: Expo SDK 58, React Native 0.88, Expo Router

Matches the cbrock84/apps-v1 choice of React Native + Expo, on the latest SDK. Rejected: SDK 57 to match apps-v1 exactly; this is a separate repo with no shared packages, so there is nothing to keep in lockstep.

## D2. Chat transport: session stream, not `/v1/runs`

`POST /api/sessions/{id}/chat/stream` persists the turn to the session and stamps `run_id` on every event, so the same run controls (`/approval`, `/stop`) work. Rejected: `/v1/runs` + `/v1/runs/{id}/events`, which needs the client to manage history.

## D3. Approval choices shown: once and deny only

Hermes may also offer `session` and `always`. Rejected for v1: a mis-tap on a phone should never grant standing permission to a shell-capable agent.

## D4. HTTPS only

Decided by Chris, 2026-11-28. The app refuses `http://` addresses and defaults a bare host to `https://`; setup docs point to `tailscale serve 8642`, which gives the gateway a valid certificate. No ATS or Android cleartext exceptions are configured. Rejected: (b) app-wide cleartext, which sends a bearer key for a shell-capable agent unencrypted; (c) cleartext scoped to private ranges, which still exposes the key on a shared LAN and needs a custom config plugin.
