import { describe, expect, it } from 'vitest';

import { CHAT_FILTERS, chatGroups, filterCounts, folderKey, keepFilter, projectChoices, projectLabel, projectMenuItem, PROJECT_CHIP_MAX, PROJECT_PATH_MAX, type GroupInput } from '../chatFilters';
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
    expect(projectChoices(listed)!.map(({ key, path, title, count }) => ({ key, path, title, count }))).toEqual([
      { key: '/home/chris/app', path: '/home/chris/app', title: 'app', count: 2 },
      { key: '/srv/site', path: '/srv/site/', title: 'site', count: 1 },
      { key: 'd:/work/site', path: 'D:\\Work\\Site', title: 'Site', count: 2 },
      { key: '/home/other/app', path: '/home/other/app', title: 'app', count: 1 },
      { key: null, path: null, title: 'Folder not known', count: 1 },
    ]);
  });

  it('builds every string the menu shows: name, the whole path, and how many recent chats', () => {
    const [app] = projectChoices(listed)!;
    expect(app).toMatchObject({ title: 'app', detail: '/home/chris/app', fullPath: '/home/chris/app', countText: '2 recent chats' });
    expect(projectChoices([at('a', '/x/y')])![0]!.countText).toBe('1 recent chat');
    const unknown = projectChoices(listed)!.at(-1)!;
    expect(unknown).toMatchObject({ detail: null, fullPath: null, countText: '1 recent chat' });
  });

  it('shows a bidi or zero-width character anywhere in the path as a marker, never raw, cut or not', () => {
    const [c] = projectChoices([at('a', '/home/\u202Egnp.exe/src')])!;
    expect(c!.fullPath).toBe('/home/⟨U+202E⟩gnp.exe/src');
    expect(c!.detail).toBe('/home/⟨U+202E⟩gnp.exe/src');
    const long = projectChoices([at('a', '/home/chris/a\u202Eb/one/two/three/four/project')])![0]!;
    expect(long.fullPath).toContain('⟨U+202E⟩');
    for (const text of [long.title, long.detail!, long.fullPath!, long.chip]) expect(text).not.toMatch(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/);
  });

  it('cuts a long path in the middle, keeping its start and the folder’s own name', () => {
    const c = projectChoices([at('a', '/home/chris/clients/acme/payments/backend/services/ledger')])![0]!;
    expect(c.detail!.length).toBeLessThanOrEqual(PROJECT_PATH_MAX);
    expect(c.detail).toBe('/home/…/backend/services/ledger');
    expect(c.fullPath).toBe('/home/chris/clients/acme/payments/backend/services/ledger');
  });

  it('tells a real folder named “Folder not known” from chats with no folder', () => {
    const choices = projectChoices([at('a', '/x/Folder not known'), at('b')])!;
    const [real, unknown] = choices;
    expect(real!.key).not.toBeNull();
    expect(real!.chip).toBe('/x/Folder not known');
    expect(unknown!.chip).toBe('Folder not known');
    expect(projectMenuItem(real!, 'ios')).not.toEqual(projectMenuItem(unknown!, 'ios'));
    expect(projectMenuItem(real!, 'android').title).not.toBe(projectMenuItem(unknown!, 'android').title);
  });

  it('names the chip by the folder, or by its path when another listed folder has the same name', () => {
    const chips = projectChoices(listed)!.map((c) => c.chip);
    expect(chips).toEqual(['/home/chris/app', 'site', 'Site', '/home/other/app', 'Folder not known']);
    const twins = projectChoices([at('a', '/home/chris/clients/acme/app'), at('b', '/home/chris/clients/zeta/app')])!;
    expect(twins.map((c) => c.chip)).toEqual(['/home/…/clients/acme/app', '/home/…/clients/zeta/app']);
    for (const c of twins) expect(c.chip.length).toBeLessThanOrEqual(PROJECT_CHIP_MAX);
  });

  it('counts only the chats the Project filter would show: Needs you is left out, Done is in', () => {
    const waiting = (id: string) => id === 'n1';
    const choices = projectChoices(listed, waiting)!;
    for (const c of choices) {
      const g = chatGroups({ ...base, waiting }, { project: c.key });
      expect(c.count).toBe(g.pinned.length + g.rest.length + g.done.length);
    }
    expect(choices[0]!.countText).toBe('1 recent chat');
    const only = projectChoices([at('a', '/x/y')], () => true)![0]!;
    expect(only).toMatchObject({ count: 0, countText: 'Only under Needs you' });
  });

  it('lists the folderless bucket when its only chat is under Needs you', () => {
    const choices = projectChoices([at('a', '/x/y'), at('n')], (id) => id === 'n')!;
    expect(choices.at(-1)).toMatchObject({ key: null, count: 0, countText: 'Only under Needs you' });
  });

  it('keeps two folders apart when their cut paths would read the same', () => {
    const long = (who: string) => `/home/${who}/projects/clients/very-long-client-name/work/app`;
    const choices = projectChoices([at('a', long('a')), at('b', long('b'))])!;
    expect(new Set(choices.map((c) => c.detail)).size).toBe(2);
    expect(new Set(choices.map((c) => c.chip)).size).toBe(2);
  });

  it('menu items: iOS has the path and count as a subtitle; Android, which drops subtitles, has them in the title', () => {
    const [app] = projectChoices(listed)!;
    expect(projectMenuItem(app!, 'ios')).toEqual({ title: 'app', subtitle: '/home/chris/app · 2 recent chats' });
    expect(projectMenuItem(app!, 'android')).toEqual({ title: '/home/chris/app · 2 recent chats' });
    const unknown = projectChoices(listed)!.at(-1)!;
    expect(projectMenuItem(unknown, 'ios')).toEqual({ title: 'Folder not known', subtitle: 'No folder reported · 1 recent chat' });
    expect(projectMenuItem(unknown, 'android')).toEqual({ title: 'Folder not known · 1 recent chat' });
  });

  it('folderKey: one folder however its name is composed (NFC) or however many slashes separate it', () => {
    expect(folderKey('/home/cafe\u0301')).toBe(folderKey('/home/caf\u00e9'));
    expect(folderKey('/home//chris///app/')).toBe('/home/chris/app');
    expect(folderKey('D:\\\\Work\\Site\\')).toBe('d:/work/site');
    const g = chatGroups({ ...base, sessions: [at('a', '/x//y'), at('b', '/x/y')] }, { project: '/x/y' });
    expect(ids(g.rest)).toEqual(['a', 'b']);
    expect(projectChoices([at('a', '/x//y'), at('b', '/x/y')])).toHaveLength(1);
  });

  it('is not offered at all when no row carries a folder (Hermes 0.23, the API server)', () => {
    expect(projectChoices([chat('a'), chat('b')])).toBeNull();
    expect(projectChoices([])).toBeNull();
  });

  it('has no Folder not known entry when every row carries a folder', () => {
    expect(projectChoices([at('a', '/x/y'), at('b', '/x/y')])?.map((c) => c.key)).toEqual(['/x/y']);
  });

  it('shows hidden characters in a folder’s name as markers, never raw', () => {
    expect(projectChoices([at('a', '/x/ap\u200Bp')])?.[0]?.title).toBe('ap⟨U+200B⟩p');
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
