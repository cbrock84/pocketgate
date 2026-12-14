import { describe, expect, it } from 'vitest';

import { CHAT_FILTERS, chatGroups, filterCounts, type GroupInput } from '../chatFilters';
import type { SessionSummary } from '../gateway';

const chat = (id: string): SessionSummary => ({ id, title: id, preview: null, lastActive: 1, messageCount: 1 });
const ids = (list: readonly SessionSummary[]) => list.map((s) => s.id);

/**
 * a: plain   b: unread   c: working   d: needs you (and unread, working)
 * e: Done    p1: pinned, unread   p2: pinned, working   p3: pinned, plain
 * w: working but marked Done before its run started
 */
const sessions = ['a', 'b', 'c', 'd', 'e', 'p1', 'p2', 'p3', 'w'].map(chat);
const input: GroupInput<SessionSummary> = {
  sessions,
  pinnedIds: ['p2', 'p1', 'p3'],
  waiting: (id) => id === 'd',
  working: (id) => ['c', 'd', 'p2', 'w'].includes(id),
  done: (s) => ['e', 'w'].includes(s.id),
  unread: (s) => ['b', 'd', 'p1'].includes(s.id),
};

describe('chat list filters (1.3)', () => {
  it('names the filters with the glossary words: Working, never Active', () => {
    expect(CHAT_FILTERS.map((f) => f.label)).toEqual(['All', 'Unread', 'Working']);
  });

  it('All keeps today’s list: pins in pin order, Done tucked away, Needs you left to its own section', () => {
    const g = chatGroups(input, 'all');
    expect(ids(g.pinned)).toEqual(['p2', 'p1', 'p3']);
    expect(ids(g.done)).toEqual(['e', 'w']);
    expect(ids(g.rest)).toEqual(['a', 'b', 'c']);
  });

  it('Unread shows only unread chats, pinned ones still first, and no Done section', () => {
    const g = chatGroups(input, 'unread');
    expect(ids(g.pinned)).toEqual(['p1']);
    expect(ids(g.rest)).toEqual(['b']);
    expect(g.done).toEqual([]);
  });

  it('Unread leaves out a Done chat even if its read mark has gone (dropped past the bound, or never saved)', () => {
    const g = chatGroups({ ...input, unread: (s) => ['b', 'e'].includes(s.id) }, 'unread');
    expect(ids(g.rest)).toEqual(['b']);
  });

  it('Working shows chats with a run going, even one marked Done before it started', () => {
    const g = chatGroups(input, 'working');
    expect(ids(g.pinned)).toEqual(['p2']);
    expect(ids(g.rest)).toEqual(['c', 'w']);
    expect(g.done).toEqual([]);
  });

  it('never lists a chat that waits on the person: it shows under Needs you whatever the filter', () => {
    for (const f of CHAT_FILTERS) {
      const g = chatGroups(input, f.id);
      expect([...g.pinned, ...g.rest, ...g.done].some((s) => s.id === 'd')).toBe(false);
    }
  });

  it('a pinned chat that waits on the person leaves its pinned place, as before', () => {
    const g = chatGroups({ ...input, waiting: (id) => id === 'p1' }, 'all');
    expect(ids(g.pinned)).toEqual(['p2', 'p3']);
  });

  it('counts what each filter would show, leaving out Needs you', () => {
    expect(filterCounts(input)).toEqual({ all: 8, unread: 2, working: 3 });
  });
});
