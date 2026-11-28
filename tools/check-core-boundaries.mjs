#!/usr/bin/env node
// src/core must stay pure TypeScript: no React, React Native, Expo, or node:
// builtins. That is what lets the protocol, reducer, and demo gateway be
// tested in Node with no simulator. Platform code lives in src/platform.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const CORE = join(ROOT, 'src/core');
const FORBIDDEN = [/^react$/, /^react\//, /^react-native/, /^expo/, /^@expo\//, /^node:/];
const IMPORT = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(ts|tsx)$/.test(name)) yield path;
  }
}

const violations = [];
for (const file of files(CORE)) {
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(IMPORT)) {
    const spec = m[1] ?? m[2] ?? m[3];
    if (spec && FORBIDDEN.some((re) => re.test(spec))) violations.push(`${relative(ROOT, file)}: imports "${spec}"`);
  }
}
if (violations.length) {
  console.error('src/core must not import platform code:\n  ' + violations.join('\n  '));
  process.exit(1);
}
console.log('core boundaries: ok');
