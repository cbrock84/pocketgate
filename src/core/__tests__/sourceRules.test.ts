import { describe, expect, it } from 'vitest';

import { findBannedWords, findSmallTargets } from '../sourceRules';

const screen = (jsx: string, styles: string) => `
export function A() {
  return (
    ${jsx}
  );
}
const styles = StyleSheet.create({
  ${styles}
});
`;

describe('findSmallTargets', () => {
  it('flags a pressable shorter than 44 pt', () => {
    const src = screen(`<Pressable onPress={go} style={({ pressed }) => [styles.chip, pressed && styles.on]}><Text>Go</Text></Pressable>`, `chip: { minHeight: 36, paddingHorizontal: 12 },`);
    expect(findSmallTargets(src)).toEqual([expect.objectContaining({ line: 4, message: expect.stringContaining('36 pt tall') })]);
  });

  it('counts hitSlop toward the tap area', () => {
    const src = screen(`<Pressable hitSlop={10} style={styles.copy}><Text>Copy</Text></Pressable>`, `copy: { minHeight: 28 },`);
    expect(findSmallTargets(src)).toEqual([]);
  });

  it('counts only the sides an object hitSlop names', () => {
    const src = screen(`<Pressable hitSlop={{ top: 6, bottom: 6 }} style={styles.head}><Text>More</Text></Pressable>`, `head: { minHeight: 30, width: 30 },`);
    const found = findSmallTargets(src);
    expect(found).toHaveLength(2);
    expect(found[0]!.message).toContain('42 pt tall');
    expect(found[1]!.message).toContain('30 pt wide');
  });

  it('passes a 44 pt pressable and ignores styles it cannot find', () => {
    const src = screen(`<Pressable style={[styles.send, other]}><Text>Send</Text></Pressable>`, `send: { width: 44, height: 44 },`);
    expect(findSmallTargets(src)).toEqual([]);
  });
});

describe('findBannedWords', () => {
  it('flags "server" and "host" in text people read', () => {
    const src = `const a = 'Check the connection to your server.';\nconst b = <Text>Run this on your host</Text>;`;
    const found = findBannedWords(src);
    expect(found.map((f) => f.line)).toEqual([1, 2]);
    expect(found[0]!.message).toContain('say "gateway"');
  });

  it('flags a one-word title', () => {
    expect(findBannedWords(`<Stack.Screen options={{ title: 'Server' }} />`)).toHaveLength(1);
  });

  it('allows the named phrases, comments, imports and identifiers', () => {
    const src = [
      `import { demoServer } from './demoServer';`,
      `// the server drops the socket`,
      `/* host */`,
      `const label = 'Use the API server instead';`,
      `const promise = 'There is no Pocketgate server.';`,
      `const key = 'server';`,
      `const url = 'http://localhost:9119/api';`,
    ].join('\n');
    expect(findBannedWords(src)).toEqual([]);
  });

  it('flags "bot", which the app calls an agent', () => {
    expect(findBannedWords(`const t = 'Ask a bot';`)).toHaveLength(1);
  });

  it('lets through only Hermes’s wire title for an agent’s ongoing chat, as a whole literal, in src/core/agents.ts alone (D150)', () => {
    const agents = 'src/core/agents.ts';
    expect(findBannedWords(`const t = 'Bot Chat';`, false, agents)).toEqual([]);
    expect(findBannedWords(`const t = 'Open Bot Chat';`, false, agents)).toHaveLength(1);
    expect(findBannedWords(`const t = 'Bot Chat with you';`, false, agents)).toHaveLength(1);
    expect(findBannedWords(`const t = 'Bots';`, false, agents)).toHaveLength(1);
    // Anywhere else, even the whole literal is flagged.
    expect(findBannedWords(`const t = 'Bot Chat';`, false, 'src/core/dashboardClient.ts')).toHaveLength(1);
    expect(findBannedWords(`const t = 'Bot Chat';`, true, 'src/app/agents.tsx')).toHaveLength(1);
    expect(findBannedWords(`const t = 'Bot Chat';`, false)).toHaveLength(1);
  });
});

describe('findBannedWords in plain .ts files and templates', () => {
  it('reads no JSX text in a .ts file, where < and > are generics', () => {
    expect(findBannedWords(`const m = new Map<string, number>();\n  readonly server: ServerSource;\n  x<y>`, false)).toEqual([]);
  });

  it('skips what a template fills in but checks its words', () => {
    expect(findBannedWords('const a = `${host} did not answer`;')).toEqual([]);
    expect(findBannedWords('const a = `Could not reach your server at ${url}`;')).toHaveLength(1);
  });
  it('reads JSX text that runs into a {value}', () => {
    expect(findBannedWords('<Text>Saved on your server as {envVar}.</Text>')).toHaveLength(1);
  });
});
