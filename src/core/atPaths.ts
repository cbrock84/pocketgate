/**
 * "@" file and folder references, confined to the chat's own folder (roadmap 1.2).
 *
 * Hermes `complete.path` lists against the session's working folder, but it also
 * accepts absolute paths, `~` and `..`, and Hermes 1.0's /api/fs/list is
 * host-wide. A phone should not browse the whole host, so the app refuses those
 * queries and drops any answer that points outside the folder. Wire shape from
 * hermes-agent tui_gateway/methods_complete.py (v1.0.0): items are
 * `{text, display, meta}` with text `@file:rel` or `@folder:rel/`.
 */

export interface PathItem {
  /** What goes into the message: `@file:src/app.ts` or `@folder:src/`. */
  insert: string;
  /** What the list shows: the entry's own name. */
  label: string;
  /** The path inside the chat's folder, for screen readers and the second line. */
  path: string;
  isDir: boolean;
}

export interface AtToken {
  /** Index of the "@" in the draft. */
  start: number;
  /** What follows the "@", without it. */
  query: string;
}

/** The "@" word being typed at the end of the draft, or null. */
export function atToken(draft: string): AtToken | null {
  const m = /(^|\s)@(\S*)$/.exec(draft);
  if (!m) return null;
  const lead = m[1] ?? '';
  return { start: m.index + lead.length, query: m[2] ?? '' };
}

const PREFIX = /^(file|folder):/;

/** Strip an `@file:` / `@folder:` tag the person typed themselves. */
const bareQuery = (query: string) => query.replace(PREFIX, '');

/** Inside the chat's folder only: no absolute path, no home folder, no parent step. */
export function insideFolder(path: string): boolean {
  if (path === '') return true;
  if (path.startsWith('/') || path.startsWith('\\') || path.startsWith('~')) return false;
  if (/^[a-z]:/i.test(path)) return false;
  return !path.split(/[\\/]/).some((seg) => seg === '..');
}

/**
 * The word to send to `complete.path`, or null when the query reaches outside the folder.
 * A bare "@" lists the folder itself ("@./"), so the first thing shown is files, not agent names.
 */
export function completionWord(query: string): string | null {
  const q = bareQuery(query);
  if (!insideFolder(q)) return null;
  if (/[\u0000-\u001f]/.test(q)) return null;
  // Untagged on purpose: Hermes lists only folders under an explicit `@folder:` and only files under `@file:`.
  return q === '' ? '@./' : `@${q}`;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});

const MAX_ITEMS = 30;

/** Keep only file and folder answers inside the chat's folder; agent names and plugin hints are dropped. */
export function parsePathItems(raw: unknown): PathItem[] {
  const items = obj(raw).items;
  const out: PathItem[] = [];
  const seen = new Set<string>();
  for (const it of Array.isArray(items) ? items : []) {
    const text = obj(it).text;
    if (typeof text !== 'string') continue;
    const m = /^@(file|folder):(.+)$/.exec(text);
    if (!m) continue;
    const isDir = m[1] === 'folder';
    const path = (m[2] ?? '').replace(/^\.\//, '');
    if (!path || !insideFolder(path) || /[\s\u0000-\u001f]/.test(path) || seen.has(path)) continue;
    seen.add(path);
    const trimmed = path.replace(/\/$/, '');
    const label = trimmed.slice(trimmed.lastIndexOf('/') + 1) + (isDir ? '/' : '');
    out.push({ insert: `@${isDir ? 'folder' : 'file'}:${path}`, label, path, isDir });
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

/**
 * The draft after picking an item: the "@" word is replaced. A file ends the
 * word with a space; a folder keeps the word open so the next level lists.
 */
export function applyPathItem(draft: string, token: AtToken, item: PathItem): string {
  const before = draft.slice(0, token.start);
  return item.isDir ? `${before}${item.insert}` : `${before}${item.insert} `;
}
