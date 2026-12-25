# Security rules (Pocketgate)

The studio-wide security rules live in Chris Brock LLC's games-v1
repository (`docs/SECURITY.md`), which is private to the studio, so that link
works only for studio members. The studio rules this repository cites are
restated below; everything here binds contributors on its own. How to report a vulnerability is in the root
[SECURITY.md](../SECURITY.md). This file holds only what is specific to
Pocketgate.

**Studio rule cited in this repository** (restated from games-v1): *S8.*
No sensitive content is cached on disk: transcripts, tool output and
responses that may hold secrets stay in memory; drafts the person typed may
be kept on the phone.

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
