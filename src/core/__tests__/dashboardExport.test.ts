import { describe, expect, it } from 'vitest';

import { client, FakeServer, okFetch } from './fakeDashboard';

const failing = (status: number, detail: string): Parameters<typeof client>[1] => async () => ({
  ok: false,
  status,
  text: async () => JSON.stringify({ detail }),
  body: null,
});

describe('dashboard export (1.2)', () => {
  it('fetches the stored record for that chat and returns it as readable JSON', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const c = client(new FakeServer(), okFetch({ '/api/sessions/a%2Fb/export': { id: 'a/b', messages: [{ role: 'user' }] } }, seen));
    const text = await c.exportSession('a/b');
    expect(JSON.parse(text)).toEqual({ id: 'a/b', messages: [{ role: 'user' }] });
    expect(text).toContain('\n  ');
    expect(seen[0]!.url).toBe('https://dash.example.com/api/sessions/a%2Fb/export');
  });

  it('says Hermes is too old when the export route does not exist', async () => {
    await expect(client(new FakeServer(), failing(404, 'Not Found')).exportSession('s1')).rejects.toThrow(/too old/);
  });

  it('passes a missing chat through as itself', async () => {
    await expect(client(new FakeServer(), failing(404, 'Session not found')).exportSession('s1')).rejects.toThrow('Session not found');
  });
});
