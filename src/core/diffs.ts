/**
 * Diff cards (1.2): a unified diff in a reply (```diff or ```patch) or in a
 * patch step's output, shown file by file with how many lines each adds and
 * removes. Read-only: Pocketgate never applies a diff.
 */

export type DiffLineKind = 'add' | 'del' | 'ctx' | 'hunk';

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
}

export interface DiffFile {
  /** The file's path after the change ("/dev/null" sides are resolved to the other path). */
  path: string;
  status: 'modified' | 'added' | 'deleted' | 'renamed';
  /** The old path, for a rename. */
  from?: string;
  added: number;
  removed: number;
  lines: DiffLine[];
}

const MAX_FILES = 50;
const MAX_LINES_PER_FILE = 2000;

/** Whether text looks like a unified diff at all: file headers and at least one hunk. */
export function looksLikeDiff(text: string): boolean {
  return /^@@ -\d+(,\d+)? \+\d+(,\d+)? @@/m.test(text) && (/^--- /m.test(text) || /^diff --git /m.test(text));
}

/** Files in a unified diff (git or plain). Returns [] when the text is not a diff. */
export function parseDiff(text: string): DiffFile[] {
  return parseDiffShown(text).files;
}

/** Like parseDiff, plus how many files past MAX_FILES were left out, so a card can say so. */
export function parseDiffShown(text: string): { files: DiffFile[]; omitted: number } {
  if (!looksLikeDiff(text)) return { files: [], omitted: 0 };
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  // Lines left in the current hunk, from its header: inside a hunk "--- x" is a removed line, not a header.
  let oldLeft = 0;
  let newLeft = 0;
  let pendingOld: string | null = null;

  const start = (path: string): DiffFile => {
    const f: DiffFile = { path, status: 'modified', added: 0, removed: 0, lines: [] };
    files.push(f);
    return f;
  };

  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  // Inside a hunk until a line that is not part of one. The header's counts are
  // a hint only: agents often miscount, so +/-/space lines keep coming after
  // they run out, and a "--- "/"+++ " pair always opens the next file.
  let inHunk = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    if (file && inHunk) {
      const header = raw.startsWith('--- ') && (lines[i + 1] ?? '').startsWith('+++ ');
      if (raw.startsWith('+') && !header) {
        newLeft = Math.max(0, newLeft - 1);
        file.added++;
        push(file, { kind: 'add', text: raw.slice(1) });
        continue;
      }
      if (raw.startsWith('-') && !header) {
        oldLeft = Math.max(0, oldLeft - 1);
        file.removed++;
        push(file, { kind: 'del', text: raw.slice(1) });
        continue;
      }
      // A blank line is context only while the counts say lines remain; otherwise it ends the diff.
      if (raw.startsWith(' ') || (raw === '' && oldLeft > 0 && newLeft > 0)) {
        oldLeft = Math.max(0, oldLeft - 1);
        newLeft = Math.max(0, newLeft - 1);
        push(file, { kind: 'ctx', text: raw.slice(1) });
        continue;
      }
      if (raw.startsWith('\\')) continue; // "\ No newline at end of file"
      inHunk = false;
      oldLeft = 0;
      newLeft = 0;
    }
    const git = /^diff --git a\/(.+?) b\/(.+)$/.exec(raw);
    if (git) {
      file = start(git[2]!);
      if (git[1] !== git[2]) {
        file.status = 'renamed';
        file.from = git[1]!;
      }
      pendingOld = null;
      continue;
    }
    if (raw.startsWith('--- ')) {
      pendingOld = cleanPath(raw.slice(4));
      continue;
    }
    if (raw.startsWith('+++ ') && pendingOld !== null) {
      const next = cleanPath(raw.slice(4));
      // A git header already opened this file; a plain diff opens one here.
      if (!file || file.lines.length > 0 || (file.path !== next && file.path !== pendingOld)) file = start(next === '/dev/null' ? pendingOld : next);
      if (pendingOld === '/dev/null') file.status = 'added';
      if (next === '/dev/null') {
        file.status = 'deleted';
        file.path = pendingOld;
      } else file.path = next;
      pendingOld = null;
      continue;
    }
    if (/^new file mode/.test(raw) && file) file.status = 'added';
    else if (/^deleted file mode/.test(raw) && file) file.status = 'deleted';
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(raw);
    if (hunk) {
      if (!file) file = start('file');
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
      newLeft = hunk[2] === undefined ? 1 : Number(hunk[2]);
      inHunk = true;
      push(file, { kind: 'hunk', text: raw });
    }
  }
  const kept = files.filter((f) => f.lines.some((l) => l.kind !== 'hunk') || f.status !== 'modified');
  return { files: kept.slice(0, MAX_FILES), omitted: Math.max(0, kept.length - MAX_FILES) };
}

function push(file: DiffFile, line: DiffLine): void {
  if (file.lines.length < MAX_LINES_PER_FILE) file.lines.push(line);
}

function cleanPath(p: string): string {
  const path = p.split('\t')[0]!.trim();
  if (path === '/dev/null') return path;
  return path.replace(/^[ab]\//, '');
}

export function diffTotals(files: DiffFile[]): { files: number; added: number; removed: number } {
  return files.reduce((t, f) => ({ files: t.files + 1, added: t.added + f.added, removed: t.removed + f.removed }), { files: 0, added: 0, removed: 0 });
}

/**
 * Review choices for a reply that proposes a diff. They only fill the message
 * box: the person reads and sends it. Approving a command stays a hold (D7);
 * these are words in the chat, never an approval.
 */
export const REVIEW_DRAFTS = {
  go: 'Looks good. Go ahead with these changes.',
  change: 'Before you apply this, change: ',
  skip: 'Skip these changes for now.',
} as const;
