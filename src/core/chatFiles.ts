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
  if (!t || t.length > 300 || /\s/.test(t) || /^[a-z][a-z0-9+.-]*:\/\//i.test(t) || t.startsWith('-')) return null;
  if (!/\//.test(t) && !/\.[A-Za-z0-9]{1,8}$/.test(t)) return null;
  if (/[<>"|*?`$]/.test(t)) return null;
  if (t.startsWith('/') || /^[A-Za-z]:[\\/]/.test(t)) return folder ? relativeTo(folder, t) || null : null;
  const rel = t.replace(/^\.\//, '').replace(/\/$/, '');
  return insideFolder(rel) ? rel : null;
}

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
