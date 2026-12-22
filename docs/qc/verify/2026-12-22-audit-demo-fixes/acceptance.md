# Acceptance list: Pocketgate fixes from the 2026-12-21 live-app audit

Source: audit doc https://claude.ai/artifact/PrwHxrTC4RJuUTCb7qcVSU, section "Pocketgate (iOS 1.2, Android 1.1)", and Chris's card pick on 2026-12-21 (fix all five titles; builds to TestFlight; no App Review submit). Audit image: /mnt/project-files/quality-audit-2026-12-21/6-pocketgate-demo.jpg (the "before"). No style reference image: visual items are graded against the written description.

1. In demo mode, a first message "What ran in the last hour?" (a suggested prompt in src/ui/ChatPane.tsx) gets a reply about the last hour, not the disk-cleanup script, and no approval card. (Audit bullet 1.)
2. In demo mode, "What can you do on this computer?" (the other non-disk suggested prompt) gets its own reply, not the disk script. (Audit bullet 1.)
3. A first message with no scripted answer still reaches the approval card, and the reply says the run is a sample. (Keeps the App Review path to an approval.)
4. The disk percentage the demo chat reports equals the Disk percentage on the demo Status & stats (Gateway) screen, before and after the cleanup is allowed. (Audit bullet 2: 91% vs 36%.)
5. The demo "Nightly backup check" chat is dated relative to today (last night's date), never November 28. (Audit bullet 3.)
6. The backup table in that chat shows every column heading in full at a 402-point-wide phone window. (Audit bullet 4.)
7. Tables much wider than the bubble still scroll sideways rather than being squeezed. (No regression of 1.2 tables.)
8. The welcome screen at iPad width (1032 points) is a centered column, not a phone layout stretched edge to edge. (Audit bullet 5.)
9. `pnpm check` passes (typecheck, boundary scan, UI rules, tests). (CLAUDE.md.)
10. src/core stays free of React, React Native, Expo and `node:` imports. (CLAUDE.md.)
11. A new decision is logged in docs/decisions.md with the rejected alternative and why. (CLAUDE.md.)
12. Nothing in the change sends data off the phone in demo mode, and no telemetry is added. (CLAUDE.md.)
