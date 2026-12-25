#!/usr/bin/env bash
# Export Pocketgate for the browser without changing the repo.
#   bash .claude/skills/verify/web-preview.sh [scratchDir]     (default /tmp/pocketgate-web)
# The app ships for iOS and Android only, so it has no web dependencies. This copies the
# working tree (uncommitted edits included), adds react-dom and react-native-web there, and
# gives expo-secure-store a localStorage stand-in: preview only, never for real credentials.
set -euo pipefail
repo="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
# Absolute, so the check below sees where it points and the cd further down does not move it.
out="$(node -p 'path.resolve(process.argv[1])' -- "${1:-/tmp/pocketgate-web}")"
case "$out" in "$repo"|"$repo"/*) echo "Pick a scratch directory outside the repo." >&2; exit 2;; esac
if [ -e "$out" ] && [ ! -e "$out/.pocketgate-preview" ]; then
  echo "$out exists and was not made by this script; pick another directory." >&2; exit 2
fi
rm -rf "$out"; mkdir -p "$out"; touch "$out/.pocketgate-preview"
cd "$repo"
git ls-files -z --cached --others --exclude-standard | while IFS= read -r -d '' f; do
  if [ -e "$f" ]; then printf '%s\0' "$f"; fi
done | tar --null -T - -cf - | tar -xf - -C "$out"
cd "$out"
react="$(node -p "require('./package.json').dependencies.react")"
# Errors only. pnpm prints them on stdout, so sending that to /dev/null would hide why it failed.
pnpm install --frozen-lockfile --loglevel=error
pnpm add --loglevel=error "react-dom@$react" react-native-web@^0.21.4
# pnpm hard-links package files from a store that every project shares; writing without the rm
# would change this file in all of them.
rm -f node_modules/expo-secure-store/build/ExpoSecureStore.web.js
cat > node_modules/expo-secure-store/build/ExpoSecureStore.web.js <<'JS'
const key = (k) => `preview.${k}`;
export default {
  getValueWithKeyAsync: async (k) => localStorage.getItem(key(k)),
  setValueWithKeyAsync: async (v, k) => localStorage.setItem(key(k), v),
  deleteValueWithKeyAsync: async (k) => localStorage.removeItem(key(k)),
  getValueWithKeySync: (k) => localStorage.getItem(key(k)),
  setValueWithKeySync: (v, k) => localStorage.setItem(key(k), v),
  canUseBiometricAuthentication: () => false,
};
JS
npx expo export --platform web --clear --output-dir dist
echo "Built $out/dist"
