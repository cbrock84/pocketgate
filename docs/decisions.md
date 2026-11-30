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

## D5. Visual direction: Gate, following the system appearance

Chosen by Chris, 2026-11-28 (direction C, mockups at https://claude.ai/artifact/5SxBeW9aQ1qLofV7AoYEmw). Tokens for both palettes live in `src/ui/theme.ts`, and the app follows the system appearance. Amber is reserved for "needs you"; on white it is darkened to #8A5200 for text. Command and tool-output blocks stay dark ink in both modes. Light mode was first deferred (dark only), then finished when Chris chose "Finish light mode now". Rejected: a hand-derived provisional light palette, which would have put an undesigned look in front of App Review.

## D6. Streams outlive the chat screen

`ChatStore` (`src/core/chatStore.ts`) owns every stream and folds its events through `chatReducer`; leaving a chat no longer aborts its run. A run waiting on an approval appears under "Needs you" on the Chats list. Streams close when the person disconnects or switches gateways. Rejected: aborting on unmount, which Hermes treats as an interrupt, so backing out to check another chat killed the run and left nothing to review. Limit: the OS still suspends a backgrounded app, which drops the stream and interrupts the run.

## D7. Hold to allow, except under a screen reader

"Allow once" needs a 0.6 s press and hold, so a stray touch on a sheet that rose under a thumb cannot run a command. With VoiceOver or TalkBack on, a single activation allows: those already require a deliberate double tap, and holding through them is unreliable. Rejected: a plain tap (too easy to hit by accident) and a confirm dialog (two taps that train people to tap through).

## D8. First test builds: internal distribution, then the stores

`eas.json` has two profiles. `preview` is internal distribution: an APK that installs straight from its EAS page on Android, and an ad hoc build on iOS. `production` builds store binaries with a remotely incremented build number; its submit profile sends Android to the Play internal track as a draft. The first phone test uses `preview` on Android and `production` plus TestFlight on iOS. Rejected: Play internal testing for the first Android test, because Play takes the first upload only by hand in Play Console, after a store listing exists, which blocks a phone test on listing work. Rejected: ad hoc for the first iOS test, because it needs each test device's UDID registered, and TestFlight needs none.

## D9. Chat runs on the Runs API and survives a dropped connection

A message starts a detached run (`POST /v1/runs` with `session_id` and an `Idempotency-Key`), and its events stream from `GET /v1/runs/{id}/events`. When the connection drops (the phone locks, the OS suspends the app, a tunnel blips) the client reconnects with `Last-Event-ID` set to the last sequence number, so nothing repeats and nothing is lost; returning to the app reconnects at once. When the gateway has expired the event buffer (about five minutes unwatched) or truncated it, the client follows `GET /v1/runs/{id}` until the run ends, shows any approval it waits on, then reloads the stored transcript. Gateways without `/v1/runs` fall back to the session stream. Recommended by all three seats of the Fable council, 2026-11-29. Rejected: the session stream, which Hermes interrupts on disconnect, so locking the phone killed the run; an iOS background task, which buys about 30 seconds and adds review risk; a push relay for approvals, which breaks the no-backend promise. Read from Hermes source; not yet run against a live gateway.

## D10. Next feature after background runs and local approval alerts: several gateways

Chris picked this on the 2026-11-29 decision card. Saved gateways (for example home and VPS), switched without retyping a key. Not chosen this round: Face ID lock, chat rename with a model picker, image attachments.

## D12. Local approval alerts, with generic text

When the app leaves the foreground, each approval still waiting raises one local notification, and so does each new one that arrives while the OS still lets the app run. Tapping it opens that chat; answering the approval, or returning to the app, takes the alert down. Permission is asked once, the first time an approval is on screen. The alert says "Your agent is waiting for you" and never shows the command, because commands can carry paths or secrets and notifications show on the lock screen. Logic is in `src/core/approvalAlerts.ts`, the binding in `src/platform/approvalNotifications.ts`. Recommended by the Fable council (option B), 2026-11-29. Rejected: a push relay, which breaks the no-backend promise and would see every approval; showing the command in the alert, for the lock-screen reason above; asking permission at first launch, before the person knows why. Limit: an alert can only fire while the OS lets the app run, so an approval that arrives after iOS has suspended the app is seen on return (D9 catches up), not alerted. D11 is reserved for the dashboard-transport decision raised in the client catalog. Not yet run on a device.

## D11. Dashboard first, gateway API as fallback

Chosen by Chris on the 2026-11-30 connection card, after the client teardown (catalog: https://claude.ai/artifact/P5canLfVGtzzY2duQkD1rh). Pocketgate connects to the Hermes dashboard (`hermes dashboard`, JSON-RPC over `wss://…/api/ws` plus bearer REST) when the address serves one, and to the gateway API server (D9) otherwise. The mode is detected from the server (`GET /api/health` answers only on a dashboard), never asked. The dashboard unlocks session search, the model list, scheduled tasks, skills and profiles, and its sessions survive a dropped socket (`session.resume` carries the in-flight turn and open approvals; `session.events.since` replays missed events). Conditions from the Fable council, kept as rules: no admin writes (no key, config, or restart screens); session-token sign-in over a stored password; HTTPS/WSS only (D4); the API-server mode is "Basic" and is reviewed for removal on 2027-06-30. Rejected: (a) staying API-server only, which has no route to search, models, cron, skills or profiles; (c) dashboard only, which drops the least-privilege option on day one. Plan: docs/dashboard-plan.md. Built from Hermes source (commit 254349e4); not yet run against a live dashboard.

## D13. A gated dashboard signs in with its username and password once, then keeps a refresh token

Found on the live VPS test, 2026-11-30: Hermes 0.21.1 accepts the deployment session token (`HERMES_DASHBOARD_SESSION_TOKEN`) only on a dashboard bound to loopback. A dashboard reachable from the network is "gated" (`/api/health` answers `auth_required: true`) and takes only a signed-in user's session: browser cookies, or bearer tokens from its RFC 8252 native-app flow. That flow ends on a loopback redirect, which a phone app cannot host, so Pocketgate runs it without a browser: `GET /auth/native/authorize` with PKCE (S256) and a `127.0.0.1` redirect_uri that is never opened, `POST /auth/password-login` carrying the flow's cookie, the one-time code read out of the returned `next`, then `POST /auth/native/token`. REST sends the access token as a bearer; a 401 renews it once through `POST /auth/native/refresh` (rotated pair saved to the keychain); the socket opens with a 30-second single-use ticket from `POST /api/auth/ws-ticket`, so no lasting credential sits in a URL. The password is used once and never stored. A loopback dashboard (behind `tailscale serve`) keeps the session token. This narrows D11's "session-token sign-in over a stored password" condition: a password is typed once but never stored. Rejected: asking people to bind the dashboard to loopback only, which rules out the common VPS setup; storing the password and logging in again on expiry, which keeps a reusable secret on the phone; cookie sessions, which tie the socket to the platform cookie store and give no rotation the app controls; an in-app browser sign-in, which needs the loopback listener this flow exists to avoid. Limit: providers without a password (OIDC only) are not supported yet, and the app says so. Read from Hermes source (`hermes_cli/dashboard_auth/routes.py`); not yet run against a live dashboard.
