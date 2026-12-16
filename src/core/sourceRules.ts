/**
 * Rules checked against the app's own source text, so they hold for every
 * screen without a renderer (D81). `scripts/check-ui.mts` reads the files and
 * runs these; they are pure so they can be tested here with small fixtures.
 *
 * Limits, said plainly: these read source, not a rendered screen. A tap area
 * is found only for a `<Pressable>` whose size comes from a `styles.name`
 * entry in the same file, and only words inside string literals and JSX text
 * are checked, never comments or identifiers.
 */

/** Apple's minimum tap area, in points. Android's 48 dp is met by the same layout at its density. */
export const MIN_TAP = 44;

export interface SourceFinding {
  line: number;
  message: string;
}

function lineAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (source.charCodeAt(i) === 10) line++;
  return line;
}

/** The text of a JSX opening tag starting at `start` (at its `<`), braces balanced. */
function openingTag(source: string, start: number): string {
  let depth = 0;
  for (let i = start + 1; i < source.length; i++) {
    const c = source[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0 && source[i - 1] !== '=') return source.slice(start, i + 1);
  }
  return source.slice(start);
}

/** The `{ ... }` body of a StyleSheet entry `name: { ... }`, or null. */
function styleBody(source: string, name: string): string | null {
  const re = new RegExp(`(^|[\\s,{])${name}\\s*:\\s*\\{`, 'm');
  const m = re.exec(source);
  if (!m) return null;
  let depth = 0;
  const open = m.index + m[0].length - 1;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(open + 1, i);
  }
  return null;
}

function num(body: string, key: string): number | undefined {
  const m = new RegExp(`(?:^|[\\s,{])${key}\\s*:\\s*(\\d+(?:\\.\\d+)?)\\b`).exec(body);
  return m ? Number(m[1]) : undefined;
}

/** Extra tap area above+below and left+right from a `hitSlop` prop. */
function slopOf(tag: string): { vertical: number; horizontal: number } {
  const single = /hitSlop=\{\s*(\d+)\s*\}/.exec(tag);
  if (single) return { vertical: 2 * Number(single[1]), horizontal: 2 * Number(single[1]) };
  const obj = /hitSlop=\{\{([^}]*)\}\}/.exec(tag);
  if (!obj) return { vertical: 0, horizontal: 0 };
  const side = (k: string) => num(`{${obj[1]}}`, k) ?? 0;
  return { vertical: side('top') + side('bottom'), horizontal: side('left') + side('right') };
}

/**
 * Pressables whose tap area, the style's height (or minHeight) plus its
 * hitSlop, is under `MIN_TAP` on either axis that the style sizes.
 */
export function findSmallTargets(source: string, min = MIN_TAP): SourceFinding[] {
  const out: SourceFinding[] = [];
  const re = /<Pressable\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const tag = openingTag(source, m.index);
    const names = [...tag.matchAll(/styles\.(\w+)/g)].map((x) => x[1] ?? '');
    const slop = slopOf(tag);
    for (const name of new Set(names)) {
      const body = styleBody(source, name);
      if (!body) continue;
      const height = num(body, 'height') ?? num(body, 'minHeight');
      const width = num(body, 'width') ?? num(body, 'minWidth');
      if (height !== undefined && height + slop.vertical < min) {
        out.push({ line: lineAt(source, m.index), message: `styles.${name} gives a ${height + slop.vertical} pt tall tap area; at least ${min} pt is needed` });
      }
      if (width !== undefined && width + slop.horizontal < min) {
        out.push({ line: lineAt(source, m.index), message: `styles.${name} gives a ${width + slop.horizontal} pt wide tap area; at least ${min} pt is needed` });
      }
    }
  }
  return out;
}

/**
 * Words the app does not say to people (docs/glossary.md). The computer
 * running Hermes is the person's gateway, never their "server" or "host",
 * except in the phrases listed in `allowed`.
 */
export const BANNED_WORDS: readonly { word: RegExp; use: string; allowed: RegExp[]; allowedIn?: { file: string; phrase: RegExp }[] }[] = [
  {
    word: /\bservers?\b/i,
    use: 'gateway',
    allowed: [/\bAPI server\b/i, /\bPocketgate server\b/i, /\bntfy server\b/i, /\bspeech server\b/i],
  },
  { word: /\bhosts?\b/i, use: 'gateway', allowed: [/\blocalhost\b/i, /\bhost ?names?\b/i, /\bhost=/i] },
  // The one exception: Hermes's wire title for a profile's ongoing chat, as a whole literal, in the one file
  // that uses it to find that chat and keep its title off screen (src/core/agents.ts, D150). Never shown.
  { word: /\bbots?\b/i, use: 'agent', allowed: [], allowedIn: [{ file: 'src/core/agents.ts', phrase: /^Bot Chat$/ }] },
];

/** Text a person reads: string literals and, in a .tsx file, JSX text, with import paths left out. */
function readableText(source: string, jsxFile: boolean): { text: string; index: number }[] {
  const out: { text: string; index: number }[] = [];
  // Comments are not shown to anyone.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`])\/\/.*$/gm, (s, p: string) => p + ' '.repeat(s.length - p.length));
  const strings = /(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g;
  let m: RegExpExecArray | null;
  while ((m = strings.exec(code))) {
    const before = code.slice(Math.max(0, m.index - 30), m.index);
    if (/\b(?:from|import|require\()\s*$/.test(before)) continue;
    // What a template fills in is code, not words.
    out.push({ text: (m[2] ?? '').replace(/\$\{[^}]*\}/g, ' '), index: m.index });
  }
  if (!jsxFile) return out;
  const jsx = /[>}]([^<>{}]*[A-Za-z][^<>{}]*)[<{]/g;
  while ((m = jsx.exec(code))) if (m[1] && !/[;=]|\.\.\.|\w\.\w/.test(m[1])) out.push({ text: m[1], index: m.index });
  return out;
}

/** Banned words found in text people read. `file` is the path from the repository root, for exceptions kept to one file. */
export function findBannedWords(source: string, jsxFile = true, file?: string): SourceFinding[] {
  const where = file?.replace(/\\/g, '/');
  const out: SourceFinding[] = [];
  for (const { text, index } of readableText(source, jsxFile)) {
    // Identifiers, paths, URLs and keys are not prose.
    if (!/\s/.test(text.trim()) && !/^[A-Z][a-z]+$/.test(text.trim())) continue;
    for (const rule of BANNED_WORDS) {
      let rest = text;
      for (const ok of rule.allowed) rest = rest.replace(new RegExp(ok.source, 'gi'), '');
      for (const ok of rule.allowedIn ?? []) if (ok.file === where) rest = rest.replace(new RegExp(ok.phrase.source, 'g'), '');
      const hit = rule.word.exec(rest);
      if (hit) out.push({ line: lineAt(source, index), message: `"${hit[0]}" in "${text.trim().slice(0, 60)}": say "${rule.use}"` });
    }
  }
  return out;
}
