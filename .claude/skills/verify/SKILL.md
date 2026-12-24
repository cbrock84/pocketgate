---
name: verify
description: Build, launch and check Pocketgate from a clean checkout. Use before committing, or to confirm a change works in the running app and not only in tests.
---

# Verify Pocketgate

Needs Node 22 and pnpm 10.33. Run from the repo root.

## Build

```bash
pnpm install --frozen-lockfile
pnpm check            # typecheck, core boundaries, UI rules, tests (about 20 s)
pnpm bundle:check     # Android bundle, the same proof CI runs
npx expo-doctor       # CI runs this too
```

`expo-doctor` fails when Expo publishes new patch releases, with no change here. Fix with `npx expo install --fix`, then run it again.

## Launch in a browser

No simulator or device is needed. The app has no web target, so this builds one in `/tmp/pocketgate-web` and leaves the repo alone (about 1 min):

```bash
bash .claude/skills/verify/web-preview.sh
node .claude/skills/verify/drive.cjs                       # light
node .claude/skills/verify/drive.cjs /tmp/pocketgate-web/dist /tmp/pocketgate-shots-dark dark
```

`drive.cjs` opens demo mode, starts a chat, holds to allow a command, and waits for the reply. It needs Playwright with Chromium (preinstalled in Claude cloud sessions). Look at the screenshots in `/tmp/pocketgate-shots`. For a different screen, add a step to a copy of `drive.cjs`.

Run `web-preview.sh` again after every edit; it copies the working tree, uncommitted changes included.

## Check the Hermes plugin

```bash
python3 -m venv /tmp/pg-venv && /tmp/pg-venv/bin/pip install -q fastapi httpx pytest
/tmp/pg-venv/bin/python -m pytest -q plugins/hermes/tests
```

## What this does not prove

- The preview is not a device run. Keychain, notifications, camera, dictation, haptics, share and native menus do not run in it.
- `pnpm smoke` needs a live gateway in `POCKETGATE_TEST_URL` and `POCKETGATE_TEST_KEY`. Without one, say it was not run.
- iOS and Android binaries come from EAS (`npx eas-cli build`).
