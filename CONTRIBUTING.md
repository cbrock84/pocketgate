# Contributing to Pocketgate

Thanks for helping. Pocketgate is small and opinionated, so a short issue before a large pull request saves both of us time.

## Ground rules

- **Your server, your data.** Pocketgate talks only to the gateway the person configures. No telemetry, analytics, ad, or crash SDKs, and no third-party relay. Pull requests that add one will be closed.
- **HTTPS only** (D4). No cleartext exceptions.
- **No admin writes** (D11). The app never changes a server's keys, config, or lifecycle.
- **Naming.** The app is Pocketgate; the subtitle is "Unofficial Hermes Agent client". Never lead with "Hermes" or use Nous Research branding.
- **Decisions** go in [docs/decisions.md](docs/decisions.md) with the alternative you rejected and why.

## Setup

```bash
pnpm install
pnpm check     # typecheck, core boundary scan, UI rules, unit tests
pnpm start     # Expo dev server
```

Add dependencies with `npx expo install <pkg>`. For EAS, the package is `eas-cli` (`npx eas` fails).

## Code layout

- `src/core`: pure TypeScript (protocol, SSE parser, reducer, demo gateway). No React, React Native, Expo, or `node:` imports; `tools/check-core-boundaries.mjs` fails the build if one appears.
- `src/platform`: native bindings behind small interfaces.
- `src/app`: screens (Expo Router).

## Tests

Put logic in `src/core` and test it with Vitest. Before trusting a new test, break the code it covers and watch it fail. If you changed how the app talks to Hermes, say which Hermes version you checked against, and whether you ran `pnpm smoke` against a live gateway.

## Pull requests

- One change per pull request, with a description of why.
- `pnpm check` passes. CI also runs `expo-doctor`, a bundle check and the Hermes plugin's tests.
- Screenshots for UI changes, in light and dark.
- Don't claim something ran on a device unless it did.

By contributing, you agree your work is released under the [MIT License](LICENSE).
