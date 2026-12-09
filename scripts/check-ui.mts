/**
 * Checks every screen and component against the source rules (D81): tap
 * areas of at least 44 pt, and the words in docs/glossary.md. Run by `pnpm check`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { findBannedWords, findSmallTargets } from '../src/core/sourceRules.ts';
import { PLUGIN_VERSION } from '../src/core/updates.ts';

const ROOT = process.cwd();

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== '__tests__') yield* files(path);
    } else if (/\.tsx?$/.test(name)) yield path;
  }
}

const problems: string[] = [];
// Taps: screens and components. Words: everything a person can read, core messages included.
for (const dir of ['src/app', 'src/ui']) {
  for (const file of files(join(ROOT, dir))) {
    for (const f of findSmallTargets(readFileSync(file, 'utf8'))) problems.push(`${relative(ROOT, file)}:${f.line} ${f.message}`);
  }
}
for (const dir of ['src/app', 'src/ui', 'src/core', 'src/platform']) {
  for (const file of files(join(ROOT, dir))) {
    if (file.endsWith('sourceRules.ts')) continue;
    for (const f of findBannedWords(readFileSync(file, 'utf8'), file.endsWith('.tsx'))) problems.push(`${relative(ROOT, file)}:${f.line} ${f.message}`);
  }
}

// The out-of-date notice compares against the plugin version this app ships with.
const pluginVersions = {
  'plugins/hermes/pocketgate/plugin.yaml': /^version:\s*(\S+)/m,
  'plugins/hermes/pocketgate/pocketgate_alerts.py': /^PLUGIN_VERSION = "([^"]+)"/m,
  'plugins/hermes/pocketgate/dashboard/manifest.json': /"version":\s*"([^"]+)"/,
};
for (const [file, re] of Object.entries(pluginVersions)) {
  const found = re.exec(readFileSync(join(ROOT, file), 'utf8'))?.[1];
  if (found !== PLUGIN_VERSION) problems.push(`${file}: plugin version ${found ?? 'missing'} differs from PLUGIN_VERSION ${PLUGIN_VERSION} in src/core/updates.ts`);
}

if (problems.length > 0) {
  console.error(`UI check found ${problems.length} problem(s):\n${problems.join('\n')}`);
  process.exit(1);
}
console.log('UI check passed: tap areas and wording.');
