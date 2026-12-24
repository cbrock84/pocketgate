# Security rules (Pocketgate)

The studio-wide security rules live in games-v1:
https://github.com/cbrock84/games-v1/blob/main/docs/SECURITY.md. They apply
here in full. How to report a vulnerability is in the root
[SECURITY.md](../SECURITY.md). This file holds only what is specific to
Pocketgate.

**PS1. The API key goes only to the configured gateway.** No telemetry SDK,
no relay. *From: CLAUDE.md; D34.*

**PS2. HTTPS only**, no cleartext exceptions, no cookies, no response cache
on disk. *From: D4, D45, D48.*

**PS3. Approvals are once or deny**; no auto-approve, no "always", never
Allow from an alert; hidden characters are shown and slow the Allow path.
*From: D3, D41, D47, D69, D73.*

**PS4. Pairing codes are read only inside the app**, and pairing asks for
confirmation. *From: D31, D52.*

**PS5. The host plugin stays alerts-only**; named pages are read-only.
*From: D85.*

Decisions go in [decisions.md](decisions.md), numbered `D#`.
