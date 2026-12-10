import { describe, expect, it } from 'vitest';

import { diffTotals, looksLikeDiff, parseDiff, parseDiffShown } from '../diffs';

const git = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,4 +1,4 @@
 import x from 'x';
--- a removed line that starts with dashes
+const y = 2;
 export default x;

diff --git a/README.md b/README.md
new file mode 100644
--- /dev/null
+++ b/README.md
@@ -0,0 +1,2 @@
+# Title
+Text
diff --git a/old.txt b/old.txt
deleted file mode 100644
--- a/old.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
`;

describe('parseDiff', () => {
  it('reads files, statuses and counts from a git diff', () => {
    const files = parseDiff(git);
    expect(files.map((f) => [f.path, f.status, f.added, f.removed])).toEqual([
      ['src/app.ts', 'modified', 1, 1],
      ['README.md', 'added', 2, 0],
      ['old.txt', 'deleted', 0, 1],
    ]);
    expect(files[0]!.lines.find((l) => l.kind === 'del')?.text).toBe('-- a removed line that starts with dashes');
    expect(diffTotals(files)).toEqual({ files: 3, added: 3, removed: 2 });
  });
  it('reads a plain diff without git headers', () => {
    const files = parseDiff('--- a.txt\t2026-01-01\n+++ a.txt\t2026-01-02\n@@ -1,2 +1,2 @@\n-old\n+new\n same\n');
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ path: 'a.txt', added: 1, removed: 1 });
  });
  it('sees a rename', () => {
    const files = parseDiff('diff --git a/x.ts b/y.ts\nsimilarity index 90%\nrename from x.ts\nrename to y.ts\n--- a/x.ts\n+++ b/y.ts\n@@ -1 +1 @@\n-a\n+b\n');
    expect(files[0]).toMatchObject({ path: 'y.ts', from: 'x.ts', status: 'renamed' });
  });
  it('is not fooled by text that only mentions diffs', () => {
    expect(looksLikeDiff('use --- to make a rule\n@@ not a hunk')).toBe(false);
    expect(parseDiff('just words')).toEqual([]);
  });
});

describe('parseDiff with miscounted hunks', () => {
  it('keeps lines past an undercounted hunk header', () => {
    const [f] = parseDiff('--- a/x.ts\n+++ b/x.ts\n@@ -1,2 +1,2 @@\n ctx\n-old\n+one\n+two\n+three\n');
    expect(f!.added).toBe(3);
    expect(f!.removed).toBe(1);
  });
  it('starts the next file when an overcounted hunk runs into its header', () => {
    const files = parseDiff('--- a/x.ts\n+++ b/x.ts\n@@ -1,9 +1,9 @@\n-a\n+b\n--- a/y.ts\n+++ b/y.ts\n@@ -1 +1 @@\n-c\n+d\n');
    expect(files.map((f) => [f.path, f.added, f.removed])).toEqual([
      ['x.ts', 1, 1],
      ['y.ts', 1, 1],
    ]);
  });
});

describe('parseDiffShown', () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => `diff --git a/f${i}.txt b/f${i}.txt\n--- a/f${i}.txt\n+++ b/f${i}.txt\n@@ -1 +1 @@\n-old\n+new`).join('\n');
  it('counts files left out past the cap', () => {
    const r = parseDiffShown(many(53));
    expect(r.files).toHaveLength(50);
    expect(r.omitted).toBe(3);
  });
  it('omits nothing under the cap', () => {
    expect(parseDiffShown(many(2)).omitted).toBe(0);
    expect(parseDiffShown('not a diff')).toEqual({ files: [], omitted: 0 });
  });
});
