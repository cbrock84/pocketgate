/**
 * Checks every screen and component against the source rules (D81): tap
 * areas of at least 44 pt, and the words in docs/glossary.md. Run by `pnpm check`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { findBannedWords, findSmallTargets } from '../src/core/sourceRules.ts';
import { PLUGIN_VERSION } from '../src/core/updates.ts';
import { ANDROID_V33_ACTIONS, QUICK_ACTIONS, SHORTCUT_TYPES } from '../src/core/quickActions.ts';
import { createRequire } from 'node:module';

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
    for (const f of findBannedWords(readFileSync(file, 'utf8'), file.endsWith('.tsx'), relative(ROOT, file))) problems.push(`${relative(ROOT, file)}:${f.line} ${f.message}`);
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

// Home Screen quick actions (D96): the iOS items in app.json and the Android shortcuts must match what the app handles.
const appJson = JSON.parse(readFileSync(join(ROOT, 'app.json'), 'utf8'));
const iosItems: { UIApplicationShortcutItemType?: string; UIApplicationShortcutItemTitle?: string }[] =
  appJson.expo?.ios?.infoPlist?.UIApplicationShortcutItems ?? [];
const iosPairs = iosItems.map((i) => `${SHORTCUT_TYPES[i.UIApplicationShortcutItemType ?? ''] ?? 'unknown'}:${i.UIApplicationShortcutItemTitle}`);
const corePairs = QUICK_ACTIONS.map((q) => `${q.action}:${q.title}`);
if (iosPairs.join() !== corePairs.join()) problems.push(`app.json: iOS quick actions ${iosPairs.join(', ')} differ from src/core/quickActions.ts ${corePairs.join(', ')}`);
const androidShortcuts: { id: string; label: string; url: string }[] = createRequire(import.meta.url)('../plugins/withQuickActions.js').SHORTCUTS;
const androidPairs = androidShortcuts.map((s) => `${s.id}:${s.label}:${s.url}`);
const coreLinks = QUICK_ACTIONS.map((q) => `${q.action}:${q.title}:${q.url}`);
if (androidPairs.join() !== coreLinks.join()) problems.push(`plugins/withQuickActions.js: Android shortcuts ${androidPairs.join(', ')} differ from src/core/quickActions.ts ${coreLinks.join(', ')}`);
// D136: the Android 13+ list (res/xml-v33) against ANDROID_V33_ACTIONS.
const v33: { id: string; label: string; url: string }[] = createRequire(import.meta.url)('../plugins/withQuickActions.js').SHORTCUTS_V33;
const v33Pairs = v33.map((s) => `${s.id}:${s.label}:${s.url}`);
const v33Core = ANDROID_V33_ACTIONS.map((q) => `${q.action}:${q.title}:${q.url}`);
if (v33Pairs.join() !== v33Core.join()) problems.push(`plugins/withQuickActions.js: Android 13+ shortcuts ${v33Pairs.join(', ')} differ from src/core/quickActions.ts ${v33Core.join(', ')}`);
// D159: with predictive back on, Android's Back leaves the app from any screen (react-native#58407).
if (appJson.expo?.android?.predictiveBackGestureEnabled !== false) problems.push('app.json: android.predictiveBackGestureEnabled must stay false until Back works with it on an emulator (D159)');

if (problems.length > 0) {
  console.error(`UI check found ${problems.length} problem(s):\n${problems.join('\n')}`);
  process.exit(1);
}
console.log('UI check passed: tap areas and wording.');
