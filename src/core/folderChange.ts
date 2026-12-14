/**
 * Change a chat's working folder (1.3, D115).
 *
 * Hermes moves a live, idle chat with `session.cwd.set` (tui_gateway/methods_session.py,
 * Hermes v1.0.0). The picker only offers folders `/api/fs/list` returned, or the parent of
 * one it is showing, and never the root of the gateway or a drive: the same rule as
 * `usableFolder`, which the Files sheet and every approval already keep to. Nothing here
 * writes, moves or deletes a file; only the folder the next turns run in changes.
 */

import { folderLabel, relativeTo, usableFolder } from './chatFiles';
import { hasControlCharacter } from './gatewayNames';
import { revealHidden } from './hiddenText';

export interface GatewayFolder {
  /**
   * The last part of `path`, the folder a press on the row opens. The `name` the gateway sent
   * is not used: a row labelled one folder that opens another would be confirmed as the wrong one.
   */
  name: string;
  /** Absolute path on the gateway, as `/api/fs/list` named it, without a trailing separator. */
  path: string;
}

const MAX_FOLDERS = 500;

const trimEnd = (p: string) => p.replace(/[\\/]+$/, '');

/** The folder above `path`, or null when that would be the root of the gateway or a drive. */
export function parentFolder(path: string): string | null {
  const here = usableFolder(path);
  if (!here) return null;
  const trimmed = trimEnd(here);
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (cut < 0) return null;
  return usableFolder(trimmed.slice(0, cut) || '/');
}

/** Folders directly inside `path`, from a `/api/fs/list` answer; anything else it named is left out. */
export function gatewayFolders(raw: unknown, path: string): GatewayFolder[] {
  const entries = raw !== null && typeof raw === 'object' ? (raw as { entries?: unknown }).entries : null;
  if (!Array.isArray(entries)) return [];
  const base = usableFolder(path);
  if (!base) return [];
  const out: GatewayFolder[] = [];
  for (const e of entries) {
    if (e === null || typeof e !== 'object') continue;
    const { path: full, isDirectory } = e as Record<string, unknown>;
    if (isDirectory !== true || typeof full !== 'string') continue;
    const rel = relativeTo(base, full);
    // One level down only, and a real folder name: no "", ".", "..", or a deeper path.
    if (!rel || rel.includes('/') || rel === '.' || rel === '..') continue;
    // Any control character (U+0085 and U+007F too, which the path rule lets through): never drawn as a row.
    if (hasControlCharacter(rel)) continue;
    const clean = usableFolder(trimEnd(full));
    if (!clean) continue;
    out.push({ name: rel, path: clean });
    if (out.length >= MAX_FOLDERS) break;
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** What a folder row says: the folder's own name, with any hidden character shown as a marker. */
export function folderRowLabel(folder: GatewayFolder): string {
  return revealHidden(folder.name).text;
}

/** A Windows path (a drive letter, or a UNC `\\server` share): its file system ignores case. A backslash elsewhere is part of a POSIX name. */
const windowsStyle = (p: string) => /^[A-Za-z]:/.test(p) || p.startsWith('\\\\');

/**
 * Whether two paths name one folder: a trailing separator never matters, and case matters
 * except on Windows-style paths. A POSIX gateway on a case-insensitive disk (macOS) is not
 * guessed at: there two spellings read as different folders, and Hermes answers with the one it uses.
 */
export function sameFolder(a: string, b: string): boolean {
  if (windowsStyle(a) || windowsStyle(b)) {
    const norm = (p: string) => trimEnd(p.replace(/\\/g, '/')).toLowerCase();
    return norm(a) === norm(b);
  }
  const posix = (p: string) => p.replace(/\/+$/, ''); // A trailing backslash is part of a POSIX name.
  return posix(a) === posix(b);
}

/** Said when the chat's session mode has no folder change yet (gateway sessions, D115). */
export const FOLDER_CHANGE_UNAVAILABLE =
  'Changing the folder isn’t available on this gateway’s chats yet. Start a new chat in the folder you want instead.';

export type FolderPlan = { ok: true; from: string | null; to: string } | { ok: false; reason: 'unusable' | 'hidden' | 'same' };

/** Whether moving the chat from `from` to `to` can be offered at all. */
export function planFolderChange(from: string | null, to: string): FolderPlan {
  const target = usableFolder(to);
  if (!target) return { ok: false, reason: 'unusable' };
  // A folder that reads as another (a right-to-left mark, a zero-width space) is never confirmed.
  if (revealHidden(target).hidden > 0) return { ok: false, reason: 'hidden' };
  if (from && sameFolder(from, target)) return { ok: false, reason: 'same' };
  return { ok: true, from, to: target };
}

/** Folder paths on the confirm sheet: whole (no middle cut), "~" for home only when the gateway reported it. */
const LONG = 4096;

export function folderChangeSummary(
  from: string | null,
  to: string,
  home: string | null,
): { from: string; to: string; body: string; accessibility: string } {
  const was = folderLabel(from, { home, max: LONG });
  const next = folderLabel(to, { home, max: LONG });
  const fromText = was?.text ?? 'Not reported';
  const toText = next?.text ?? to;
  return {
    from: fromText,
    to: toText,
    body: 'The next messages in this chat run in the new folder, and the agent’s commands start there. Nothing on your gateway is moved or deleted, and files the agent already made stay where they are.',
    accessibility: `Change working folder from ${was?.full ?? 'a folder the gateway did not report'} to ${next?.full ?? to}.`,
  };
}

/** What to tell the person when Hermes refuses `session.cwd.set`, by its error code. */
export function folderChangeRefusal(code: number | undefined): string {
  if (code === 4009) return 'The agent is working in this chat. Change the folder once it finishes.';
  if (code === 4017) return 'That folder is no longer there on your gateway. Pick another one.';
  if (code === -32601) return 'This gateway can’t change a chat’s folder. Folder changes need Hermes 1.0 or later.';
  return 'Your gateway didn’t change the folder. Try again.';
}

/** The line left in the chat once the folder changed. */
export function folderChangeNote(to: string, home: string | null): string {
  return `Working folder changed to ${folderLabel(to, { home, max: LONG })?.text ?? to}. Messages from now on run there.`;
}
