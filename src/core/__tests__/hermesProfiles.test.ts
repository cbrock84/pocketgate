import { describe, expect, it } from 'vitest';

import { parseProfileRoster, profileLine } from '../hermesProfiles';
import { client, FakeServer, okFetch } from './fakeDashboard';

const PROFILES = {
  profiles: [
    { name: 'work', display_name: 'Work', is_default: false, model: 'claude-x', path: '/home/me/.hermes/profiles/work' },
    { name: 'default', display_name: '', is_default: true, model: 'gpt-y', path: '/home/me/.hermes' },
    { name: 'coder', display_name: 'Cоder', is_default: false, model: null },
    { name: 'quiet', display_name: 'Qu‮iet', is_default: false },
    { display_name: 'No name' },
    'nonsense',
  ],
};

describe('Hermes profiles on a gateway (1.3, D116)', () => {
  it('reads the roster: names, the default, the model, which one the Chats list shows, and chat counts', () => {
    const roster = parseProfileRoster(PROFILES, { current: 'default' }, { profile_totals: { work: 12, default: 40, coder: 'x' } });
    expect(roster.profiles.map((p) => p.name)).toEqual(['default', 'coder', 'quiet', 'work']);
    expect(roster.profiles[0]).toEqual({ name: 'default', label: 'default', isDefault: true, model: 'gpt-y', shownInChats: true, chats: 40 });
    expect(roster.profiles.find((p) => p.name === 'work')).toEqual({ name: 'work', label: 'Work', isDefault: false, model: 'claude-x', shownInChats: false, chats: 12 });
    // A count that is not a number is left out rather than shown as 0.
    expect(roster.profiles.find((p) => p.name === 'coder')!.chats).toBeUndefined();
    expect(roster.shown).toBe('default');
  });

  it('never shows a display name with hidden characters or mixed scripts: the profile’s own name instead', () => {
    const roster = parseProfileRoster(PROFILES, null, null);
    expect(roster.profiles.find((p) => p.name === 'coder')!.label).toBe('coder');
    expect(roster.profiles.find((p) => p.name === 'quiet')!.label).toBe('quiet');
  });

  it('does not guess which profile the Chats list shows when the gateway does not say', () => {
    for (const active of [null, {}, { current: 'custom' }, { current: 42 }]) {
      const roster = parseProfileRoster(PROFILES, active, null);
      expect(roster.shown).toBeNull();
      expect(roster.profiles.some((p) => p.shownInChats)).toBe(false);
    }
  });

  it('reads nothing from a shape it does not know', () => {
    expect(parseProfileRoster(null, null, null).profiles).toEqual([]);
    expect(parseProfileRoster({ profiles: 'x' }, null, null).profiles).toEqual([]);
  });

  it('describes a profile in one line for Settings and VoiceOver', () => {
    expect(profileLine({ name: 'work', label: 'Work', isDefault: false, model: 'claude-x', shownInChats: false, chats: 12 })).toBe('12 chats · claude-x');
    expect(profileLine({ name: 'default', label: 'default', isDefault: true, model: null, shownInChats: true, chats: 1 })).toBe('Default · Shown in Chats · 1 chat');
    expect(profileLine({ name: 'x', label: 'x', isDefault: false, model: null, shownInChats: false })).toBe('');
  });

  it('reads the three dashboard routes with GET only, and still lists profiles when the counts or the active profile fail', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const base = okFetch({ '/api/profiles': PROFILES, '/api/profiles/active': { active: 'work', current: 'default' } }, seen);
    const fetch: typeof base = async (url, init) => {
      if (url.includes('/api/profiles/sessions')) return { ok: false, status: 500, text: async () => '{}', body: null };
      return base(url, init);
    };
    const roster = await client(new FakeServer(), fetch).profiles();
    expect(roster.shown).toBe('default');
    expect(roster.profiles).toHaveLength(4);
    expect(roster.profiles.every((p) => p.chats === undefined)).toBe(true);
    expect(seen.map((s) => s.url.replace('https://dash.example.com', ''))).toEqual(['/api/profiles', '/api/profiles/active']);
  });

  it('asks the all-profiles chat list for counts only (limit=0), never for rows', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    await client(new FakeServer(), okFetch({ '/api/profiles': PROFILES }, seen)).profiles();
    const counts = seen.find((s) => s.url.includes('/api/profiles/sessions'));
    expect(counts?.url).toBe('https://dash.example.com/api/profiles/sessions?profile=all&limit=0&min_messages=1');
  });

  it('treats a gateway without profile routes (older than Hermes 1.0) as having none to show', async () => {
    const notFound: Parameters<typeof client>[1] = async () => ({ ok: false, status: 404, text: async () => '{"detail":"Not Found"}', body: null });
    expect(await client(new FakeServer(), notFound).profiles()).toEqual({ profiles: [], shown: null });
  });
});
