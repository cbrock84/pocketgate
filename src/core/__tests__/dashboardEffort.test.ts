import { describe, expect, it } from 'vitest';

import { client, FakeServer } from './fakeDashboard';

describe('dashboard effort (1.2)', () => {
  it('reads this chat\'s reasoning level through its runtime session', async () => {
    const server = new FakeServer();
    const seen: unknown[] = [];
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1' });
    server.handlers['config.get'] = (p) => {
      seen.push(p);
      return { value: 'high', display: 'show' };
    };
    expect(await client(server).getEffort('stored-1')).toBe('high');
    expect(seen[0]).toMatchObject({ key: 'reasoning', session_id: 'rt-1' });
  });

  it('answers null when the gateway does not know the key or the level', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1' });
    server.handlers['config.get'] = () => ({ value: 'banana' });
    expect(await client(server).getEffort('s')).toBeNull();
    server.handlers['config.get'] = () => {
      throw Object.assign(new Error('unknown config key: reasoning'), { code: 4002 });
    };
    expect(await client(server).getEffort('s')).toBeNull();
  });

  it('sets the level for this chat only', async () => {
    const server = new FakeServer();
    const seen: Record<string, unknown>[] = [];
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1' });
    server.handlers['config.set'] = (p) => {
      seen.push(p as Record<string, unknown>);
      return { key: 'reasoning', value: 'low' };
    };
    await client(server).setEffort('s', 'low');
    expect(seen[0]).toEqual({ key: 'reasoning', value: 'low', session_id: 'rt-1' });
    expect(seen[0]).not.toHaveProperty('scope');
  });
});
