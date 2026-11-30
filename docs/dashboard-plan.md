# Dashboard transport and saved gateways (D10, D11)

Read from Hermes source at commit 254349e4 (2026-11-30). Nothing here has run against a live dashboard yet.

## Detecting the mode

1. `GET {base}/api/health` returns `{ok, version, auth_required}` only on a dashboard. Dashboard mode.
2. Otherwise `GET {base}/health` plus `/v1/capabilities`. API-server mode (Basic), D9.

The person types one address and one secret. On a dashboard the secret is the deployment session token (`HERMES_DASHBOARD_SESSION_TOKEN`); on the API server it is `API_SERVER_KEY`. Neither is ever sent anywhere but that address.

## Dashboard wire, as used

- REST, `Authorization: Bearer <token>`:
  - `GET /api/sessions?order=recent&limit=100` → `{sessions:[{id,title,preview,last_active,message_count}]}`
  - `GET /api/sessions/search?q=` → `{results:[…]}` (search, phase 2 UI)
  - `GET /api/sessions/{id}/messages?inline_images=false` → `{messages:[{role,content|text}]}`
  - `PATCH /api/sessions/{id}` `{title}`, `DELETE /api/sessions/{id}`
  - `GET /api/model/options` (model picker, phase 2)
- WebSocket `wss://{host}/api/ws?token=<token>`, newline-free JSON-RPC 2.0 text frames:
  - Server sends `event` `gateway.ready` first. Client calls `client.capabilities {server_requests:true}`, or every approval is refused.
  - `session.create {title?}` → `{session_id (runtime), stored_session_id}`.
  - `session.resume {session_id: stored, omit_messages:true}` → runtime `session_id`, `inflight`, `open_requests`.
  - `prompt.submit {session_id: runtime, text}`.
  - Events `{method:"event", params:{type, session_id, seq, payload}}`: `message.start`, `message.delta {text}`, `tool.start {tool_id,name,preview}`, `tool.complete {tool_id,name,summary}`, `message.complete {text,status: complete|error|interrupted, error}`, `approval.cancelled`.
  - Approval is a server→client request: `{id:"srq-…", method:"approval", params:{session_id, request_id, command, description, choices}}`; the answer is a JSON-RPC response `{id, result:{choice}}`.
  - `session.interrupt {session_id}` stops the turn.
  - Reconnect: `session.events.since {session_id, last_seen}` → `{events, truncated, open_requests}`; truncated means reload the transcript.

## Saved gateways (D10)

The keychain holds a list of gateways (name, address, secret, detected mode) and the active one's id. Switching gateways disposes the old one's streams and key, as signing out does today. The first-run demo stays a separate mode.

## Phases

1. Saved gateways, mode detection, dashboard chat with approvals and reconnect. (This change.)
2. Session search, model picker, read-only scheduled tasks and skills lists.
3. Live test against Chris's Hostinger VPS, then device test of reconnect with the phone locked.
