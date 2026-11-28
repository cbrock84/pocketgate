# Decisions

Numbered, never renumbered. Each records the rejected alternative and why.

## D1. Stack: Expo SDK 58, React Native 0.88, Expo Router

Matches the cbrock84/apps-v1 choice of React Native + Expo, on the latest SDK. Rejected: SDK 57 to match apps-v1 exactly; this is a separate repo with no shared packages, so there is nothing to keep in lockstep.

## D2. Chat transport: session stream, not `/v1/runs`

`POST /api/sessions/{id}/chat/stream` persists the turn to the session and stamps `run_id` on every event, so the same run controls (`/approval`, `/stop`) work. Rejected: `/v1/runs` + `/v1/runs/{id}/events`, which needs the client to manage history.

## D3. Approval choices shown: once and deny only

Hermes may also offer `session` and `always`. Rejected for v1: a mis-tap on a phone should never grant standing permission to a shell-capable agent.

## Open

- **D4. Plain-HTTP servers on Android.** Android blocks cleartext by default, so `http://100.x.y.z:8642` fails there. Options: (a) require HTTPS and document `tailscale serve` **[recommended]**; (b) allow cleartext app-wide with `expo-build-properties`; (c) a network security config scoped to private ranges via a config plugin. iOS already allows local networking (`NSAllowsLocalNetworking`); whether that covers Tailscale `100.x` addresses is unverified.
