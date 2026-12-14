import { describe, expect, it } from 'vitest';

import { CHAT_FILTERS, chatGroups, filterCounts, keepFilter, projectChoices, projectLabel, type GroupInput } from '../chatFilters';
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

describe('Project: chats by working folder (D118)', () => {
  const at = (id: string, folder?: string): SessionSummary => ({ ...chat(id), ...(folder === undefined ? {} : { folder }) });
  const listed = [
    at('n1', '/home/chris/app'),
    at('n2', '/srv/site/'),
    at('n3'),
    at('n4', '/home/chris/app/'),
    at('n5', 'D:\\Work\\Site'),
    at('n6', 'd:/work/site/'),
    at('n7', '/home/other/app'),
  ];
  const base: GroupInput<SessionSummary> = {
    sessions: listed,
    pinnedIds: ['n4'],
    waiting: () => false,
    working: () => false,
    done: (s) => s.id === 'n7',
    unread: () => false,
  };

  it('lists each folder once, newest chat first, by its last part, with the whole path and a count', () => {
    expect(projectChoices(listed)).toEqual([
      { key: '/home/chris/app', path: '/home/chris/app', label: 'app', count: 2 },
      { key: '/srv/site', path: '/srv/site/', label: 'site', count: 1 },
      { key: 'd:/work/site', path: 'D:\\Work\\Site', label: 'Site', count: 2 },
      { key: '/home/other/app', path: '/home/other/app', label: 'app', count: 1 },
      { key: null, path: null, label: 'Folder not known', count: 1 },
    ]);
  });

  it('is not offered at all when no row carries a folder (Hermes 0.23, the API server)', () => {
    expect(projectChoices([chat('a'), chat('b')])).toBeNull();
    expect(projectChoices([])).toBeNull();
  });

  it('has no Folder not known entry when every row carries a folder', () => {
    expect(projectChoices([at('a', '/x/y'), at('b', '/x/y')])).toEqual([{ key: '/x/y', path: '/x/y', label: 'y', count: 2 }]);
  });

  it('shows hidden characters in a folder’s name as markers, never raw', () => {
    expect(projectChoices([at('a', '/x/ap\u200Bp')])?.[0]?.label).toBe('ap⟨U+200B⟩p');
    expect(projectLabel('/x/a\u202Eb/')).toBe('a⟨U+202E⟩b');
  });

  it('a project shows that folder’s chats as All would: pins first, Done tucked away', () => {
    const g = chatGroups(base, { project: '/home/chris/app' });
    expect(ids(g.pinned)).toEqual(['n4']);
    expect(ids(g.rest)).toEqual(['n1']);
    expect(g.done).toEqual([]);
    const other = chatGroups(base, { project: '/home/other/app' });
    expect(ids(other.done)).toEqual(['n7']);
    expect(ids(other.rest)).toEqual([]);
  });

  it('treats a Windows folder’s case and either slash as one folder, and a POSIX folder’s case as part of its name', () => {
    expect(ids(chatGroups(base, { project: 'd:/work/site' }).rest)).toEqual(['n5', 'n6']);
    expect(ids(chatGroups({ ...base, sessions: [at('a', '/X/y'), at('b', '/x/y')] }, { project: '/x/y' }).rest)).toEqual(['b']);
  });

  it('Folder not known holds the chats whose row carried no usable folder', () => {
    expect(ids(chatGroups(base, { project: null }).rest)).toEqual(['n3']);
  });

  it('falls back to All when the chosen folder is no longer listed, and keeps every other filter', () => {
    const choices = projectChoices(listed);
    expect(keepFilter({ project: '/gone' }, choices)).toBe('all');
    expect(keepFilter({ project: '/home/chris/app' }, choices)).toEqual({ project: '/home/chris/app' });
    expect(keepFilter({ project: null }, projectChoices([at('a', '/x/y')]))).toBe('all');
    expect(keepFilter({ project: '/x/y' }, null)).toBe('all');
    expect(keepFilter('unread', null)).toBe('unread');
  });
});
