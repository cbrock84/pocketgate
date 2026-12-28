# Working in this repository

- Run `pnpm check` (typecheck, core boundary scan, UI rules, tests) before committing.
- `src/core` is pure TypeScript. No React, React Native, Expo, or `node:` imports. Platform code goes in `src/platform`.
- Use `npx expo install <pkg>` to add dependencies. `npx eas` fails; the package is `eas-cli`.
- Break the code and watch a test fail before trusting a new test.
- Never lead the app name with "Hermes" or use Nous Research branding. The name is Pocketgate; the subtitle is "Unofficial Hermes Agent client".
- Never send the API key anywhere except the configured gateway. No telemetry SDKs.
- Do not claim the app has run on a device until it has.
- Decisions go in `docs/decisions.md` with the rejected alternative and why.
