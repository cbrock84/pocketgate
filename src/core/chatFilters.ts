/**
 * Filters on the Chats list (1.3): All, Unread and Working.
 *
 * Needs you is not a filter: a chat waiting on the person shows in its own
 * section above the list under every filter, and never in the list as well.
 * Pinned chats keep their pinned place and pin order under every filter, as
 * long as they match it. Done chats are tucked away under All only: Unread
 * leaves them out (Done marks a chat read, D109), and Working shows a running
 * chat even if it was marked Done before its run started, as Needs you
 * outranks Done (D87).
 *
 * "Working" is the glossary word for a chat whose agent is running now; the
 * roadmap called this filter "Active" (D110).
 *
 * Project (D118) is a fourth filter, still one at a time: the chats whose list
 * row names one working folder, or none ("Folder not known"). It is offered only
 * when some row carries a folder (Hermes 1.0 dashboard rows; not 0.23, not the
 * API server), and shows that folder's chats as All would.
 */

import type { SessionSummary } from './gateway';
import { cutMiddle, FOLDER_LABEL_MAX } from './chatFiles';
import { revealHidden } from './hiddenText';
import { cutText } from './textCut';

/** One folder's chats; `project: null` is the chats whose row carried no usable folder. */
export interface ProjectFilter {
  project: string | null;
}

export type TabFilter = 'all' | 'unread' | 'working';
export type ChatFilter = TabFilter | ProjectFilter;

export const CHAT_FILTERS: readonly { id: TabFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'working', label: 'Working' },
];

export interface GroupInput<T extends SessionSummary> {
  /** The gateway's chat list, newest first. */
  sessions: readonly T[];
  /** Pinned chat ids, newest pin first. */
  pinnedIds: readonly string[];
  /** Waits on the person: shown under Needs you instead. */
  waiting: (sessionId: string) => boolean;
  /** Its agent is running now. */
  working: (sessionId: string) => boolean;
  done: (s: T) => boolean;
  unread: (s: T) => boolean;
}

export interface ChatGroups<T> {
  pinned: T[];
  rest: T[];
  done: T[];
}

export function chatGroups<T extends SessionSummary>(input: GroupInput<T>, filter: ChatFilter): ChatGroups<T> {
  const { sessions, pinnedIds, waiting, working, done, unread } = input;
  const pinnedSet = new Set(pinnedIds);
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const project = typeof filter === 'object' ? filter.project : undefined;
  const matches = (s: T): boolean =>
    project !== undefined
      ? (s.folder === undefined ? null : folderKey(s.folder)) === project
      : filter === 'all' || (filter === 'unread' ? unread(s) : working(s.id));

  const pinned: T[] = [];
  for (const id of pinnedIds) {
    const s = byId.get(id);
    if (s && !waiting(id) && matches(s)) pinned.push(s);
  }
  const listed = sessions.filter((s) => !waiting(s.id) && !pinnedSet.has(s.id));
  if (filter === 'all' || project !== undefined) {
    const shown = listed.filter(matches);
    return { pinned, done: shown.filter(done), rest: shown.filter((s) => !done(s)) };
  }
  // Unread leaves Done chats out; Working shows a running chat wherever it was.
  const rest = listed.filter((s) => matches(s) && (filter === 'working' || !done(s)));
  return { pinned, rest, done: [] };
}

/** How many chats each tab would show, Needs you left out. */
export function filterCounts<T extends SessionSummary>(input: GroupInput<T>): Record<TabFilter, number> {
  const count = (filter: ChatFilter) => {
    const g = chatGroups(input, filter);
    return g.pinned.length + g.rest.length + g.done.length;
  };
  return { all: count('all'), unread: count('unread'), working: count('working') };
}

/**
 * A drive letter: there a backslash separates folders; elsewhere it is part of a name.
 * No `\\` share reaches here: `usableFolder` keeps only POSIX and drive-letter paths.
 */
const windowsStyle = (p: string) => /^[A-Za-z]:/.test(p);

/**
 * One folder as Project groups it: the same characters however they are composed
 * (NFC), and a run of separators or a trailing one never matters; on a
 * Windows-style path (a drive letter) neither case nor the kind of slash does.
 * Elsewhere case is part of the name (`sameFolder`, D115).
 */
export function folderKey(path: string): string {
  const nfc = path.normalize('NFC');
  const p = (windowsStyle(nfc) ? nfc.replace(/\\/g, '/').toLowerCase() : nfc).replace(/\/{2,}/g, '/');
  return p.replace(/\/+$/, '') || p;
}

/** A folder's name as Project shows it: its last part, hidden characters as markers. */
export function projectLabel(path: string): string {
  const parts = path.split(windowsStyle(path) ? /[\\/]+/ : /\/+/).filter(Boolean);
  return revealHidden(parts[parts.length - 1] ?? path).text;
}

/** Longest path a Project menu item shows before its middle is cut, as on an approval (`FOLDER_LABEL_MAX`). */
export const PROJECT_PATH_MAX = FOLDER_LABEL_MAX;

/** Longest text on the Project chip once a folder is chosen. */
export const PROJECT_CHIP_MAX = 24;

const UNKNOWN_TITLE = 'Folder not known';

export interface ProjectChoice {
  /** What `ProjectFilter.project` holds for it; null for Folder not known. */
  key: string | null;
  /** The whole path, raw, as the newest chat in it named it; null for Folder not known. Never shown as is. */
  path: string | null;
  /** The folder's last part, hidden characters as markers; "Folder not known" for chats with no folder. */
  title: string;
  /** The whole path, hidden characters as markers, its middle cut to `PROJECT_PATH_MAX`; null for Folder not known. */
  detail: string | null;
  /** The whole path, hidden characters as markers, uncut, for VoiceOver; null for Folder not known. */
  fullPath: string | null;
  /** The chip's text when chosen: the title, or the path (middle cut) when another listed choice has the same title; at most `PROJECT_CHIP_MAX`. */
  chip: string;
  /** Chats the filter would show: in the list, pinned or Done; not under Needs you. */
  count: number;
  countText: string;
}

const countText = (n: number) => (n === 0 ? 'Only under Needs you' : `${n} recent ${n === 1 ? 'chat' : 'chats'}`);

/**
 * The folders the listed (recent) chats work in, each once, newest chat first,
 * with Folder not known last when some rows carry no folder. Null when no row
 * carries one: the gateway does not report folders, and Project is not offered.
 * A count leaves out chats waiting under Needs you (`waiting`), as the filter does.
 */
export function projectChoices(sessions: readonly SessionSummary[], waiting: (sessionId: string) => boolean = () => false): ProjectChoice[] | null {
  const byKey = new Map<string, { path: string; count: number }>();
  let unknown = 0;
  let unknownRows = 0;
  for (const s of sessions) {
    const n = waiting(s.id) ? 0 : 1;
    if (s.folder === undefined) {
      unknownRows += 1;
      unknown += n;
      continue;
    }
    const key = folderKey(s.folder);
    const seen = byKey.get(key);
    if (seen) seen.count += n;
    else byKey.set(key, { path: s.folder, count: n });
  }
  if (byKey.size === 0) return null;
  const out: ProjectChoice[] = [...byKey].map(([key, { path, count }]) => {
    const fullPath = revealHidden(path.normalize('NFC')).text;
    const detail = cutMiddle(fullPath, PROJECT_PATH_MAX);
    return { key, path, title: projectLabel(path.normalize('NFC')), detail, fullPath, chip: '', count, countText: countText(count) };
  });
  if (unknownRows > 0) out.push({ key: null, path: null, title: UNKNOWN_TITLE, detail: null, fullPath: null, chip: UNKNOWN_TITLE, count: unknown, countText: countText(unknown) });
  for (const c of out) {
    if (c.key === null) continue;
    const shared = out.some((o) => o !== c && o.title === c.title);
    c.chip = shared && c.fullPath ? cutMiddle(c.fullPath, PROJECT_CHIP_MAX) : cutText(c.title, PROJECT_CHIP_MAX);
  }
  // Two folders whose cut paths still read the same: show the start of the path on the chip, and
  // the whole path in the menu, so they never look alike.
  for (const c of out) {
    if (c.key === null || !c.fullPath) continue;
    const twins = out.filter((o) => o.key !== null && o.fullPath);
    if (twins.some((o) => o !== c && o.detail === c.detail)) c.detail = c.fullPath;
    if (twins.some((o) => o !== c && o.chip === c.chip)) c.chip = cutText(c.fullPath, PROJECT_CHIP_MAX);
  }
  for (const c of out) {
    if (c.key === null || !c.fullPath) continue;
    if (out.some((o) => o !== c && o.key !== null && o.chip === c.chip)) c.chip = c.fullPath;
  }
  return out;
}

/**
 * One Project menu item. `@react-native-menu/menu` draws a subtitle on iOS only,
 * so elsewhere the path and count go in the title, the path standing for the
 * name (its middle cut keeps the name at the end).
 */
export function projectMenuItem(c: ProjectChoice, platform: 'ios' | 'android'): { title: string; subtitle?: string } {
  const where = c.detail ?? 'No folder reported';
  if (platform === 'ios') return { title: c.title, subtitle: `${where} · ${c.countText}` };
  return { title: `${c.detail ?? c.title} · ${c.countText}` };
}

/** The filter to show: a Project filter whose folder is no longer listed falls back to All. */
export function keepFilter(filter: ChatFilter, choices: readonly ProjectChoice[] | null): ChatFilter {
  if (typeof filter !== 'object') return filter;
  return choices?.some((c) => c.key === filter.project) ? filter : 'all';
}
