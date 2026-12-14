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
 */

import type { SessionSummary } from './gateway';

export type ChatFilter = 'all' | 'unread' | 'working';

export const CHAT_FILTERS: readonly { id: ChatFilter; label: string }[] = [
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
  const matches = (s: T): boolean => filter === 'all' || (filter === 'unread' ? unread(s) : working(s.id));

  const pinned: T[] = [];
  for (const id of pinnedIds) {
    const s = byId.get(id);
    if (s && !waiting(id) && matches(s)) pinned.push(s);
  }
  const listed = sessions.filter((s) => !waiting(s.id) && !pinnedSet.has(s.id));
  if (filter === 'all') {
    return { pinned, done: listed.filter(done), rest: listed.filter((s) => !done(s)) };
  }
  // Unread leaves Done chats out; Working shows a running chat wherever it was.
  const rest = listed.filter((s) => matches(s) && (filter === 'working' || !done(s)));
  return { pinned, rest, done: [] };
}

/** How many chats each filter would show, Needs you left out. */
export function filterCounts<T extends SessionSummary>(input: GroupInput<T>): Record<ChatFilter, number> {
  const count = (filter: ChatFilter) => {
    const g = chatGroups(input, filter);
    return g.pinned.length + g.rest.length + g.done.length;
  };
  return { all: count('all'), unread: count('unread'), working: count('working') };
}
