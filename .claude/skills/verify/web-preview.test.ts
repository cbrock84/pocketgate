import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

/**
 * Runs web-preview.sh in a small git repo, with stand-ins for pnpm and npx so nothing is downloaded or
 * bundled. Like pnpm on Linux, the stand-in hard-links package files from a shared store and prints
 * its errors on stdout.
 */
const PNPM = `#!/bin/sh
[ "$1" = install ] || exit 0
if [ -n "$FAIL_INSTALL" ]; then echo ERR_PNPM_OUTDATED_LOCKFILE; exit 1; fi
mkdir -p node_modules/expo-secure-store/build
ln "$STORE_FILE" node_modules/expo-secure-store/build/ExpoSecureStore.web.js
`;
const STUB = 'node_modules/expo-secure-store/build/ExpoSecureStore.web.js';

let root = '';
let repo = '';
let storeFile = '';

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'web-preview-')));
  repo = join(root, 'repo');
  storeFile = join(root, 'store.js');
  mkdirSync(join(repo, 'verify'), { recursive: true });
  mkdirSync(join(root, 'bin'));
  copyFileSync(join(__dirname, 'web-preview.sh'), join(repo, 'verify/web-preview.sh'));
  writeFileSync(join(repo, 'package.json'), '{ "dependencies": { "react": "1.0.0" } }');
  writeFileSync(storeFile, 'original');
  writeFileSync(join(root, 'bin/pnpm'), PNPM, { mode: 0o755 });
  writeFileSync(join(root, 'bin/npx'), '#!/bin/sh\nmkdir -p dist\n', { mode: 0o755 });
  spawnSync('git', ['init', '-q', repo]);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function preview(cwd: string, out: string, env: Record<string, string> = {}) {
  const run = spawnSync('bash', [join(repo, 'verify/web-preview.sh'), out], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}`, STORE_FILE: storeFile, ...env },
  });
  return { status: run.status, output: run.stdout + run.stderr };
}

test('the storage stand-in stays out of the shared package store', () => {
  const out = join(root, 'out');
  expect(preview(repo, out).status).toBe(0);
  expect(readFileSync(join(out, STUB), 'utf8')).toContain('localStorage');
  expect(readFileSync(storeFile, 'utf8')).toBe('original');
});

test('a relative path inside the repo is refused', () => {
  expect(preview(repo, 'preview').status).toBe(2);
  expect(existsSync(join(repo, 'preview'))).toBe(false);
});

test('a relative path outside the repo is built where it points', () => {
  expect(preview(root, 'out')).toMatchObject({ status: 0, output: `Built ${join(root, 'out')}/dist\n` });
  expect(existsSync(join(root, 'out/dist'))).toBe(true);
});

test('a failed install says why', () => {
  expect(preview(repo, join(root, 'out'), { FAIL_INSTALL: '1' })).toMatchObject({
    status: 1,
    output: expect.stringContaining('ERR_PNPM_OUTDATED_LOCKFILE'),
  });
});
