/**
 * Files (1.2): the chat's folder on the gateway, and file paths in replies.
 *
 * Hermes's file routes (/api/fs/*) reach the whole host, so Pocketgate keeps to
 * the chat's working folder on its own side: every path it asks for is the
 * folder plus a relative path that `insideFolder` accepts (no "..", no absolute
 * path, no home shortcut). Read-only: Pocketgate never writes, renames or
 * deletes a file on the gateway.
 */

import { insideFolder } from './atPaths';
import { revealHidden } from './hiddenText';

export interface FolderEntry {
  name: string;
  /** Path relative to the chat's folder, "/"-separated. */
  rel: string;
  isDir: boolean;
}

export type FileKind = 'markdown' | 'image' | 'pdf' | 'video' | 'audio' | 'text' | 'other';

export type FileContent =
  | { kind: 'text'; text: string; truncated: boolean; size: number; language: string }
  | { kind: 'binary'; size: number; mime: string };

const MAX_ENTRIES = 500;

/**
 * The chat's folder as Hermes reported it, when it is safe to treat as one: an
 * absolute path with no "." or ".." segment, and not the root of the host or a
 * drive (that would open every file the host can read).
 */
export function usableFolder(cwd: string | null | undefined): string | null {
  const c = (cwd ?? '').trim();
  const posix = c.startsWith('/');
  const drive = /^[A-Za-z]:[\\/]/.test(c);
  if (!posix && !drive) return null;
  const parts = c.slice(posix ? 1 : 3).split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..' || /[\u0000-\u001f]/.test(p))) return null;
  return c;
}

/**
 * Longest folder line on an approval before its middle is cut. An estimate, not
 * a measurement: about what fits beside the label on a small phone (iPhone SE)
 * in the mono face at default text size. The row also sets numberOfLines and a
 * middle ellipsis as a backstop for larger text or narrower screens.
 */
export const FOLDER_LABEL_MAX = 32;

/**
 * The chat's folder as an approval shows it (1.3): the start and the end of the
 * path, with the middle cut when it is long, and home as "~" only when the
 * gateway reported its home. `full` is the whole path, for VoiceOver. Null when
 * the folder is unknown or not a usable folder: the line is left out rather
 * than showing a guess.
 */
export function folderLabel(
  path: string | null | undefined,
  opts: { home?: string | null; max?: number } = {},
): { text: string; full: string } | null {
  const full = usableFolder(path);
  if (!full) return null;
  // Bidi controls and zero-width characters can make one folder read as another:
  // an approval leaves the line out rather than showing them, raw or as markers.
  if (revealHidden(full).hidden > 0) return null;
  let text = full;
  const home = opts.home ? usableFolder(opts.home)?.replace(/[\\/]+$/, '') : null;
  if (home) {
    if (text.replace(/[\\/]+$/, '') === home) text = '~';
    else if (text.startsWith(home) && /[\\/]/.test(text.charAt(home.length))) text = `~${text.slice(home.length)}`;
  }
  return { text: cutMiddle(text, opts.max ?? FOLDER_LABEL_MAX), full };
}

/**
 * One reading of the chat's folder, tagged with what it was read for: the
 * gateway (compared by identity), the chat, and the approval on screen when the
 * request went out. `path` is null when the gateway answered with no folder, did
 * not answer in time, or the request failed; `failed` marks the last.
 */
export interface FolderReading {
  gatewayKey: unknown;
  sessionId: string;
  approvalId: string | null;
  path: string | null;
  failed?: true;
}

/** What an approval knows about its folder: still being read, read, not reported, or the read failed. */
export type ApprovalFolder = { state: 'loading' } | { state: 'known'; path: string } | { state: 'unknown' } | { state: 'error' };

/** How long the Folder row waits for the gateway before it says "Not reported". */
export const FOLDER_READ_TIMEOUT_MS = 4000;

export interface TimeoutTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * Read the chat's folder for one approval and report each reading tagged with
 * `key`. Past the deadline it reports "no folder", so the row never shows "…"
 * forever; an answer that comes later still replaces it. A failed read is
 * reported as failed. Returns a cancel: nothing is reported after it.
 */
export function readApprovalFolder(
  key: Omit<FolderReading, 'path' | 'failed'>,
  read: () => Promise<string | null>,
  /** `answered` is true when the gateway answered, false for the deadline and for a failed read. */
  report: (reading: FolderReading, answered: boolean) => void,
  timers: TimeoutTimers,
  timeoutMs: number = FOLDER_READ_TIMEOUT_MS,
): () => void {
  let live = true;
  let deadline: unknown = timers.setTimeout(() => {
    deadline = undefined;
    if (live) report({ ...key, path: null }, false);
  }, timeoutMs);
  const settle = (reading: FolderReading, answered: boolean) => {
    if (deadline !== undefined) timers.clearTimeout(deadline);
    deadline = undefined;
    if (live) report(reading, answered);
  };
  read().then(
    (path) => settle({ ...key, path }, true),
    () => settle({ ...key, path: null, failed: true }, false),
  );
  return () => {
    live = false;
    if (deadline !== undefined) timers.clearTimeout(deadline);
    deadline = undefined;
  };
}

/**
 * The folder for the approval on screen (1.3). A reading counts only when it
 * was made for this gateway, this chat and this approval: a folder read for an
 * earlier approval, or for another chat, is never shown on this one, since a
 * resumed run can be working somewhere else.
 */
export function folderForApproval(
  reading: FolderReading | null,
  on: { gatewayKey: unknown; sessionId: string; approvalId: string },
): ApprovalFolder {
  if (!reading || reading.gatewayKey !== on.gatewayKey || reading.sessionId !== on.sessionId || reading.approvalId !== on.approvalId) {
    return { state: 'loading' };
  }
  if (reading.failed) return { state: 'error' };
  return reading.path === null ? { state: 'unknown' } : { state: 'known', path: reading.path };
}

/** The approval sheet's Folder row. */
export type FolderRow = { kind: 'loading' } | { kind: 'known'; text: string; full: string } | { kind: 'not-reported' } | { kind: 'error' };

/**
 * The Folder row for an approval, or null to leave it out. Once the row has
 * taken space on this approval (`reserved`), it keeps it, saying "Not reported"
 * when the folder turns out unknown and "Couldn't read" when the read failed,
 * so the Allow hold below never moves under a finger that may be on it.
 */
export function folderRow(folder: ApprovalFolder, reserved: boolean, opts: { home?: string | null } = {}): FolderRow | null {
  if (folder.state === 'loading') return { kind: 'loading' };
  if (folder.state === 'error') return reserved ? { kind: 'error' } : null;
  const label = folder.state === 'known' ? folderLabel(folder.path, opts) : null;
  if (label) return { kind: 'known', ...label };
  return reserved ? { kind: 'not-reported' } : null;
}

/** "/home/…/payments/src": keeps the first segment and as many final ones as fit. */
export function cutMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const sep = text.includes('\\') && !text.includes('/') ? '\\' : '/';
  const parts = text.split(sep);
  const posix = parts[0] === '';
  const head = posix ? `${sep}${parts[1] ?? ''}` : (parts[0] ?? '');
  const first = posix ? 2 : 1;
  const lead = `${head}${sep}…${sep}`;
  const tail: string[] = [];
  for (let i = parts.length - 1; i >= first; i--) {
    if (lead.length + [parts[i], ...tail].join(sep).length > max) break;
    tail.unshift(parts[i]!);
  }
  if (tail.length > 0) return lead + tail.join(sep);
  // The folder's own name is longer than the space: keep its end, which is what tells folders apart.
  const last = parts[parts.length - 1] ?? '';
  const room = max - head.length - 2;
  if (room > 0) return `${head}${sep}…${last.slice(-room)}`;
  const keep = max - 1;
  return `${text.slice(0, Math.ceil(keep / 2))}…${text.slice(text.length - Math.floor(keep / 2))}`;
}

/** The chat folder with a relative path appended, or null when the path would leave the folder. */
export function joinFolder(folder: string, rel: string): string | null {
  const clean = rel.replace(/^\.\/+/, '').replace(/\/+$/, '');
  if (clean === '' || clean === '.') return folder;
  if (!insideFolder(clean)) return null;
  const sep = folder.includes('\\') && !folder.includes('/') ? '\\' : '/';
  return folder.replace(/[\\/]+$/, '') + sep + (sep === '\\' ? clean.replace(/\//g, '\\') : clean);
}

/** A path relative to the chat folder for an absolute path inside it, or null when it is outside. */
export function relativeTo(folder: string, absolute: string): string | null {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const base = norm(folder);
  const path = norm(absolute);
  if (path === base) return '';
  if (!path.startsWith(base + '/')) return null;
  const rel = path.slice(base.length + 1);
  return insideFolder(rel) ? rel : null;
}

/** Entries of a folder listing (`/api/fs/list`), kept to the chat folder, folders first. */
export function parseListing(raw: unknown, folder: string): FolderEntry[] {
  const entries = (raw !== null && typeof raw === 'object' ? (raw as { entries?: unknown }).entries : null) ?? [];
  if (!Array.isArray(entries)) return [];
  const out: FolderEntry[] = [];
  for (const e of entries) {
    if (e === null || typeof e !== 'object') continue;
    const { name, path, isDirectory } = e as Record<string, unknown>;
    if (typeof name !== 'string' || typeof path !== 'string' || !name || /[\u0000-\u001f]/.test(name)) continue;
    const rel = relativeTo(folder, path);
    if (rel === null || rel === '') continue;
    out.push({ name, rel, isDir: isDirectory === true });
    if (out.length >= MAX_ENTRIES) break;
  }
  return out.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
}

/** What `/api/fs/read-text` returned, as text the app can show or a note that it is binary. */
export function parseFileText(raw: unknown): FileContent | null {
  if (raw === null || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const size = typeof o.byteSize === 'number' && Number.isFinite(o.byteSize) ? o.byteSize : 0;
  const mime = typeof o.mimeType === 'string' ? o.mimeType : 'application/octet-stream';
  if (o.binary === true) return { kind: 'binary', size, mime };
  if (typeof o.text !== 'string') return null;
  return { kind: 'text', text: o.text, truncated: o.truncated === true, size, language: typeof o.language === 'string' ? o.language : 'text' };
}

const KIND_BY_EXT: Record<string, FileKind> = {
  md: 'markdown', markdown: 'markdown', mdx: 'markdown',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', heic: 'image', bmp: 'image',
  pdf: 'pdf',
  mp4: 'video', mov: 'video', m4v: 'video', webm: 'video',
  mp3: 'audio', m4a: 'audio', wav: 'audio', ogg: 'audio', opus: 'audio', flac: 'audio',
};

export function fileKind(name: string): FileKind {
  const ext = /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  return KIND_BY_EXT[ext] ?? 'text';
}

/**
 * A file path the agent wrote in a reply (inline code such as `src/app.ts`), as
 * a path relative to the chat folder, or null when it is not a path in that
 * folder. Relative paths must look like files (a slash or an extension);
 * absolute paths must sit inside the folder.
 */
export function pathInReply(text: string, folder: string | null): string | null {
  const t = text.trim().replace(/:\d+(:\d+)?$/, ''); // src/app.ts:12 opens the file
  if (!t || t.length > 300 || /\s/.test(t) || /^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^[-@]/.test(t)) return null;
  if (/[<>"|*?`$]/.test(t) || t.endsWith('/')) return null; // a folder, not a file
  const name = t.split(/[\\/]/).pop() ?? '';
  const ext = /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1]?.toLowerCase();
  const named = BARE_FILES.has(name);
  if (!named && (!ext || !FILE_EXTS.has(ext))) return null;
  // Without a slash, ".log" is far more often console.log than a log file.
  if (!/[\\/]/.test(t) && !named && AMBIGUOUS_EXTS.has(ext!)) return null;
  if (t.startsWith('/') || /^[A-Za-z]:[\\/]/.test(t)) return folder ? relativeTo(folder, t) || null : null;
  const rel = t.replace(/^\.\//, '');
  return insideFolder(rel) ? rel : null;
}

const FILE_EXTS: ReadonlySet<string> = new Set(
  (
    'ts tsx js jsx mjs cjs json jsonc md mdx markdown txt log csv tsv yml yaml toml ini cfg conf env lock xml html htm css scss sass less svg ' +
    'py rb go rs java kt kts swift m mm c h cc cpp hpp cs php pl lua r sql sh bash zsh fish ps1 bat dart scala ex exs erl hs ml clj vue svelte astro ' +
    'gradle properties plist pbxproj tf hcl proto graphql gql ipynb rst tex adoc ' +
    'png jpg jpeg gif webp heic bmp ico pdf mp4 mov m4v webm mp3 m4a wav ogg opus flac zip tar gz tgz'
  ).split(' '),
);
const AMBIGUOUS_EXTS: ReadonlySet<string> = new Set(['log', 'm', 'r', 'h', 'c']);
const BARE_FILES: ReadonlySet<string> = new Set(['Dockerfile', 'Makefile', 'Procfile', 'Gemfile', 'Rakefile', 'Justfile', 'LICENSE', 'README', 'CHANGELOG', '.gitignore', '.env', '.dockerignore']);

/** Name and parent of a relative path, for titles and Up. */
export function splitRel(rel: string): { name: string; parent: string } {
  const parts = rel.split('/').filter(Boolean);
  return { name: parts[parts.length - 1] ?? '', parent: parts.slice(0, -1).join('/') };
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * A data URL's parts, for Save a copy. Accepts MIME parameters before ";base64"
 * (data:text/plain;charset=utf-8;base64,...), as the gateway's read-data-url may send.
 */
export function parseDataUrl(url: string): { mime: string; base64: boolean; body: string } | null {
  const m = /^data:([^;,]*)((?:;[^;,=]+=[^;,]*)*)(;base64)?,(.*)$/s.exec(url);
  if (!m) return null;
  return { mime: m[1] || 'application/octet-stream', base64: m[3] !== undefined, body: m[4] ?? '' };
}
